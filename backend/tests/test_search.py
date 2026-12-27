"""Retrieval with the real models over the real sample library."""

import numpy as np
import pytest
from conftest import fid, names, needs_models, rescan, settle

from mindsearch.search import Filters

pytestmark = needs_models


@pytest.mark.parametrize("q, best", [
    ("my notes on securing a blockchain", "Security notes/Hardening a distributed ledger.docx"), ("statistical significance", "Study/Hypothesis testing.docx"), ("holiday plan for ancient ruins", "Personal/Hampi trip.docx"),
    ("container ran out of memory and was killed", "Internship/Docker deployment problems.md"), ("quicksort implementation", "Code/PartitionSort.java"), ("receipt for a ceiling fan", "Scans/scan0007.png"), ("how plants turn light into sugar", "Archive/Biology revision.ppt"),
    ("ancient trade routes in Asia", "Archive/Old coursework.zip"),
])
def test_finds_by_meaning(sample, q, best):
    assert names(sample.search.search(q, record=False))[0] == best


@pytest.mark.parametrize("q, best", [
    ("photo of a lighthouse", "Photos/IMG_2150.jpg"), ("hot air balloon", "Photos/IMG_2248.jpg"), ("photo of purple flowers", "Photos/IMG_2234.jpg"), ("an image with a blue background", "Screenshots/capture-05.png"), ("screenshots of dashboards with blue and purple backgrounds", "Screenshots/capture-02.png"),
])
def test_text_to_image_without_any_text_in_the_picture(sample, q, best):
    r = sample.search.search(q, record=False)["results"]
    assert r[0]["rel_path"].replace("\\", "/") == best
    assert any(w["kind"] in ("picture", "colour") for w in r[0]["why"])


def test_evaluation_concepts_without_shared_words(sample):
    r = sample.search.search("my notes about machine learning model evaluation", record=False)["results"]
    hit = next(x for x in r[:4] if x["name"] == "Week 7 notes.md")
    assert any(w["kind"] == "meaning" and 0 < w["value"] < 1 for w in hit["why"])
    assert "evaluation" not in " ".join(p["text"].lower() for p in hit["passages"])


def test_nonsense_returns_nothing(sample):
    for q in ("submarine hull welding procedure", "divorce settlement lawyer letter", "dinosaur fossils"):
        assert sample.search.search(q, record=False)["total"] == 0


def test_evidence_is_real(sample):
    r = sample.search.search("budget 48,000 rupees handsets", record=False)["results"][0]
    p = r["passages"][0]
    assert p["page"] and p["highlights"]
    stored = sample.db.scalar("SELECT text FROM chunks WHERE id=?", (p["chunk_id"],))
    assert p["text"] in stored
    assert not any("%" in str(w.get("measure", "")) for w in r["why"])


def test_exact_phrase(sample):
    r = sample.search.search('"stone chariot"', record=False)["results"]
    assert [x["name"] for x in r] == ["Hampi trip.docx"]
    assert sample.search.search('"chariot stone"', record=False)["total"] == 0


def test_filters(sample):
    s = sample.search.search
    assert {x["ext"] for x in s("proposal", Filters(extensions=[".pdf"]), record=False)["results"]} == {".pdf"}
    big = s("", Filters(categories=["image"], width_min=1200), record=False)["results"]
    assert big and all(x["image"]["width"] >= 1200 for x in big)
    t = sample.db.scalar("SELECT fs_modified FROM files WHERE name='Hampi trip.docx'")
    assert "Hampi trip.docx" in [x["name"] for x in s("ruins", Filters(modified_from=t - 1, modified_to=t + 1), record=False)["results"]]
    assert s("ruins", Filters(modified_to=t - 1, categories=["document"]), record=False)["results"][:1] == [] or "Hampi trip.docx" not in [x["name"] for x in s("ruins", Filters(modified_to=t - 1), record=False)["results"]]
    assert {x["category"] for x in s("proposal", mode="images", record=False)["results"]} <= {"image"}


def test_sorting(sample):
    r = sample.search.search("leaf disease", sort="modified", record=False)["results"]
    assert [x["modified"] for x in r] == sorted((x["modified"] for x in r), reverse=True)
    r = sample.search.search("leaf disease", sort="name", record=False)["results"]
    assert [x["name"].lower() for x in r] == sorted(x["name"].lower() for x in r)


def test_understood_filters_can_be_removed(sample):
    a = sample.search.search("spreadsheets about leaf photographs", record=False)
    assert a["understood"]["chips"][0]["label"] == "Spreadsheets" and {x["category"] for x in a["results"]} <= {"spreadsheet"}
    b = sample.search.search("spreadsheets about leaf photographs", ignore=("type",), record=False)
    assert b["understood"]["chips"] == [] and {x["category"] for x in b["results"]} != {"spreadsheet"}


def test_image_to_image(sample):
    m = sample.settings.image_model
    cid = sample.db.scalar("SELECT content_id FROM files WHERE name='IMG_2164.jpg'")
    _, _, v = sample.vectors.fetch("image", m, [cid])
    r = sample.search.search("", image_vec=v[0], exclude_content=cid, record=False)["results"]
    assert r[0]["name"] == "red cup small.jpg" and r[0]["why"][0]["value"] > 0.9
    strict = sample.search.search("", image_vec=v[0], image_cut=0.9, exclude_content=cid, record=False)["results"]
    assert len(strict) == 1


