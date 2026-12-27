"""The HTTP layer: security rules, previews, settings, whole-feature flows."""

import io
import json
import os
import shutil
import time

import pytest
from conftest import HAVE_MODELS, MODELS, SAMPLE, needs_models, settle
from fastapi.testclient import TestClient
from PIL import Image

from mindsearch.api import create_app
from mindsearch.config import Env

H = {"X-MindSearch": "1"}


@pytest.fixture
def api(tmp_path, lib):
    app = create_app(Env(data_dir=tmp_path / "data", models_dir=tmp_path / "models", mode="docker", library_roots=str(tmp_path), static_dir=tmp_path / "web"))
    with TestClient(app, headers=H) as c:
        c.core = app.state.core
        yield c


@pytest.fixture(scope="module")
def web(tmp_path_factory):
    """The sample library behind the real API."""
    if not HAVE_MODELS:
        pytest.skip("local models are not downloaded")
    base = tmp_path_factory.mktemp("web")
    shutil.copytree(SAMPLE, base / "library")
    app = create_app(Env(data_dir=base / "data", models_dir=MODELS, mode="docker", library_roots=str(base / "library")))
    with TestClient(app, headers=H) as c:
        c.core = app.state.core
        assert c.post("/api/folders", json={"path": str(base / "library")}).status_code == 200
        settle(c.core, 300)
        yield c


def by_name(c, name):
    return c.core.db.scalar("SELECT id FROM files WHERE name=? ORDER BY id LIMIT 1", (name,))


# -- security ---------------------------------------------------------------------

def test_foreign_host_is_refused(api):
    assert api.get("/api/health", headers={"host": "evil.example"}).status_code == 421
    assert api.get("/api/health", headers={"host": "localhost:8083"}).status_code == 200


def test_configured_tunnel_host_is_allowed(tmp_path):
    app = create_app(Env(data_dir=tmp_path / "data", models_dir=tmp_path / "models", mode="docker",
                         library_roots=str(tmp_path), static_dir=tmp_path / "web",
                         allowed_hosts="localhost,127.0.0.1,[::1],testserver,search.example.com"))
    with TestClient(app, headers=H) as c:
        assert c.get("/api/health", headers={"host": "search.example.com"}).status_code == 200


def test_cross_site_requests_are_refused(api):
    assert api.get("/api/folders", headers={"origin": "https://evil.example"}).status_code == 403
    r = api.post("/api/privacy/clear", json={"what": "index"}, headers={"X-MindSearch": ""})
    assert r.status_code == 403
    assert "access-control-allow-origin" not in api.get("/api/health").headers


def test_safe_headers(api):
    h = api.get("/api/health").headers
    assert h["x-content-type-options"] == "nosniff" and "script-src 'self'" in h["content-security-policy"] and h["x-frame-options"] == "DENY" and h["cache-control"] == "no-store"


def test_no_endpoint_reads_a_path(api, tmp_path):
    (tmp_path / "secret.txt").write_text("secret")
    for u in ("/api/files/..%2F..%2Fsecret.txt/download", f"/api/files/{tmp_path}/secret.txt/download", "/..%2fsecret.txt", "/assets/../../secret.txt"):
        r = api.get(u)
        assert "secret" != r.text and r.status_code in (404, 422)
    assert api.get("/api/images/reference/..%2f..%2fsecret").status_code in (404, 410)


def test_folder_browser_is_confined(api, tmp_path):
    assert api.get("/api/folders/browse", params={"path": "/etc"}).status_code == 403
    assert api.get("/api/folders/browse", params={"path": str(tmp_path / "library/../../..")}).status_code == 403
    assert {f["name"] for f in api.get("/api/folders/browse", params={"path": str(tmp_path)}).json()["folders"]} >= {"library"}


def test_docker_never_pretends_to_open_files(api, lib):
    (lib / "a.txt").write_text("hello there")
    api.post("/api/folders", json={"path": str(lib)})
    settle(api.core)
    i = by_name(api, "a.txt")
    assert api.get("/api/app").json()["can_open"] is False
    assert api.post(f"/api/files/{i}/open").status_code == 409


def test_native_open_never_runs_code(monkeypatch, tmp_path):
    from mindsearch import osopen

    ran = []
    monkeypatch.setattr(osopen, "_spawn", ran.append)
    monkeypatch.setattr(osopen.sys, "platform", "win32")
    monkeypatch.setattr(os, "startfile", lambda p: ran.append(["startfile", p]), raising=False)
    osopen.open_file(tmp_path / "evil.js")
    assert "notepad" in ran[0][0]
    osopen.open_file(tmp_path / "report.pdf")
    assert ran[1][0] == "startfile"
    with pytest.raises(PermissionError):
        osopen.open_file(tmp_path / "setup.exe")


