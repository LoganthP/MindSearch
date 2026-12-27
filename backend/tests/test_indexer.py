"""Scanning, incremental updates, control and recovery. No models needed."""

import os
import shutil
import sqlite3
import sys
import threading
import time
from pathlib import Path

import pytest
from conftest import SAMPLE, rescan, settle

from mindsearch.core import FolderError


def rows(core, where="1"):
    return {r["name"]: r for r in core.db.all(f"SELECT * FROM files WHERE {where}")}


def found(core, q):
    return [r["name"] for r in core.search.search(q, record=False)["results"]]


def test_nested_folders_and_exclusions(make_core, lib):
    (lib / "a/b/c").mkdir(parents=True)
    (lib / "a/b/c/deep.txt").write_text("submarine cable landing")
    (lib / "node_modules/x").mkdir(parents=True)
    (lib / "node_modules/x/skip.js").write_text("x")
    (lib / "Private").mkdir()
    (lib / "Private/secret.txt").write_text("secret plans")
    (lib / ".hidden.txt").write_text("hidden words")
    c = make_core()
    f = c.add_folder(str(lib))
    settle(c)
    assert set(rows(c)) == {"deep.txt", "secret.txt"}
    c.db.run("UPDATE folders SET excluded_dirs='[\"Private\"]' WHERE id=?", (f,))
    rescan(c)
    assert set(rows(c)) == {"deep.txt"} and found(c, "secret plans") == []
    c.update_settings({"index_hidden": True})
    settle(c)
    assert ".hidden.txt" in rows(c)
    c.update_settings({"excluded_extensions": ["txt"]})
    settle(c)
    assert rows(c) == {}


def test_only_changed_files_are_read_again(make_core, lib, monkeypatch):
    for i in range(5):
        (lib / f"n{i}.txt").write_text(f"note number {i} about walnut trees")
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    before = rows(c)
    (lib / "n3.txt").write_text("now it is about copper kettles")
    rescan(c)
    after = rows(c)
    assert [n for n in after if after[n]["last_indexed_at"] != before[n]["last_indexed_at"]] == ["n3.txt"]
    assert found(c, "copper kettles") == ["n3.txt"] and "n3.txt" not in found(c, "walnut trees")
    assert c.db.scalar("SELECT COUNT(*) FROM file_versions WHERE file_id=?", (after["n3.txt"]["id"],)) == 2
    assert c.db.scalar("SELECT COUNT(*) FROM contents") == 5  # the old content is gone


def test_touch_without_change_keeps_content(make_core, lib):
    p = lib / "a.txt"
    p.write_text("steady words")
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    cid = rows(c)["a.txt"]["content_id"]
    os.utime(p, (1, 1))
    rescan(c)
    assert rows(c)["a.txt"]["content_id"] == cid and rows(c)["a.txt"]["fs_modified"] == 1


def test_deleted_files_disappear(make_core, lib):
    (lib / "gone.txt").write_text("ephemeral marmalade")
    (lib / "stay.txt").write_text("permanent marmalade")
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    assert set(found(c, "marmalade")) == {"gone.txt", "stay.txt"}
    (lib / "gone.txt").unlink()
    rescan(c)
    assert found(c, "marmalade") == ["stay.txt"]
    assert c.db.scalar("SELECT COUNT(*) FROM chunks WHERE text LIKE '%ephemeral%'") == 0
    assert c.db.scalar("SELECT COUNT(*) FROM activity WHERE type='removed' AND name='gone.txt'") == 1


def test_rename_keeps_identity(make_core, lib):
    (lib / "old name.txt").write_text("a tale of two thermometers")
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    i = rows(c)["old name.txt"]["id"]
    c.db.run("INSERT INTO favourites VALUES (?,1)", (i,))
    (lib / "sub").mkdir()
    (lib / "old name.txt").rename(lib / "sub/new name.txt")
    rescan(c)
    assert rows(c)["new name.txt"]["id"] == i and c.db.scalar("SELECT COUNT(*) FROM favourites") == 1
    assert found(c, "new name") == ["new name.txt"]
    assert c.db.scalar("SELECT COUNT(*) FROM activity WHERE type='renamed'") == 1


def test_copies_share_content(make_core, lib):
    (lib / "one.txt").write_text("identical twins")
    shutil.copy(lib / "one.txt", lib / "two.txt")
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    assert c.db.scalar("SELECT COUNT(*) FROM contents") == 1
    r = c.search.search("identical twins", record=False)["results"]
    assert len(r) == 1 and len(r[0]["copies"]) == 1
    (lib / "one.txt").unlink()
    rescan(c)
    assert found(c, "identical twins") == ["two.txt"]


