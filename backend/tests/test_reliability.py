"""Indexing when things go wrong, and what must survive a restart."""

from __future__ import annotations

import json
import os
import shutil
import sqlite3
import time

import numpy as np
import pytest
from conftest import MODELS, fid, needs_models, rescan, settle
from fastapi.testclient import TestClient

import mindsearch.indexer as ix
from mindsearch.api import create_app
from mindsearch.config import Env
from mindsearch.private import mask, spans

POSIX = pytest.mark.skipif(os.name == "nt", reason="needs change times")


def notes(folder, n, start=0):
    old = time.time() - 100  # not "being written right now"
    for i in range(start, start + n):
        p = folder / f"note {i}.txt"
        p.write_text(f"Note number {i} about subject {i * 7}. " * 20)
        os.utime(p, (old, old))


def last_job(c):
    r = dict(c.db.one("SELECT * FROM index_jobs ORDER BY id DESC LIMIT 1"))
    return {**r, "steps": json.loads(r["steps"]), "problems": json.loads(r["problems"])}


# -- runs --------------------------------------------------------------------------
def test_a_crash_keeps_the_progress_and_the_run_goes_on(make_core, lib):
    notes(lib, 240)
    c = make_core()
    c.add_folder(str(lib))
    end = time.time() + 60
    while (c.indexer.job or {}).get("processed", 0) < 60 and time.time() < end:
        time.sleep(0.01)
    # A power cut: the process ends without a chance to write anything down.
    c.indexer._pause_job = lambda *a: None
    c.indexer._finish = lambda *a, **k: None
    c.indexer.stop()
    before = c.db.scalar("SELECT COUNT(*) FROM files WHERE status='indexed'")
    n = make_core()
    r = last_job(n)
    assert r["status"] in ("interrupted", "running", "completed") and r["discovered"] == 240 and r["processed"] > 0
    n.indexer.request_scan()
    settle(n)
    assert n.db.scalar("SELECT COUNT(*) FROM index_jobs") == 1
    r = last_job(n)
    assert r["status"] == "completed" and r["retries"] == 1 and before <= 240 and n.stats()["status"] == {"indexed": 240}
    assert n.db.scalar("SELECT COUNT(*) FROM contents") == 240 and n.integrity.check()["ok"]


def test_a_run_with_failures_is_not_called_clean(make_core, lib):
    notes(lib, 3)
    (lib / "bad.pdf").write_bytes(b"%PDF-1.4 nonsense")
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    r = last_job(c)
    assert r["failed"] == 1 and r["problems"] == {"read": 1} and r["detail"] == "1 file could not be read"
    assert r["steps"]["found"] == 4 and r["steps"]["checked"] == 4 and r["steps"]["read"] == 3 and r["steps"]["passages"] >= 3
    app = create_app(Env(data_dir=c.env.data_dir, models_dir=c.env.models_dir), start=False)
    assert TestClient(app).get("/api/index/jobs").json()[0]["status"] == "problems"
    app.state.core.stop()


def test_a_full_disk_does_not_spin(make_core, lib):
    notes(lib, 3)
    c = make_core()
    real, n = c.indexer._store, [0]

    def full(*a, **k):
        n[0] += 1
        raise sqlite3.OperationalError("database or disk is full")

    c.indexer._store = full
    c.add_folder(str(lib))
    time.sleep(4)
    assert n[0] <= 2 and c.db.scalar("SELECT COUNT(*) FROM index_jobs") == 1
    s = c.indexer.status()
    assert s["trouble"] >= 1 and s["retry_at"] > time.time() - 5 and "disk is full" in last_job(c)["detail"]
    c.indexer._store = real
    c.indexer.retry()  # the user made room
    settle(c)
    assert c.stats()["status"] == {"indexed": 3} and c.db.scalar("SELECT COUNT(*) FROM index_jobs") == 1


def test_one_bad_file_does_not_stop_the_run(make_core, lib):
    notes(lib, 4)
    c = make_core()
    real = c.indexer._store

    def store(row, sha, ex):
        if row["name"] == "note 2.txt":
            raise ValueError("odd content")
        return real(row, sha, ex)

    c.indexer._store = store
    c.add_folder(str(lib))
    settle(c)
    assert c.stats()["status"] == {"indexed": 3, "failed": 1} and last_job(c)["problems"] == {"store": 1}