def test_figure_inside_a_document(sample):
    r = sample.search.search("a flowchart with boxes and arrows", mode="all", record=False)["results"]
    pdf = [x for x in r if x["name"].startswith("Proposal")]
    assert pdf and pdf[0]["image"]["embedded"] and pdf[0]["image"]["embedded_page"]


def test_vectors_match_their_model(sample):
    s = sample.settings
    assert sample.vectors.fetch("text", s.text_model)[2].shape[1] == 384 and sample.vectors.fetch("image", s.image_model)[2].shape[1] == 512
    with pytest.raises(ValueError, match="dimensional"):
        sample.vectors.add("text", s.text_model, 1, [1], np.ones((1, 512), np.float32))


def test_modified_and_deleted_files_update_vectors(make_core, lib):
    (lib / "a.txt").write_text("A guide to keeping bees and harvesting honey from the hive.")
    (lib / "b.txt").write_text("Instructions for repairing a bicycle puncture and adjusting brakes.")
    c = make_core(models=True)
    c.add_folder(str(lib))
    settle(c)
    top = lambda q: [r["name"] for r in c.search.search(q, record=False)["results"]]
    assert top("apiculture for beginners honey") == ["a.txt"]
    (lib / "a.txt").write_text("How to service a sailing boat engine before the regatta.")
    rescan(c)
    assert top("apiculture for beginners honey") == [] and top("marine motor maintenance")[0] == "a.txt"
    (lib / "a.txt").unlink()
    rescan(c)
    assert "a.txt" not in top("marine motor maintenance")
    assert c.vectors.count("text", c.settings.text_model) == 1


def test_everything_survives_a_restart(make_core, lib):
    (lib / "a.txt").write_text("Growing orchids on a shaded windowsill.")
    c = make_core(models=True)
    c.add_folder(str(lib))
    settle(c)
    cid = c.collections.create("Plants", file_ids=[fid(c, "a.txt")])
    c.stop()
    d = make_core(models=True)
    assert [r["name"] for r in d.search.search("indoor flowers care", record=False)["results"]] == ["a.txt"]
    assert d.collections.detail(cid)["files"][0]["name"] == "a.txt"


def test_models_installed_later_are_backfilled(make_core, lib):
    (lib / "a.txt").write_text("Growing orchids on a shaded windowsill.")
    import shutil

    from conftest import MODELS, SAMPLE

    shutil.copy(SAMPLE / "Photos/IMG_2150.jpg", lib / "p.jpg")
    c = make_core(models=False)
    c.add_folder(str(lib))
    settle(c)
    r = c.search.search("indoor flowers care", record=False)
    assert r["total"] == 0 and "model is not installed" in r["notes"][0]
    assert [x["name"] for x in c.search.search("orchids", record=False)["results"]] == ["a.txt"]
    before = c.db.scalar("SELECT extracted_at FROM contents WHERE category='document'")
    for m in ("all-minilm-l6-v2", "clip-vit-b32"):
        shutil.copytree(MODELS / m, c.env.models_path / m)
        c._model_changed(m)
    import time

    time.sleep(0.3)
    settle(c)
    assert [x["name"] for x in c.search.search("indoor flowers care", record=False)["results"]] == ["a.txt"]
    assert c.search.search("a lighthouse", record=False)["results"][0]["name"] == "p.jpg"
    assert c.db.scalar("SELECT extracted_at FROM contents WHERE category='document'") == before  # not read again


def test_lost_vectors_are_rebuilt(make_core, lib):
    import shutil

    (lib / "a.txt").write_text("Growing orchids on a shaded windowsill.")
    c = make_core(models=True)
    c.add_folder(str(lib))
    settle(c)
    c.stop()
    shutil.rmtree(c.env.vectors_path)
    d = make_core(models=True)
    settle(d)
    assert d.search.search("indoor flowers care", record=False)["total"] == 1


def test_reference_number_finds_its_file_first(sample):
    top = names(sample.search.search("NI-2025-0388", record=False))
    assert top[0] == "Scans/scan0012.pdf"
    top = names(sample.search.search("internship certificate NI-2025-0388", record=False))
    assert top[0] == "Scans/scan0012.pdf"


def test_model_installed_during_a_pass_is_not_missed(make_core, lib):
    """The request must survive a pass that is already under way."""
    (lib / "a.txt").write_text("Growing orchids on a shaded windowsill.")
    c = make_core(models=False)
    c.add_folder(str(lib))
    settle(c)
    seen = []
    real = c.indexer._backfill

    def backfill():
        seen.append(1)
        if len(seen) == 1:
            c.indexer.models_changed()  # arrives while this pass is working
        return real()

    c.indexer._backfill = backfill
    c.indexer.models_changed()
    settle(c)
    assert len(seen) >= 2


@pytest.mark.parametrize("q", ["notes", "document", "my files"])
def test_a_filler_word_alone_is_still_searched_for(q):
    from mindsearch.query import parse

    assert parse(q, "UTC").text == q