def test_bad_input_is_explained(api):
    assert api.patch("/api/settings", json={"workers": 99}).status_code == 422
    assert "Unknown setting" in api.patch("/api/settings", json={"nope": 1}).json()["detail"]
    assert api.patch("/api/settings", json={"ollama_url": "https://api.openai.com"}).status_code == 400
    assert api.patch("/api/settings", json={"timezone": "Mars/Base"}).status_code == 422
    assert api.get("/api/files/999").status_code == 404
    assert api.post("/api/models/download", json={"ids": ["clip-vit-b32"]}).status_code == 400  # no consent
    assert api.get("/api/nothing").status_code == 404


def test_settings_persist(api):
    assert api.patch("/api/settings", json={"theme": "dark", "workers": 3, "excluded_extensions": ["LOG", ".tmp"]}).json()["excluded_extensions"] == [".log", ".tmp"]
    assert api.core.db.settings().theme == "dark" and api.core.db.settings().workers == 3


def test_model_checksum_is_enforced(tmp_path, monkeypatch):
    import httpx

    from mindsearch.models import REGISTRY, Download, ModelManager

    spec = REGISTRY["ms-marco-minilm-l6"]
    bad = httpx.MockTransport(lambda r: httpx.Response(200, content=b"x" * spec.files[0].size))
    real = httpx.Client
    monkeypatch.setattr(httpx, "Client", lambda **k: real(transport=bad))
    m = ModelManager(tmp_path)
    with pytest.raises(ValueError, match="checksum"):
        m.download(spec, Download(spec.id, spec.size))
    assert not m.installed(spec.id) and not list(tmp_path.rglob("*.onnx*"))


# -- previews ----------------------------------------------------------------------

@needs_models
@pytest.mark.parametrize("name, kind", [
    ("Proposal.pdf", "pdf"), ("Weekly log.docx", "blocks"), ("Review presentation.pptx", "slides"), ("Household budget.xlsx", "sheets"), ("Lab equipment.xls", "sheets"), ("Rainfall.csv", "sheets"), ("server.go", "code"), ("Week 7 notes.md", "markdown"),
    ("Password rules.txt", "text"), ("Club minutes 2019.doc", "blocks"), ("Old coursework.zip", "archive"), ("IMG_2101.jpg", "image"), ("Incident review.html", "blocks"),
])
def test_previews(web, name, kind):
    r = web.get(f"/api/files/{by_name(web, name)}/preview")
    assert r.status_code == 200 and r.json()["kind"] == kind


@needs_models
def test_pdf_highlights_point_at_the_passage(web):
    i = by_name(web, "Wind farm siting.pdf")
    p = web.post("/api/search", json={"query": "distance from homes noise turbines"}).json()["results"][0]["passages"][0]
    m = web.get(f"/api/files/{i}/pages/{p['page']}/matches", params={"chunk_id": p["chunk_id"], "q": "noise homes"}).json()
    assert m["passage"] and m["words"] and all(0 <= v <= 1 for b in m["passage"] + m["words"] for v in b)
    img = web.get(f"/api/files/{i}/pages/{p['page']}", params={"width": 400})
    assert Image.open(io.BytesIO(img.content)).width == 400
    assert web.get(f"/api/files/{i}/pages/99").status_code == 404


@needs_models
def test_html_is_never_served_as_html(web):
    i = by_name(web, "Incident review.html")
    assert "neverRun" not in web.get(f"/api/files/{i}/preview").text
    r = web.get(f"/api/files/{i}/download")
    assert r.headers["content-disposition"].startswith("attachment") and r.headers["x-content-type-options"] == "nosniff"


@needs_models
def test_thumbnails_and_images(web):
    for n in ("IMG_2101.jpg", "Proposal.pdf"):
        r = web.get(f"/api/files/{by_name(web, n)}/thumbnail")
        assert r.headers["content-type"] == "image/webp" and max(Image.open(io.BytesIO(r.content)).size) <= 640
    assert web.get(f"/api/files/{by_name(web, 'server.go')}/thumbnail").status_code == 404
    web.post("/api/privacy/clear", json={"what": "thumbnails"})
    assert web.get(f"/api/files/{by_name(web, 'IMG_2101.jpg')}/thumbnail").status_code == 200  # made again on demand


@needs_models
def test_file_moved_after_indexing(web):
    i = by_name(web, "Balcony garden.md")
    p = web.core.db.scalar("SELECT path FROM files WHERE id=?", (i,))
    os.rename(p, p + ".away")
    try:
        assert web.get(f"/api/files/{i}/preview").status_code == 410
    finally:
        os.rename(p + ".away", p)


