"""Workspace features: paths, comparison, focus, the constellation, the feed,
visual history and the activity list. Every relationship they show must exist."""

import json

import pytest
from conftest import needs_models
from test_api import H, api, by_name, web  # noqa: F401  (fixtures)


def node(c, name):
    return c.core.db.scalar("SELECT id FROM graph_nodes WHERE name=?", (name,))


@needs_models
def test_every_step_of_a_path_is_a_stored_relationship(web):
    a, b = node(web, "TensorFlow"), node(web, "NumPy")
    r = web.get(f"/api/graph/path?a={a}&b={b}").json()
    assert r["paths"] and r["paths"][0]["nodes"][0] == a and r["paths"][0]["nodes"][-1] == b
    for p in r["paths"]:
        assert len(p["steps"]) == len(p["nodes"]) - 1
        for (x, y), s in zip(zip(p["nodes"], p["nodes"][1:]), p["steps"]):
            e = web.core.db.one("SELECT * FROM graph_edges WHERE id=?", (s["edge_id"],))
            assert {e["src"], e["dst"]} == {x, y} and e["evidence"] == s["evidence"]
    assert len({tuple(p["nodes"]) for p in r["paths"]}) == len(r["paths"])
    # The first path is the shortest in steps among those offered.
    assert len(r["paths"][0]["steps"]) == min(len(p["steps"]) for p in r["paths"])


@needs_models
def test_a_path_that_does_not_exist_is_not_invented(web):
    db = web.core.db
    lone = db.run("INSERT INTO graph_nodes(type,key,name,meta,created_at,updated_at) VALUES ('topic','zz-lone','Zz lone','{}',0,0)")
    try:
        r = web.get(f"/api/graph/path?a={lone}&b={node(web, 'NumPy')}").json()
        assert r["paths"] == [] and "connects" in r["reason"]
        assert web.get(f"/api/graph/path?a={lone}&b=99999999").status_code == 404
    finally:
        db.run("DELETE FROM graph_nodes WHERE id=?", (lone,))


@needs_models
def test_comparison_matches_the_neighbourhoods(web):
    a, b = node(web, "TensorFlow"), node(web, "NumPy")
    near = lambda i: {r[0] for r in web.core.db.all("SELECT dst FROM graph_edges WHERE src=? UNION SELECT src FROM graph_edges WHERE dst=?", (i, i))}
    r = web.get(f"/api/graph/compare?ids={a},{b}").json()
    assert {x["id"] for x in r["shared"]} == near(a) & near(b)
    assert {x["id"] for x in r["unique"][str(a)]} == near(a) - near(b) - {b}
    assert web.get(f"/api/graph/compare?ids={a}").status_code == 422


@needs_models
def test_focus_narrows_search_graph_topics_timeline_and_ask(web):
    study = node(web, "Study")
    files = set(web.get(f"/api/discover/files?node_id={study}").json()["file_ids"])
    assert files and all("Study" in web.get(f"/api/files/{i}").json()["rel_path"] for i in files)
    r = web.post("/api/search", json={"query": "notes", "filters": {"within": {"node_id": study, "kind": "project", "name": "Study"}}}).json()
    assert r["total"] and {x["file_id"] for x in r["results"]} <= files
    # A filter chosen on top of the focus narrows it further instead of replacing it.
    c = web.post("/api/collections", json={"name": "Mixed", "file_ids": [next(iter(files)), by_name(web, "IMG_2136.jpg")]}).json()["id"]
    both = web.post("/api/search", json={"query": "", "record": False, "filters": {"collection_id": c, "within": {"node_id": study}}}).json()
    assert [x["file_id"] for x in both["results"]] == [next(iter(files))]
    g = web.get(f"/api/graph?node_id={study}&limit=200").json()
    assert {n["file_id"] for n in g["nodes"] if n["file_id"]} == files
    assert sum(e["files"] for e in web.get(f"/api/graph/entities?type=topic&node_id={study}").json()) <= sum(e["files"] for e in web.get("/api/graph/entities?type=topic").json())
    t = web.post("/api/timeline", json={"start": "2000-01-01", "end": "2099-12-31", "unit": "month", "node_id": study, "per_group": 1000}).json()
    assert {e["file_id"] for x in t["groups"] for e in x["events"]} <= files
    conv = web.post("/api/conversations", json={"scope": {"node_id": study}}).json()
    assert conv["scope"]["label"] == "Study"
    web.delete(f"/api/collections/{c}")


@needs_models
def test_constellation_places_real_files_and_is_stable(web):
    a = web.get("/api/discover/constellation").json()
    ids = {p["file_id"] for p in a["points"]}
    assert len(ids) == len(a["points"]) and len(ids) + a["left_out"] == a["total"]
    assert all(x in ids and y in ids and 0 < s <= 1.001 for x, y, s in a["links"])
    assert all(len(g["files"]) >= 3 and set(g["files"]) <= ids for g in a["groups"])
    web.core.discover._map = None
    assert web.get("/api/discover/constellation").json()["points"] == a["points"]  # the same library, the same sky


@needs_models
def test_feed_items_point_at_things_that_exist(web):
    feed = web.get("/api/discover/feed").json()
    assert {x["kind"] for x in feed} >= {"bridge", "alike", "reference", "topic"}
    db = web.core.db
    for x in feed:
        assert x["files"] and x["reason"]
        if x["kind"] in ("bridge", "alike"):
            s = db.scalar("SELECT score FROM graph_edges WHERE (src=? AND dst=?) OR (src=? AND dst=?)", (*x["nodes"], *reversed(x["nodes"])))
            assert s == pytest.approx(x["score"])
        if x["kind"] in ("topic", "thread"):
            assert x["total"] == db.scalar("SELECT COUNT(DISTINCT file_id) FROM graph_edges WHERE dst=?", (x["node_id"],))


