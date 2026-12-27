"""Every supported format is read for real, using files on disk."""

import struct
import zipfile

import pytest
from conftest import SAMPLE
from PIL import Image

from mindsearch.extract import ExtractError, Options, Unsupported, extract_file
from mindsearch.extract.archive import safe_label
from mindsearch.extract.images import phash, ocr_available
from mindsearch.textutil import chunk_blocks

O = Options()


def text(ex) -> str:
    return "\n".join(b.text for b in ex.blocks)


@pytest.mark.parametrize("rel, expected", [
    ("Final Year Project/Proposal.pdf", "MobileNetV2 with TensorFlow"), ("Internship/Weekly log.docx", "constant false alarm rate"), ("Final Year Project/Review presentation.pptx", "Blight spreads through a plot"),
    ("Personal/Household budget.xlsx", "Groceries | 6400"), ("Research/Rainfall.csv", "Mandya | July | 55"), ("Personal/Rental agreement.rtf", "two months of written notice"), ("Security notes/Incident review.html", "remote desktop port"),
    ("Study/Week 7 notes.md", "harmonic mean"), ("Study/Operating systems summary.txt", "page fault"), ("Personal/Reading list.json", "Malgudi Days"), ("Code/settings.yaml", "pool_size"), ("Archive/feeds.xml", "Campus notices"),
    ("Archive/Club minutes 2019.doc", "The bus leaves at 8:30"), ("Archive/Biology revision.ppt", "thylakoid"), ("Archive/Lab equipment.xls", "Oscilloscope | C1 | 3"), ("Code/server.go", "StatusTooManyRequests"), ("Code/library_schema.sql", "CREATE VIEW overdue"),
])
def test_reads_format(rel, expected):
    assert expected in text(extract_file(SAMPLE / rel, O))


def test_pdf_page_numbers_are_exact():
    ex = extract_file(SAMPLE / "Final Year Project/Proposal.pdf", O)
    pages = {b.page for b in ex.blocks if "48,000 rupees" in b.text}
    assert len(pages) == 1 and pages <= set(range(1, ex.page_count + 1))
    import pymupdf

    with pymupdf.open(SAMPLE / "Final Year Project/Proposal.pdf") as d:
        assert "48,000" in d[pages.pop() - 1].get_text()


def test_embedded_figure_is_found_with_its_page():
    ex = extract_file(SAMPLE / "Final Year Project/Proposal.pdf", O)
    assert [i.source for i in ex.images] == ["embedded"] and ex.images[0].page


@pytest.mark.skipif(not ocr_available(), reason="Tesseract is not installed")
@pytest.mark.parametrize("rel, expected", [("Scans/scan0007.png", "2,450.00"), ("Scans/scan0012.pdf", "NI-2025-0388"), ("Screenshots/capture-03.png", "HeatmapLayer"), ("Screenshots/capture-05.png", "not enough space")])
def test_ocr(rel, expected):
    ex = extract_file(SAMPLE / rel, O)
    assert expected in text(ex) and ex.ocr[0].confidence > 60
    assert all(b.kind == "ocr" for b in ex.blocks)


@pytest.mark.skipif(not ocr_available(), reason="Tesseract is not installed")
def test_photograph_produces_no_fake_text():
    assert extract_file(SAMPLE / "Photos/IMG_2346.jpg", O).blocks == []


def test_ocr_off_is_reported():
    ex = extract_file(SAMPLE / "Scans/scan0012.pdf", Options(ocr=False))
    assert not ex.blocks and "not read" in ex.notes[0]


@pytest.mark.parametrize("rel, message", [("Damaged/broken report.pdf", "damaged"), ("Damaged/half a document.docx", "damaged"), ("Damaged/not really a picture.png", "do not match"), ("Damaged/empty.txt", "empty")])
def test_damaged_files_explain_themselves(rel, message):
    with pytest.raises(ExtractError, match=message):
        extract_file(SAMPLE / rel, O)


def test_unsupported_type():
    with pytest.raises(Unsupported, match=".bin is not a supported type"):
        extract_file(SAMPLE / "Damaged/firmware.bin", O)


def test_code_blocks_follow_definitions():
    ex = extract_file(SAMPLE / "Code/search_utils.py", O)
    assert [b.heading for b in ex.blocks] == ["locate_sorted", "first_not_less"]
    lines = (SAMPLE / "Code/search_utils.py").read_text().split("\n")
    assert lines[ex.blocks[1].line - 1].startswith("def first_not_less")


def test_html_scripts_are_dropped(tmp_path):
    p = tmp_path / "a.html"
    p.write_text("<html><script>stealCookies()</script><style>x{}</style><p>visible</p></html>")
    assert text(extract_file(p, O)) == "visible"


def test_near_duplicate_hash():
    a = Image.open(SAMPLE / "Photos/IMG_2164.jpg")
    b = Image.open(SAMPLE / "Archive/red cup small.jpg")
    c = Image.open(SAMPLE / "Photos/IMG_2346.jpg")
    dist = lambda x, y: bin(int(phash(x), 16) ^ int(phash(y), 16)).count("1")
    assert dist(a, b) <= 6 < 16 <= dist(a, c)


def test_oversized_image_is_refused_before_decoding(tmp_path):
    p = tmp_path / "big.png"
    Image.new("1", (12000, 12000)).save(p)
    with pytest.raises(ExtractError, match="megapixel"):
        extract_file(p, Options(max_megapixels=50))


# -- archives ----------------------------------------------------------------