def test_cancel_after_a_restart(make_core, lib):
    notes(lib, 30)
    c = make_core()
    c.indexer.pause()
    c.add_folder(str(lib))
    time.sleep(0.5)
    c.indexer.cancel()
    c.indexer.resume()
    settle(c)
    assert c.db.scalar("SELECT COUNT(*) FROM files WHERE status='pending'") == 0


# -- files ----------------------------------------------------------------------------
def test_an_empty_mount_is_not_a_deletion(make_core, lib, tmp_path):
    notes(lib, 10)
    c = make_core()
    f = c.add_folder(str(lib))
    settle(c)
    col = c.collections.create("Keep", "", [], [r[0] for r in c.db.all("SELECT id FROM files LIMIT 4")])
    lib.rename(tmp_path / "away")
    lib.mkdir()  # the mount point without its drive
    rescan(c)
    assert c.stats()["files"] == 10 and c.db.scalar("SELECT COUNT(*) FROM collection_files WHERE collection_id=?", (col,)) == 4
    folder = next(x for x in c.folders() if x["id"] == f)
    assert not folder["available"] and "empty" in folder["note"]
    lib.rmdir()
    (tmp_path / "away").rename(lib)
    rescan(c)
    assert next(x for x in c.folders() if x["id"] == f)["available"] and c.stats()["status"] == {"indexed": 10}
    for p in lib.iterdir():  # but a folder that the user really empties is emptied
        p.unlink()
    rescan(c)
    assert c.stats()["files"] == 0


def test_moving_between_folders_keeps_everything(make_core, tmp_path):
    a, b = tmp_path / "a", tmp_path / "b"
    a.mkdir(), b.mkdir()
    notes(a, 3)
    notes(b, 1, 50)
    c = make_core()
    c.add_folder(str(a))
    c.add_folder(str(b))
    settle(c)
    f = fid(c, "note 1.txt")
    c.db.run("INSERT INTO favourites VALUES (?,1)", (f,))
    (a / "note 1.txt").rename(b / "renamed on the way.txt")
    c.indexer.request_scan(c.db.scalar("SELECT id FROM folders WHERE path=?", (str(a),)))  # only the old place is looked at
    time.sleep(0.05)
    settle(c)
    r = c.db.one("SELECT * FROM files WHERE id=?", (f,))
    assert r["name"] == "renamed on the way.txt" and r["path"].startswith(str(b)) and r["status"] == "indexed" and c.db.scalar("SELECT 1 FROM favourites WHERE file_id=?", (f,))
    assert c.db.scalar("SELECT COUNT(*) FROM files") == 4 and c.integrity.check()["ok"]


def test_a_copy_inherits_when_the_original_goes(make_core, lib):
    notes(lib, 1)
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    f = fid(c, "note 0.txt")
    col = c.collections.create("Keep", "", [], [f])
    shutil.copy2(lib / "note 0.txt", lib / "copy.txt")
    rescan(c)
    (lib / "note 0.txt").unlink()
    rescan(c)
    assert [r[0] for r in c.db.all("SELECT f.name FROM collection_files m JOIN files f ON f.id=m.file_id WHERE collection_id=?", (col,))] == ["copy.txt"]


@POSIX
def test_a_change_that_hides_its_date_is_found(make_core, lib, monkeypatch):
    notes(lib, 2)
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    p = lib / "note 0.txt"
    st = p.stat()
    p.write_text(p.read_text().replace("subject", "bananas"))
    os.utime(p, ns=(st.st_atime_ns, st.st_mtime_ns))
    os.chmod(lib / "note 1.txt", 0o600)  # touched, but the same inside
    reads = []
    real = ix._hash
    monkeypatch.setattr(ix, "_hash", lambda x: reads.append(x) or real(x))
    rescan(c)
    assert c.search.search("bananas", record=False)["total"] == 1 and len(set(reads)) == 2
    reads.clear()
    rescan(c)
    assert not reads  # once is enough