@needs_models
def test_visual_history_remembers_what_a_search_found(web):
    r = web.post("/api/search", json={"query": "noise limits for wind turbines"}).json()
    h = web.get("/api/discover/history?limit=1").json()[0]
    assert h["query"] == "noise limits for wind turbines" and [f["file_id"] for f in h["files"]] == [x["file_id"] for x in r["results"][:8]]


def settled(api, lib):
    from conftest import settle

    (lib / "alpha.txt").write_text("alpha notes about bees and hives and honey in the garden")
    (lib / "beta.md").write_text("# Beta\nbeta notes about bees and hives and honey in the garden")
    (lib / "bad.pdf").write_bytes(b"%PDF-1.4 nothing")
    assert api.post("/api/folders", json={"path": str(lib)}).status_code == 200
    settle(api.core)


def test_activity_filters_and_collection_events(api, lib):
    settled(api, lib)
    ids = [by_name(api, "alpha.txt"), by_name(api, "beta.md")]
    c = api.post("/api/collections", json={"name": "Bees", "file_ids": ids[:1]}).json()["id"]
    api.post(f"/api/collections/{c}/files", json={"file_ids": ids})
    api.patch(f"/api/collections/{c}", json={"name": "Honey"})
    api.delete(f"/api/collections/{c}")
    a = api.get("/api/activity/feed").json()
    assert a["kinds"]["indexed"] == 2 and a["kinds"]["failed"] == 1 and a["kinds"]["collection"] == 4 and a["kinds"]["run"] >= 1
    assert a["total"] == sum(a["kinds"].values()) == sum(n for d in a["days"].values() for n in d.values())
    assert [x["detail"]["action"] for x in api.get("/api/activity/feed?kinds=collection").json()["items"]] == ["deleted", "renamed", "added", "created"]
    assert [x["name"] for x in api.get("/api/activity/feed?text=alpha").json()["items"]] == ["alpha.txt"]
    assert {x["kind"] for x in api.get("/api/activity/feed?categories=document").json()["items"]} == {"indexed", "failed"}
    assert api.get("/api/activity/feed?end=1000").json()["total"] == 0
    assert all((lib / n).exists() for n in ("alpha.txt", "beta.md"))
    api.patch("/api/settings", json={"record_activity": False})
    api.post("/api/collections", json={"name": "Quiet"})
    assert api.get("/api/activity/feed").json()["kinds"]["collection"] == 4  # recording is off


def test_excerpts_and_settings_reset(api, lib):
    settled(api, lib)
    i, bad = by_name(api, "beta.md"), by_name(api, "bad.pdf")
    x = api.get(f"/api/files/excerpts?ids={i},{bad},987654").json()
    assert "bees" in x[str(i)]["text"] and x[str(bad)] is None and x["987654"] is None
    api.patch("/api/settings", json={"theme": "light", "density": "comfortable", "graph_mode": "2d", "results_limit": 50, "timezone": "Asia/Kolkata"})
    s = api.post("/api/settings/reset").json()
    assert (s["theme"], s["density"], s["graph_mode"], s["results_limit"], s["timezone"]) == ("system", "compact", "3d", 200, "Asia/Kolkata")
    assert api.patch("/api/settings", json={"density": "huge"}).status_code == 422


def test_an_older_database_is_upgraded_without_losing_anything(tmp_path):
    """The database of the version before this one keeps its searches."""
    import sqlite3
    from importlib import resources

    from mindsearch.db import Database

    path = tmp_path / "old.db"
    con = sqlite3.connect(path)
    con.execute("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at REAL)")
    for f in sorted(resources.files("mindsearch.migrations").iterdir(), key=lambda e: e.name):
        if f.name[:3] in ("001", "002", "003"):
            con.executescript(f.read_text(encoding="utf-8"))
            con.execute("INSERT INTO schema_migrations VALUES (?,?,0)", (int(f.name[:3]), f.name))
    con.execute("INSERT INTO search_history(query,mode,filters,result_count,took_ms,at) VALUES ('old search','all','{}',3,1.0,5)")
    con.execute("INSERT INTO collections(name,description,tags,created_at,updated_at) VALUES ('Kept','',?,1,1)", (json.dumps([]),))
    con.commit()
    con.close()
    db = Database(path)
    db.migrate()
    r = db.one("SELECT * FROM search_history")
    assert r["query"] == "old search" and r["top_files"] == "[]" and db.scalar("SELECT name FROM collections") == "Kept"


@needs_models
def test_no_library_keeps_or_sends_usage_reports(tmp_path):
    """ONNX Runtime queues reports in a cache folder unless it is switched off."""
    import os
    import subprocess
    import sys

    from conftest import MODELS

    env = {k: v for k, v in os.environ.items() if "TELEMETRY" not in k} | {"HOME": str(tmp_path), "XDG_CACHE_HOME": str(tmp_path / "cache")}
    code = f"""
import sys, time; sys.path.insert(0, {str(os.path.dirname(os.path.dirname(__file__)))!r})
from pathlib import Path
from mindsearch.inference import _session
_session(next(Path({str(MODELS)!r}, 'all-minilm-l6-v2').rglob('*.onnx')), 1); time.sleep(1)
"""
    subprocess.run([sys.executable, "-c", code], check=True, env=env, cwd=tmp_path)
    left = [str(p) for p in tmp_path.rglob("*") if p.is_file()]
    assert not [p for p in left if "onnxruntime" in p.lower() or "microsoft" in p.lower()], left