def test_archive_members_are_labelled():
    ex = extract_file(SAMPLE / "Archive/Old coursework.zip", O)
    assert {b.member for b in ex.blocks if b.member} == {"essays/Silk road.txt", "lab/Pendulum.txt"}
    assert any("unsupported type" in n for n in ex.notes)


@pytest.mark.parametrize("name", ["../../etc/passwd.txt", "/etc/passwd.txt", "C:\\Windows\\x.txt", "a/../../b.txt"])
def test_unsafe_archive_names(name):
    assert safe_label(name) is None


def test_archive_cannot_write_outside(tmp_path):
    z = tmp_path / "evil.zip"
    with zipfile.ZipFile(z, "w") as f:
        f.writestr("../../escaped.txt", "should never be written")
        f.writestr("good.txt", "harmless words here")
    ex = extract_file(z, O)
    assert "harmless" in text(ex) and "never be written" not in text(ex)
    assert not list(tmp_path.parent.rglob("escaped.txt"))


def test_zip_bomb(tmp_path):
    z = tmp_path / "bomb.zip"
    with zipfile.ZipFile(z, "w", zipfile.ZIP_DEFLATED) as f:
        f.writestr("zeros.txt", b"0" * (30 << 20))
        f.writestr("note.txt", "still readable")
    ex = extract_file(z, O)
    assert any("suspicious" in n for n in ex.notes) and "still readable" in text(ex)


def test_lying_size_header(tmp_path):
    """The declared size says 10 bytes; the reader must count for itself."""
    z = tmp_path / "liar.zip"
    with zipfile.ZipFile(z, "w", zipfile.ZIP_DEFLATED) as f:
        f.writestr("a.txt", b"A" * 3_000_000)
    raw = bytearray(z.read_bytes())
    at = raw.rfind(b"PK\x01\x02")
    struct.pack_into("<I", raw, at + 24, 10)
    z.write_bytes(raw)
    ex = extract_file(z, Options(archive_max_bytes=1_000_000))
    assert len(text(ex)) < 1_100_000


def test_nested_archive_depth(tmp_path):
    inner = tmp_path / "l0.zip"
    with zipfile.ZipFile(inner, "w") as f:
        f.writestr("deep.txt", "bottom of the pile")
    for i in range(1, 5):
        outer = tmp_path / f"l{i}.zip"
        with zipfile.ZipFile(outer, "w") as f:
            f.write(inner, inner.name)
        inner = outer
    ex = extract_file(inner, O)
    assert "bottom of the pile" not in text(ex) and any("nested" in n for n in ex.notes)


# -- chunking ------------------------------------------------------------------

def test_chunks_never_cross_pages():
    ex = extract_file(SAMPLE / "Final Year Project/Proposal.pdf", O)
    chunks = chunk_blocks(ex.blocks)
    by_page = {p: "\n".join(b.text for b in ex.blocks if b.page == p) for p in {b.page for b in ex.blocks}}
    assert all(c.text in by_page[c.page] for c in chunks)


def test_long_text_is_split_with_overlap(tmp_path):
    p = tmp_path / "long.txt"
    p.write_text(" ".join(f"Sentence number {i} says something about topic {i}." for i in range(300)))
    cs = chunk_blocks(extract_file(p, O).blocks)
    assert len(cs) > 5 and max(len(c.text.split()) for c in cs) <= 240
    assert cs[0].text.split(". ")[-1].rstrip(".") in cs[1].text


@pytest.mark.parametrize("payload, expected", [
    (b"", "empty"),
    (b"%PDF-1.7\n...", "PDF document"),
    (b"{\\rtf1\\ansi hello}", "RTF document"),
    (b"<!doctype html><html></html>", "HTML/MHTML web document"),
    (b"not a presentation at all", "plain text"),
])
def test_ppt_signature_diagnostics(tmp_path, payload, expected):
    p = tmp_path / "misnamed.ppt"
    p.write_bytes(payload)
    with pytest.raises(ExtractError, match=expected):
        extract_file(p, O)


def test_ppt_zip_with_word_package_explains_format(tmp_path):
    p = tmp_path / "doc_as_ppt.ppt"
    with zipfile.ZipFile(p, "w") as z:
        z.writestr("word/document.xml", "<w:document/>")
    with pytest.raises(ExtractError, match="Word document"):
        extract_file(p, O)


def test_archive_entry_stats_recorded(tmp_path):
    z = tmp_path / "mixed.zip"
    with zipfile.ZipFile(z, "w") as f:
        f.writestr("../escape.txt", "blocked")
        f.writestr("bad.pdf", b"not a pdf")
        f.writestr("good.txt", "valid searchable archive content")
    ex = extract_file(z, O)
    stats = ex.meta["entry_stats"]
    assert stats["processed"] == 1
    assert stats["failed"] == 1
    assert any("bad.pdf" in e["entry"] for e in stats["failed_entries"])
    assert any("escape.txt" in e["entry"] for e in stats["failed_entries"])
    assert "valid searchable archive content" in text(ex)


def test_spreadsheet_stops_after_long_empty_run(tmp_path):
    from mindsearch.extract.office import _rows_to_blocks
    from mindsearch.extract.base import Extracted

    def endless_empty():
        yield ("Header", "Value")
        yield ("Row1", "42")
        for _ in range(100_000):
            yield (None, None)

    out = Extracted("spreadsheet")
    _rows_to_blocks(out, "Sheet1", endless_empty())
    assert len(out.blocks) == 1 and "Row1 | 42" in out.blocks[0].text