# -- multimodal ----------------------------------------------------------------------

def upload(web, path):
    return web.post("/api/images/reference", files={"file": (os.path.basename(path), open(path, "rb"), "image/png")})


@needs_models
def test_reference_image_search(web):
    r = upload(web, SAMPLE / "Archive/red cup small.jpg").json()
    assert r["visual_type"] == "photo" and "vector" not in r
    s = web.post("/api/search", json={"reference_id": r["id"], "mode": "images", "similarity": 0.9}).json()
    assert {x["name"] for x in s["results"]} == {"IMG_2164.jpg", "red cup small.jpg"}
    assert web.get(f"/api/images/reference/{r['id']}").headers["content-type"] == "image/webp"
    web.delete(f"/api/images/reference/{r['id']}")
    assert web.post("/api/search", json={"reference_id": r["id"]}).status_code == 410


@needs_models
def test_text_and_picture_together(web):
    r = upload(web, SAMPLE / "Photos/IMG_2136.jpg").json()  # a bridge
    s = web.post("/api/search", json={"reference_id": r["id"], "query": "in the evening", "mode": "images"}).json()
    assert s["results"] and all(any(w["kind"] == "example" for w in x["why"]) for x in s["results"])


@needs_models
@pytest.mark.parametrize("shot, doc", [("Final Year Project/Architecture.png", "Proposal.pdf"), ("Screenshots/capture-04.png", "Weekly log.docx")])
def test_image_to_document(web, shot, doc):
    r = upload(web, SAMPLE / shot).json()
    s = web.post("/api/search/image-to-documents", json={"reference_id": r["id"]}).json()
    got = [x["name"] for x in s["results"]] + [os.path.basename(c["path"]) for x in s["results"] for c in x["copies"]]
    assert doc in got[:8] and not any(x["category"] == "image" for x in s["results"])


@needs_models
def test_document_to_document(web):
    rel = web.get(f"/api/files/{by_name(web, 'Progress report.docx')}/related").json()
    assert rel[0]["file"]["name"] in ("Review presentation.pptx", "Proposal.pdf", "Proposal copy.pdf") and rel[0]["shared"]


@needs_models
def test_bad_uploads(web, tmp_path):
    for body in (b"", b"not an image", b"<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>", b"\x89PNG\r\n\x1a\nbroken"):
        assert web.post("/api/images/reference", files={"file": ("x.png", body, "image/png")}).status_code == 422
    big = io.BytesIO()
    Image.new("1", (15000, 9000)).save(big, "PNG")
    assert "megapixel" in web.post("/api/images/reference", files={"file": ("big.png", big.getvalue(), "image/png")}).json()["detail"]


@needs_models
def test_uploads_expire(web):
    r = upload(web, SAMPLE / "Photos/IMG_2136.jpg").json()
    old = time.time() - 90 * 60
    for p in web.core.env.uploads_path.iterdir():
        os.utime(p, (old, old))
    assert web.core.cleanup_uploads() >= 2
    assert web.get(f"/api/images/reference/{r['id']}").status_code == 410


def test_picture_search_without_the_model(api, lib):
    r = api.post("/api/images/reference", files={"file": ("x.jpg", open(SAMPLE / "Photos/IMG_2136.jpg", "rb"))})
    assert r.status_code == 409 and "Install it in Settings" in r.json()["detail"]
    s = api.post("/api/search", json={"query": "photos of dogs"}).json()
    assert any("needs the image model" in n for n in s["notes"])


# -- flows across features --------------------------------------------------------------

@needs_models
def test_features_share_the_same_files(web):
    f = by_name(web, "Proposal.pdf")
    info = web.get(f"/api/files/{f}").json()
    node = web.get(f"/api/graph/node/{info['node_id']}").json()
    assert node["file_id"] == f  # search -> graph
    topic = next(l for l in node["links"] if l["node"]["type"] == "topic")["node"]
    files = {l["source_file_id"] for l in web.get(f"/api/graph/node/{topic['id']}").json()["links"]}
    r = web.post("/api/search", json={"query": "", "filters": {"file_ids": list(files)}}).json()
    assert f in {x["file_id"] for x in r["results"]}  # graph -> search
    img = by_name(web, "Architecture.png")
    c = web.post("/api/collections", json={"name": "Thesis", "file_ids": [f, img]}).json()["id"]
    d = web.get(f"/api/collections/{c}").json()
    assert d["insights"]["images"] == 1 and d["insights"]["documents"] == 1
    conv = web.post("/api/conversations", json={"scope": {"collection_id": c}}).json()
    with web.stream("POST", f"/api/conversations/{conv['id']}/ask", json={"question": "What is the total budget?"}) as s:
        ev = [json.loads(l[6:]) for l in s.iter_lines() if l.startswith("data: ")]
    m = ev[-1]["message"]
    assert "48,000" in m["text"] and {x["file_id"] for x in m["sources"]} <= {f, img}
    p = m["sources"][0]
    assert web.get(f"/api/files/{p['file_id']}/passage/{p['chunk_id']}").json()["text"] == p["passage"]
    today = web.get("/api/timeline/bounds").json()["today"]
    t = web.post("/api/timeline", json={"start": today, "end": today, "collection_id": c}).json()
    assert {e["file_id"] for g in t["groups"] for e in g["events"]} == {f, img}
    web.delete(f"/api/collections/{c}")