def test_failures_are_listed_and_do_not_stop_others(make_core, lib):
    for f in ("broken report.pdf", "half a document.docx", "not really a picture.png", "empty.txt", "firmware.bin"):
        shutil.copy(SAMPLE / "Damaged" / f, lib / f)
    (lib / "fine.txt").write_text("all good here")
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    st = {n: r["status"] for n, r in rows(c).items()}
    assert st == {"broken report.pdf": "failed", "half a document.docx": "failed", "not really a picture.png": "failed", "empty.txt": "failed", "firmware.bin": "unsupported", "fine.txt": "indexed"}
    assert c.db.scalar("SELECT COUNT(*) FROM processing_errors") == 4
    shutil.copy(SAMPLE / "Study/Relational design.pdf", lib / "broken report.pdf")
    rescan(c)
    assert rows(c)["broken report.pdf"]["status"] == "indexed" and c.db.scalar("SELECT COUNT(*) FROM processing_errors") == 3


@pytest.mark.skipif(os.name == "nt" or os.geteuid() == 0, reason="root can read everything")
def test_permission_denied_real(make_core, lib):
    p = lib / "locked.txt"
    p.write_text("x")
    p.chmod(0)
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    assert "permission" in rows(c)["locked.txt"]["reason"].lower()


def test_permission_denied(make_core, lib, monkeypatch):
    import mindsearch.indexer as ix

    (lib / "locked.txt").write_text("cannot read me")
    (lib / "open.txt").write_text("can read me")
    real = ix._hash
    monkeypatch.setattr(ix, "RETRY_AFTER", (0.1, 0.1))
    monkeypatch.setattr(ix, "_hash", lambda p: (_ for _ in ()).throw(PermissionError(p)) if "locked" in p else real(p))
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    r = rows(c)
    assert r["locked.txt"]["status"] == "failed" and r["locked.txt"]["attempts"] == 3 and r["open.txt"]["status"] == "indexed"


def test_unreadable_folder_does_not_delete_its_files(make_core, lib, monkeypatch):
    (lib / "sub").mkdir()
    (lib / "sub/a.txt").write_text("keep these words")
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    real = os.scandir
    monkeypatch.setattr(os, "scandir", lambda d=".": (_ for _ in ()).throw(PermissionError(d)) if str(d).endswith("sub") else real(d))
    rescan(c)
    assert "a.txt" in rows(c)


def test_missing_drive_is_not_a_mass_delete(make_core, lib, tmp_path):
    (lib / "a.txt").write_text("precious")
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    lib.rename(tmp_path / "unplugged")
    rescan(c)
    assert "a.txt" in rows(c) and c.folders()[0]["available"] is False
    (tmp_path / "unplugged").rename(lib)
    rescan(c)
    assert c.folders()[0]["available"] is True and found(c, "precious") == ["a.txt"]


@pytest.mark.skipif(sys.platform == "win32", reason="needs symlinks")
def test_links(make_core, lib, tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "private.txt").write_text("outside the library")
    (lib / "real").mkdir()
    (lib / "real/in.txt").write_text("inside")
    (lib / "loop").symlink_to(lib)
    (lib / "escape").symlink_to(outside)
    (lib / "file-escape.txt").symlink_to(outside / "private.txt")
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    assert set(rows(c)) == {"in.txt"}
    c.update_settings({"follow_symlinks": True})
    settle(c)
    assert "private.txt" not in rows(c) and "file-escape.txt" not in rows(c) and len(rows(c)) == 1


@pytest.mark.skipif(sys.platform == "win32", reason="needs symlinks")
def test_link_swapped_in_after_indexing_is_refused(make_core, lib, tmp_path):
    (tmp_path / "shadow.txt").write_text("not yours")
    p = lib / "a.txt"
    p.write_text("mine")
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    i = rows(c)["a.txt"]["id"]
    c.watcher.stop()
    p.unlink()
    p.symlink_to(tmp_path / "shadow.txt")
    with pytest.raises(PermissionError):
        c.file_path(i)


def test_pause_resume_cancel(make_core, lib):
    c = make_core()
    c.indexer.pause()
    for i in range(12):
        (lib / f"{i}.txt").write_text(f"document {i}")
    c.add_folder(str(lib))
    time.sleep(0.6)
    assert c.indexer.status()["state"] == "paused" and not rows(c, "status='indexed'")
    c.indexer.resume()
    settle(c)
    assert len(rows(c, "status='indexed'")) == 12
    c.indexer.pause()
    for i in range(12, 20):
        (lib / f"{i}.txt").write_text(f"document {i}")
    c.indexer.resume()
    c.indexer.pause()
    c.db.run("UPDATE files SET status='pending'")
    assert c.indexer.cancel() == len(rows(c))
    c.indexer.resume()
    settle(c)
    assert rows(c, "reason='Cancelled by you'")
    assert c.indexer.retry() > 0
    settle(c)
    assert not rows(c, "status!='indexed'")