def test_a_file_is_not_read_while_it_is_written(make_core, lib, monkeypatch):
    notes(lib, 1)
    p = lib / "growing.txt"
    p.write_text("start " * 2000)
    os.utime(p, (time.time() - 50,) * 2)
    real, once = ix._hash, []

    def slow(path):
        s = real(path)
        if path.endswith("growing.txt") and not once:
            once.append(1)
            with open(path, "a") as fh:
                fh.write("zebra ending " * 50)
        return s

    monkeypatch.setattr(ix, "_hash", slow)
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    r = c.db.one("SELECT f.*, c.sha256 FROM files f JOIN contents c ON c.id=f.content_id WHERE name='growing.txt'")
    assert r["sha256"] == real(str(p)) and r["size"] == p.stat().st_size and c.search.search("zebra ending", record=False)["total"] == 1
    assert c.db.scalar("SELECT COUNT(*) FROM contents") == 2


def test_unfinished_files_are_left_alone(make_core, lib):
    for n in ("film.mp4.part", "a.txt.crdownload", "~$letter.docx", "b.tmp", "c.txt~", "real.txt"):
        (lib / n).write_text("some words in a file")
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    assert [r[0] for r in c.db.all("SELECT name FROM files")] == ["real.txt"]


# -- consistency -----------------------------------------------------------------------
@needs_models
def test_lost_and_stray_vectors_are_put_right(make_core, lib):
    notes(lib, 8)
    c = make_core(models=True)
    c.add_folder(str(lib))
    settle(c)
    assert c.integrity.check()["ok"]
    m = c.settings.text_model
    ids = [r[0] for r in c.db.all("SELECT id FROM contents LIMIT 3")]
    c.vectors.delete_contents(ids)
    c.vectors.add("text", m, 99999, [888888], np.ones((1, 384), np.float32))
    _, _, v = c.vectors.fetch("text", m)
    keep = c.db.one("SELECT id, content_id FROM chunks WHERE content_id NOT IN (?,?,?)", ids)
    c.vectors.add("text", m, keep["content_id"], [keep["id"]], v[:1])  # stored twice
    bad = {r["key"]: r["count"] for r in c.integrity.check()["checks"] if not r["ok"]}
    assert bad == {"text_vectors": 3, "stray_vectors": 1, "double_vectors": 1}
    res = c.integrity.repair()
    assert res["found"] == 5 and len(res["done"]) == 2
    settle(c)
    assert c.integrity.check()["ok"] and c.stats()["text_vectors"] == c.stats()["passages"]


def test_the_word_index_and_records_are_put_right(make_core, lib):
    notes(lib, 4)
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    c.db.run("INSERT INTO chunks_fts(chunks_fts) VALUES ('delete-all')")
    c.db.run("DELETE FROM names_fts WHERE rowid=1")
    c.db.run("UPDATE files SET content_id=NULL WHERE id=2")
    c.db.run("INSERT INTO contents(sha256,size,category,extractor_version,extracted_at) VALUES ('x',1,'document',1,1)")
    bad = {r["key"] for r in c.integrity.check()["checks"] if not r["ok"]}
    assert bad == {"words", "names", "contents", "leftovers"}
    c.integrity.repair()
    settle(c)
    assert c.integrity.check(deep=True)["ok"] and c.search.search("subject", record=False)["total"] == 4


def test_a_crash_between_the_two_stores_heals_by_itself(make_core, lib):
    notes(lib, 4)
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    c.db.run("UPDATE files SET content_id=NULL WHERE id=2")
    c.stop()
    n = make_core()
    n.indexer.request_scan()
    settle(n)
    assert n.integrity.check()["ok"] and n.db.scalar("SELECT COUNT(*) FROM files WHERE content_id IS NULL") == 0


# -- history and conversations ---------------------------------------------------------------
@pytest.fixture
def served(tmp_path, lib):
    notes(lib, 3)
    (lib / "tides.txt").write_text("The tide in Mangalore is highest in August, the harbour master writes.")

    def build():
        app = create_app(Env(data_dir=tmp_path / "data", models_dir=tmp_path / "none"), start=False)
        app.state.core.indexer.start()
        made.append(app)
        return TestClient(app, headers={"X-MindSearch": "1"}), app.state.core

    made: list = []
    yield build
    for a in made:
        a.state.core.stop()