def test_removing_a_folder_cleans_every_feature(api, lib):
    (lib / "notes.txt").write_text("We deploy with Docker and Redis. The hive of honey bees is thriving.")
    f = api.post("/api/folders", json={"path": str(lib)}).json()["id"]
    settle(api.core)
    i = by_name(api, "notes.txt")
    c = api.post("/api/collections", json={"name": "X", "file_ids": [i]}).json()["id"]
    api.put(f"/api/files/{i}/favourite")
    assert api.get("/api/graph/stats").json()["nodes"]["technology"] == 2
    assert api.delete(f"/api/folders/{f}").status_code == 200
    assert api.get("/api/graph/stats").json() == {"nodes": {}, "edges": {}}
    assert api.get(f"/api/collections/{c}").json()["files"] == [] and api.get("/api/favourites").json() == []
    assert api.post("/api/search", json={"query": "honey bees"}).json()["total"] == 0
    assert (lib / "notes.txt").exists()


def test_history_and_privacy(api, lib):
    (lib / "a.txt").write_text("walnut")
    api.post("/api/folders", json={"path": str(lib)})
    settle(api.core)
    api.post("/api/search", json={"query": "walnut"})
    assert api.get("/api/search/history").json()[0]["query"] == "walnut"
    api.post("/api/privacy/clear", json={"what": "history"})
    assert api.get("/api/search/history").json() == []
    api.patch("/api/settings", json={"save_search_history": False})
    api.post("/api/search", json={"query": "walnut"})
    assert api.get("/api/search/history").json() == []
    api.post("/api/privacy/clear", json={"what": "index"})
    assert api.get("/api/stats").json()["files"] == 0 and (lib / "a.txt").exists()


def test_saved_searches_tags_and_hiding(api, lib):
    (lib / "a.txt").write_text("walnut")
    api.post("/api/folders", json={"path": str(lib)})
    settle(api.core)
    i = by_name(api, "a.txt")
    api.post("/api/search/saved", json={"name": "Trees", "query": "walnut", "filters": {"categories": ["document"]}})
    assert api.get("/api/search/saved").json()[0]["filters"] == {"categories": ["document"]}
    assert api.put(f"/api/files/{i}/tags", json={"tags": ["Wood", "wood", " oak "]}).json()["tags"] == ["oak", "wood"]
    assert api.post("/api/search", json={"query": "", "filters": {"tag": "oak"}}).json()["total"] == 1
    api.put(f"/api/files/{i}/hidden")
    assert api.post("/api/search", json={"query": "walnut"}).json()["total"] == 0
    api.delete(f"/api/files/{i}/hidden")
    assert api.post("/api/search", json={"query": "walnut"}).json()["total"] == 1


def test_indexing_controls(api, lib):
    api.post("/api/index/pause")
    (lib / "a.txt").write_text("walnut")
    f = api.post("/api/folders", json={"path": str(lib)}).json()["id"]
    assert api.get("/api/index").json()["state"] == "paused"
    api.post("/api/index/resume")
    settle(api.core)
    api.post(f"/api/folders/{f}/rebuild")
    settle(api.core)
    assert api.get("/api/index/files", params={"status": "indexed"}).json()["total"] == 1 and api.get("/api/index/jobs").json()[0]["status"] == "completed"
    assert api.patch(f"/api/folders/{f}", json={"paused": True, "label": "Mine"}).json()["paused"] is True


def test_web_app_is_served(tmp_path):
    w = tmp_path / "web"
    (w / "assets").mkdir(parents=True)
    (w / "index.html").write_text("<title>MindSearch</title>")
    (w / "assets/a.js").write_text("1")
    app = create_app(Env(data_dir=tmp_path / "d", static_dir=w), start=False)
    with TestClient(app) as c:
        assert "MindSearch" in c.get("/collections/4").text and "immutable" in c.get("/assets/a.js").headers["cache-control"]