def test_interrupted_run_continues(make_core, lib):
    """Stop in the middle, start again: nothing is lost and nothing repeats."""
    for i in range(30):
        (lib / f"{i:02}.txt").write_text(f"entry {i} " + "word " * 50)
    c = make_core()
    c.add_folder(str(lib))
    while not c.indexer.job or c.indexer.job["processed"] < 5:
        time.sleep(0.005)
        if not c.indexer.pending() and rows(c):
            break
    c.stop()
    db = sqlite3.connect(c.env.db_path)
    done = dict(db.execute("SELECT name, last_indexed_at FROM files WHERE status='indexed'").fetchall())
    assert db.execute("SELECT COUNT(*) FROM index_jobs WHERE status='running'").fetchone()[0] == 0
    c2 = make_core()
    c2.indexer.request_scan()
    settle(c2)
    r = rows(c2)
    assert len(r) == 30 and all(x["status"] == "indexed" for x in r.values())
    assert all(r[n]["last_indexed_at"] == t for n, t in done.items())


def test_parser_crash_is_contained(make_core, lib, monkeypatch):
    """A worker process that dies takes only its own file with it."""
    import mindsearch.worker as w

    (lib / "killer.txt").write_text("boom")
    for i in range(6):
        (lib / f"ok{i}.txt").write_text(f"survivor {i}")
    c = make_core()
    monkeypatch.setattr(w, "work", _maybe_die)
    c.add_folder(str(lib))
    settle(c)
    st = {n: r["status"] for n, r in rows(c).items()}
    assert st.pop("killer.txt") == "failed" and set(st.values()) == {"indexed"}


def _maybe_die(path, sha, opt, thumbs):
    if "killer" in path:
        os._exit(11)
    from mindsearch.extract import extract_file

    return "ok", extract_file(Path(path), opt)


def test_live_changes(make_core, lib):
    c = make_core()
    c.add_folder(str(lib))
    c.watcher.start()
    settle(c)
    time.sleep(0.8)
    (lib / "fresh.txt").write_text("arrived by itself")
    end = time.time() + 15
    while time.time() < end and not found(c, "arrived by itself"):
        time.sleep(0.2)
    assert found(c, "arrived by itself") == ["fresh.txt"]


def test_removing_a_folder_leaves_files_alone(make_core, lib):
    (lib / "a.txt").write_text("quartz clockwork")
    c = make_core()
    f = c.add_folder(str(lib))
    settle(c)
    c.remove_folder(f)
    settle(c)
    assert (lib / "a.txt").read_text() == "quartz clockwork"
    for t in ("files", "contents", "chunks", "activity", "graph_nodes", "graph_edges", "names_fts"):
        assert c.db.scalar(f"SELECT COUNT(*) FROM {t}") == 0, t
    c.stop()
    # secure_delete: the text is gone from the file on disk too
    assert b"quartz clockwork" not in c.env.db_path.read_bytes()


def test_folder_rules(make_core, lib, tmp_path):
    c = make_core()
    (lib / "in").mkdir()
    c.add_folder(str(lib))
    for bad, why in ((str(lib), "already in"), (str(lib / "in"), "covered by"), (str(tmp_path), "contains|own data"), ("relative/path", "full path"), (str(tmp_path / "nope"), "does not exist"), ("/", "whole drive|contains"), (str(c.env.data_dir), "own data")):
        with pytest.raises(FolderError, match=why):
            c.add_folder(bad)


def test_docker_mode_stays_inside_mounts(make_core, lib, tmp_path):
    c = make_core(mode="docker", library_roots=str(lib))
    other = tmp_path / "other"
    other.mkdir()
    with pytest.raises(FolderError, match="mounted"):
        c.add_folder(str(other))
    with pytest.raises(FolderError, match="mounted"):
        c.add_folder(str(lib / ".." / "other"))
    c.add_folder(str(lib))


def test_damaged_database_is_set_aside(make_core, lib, tmp_path):
    d = tmp_path / "data"
    d.mkdir()
    (d / "mindsearch.db").write_bytes(b"SQLite format 3\x00" + b"garbage" * 1000)
    c = make_core()
    assert c.db.scalar("SELECT COUNT(*) FROM files") == 0
    assert list(d.glob("mindsearch.damaged-*.db"))