def test_everything_the_user_did_survives_a_restart(served, lib):
    c, core = served()
    core.add_folder(str(lib))
    settle(core)
    c.post("/api/search", json={"query": "subject", "mode": "documents", "filters": {"extensions": [".txt"]}})
    c.post("/api/search", json={"query": "tide", "track": "ab" * 8, "scope": "both"})
    core.history.note("tide", key="ab" * 8, scope="both", web={"category": "news"}, web_count=7, provider="searxng")
    c.post("/api/search/saved", json={"name": "Tides", "query": "tide", "scope": "web", "web": {"category": "news"}})
    cid = c.post("/api/conversations", json={}).json()["id"]
    c.post(f"/api/conversations/{cid}/ask", json={"question": "When is the tide in Mangalore highest?"})
    f = fid(core, "tides.txt")
    c.get(f"/api/files/{f}/preview")
    c.post("/api/collections", json={"name": "Sea", "file_ids": [f]})
    look = lambda c: {p: c.get(p).json() for p in ("/api/search/history", "/api/search/saved", "/api/conversations", f"/api/conversations/{cid}", "/api/activity/feed", "/api/index/jobs", "/api/collections")}
    before = look(c)
    h = before["/api/search/history"]
    assert [x["query"] for x in h] == ["tide", "subject"]  # both halves of one search are one entry
    assert h[0]["scope"] == "both" and h[0]["web_count"] == 7 and h[0]["result_count"] == 1 and h[0]["provider"] == "searxng" and h[0]["web"] == {"category": "news"} and h[1]["mode"] == "documents" and h[1]["filters"]["extensions"] == [".txt"]
    assert "August" in before[f"/api/conversations/{cid}"]["messages"][1]["text"]
    assert {"search", "question", "previewed", "collection", "run", "indexed"} <= set(before["/api/activity/feed"]["kinds"])
    core.stop()
    c2, core2 = served()
    core2.indexer.request_scan()
    settle(core2)
    assert look(c2) == before
    c2.patch(f"/api/search/history/{h[1]['id']}", json={"name": "My subject"})
    c2.delete(f"/api/search/history/{h[0]['id']}")
    got = c2.get("/api/search/history").json()
    assert [x["name"] for x in got] == ["My subject"] and c2.get("/api/search/history?text=nothing").json() == [] and c2.patch("/api/search/history/999", json={"name": "x"}).status_code == 404
    c2.post("/api/privacy/clear", json={"what": "history"})
    assert c2.get("/api/search/history").json() == [] and len(c2.get("/api/conversations").json()) == 1


def test_an_answer_does_not_need_its_page(served, lib):
    c, core = served()
    core.add_folder(str(lib))
    settle(core)
    a = core.assistant
    slow = a._extract
    a._extract = lambda *x: time.sleep(0.6) or slow(*x)
    cid = a.create()
    run = a.start(cid, "When is the tide in Mangalore highest?")
    next(run.follow())  # the browser shows the first line, and is closed
    m = c.get(f"/api/conversations/{cid}").json()
    assert m["running"] and [x["state"] for x in m["messages"]] == ["complete", "running"]
    assert c.post(f"/api/conversations/{cid}/ask", json={"question": "And now?"}).status_code == 409
    again = c.get(f"/api/conversations/{cid}/live").text  # opened again, it sees everything from the start
    assert '"type": "done"' in again and '"type": "sources"' in again
    m = c.get(f"/api/conversations/{cid}").json()
    assert not m["running"] and "August" in m["messages"][1]["text"] and c.get(f"/api/conversations/{cid}/live").status_code == 404


def test_answering_again_keeps_the_old_answer_until_the_new_one(served, lib):
    c, core = served()
    core.add_folder(str(lib))
    settle(core)
    a = core.assistant
    cid = a.create()
    list(a.ask(cid, "When is the tide in Mangalore highest?"))
    first = a.get(cid)["messages"][1]["id"]
    good, a._extract = a._extract, lambda *x: (_ for _ in ()).throw(RuntimeError("broken"))
    assert list(a.ask(cid, "", True))[-1]["type"] == "error"
    assert [m["id"] for m in a.get(cid)["messages"]][1:] == [first]
    a._extract = good
    list(a.ask(cid, "", True))
    m = a.get(cid)["messages"]
    assert len(m) == 2 and m[1]["id"] != first and m[1]["state"] == "complete"


def test_an_answer_cut_off_by_a_crash_is_marked(served):
    c, core = served()
    cid = core.assistant.create()
    core.db.run("INSERT INTO messages(conversation_id,role,text,state,created_at) VALUES (?,'assistant','Half an ans','running',1)", (cid,))
    core.stop()
    c2, _ = served()
    m = c2.get(f"/api/conversations/{cid}").json()["messages"][0]
    assert m["state"] == "interrupted" and m["text"] == "Half an ans"


# -- backups -----------------------------------------------------------------------------------
def test_a_damaged_database_goes_on_with_the_backup(make_core, lib):
    notes(lib, 2)
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    c.history.note("precious", key=None, scope="local")
    c.backups.tick()
    assert len(c.backups.listing()) == 1
    c.backups.tick()
    assert len(c.backups.listing()) == 1  # one a day
    path = c.env.db_path
    c.stop()
    for s in ("-wal", "-shm"):
        path.with_name(path.name + s).unlink(missing_ok=True)
    path.write_bytes(b"garbage" * 5000)
    n = make_core()
    assert n.db.restored and [h["query"] for h in n.history.listing()] == ["precious"] and n.stats()["files"] == 2
    assert list(path.parent.glob("mindsearch.damaged-*.db"))


def test_backups_forget_what_the_user_deleted(make_core):
    c = make_core()
    c.history.note("embarrassing", key=None, scope="local")
    c.backups.make()
    hid = c.history.listing()[0]["id"]
    c.history.delete(hid)
    c.backups.tick()
    copies = c.backups.listing()
    assert len(copies) == 1 and copies[0]["why"] == "deleting"
    assert b"embarrassing" not in (c.env.backups_path / copies[0]["name"]).read_bytes()
    c.reset_index()
    assert not c.backups.listing()


def test_an_older_database_is_updated_after_a_copy(tmp_path):
    from importlib import resources

    from mindsearch.db import Database

    p = tmp_path / "d" / "mindsearch.db"
    p.parent.mkdir()
    con = sqlite3.connect(p)
    con.execute("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at REAL)")
    for e in sorted(resources.files("mindsearch.migrations").iterdir(), key=lambda e: e.name):
        if e.name.endswith(".sql") and e.name < "005":
            con.executescript(e.read_text())
            con.execute("INSERT INTO schema_migrations VALUES (?,?,1)", (int(e.name[:3]), e.name))
    con.execute("INSERT INTO search_history(query,result_count,took_ms,at) VALUES ('from before',3,1,1)")
    con.execute("INSERT INTO conversations(title,created_at,updated_at) VALUES ('old talk',1,1)")
    con.commit()
    con.close()
    d = Database(p)
    assert dict(d.one("SELECT query, scope, status, web FROM search_history")) == {"query": "from before", "scope": "local", "status": "complete", "web": "{}"} and d.scalar("SELECT source FROM conversations") == "files"
    d.close()
    copies = list((p.parent / "backups").glob("*before-update.db"))
    assert len(copies) == 1 and sqlite3.connect(copies[0]).execute("SELECT MAX(version) FROM schema_migrations").fetchone()[0] == 4


# -- private text --------------------------------------------------------------------------------
def test_private_numbers_are_covered_and_ordinary_ones_are_not(served, lib):
    assert mask("Card 4111 1111 1111 1111") == "Card •••• •••• •••• ••••" and mask("password: hunter2!").startswith("•")
    for plain in ("order 1234 5678 9012 3456", "phone 98765 43210", "The password must be strong", "Password rules: at least 12", "2024-10-12 3.14159265358979", "ISBN 978-3-16-148410-0", "A pin holds the paper"):
        assert not spans(plain), plain
    (lib / "bank.txt").write_text("My card is 4111 1111 1111 1111 and the rest is ordinary.")
    c, core = served()
    core.add_folder(str(lib))
    settle(core)
    f = fid(core, "bank.txt")
    assert c.get("/api/files/private").json() == {str(f): ["card number"]} and "4111" not in json.dumps(c.get(f"/api/files/excerpts?ids={f}").json())
    c.patch("/api/settings", json={"mask_previews": False})
    assert c.get("/api/files/private").json() == {} and "4111" in json.dumps(c.get(f"/api/files/excerpts?ids={f}").json())