def test_migrations_run_once(make_core):
    c = make_core()
    n = c.db.scalar("SELECT COUNT(*) FROM schema_migrations")
    c.db.migrate()
    assert n >= 3 and c.db.scalar("SELECT COUNT(*) FROM schema_migrations") == n


def test_writers_do_not_block_each_other(make_core):
    c = make_core()
    errs = []

    def work(k):
        try:
            for i in range(40):
                c.db.run("INSERT INTO search_history(query,result_count,took_ms,at) VALUES (?,?,?,?)", (f"{k}-{i}", 0, 0, 0))
        except Exception as e:
            errs.append(e)

    ts = [threading.Thread(target=work, args=(k,)) for k in range(6)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert not errs and c.db.scalar("SELECT COUNT(*) FROM search_history") == 240


def test_original_files_are_never_changed(make_core, tmp_path):
    import hashlib
    import shutil


    lib = tmp_path / "copy"
    shutil.copytree(SAMPLE, lib)

    def state():
        return {str(p): (hashlib.sha256(p.read_bytes()).hexdigest(), p.stat().st_mtime_ns, p.stat().st_mode) for p in lib.rglob("*") if p.is_file()}

    before = state()
    core = make_core()
    fid_ = core.add_folder(str(lib))
    core.indexer.start()
    settle(core)
    i = core.db.scalar("SELECT id FROM files WHERE name='Wind farm siting.pdf'")
    assert i
    core.remove_folder(fid_)
    core.reset_index()
    assert state() == before


def test_repair_timing_and_reuse_after_retry(make_core, lib):
    import zipfile
    doc = lib / "project.ppt"
    doc.write_bytes(b"damaged")
    with zipfile.ZipFile(lib / "work.zip", "w") as arc:
        arc.writestr("bad.pdf", b"damaged")
        arc.writestr("../unsafe.txt", b"invalid")
        arc.writestr("success.txt", b"astronomy research notes")
    c = make_core()
    c.add_folder(str(lib))
    settle(c)
    data = rows(c)
    assert data["work.zip"]["status"] == "indexed"
    assert "bad.pdf" in data["work.zip"]["reason"]
    assert "work.zip" in found(c, "astronomy")
    assert data["project.ppt"]["status"] == "failed"
    fid = data["project.ppt"]["id"]
    old = c.db.one("SELECT * FROM file_timing WHERE file_id=?", (fid,))
    assert old["queued"] <= old["started"] <= old["finished"]
    shutil.copyfile(SAMPLE/"Final Year Project/Review presentation.pptx", doc)
    assert c.indexer.retry(fid)==1
    rescan(c)
    settle(c)
    assert "project.ppt" in found(c, "Blight")
    item = rows(c)["project.ppt"]
    assert item["id"] == fid and item["status"]=="indexed"
    now = dict(c.db.one("SELECT * FROM file_timing WHERE file_id=?", (fid,)))
    assert old["finished"] <= now["queued"] <= now["started"] <= now["finished"]
    rescan(c)
    assert dict(c.db.one("SELECT * FROM file_timing WHERE file_id=?", (fid,)))==now
    assert rows(c)["project.ppt"]["content_id"]==item["content_id"]


def test_index_files_api_filters_and_exports(tmp_path, lib):
    from fastapi.testclient import TestClient
    from mindsearch.api import create_app
    from mindsearch.config import Env

    (lib / "notes.txt").write_text("indexing filter test content")
    bad_ppt = lib / "bad.ppt"
    bad_ppt.write_bytes(b"%PDF-1.7 fake")
    app = create_app(Env(data_dir=tmp_path / "api-data", models_dir=tmp_path / "no-models"), start=False)
    try:
        core = app.state.core
        core.indexer.start()
        core.add_folder(str(lib))
        settle(core)
        client = TestClient(app, headers={"X-MindSearch": "1"})
        failed = client.get("/api/index/files?status=failed&error_category=format_mismatch").json()
        assert failed["total"] == 1 and failed["files"][0]["error_category"] == "format_mismatch"
        indexed = client.get("/api/index/files?status=indexed&ext=txt&sort=duration_desc").json()
        assert indexed["total"] == 1 and indexed["files"][0]["name"] == "notes.txt"
        csv_resp = client.get("/api/index/files?status=failed&export=true&export_format=csv")
        assert csv_resp.status_code == 200 and "error_category" in csv_resp.text and "bad.ppt" in csv_resp.text
        jsonl_resp = client.get("/api/index/files?status=indexed&export=true&export_format=jsonl")
        assert jsonl_resp.status_code == 200 and "notes.txt" in jsonl_resp.text
    finally:
        app.state.core.stop()
