"""Wires the services together. One Core per running application."""

from __future__ import annotations

import json
import logging
import os
import shutil
import sqlite3
import threading
import time
from pathlib import Path
from typing import Callable

from . import private
from .ask import Assistant
from .collections_service import Collections
from .discover import Discover
from .backups import Backups
from .config import Env, UserSettings
from .db import Database
from .events import Bus
from .graph import Graph
from .history import History
from .indexer import Indexer, Watcher
from .inference import Inference
from .integrity import Integrity
from .models import REGISTRY, ModelManager
from .search import SearchEngine
from .storage import Storage, forbidden
from .timeline import Timeline
from .vectors import VectorStore
from .web.alerts import Alerts
from .web.saved import Saved
from .web.service import Web

log = logging.getLogger("mindsearch.core")


class FolderError(ValueError):
    pass


class Core:
    def __init__(self, env: Env):
        self.env = env
        env.ensure_dirs()
        if os.name != "nt":
            try:
                env.data_dir.chmod(0o700)  # the index contains text from private files
            except OSError:
                pass
        fresh_desktop = bool(env.lifeline) and not env.db_path.exists()
        self.db = Database(env.db_path)
        if fresh_desktop:
            self.db.update_settings({"search_scope": "web"})
        self._settings = self.db.settings()
        self.bus = Bus()
        self.vectors = VectorStore(env.vectors_path)
        self.models = ModelManager(env.models_path, self._model_changed)
        self.inference = Inference(self.models, self._settings.inference_threads)
        self.graph = Graph(self)
        self.search = SearchEngine(self)
        self.collections = Collections(self)
        self.discover = Discover(self)
        self.timeline = Timeline(self)
        self.backups = Backups(self)
        self.history = History(self)
        self.web = Web(self)
        self.saved = Saved(self)
        self.alerts = Alerts(self)
        self.assistant = Assistant(self)
        self.indexer = Indexer(self)
        self.integrity = Integrity(self)
        self.storage = Storage(self)
        self.watcher = Watcher(self)
        self._ending = threading.Event()
        self.started_at = time.time()
        self._reconcile()

    def _reconcile(self) -> None:
        """If the vector store was removed or replaced, embed again."""
        for r in self.db.all("SELECT space, model, SUM(vectors) n FROM embeddings GROUP BY space, model"):
            if r["n"] and self.vectors.count(r["space"], r["model"]) == 0:
                log.warning("Vectors for %s are missing; they will be rebuilt", r["model"])
                self.db.run("DELETE FROM embeddings WHERE space=? AND model=?", (r["space"], r["model"]))

    def start(self) -> None:
        if self.env.auto_add_library:
            # Each mounted folder is added once. If the user removes it from
            # the library, it does not come back by itself.
            roots = [str(r) for r in self.env.roots]
            known = self.db.get_state("mounted_roots")
            if known is None:
                known = roots[:1] if self.db.get_state("library_added") or self.db.scalar("SELECT 1 FROM folders") else []
            for root in roots:
                if root not in known and os.path.isdir(root):
                    try:
                        self.add_folder(root, scan=False)
                    except ValueError as exc:
                        log.warning("A mounted folder was not added: %s", exc)
                    known.append(root)
            self.db.set_state("mounted_roots", known)
            self.db.set_state("library_added", True)
        self.storage.poll()
        self.indexer.start()
        self.indexer.request_scan()
        self.watcher.start()
        threading.Thread(target=self._upkeep, name="upkeep", daemon=True).start()

    def _upkeep(self) -> None:
        """Quiet regular work: backups and the topics the user follows."""
        while not self._ending.wait(60):
            for what in (self.backups.tick, self.alerts.tick, self.integrity.tick):
                try:
                    what()
                except Exception:
                    log.exception("Upkeep")

    def add_pages_folder(self) -> None:
        """The folder for kept web pages is ours, so it needs no permission."""
        p = self.env.pages_path
        if not self.db.scalar("SELECT 1 FROM folders WHERE path=?", (str(p),)):
            self.db.run("INSERT INTO folders(path,label,added_at,kind) VALUES (?,?,?,'pages')", (str(p), "Saved web pages", time.time()))
            self.watcher.refresh()
        self.indexer.request_scan(self.db.scalar("SELECT id FROM folders WHERE path=?", (str(p),)))

    def stop(self) -> None:
        self._ending.set()
        self.watcher.stop()
        self.web.stop()
        self.indexer.stop()
        self.db.close()

    # -- settings ------------------------------------------------------------
    @property
    def settings(self) -> UserSettings:
        return self._settings

    def update_settings(self, patch: dict) -> UserSettings:
        old = self._settings
        self._settings = self.db.update_settings(patch)
        new = self._settings
        index_keys = {k for k in patch if getattr(old, k) != getattr(new, k)}
        if index_keys & {"workers", "inference_threads", "max_file_mb", "index_hidden", "follow_symlinks", "excluded_dirs", "excluded_extensions", "index_archives"}:
            self.indexer.settings_changed()
        if index_keys & {"text_model", "image_model"}:
            self.db.run("UPDATE files SET graph_dirty=1")
            self.indexer.models_changed()
        if "graph_similarity" in index_keys:
            self.db.run("UPDATE files SET graph_dirty=1")
            self.indexer.models_changed()
        if "keep_text_history" in index_keys and not new.keep_text_history:
            self.db.run("UPDATE file_versions SET text_snapshot=NULL")
        return new

    def _model_changed(self, model_id: str) -> None:
        self.inference.unload(model_id)
        kind = REGISTRY[model_id].kind
        s = self.settings
        # First text model installed becomes the active one.
        if kind == "text" and self.models.installed(model_id) and not self.models.installed(s.text_model):
            self._settings = self.db.update_settings({"text_model": model_id})
        self.bus.publish("models", {"id": model_id})
        self.indexer.models_changed()

    def knowledge_pass(self, gate: Callable[[], None], note: Callable[[str], None]) -> None:
        # Files indexed by an earlier version were not looked at for this yet.
        while rows := self.db.all("SELECT id FROM contents WHERE id NOT IN (SELECT content_id FROM content_private WHERE version=?) LIMIT 200", (private.VERSION,)):
            gate()
            with self.db.tx() as con:
                for r in rows:
                    private.note(con, r["id"], [x[0] for x in con.execute("SELECT text FROM chunks WHERE content_id=?", (r["id"],))])
        analysed = linked = 0
        while n := self.graph.analyse(gate, note, limit=200):
            # In portions, so that a large library has a graph to show long
            # before its last file is analysed.
            analysed += n
            linked += self.graph.update(gate, note)
        linked += self.graph.update(gate, note)
        if analysed or linked or self.db.get_state("suggestions_stale", True):
            note("collection suggestions")
            self.collections.refresh(gate)
            self.db.set_state("suggestions_stale", False)

    # -- activity ------------------------------------------------------------
    def record(self, con: sqlite3.Connection, kind: str, file_id: int | None, detail: dict | None = None) -> None:
        if kind in ("opened", "previewed") and not self.settings.record_activity:
            return
        f = con.execute("SELECT name, path, category FROM files WHERE id=?", (file_id,)).fetchone() if file_id else None
        con.execute("INSERT INTO activity(type,at,file_id,name,path,category,detail) VALUES (?,?,?,?,?,?,?)",
                    (kind, time.time(), file_id, f["name"] if f else None, f["path"] if f else None, f["category"] if f else None, json.dumps(detail or {})))

    # -- files ---------------------------------------------------------------
    def thumb_path(self, sha: str) -> Path:
        return self.env.thumbs_path / sha[:2] / f"{sha}.webp"

    def file_path(self, file_id: int):
        """The real path of an indexed file, checked against its folder.

        The API only accepts ids, and this check stops a link that was swapped
        in after indexing from reaching outside the chosen folder."""
        r = self.db.one("SELECT f.*, d.path AS root FROM files f JOIN folders d ON d.id=f.folder_id WHERE f.id=?", (file_id,))
        if not r:
            raise KeyError(file_id)
        if not self.storage.valid(r["folder_id"], r["root"]):
            raise FileNotFoundError(r["path"])
        real, root = os.path.realpath(r["path"]), os.path.realpath(r["root"])
        try:
            inside = os.path.commonpath([real, root]) == root
        except ValueError:
            inside = False
        if not inside:
            raise PermissionError(r["path"])
        if not os.path.isfile(real):
            raise FileNotFoundError(r["path"])
        return r, Path(real)

    # -- folders -------------------------------------------------------------
    def check_folder(self, raw: str) -> Path:
        if not raw or "\x00" in raw:
            raise FolderError("Choose a folder")
        p = Path(raw).expanduser()
        if p.root and p == Path(p.anchor):
            raise FolderError("Use automatic discovery to index a whole drive")
        if not p.is_absolute():
            raise FolderError("Enter the full path of the folder")
        p = Path(os.path.normpath(p))
        real = Path(os.path.realpath(p))
        if not real.is_dir():
            raise FolderError("This folder does not exist, or MindSearch cannot open it")
        if self.env.mode == "docker":
            roots = [Path(os.path.realpath(r)) for r in self.env.roots]
            if not any(real == r or r in real.parents for r in roots):
                raise FolderError("Docker can only see folders mounted into the container. Mount this folder in docker-compose.yml first.")
            p = real
        if self.env.lifeline and any(forbidden(part) for part in real.parts[1:]):
            raise FolderError("This location is protected from indexing")
        if real == Path(real.anchor):
            raise FolderError("Choose a folder rather than a whole drive")
        data = Path(os.path.realpath(self.env.data_dir))
        if real == data or data in real.parents or real in data.parents and self.env.mode == "docker":
            raise FolderError("This is where MindSearch keeps its own data")
        for r in self.db.all("SELECT path, label FROM folders WHERE kind IN ('folder','drive','file')"):
            o = Path(r["path"])
            if o == p:
                raise FolderError("This folder is already in your library")
            if o in p.parents:
                raise FolderError(f"This folder is already covered by “{r['label']}”")
            if p in o.parents:
                raise FolderError(f"This folder contains “{r['label']}”, which is already in your library. Remove that one first.")
        return p

    def import_path(self, raw: str) -> int:
        path = Path(raw)
        if path.is_dir():
            return self.add_folder(raw)
        if not path.is_absolute() or not path.is_file() or path.is_symlink():
            raise FolderError("Choose a local file")
        real = path.resolve()
        if any(forbidden(part) for part in real.parts[1:]) or self.env.data_dir in real.parents:
            raise FolderError("This location is protected from indexing")
        st = real.stat()
        if getattr(st, "st_file_attributes", 0) & 0x441406 or getattr(st, "st_flags", 0) & 0x40000000:
            raise FolderError("Only local, visible files can be imported")
        for row in self.db.all("SELECT id,path FROM folders"):
            if Path(row["path"]) in real.parents or Path(row["path"]) == real:
                self.indexer.request_scan(row["id"])
                return row["id"]
        fid = self.db.run("INSERT INTO folders(path,label,added_at,kind) VALUES (?,?,?,'file')",
                          (str(real), real.name, time.time()))
        self.storage.bind(fid, real)
        self.indexer.request_scan(fid)
        self.bus.publish("library", {"reason": "folder"})
        return fid

    def add_folder(self, raw: str, scan: bool = True) -> int:
        p = self.check_folder(raw)
        fid = self.db.run("INSERT INTO folders(path,label,added_at) VALUES (?,?,?)", (str(p), p.name or str(p), time.time()))
        self.storage.bind(fid, p)
        self.watcher.refresh()
        if scan:
            self.indexer.request_scan(fid)
        self.bus.publish("library", {"reason": "folder"})
        return fid

    def remove_folder(self, fid: int) -> None:
        """Forget a folder and everything derived from it. Files on disk stay."""
        self.db.run("UPDATE volumes SET excluded=1 WHERE folder=?", (fid,))
        with self.indexer.lock:
            ids = [r[0] for r in self.db.all("SELECT id FROM files WHERE folder_id=?", (fid,))]
            root = self.db.scalar("SELECT path FROM folders WHERE id=?", (fid,))
            if root is None:
                raise KeyError(fid)
            prefix = root.rstrip("/\\") + os.sep
            with self.db.tx() as con:
                con.execute("DELETE FROM activity WHERE substr(path,1,?)=?", (len(prefix), prefix))
                con.execute("DELETE FROM processing_errors WHERE substr(path,1,?)=?", (len(prefix), prefix))
                # Quoted passages in old answers came from these files too.
                con.execute("UPDATE citations SET passage='' WHERE file_id IN (SELECT id FROM files WHERE folder_id=?)", (fid,))
            self.indexer.remove_files(ids, record=False)
            self.db.run("DELETE FROM folders WHERE id=?", (fid,))
            self.db.set_state(f"mount_{fid}", None)
            self.db.run("DELETE FROM graph_nodes WHERE type='project' AND (key=? OR substr(key,1,?)=?)", (root, len(prefix), prefix))
            self.graph.prune()
            self.db.run("DELETE FROM collection_suggestions WHERE status='pending' AND id NOT IN (SELECT suggestion_id FROM suggestion_files)")
            self.db.set_state("suggestions_stale", True)
            self.vectors.optimize(force=True)
            if root == str(self.env.pages_path):
                shutil.rmtree(self.env.pages_path, ignore_errors=True)  # copies that MindSearch made itself
                self.db.run("UPDATE web_items SET file_path=NULL")
        self.backups.outdated()
        self.watcher.refresh()
        self.indexer.models_changed()
        self.bus.publish("library", {"reason": "folder"})

    def folders(self) -> list[dict]:
        out = []
        for f in self.db.all("SELECT * FROM folders ORDER BY label COLLATE NOCASE"):
            timing = self.db.one("""SELECT min(t.started) AS first, max(t.finished) AS last,
                avg(t.finished-t.started) AS avg_seconds, count(t.finished) AS completed,
                count(*)-count(t.finished) AS active
                FROM files r JOIN file_timing t ON t.file_id=r.id WHERE r.folder_id=? AND t.job=(
                    SELECT max(x.job) FROM files y JOIN file_timing x ON y.id=x.file_id WHERE y.folder_id=?)""", (f["id"],f["id"]))
            elapsed = ((time.time() if timing["active"] else timing["last"]) - timing["first"]) if timing["first"] else None
            st = {r[0]: (r[1], r[2]) for r in self.db.all("SELECT status, COUNT(*), COALESCE(SUM(size),0) FROM files WHERE folder_id=? GROUP BY status", (f["id"],))}
            out.append({
                "elapsed": elapsed, "avg_seconds": timing["avg_seconds"], "per_minute": 60*timing["completed"]/elapsed if elapsed and elapsed>0 else None,
                "id": f["id"], "path": f["path"], "label": f["label"], "paused": bool(f["paused"]), "available": bool(f["available"]), "note": f["note"], "kind": f["kind"], "added_at": f["added_at"], "last_scan_at": f["last_scan_at"],
                "excluded_dirs": json.loads(f["excluded_dirs"]), "excluded_extensions": json.loads(f["excluded_extensions"]),
                "files": sum(v[0] for v in st.values()), "size": sum(v[1] for v in st.values()), "status": {k: v[0] for k, v in st.items()},
            })
        return out

    # -- privacy -------------------------------------------------------------
    def cleanup_uploads(self, all_: bool = False) -> int:
        limit = time.time() - self.settings.upload_retention_minutes * 60
        n = 0
        for p in self.env.uploads_path.iterdir():
            if p.is_file() and (all_ or p.stat().st_mtime < limit):
                p.unlink(missing_ok=True)
                n += 1
        return n

    def clear_thumbnails(self) -> None:
        shutil.rmtree(self.env.thumbs_path, ignore_errors=True)
        self.env.thumbs_path.mkdir(parents=True, exist_ok=True)

    def reset_index(self) -> None:
        """Delete all indexed content and folders. Original files, settings and
        downloaded models are not touched."""
        with self.indexer.lock:
            self.indexer._vec_text.clear()
            self.indexer._vec_image.clear()
            with self.db.tx() as con:
                for t in ("graph_edges", "graph_nodes", "collection_suggestions", "citations", "messages", "conversations", "activity", "search_history", "saved_searches",
                          "processing_errors", "index_jobs", "collections", "web_items", "web_alerts", "files", "contents", "folders", "names_fts"):
                    con.execute(f"DELETE FROM {t}")
            self.vectors.drop_all()
            self.clear_thumbnails()
            self.cleanup_uploads(all_=True)
            shutil.rmtree(self.env.pages_path, ignore_errors=True)
            self.backups.drop()
            self.db.set_state("library_added", True)
            self.db.con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            self.db.con.execute("VACUUM")
        self.watcher.refresh()
        self.bus.publish("library", {"reason": "reset"})

    # -- diagnostics ---------------------------------------------------------
    def stats(self) -> dict:
        d = self.db
        cats = {r[0]: r[1] for r in d.all("SELECT category, COUNT(*) FROM files WHERE status='indexed' GROUP BY category")}
        st = {r[0]: r[1] for r in d.all("SELECT status, COUNT(*) FROM files GROUP BY status")}
        s = self.settings
        return {
            "folders": d.scalar("SELECT COUNT(*) FROM folders"), "files": sum(st.values()), "status": st, "categories": cats, "size": d.scalar("SELECT COALESCE(SUM(size),0) FROM files WHERE status='indexed'"),
            "passages": d.scalar("SELECT COUNT(*) FROM chunks"), "images": d.scalar("SELECT COUNT(*) FROM images"), "scanned_text": d.scalar("SELECT COUNT(DISTINCT content_id) FROM ocr_results"),
            "text_vectors": self.vectors.count("text", s.text_model), "image_vectors": self.vectors.count("image", s.image_model),
            "waiting_for_text_model": d.scalar("SELECT COUNT(*) FROM contents c WHERE NOT EXISTS (SELECT 1 FROM embeddings e WHERE e.content_id=c.id AND e.space='text' AND e.model=?)", (s.text_model,)),
            "last_indexed_at": d.scalar("SELECT MAX(last_indexed_at) FROM files"),
            "last_scan_at": d.scalar("SELECT MAX(last_scan_at) FROM folders"),
            "auto_storage": bool(d.get_state("auto_storage", False)),
            "abilities": self.search.abilities(),
        }

    def diagnostics(self) -> dict:
        import psutil

        me = psutil.Process()
        kids = me.children(recursive=True)

        def rss(p) -> int:
            try:
                return p.memory_info().rss
            except psutil.Error:
                return 0

        def tree(p: Path) -> int:
            return sum(f.stat().st_size for f in p.rglob("*") if f.is_file()) if p.exists() else 0

        lat = [r[0] for r in self.db.all("SELECT took_ms FROM search_history ORDER BY id DESC LIMIT 100")]
        lat.sort()
        jobs = [dict(r) for r in self.db.all("SELECT processed, finished_at-started_at AS seconds FROM index_jobs WHERE status='completed' AND processed>=10 ORDER BY id DESC LIMIT 5")]
        db = sum(Path(str(self.env.db_path) + x).stat().st_size for x in ("", "-wal", "-shm") if Path(str(self.env.db_path) + x).exists())
        return {
            "memory": {"server": rss(me), "workers": sum(map(rss, kids)), "worker_count": len(kids), "system_total": psutil.virtual_memory().total, "system_available": psutil.virtual_memory().available},
            "cpu": {"cores": psutil.cpu_count(), "server_percent": me.cpu_percent(interval=0.15)}, "models_loaded": self.inference.loaded(),
            "disk": {"database": db, "vectors": tree(self.env.vectors_path), "thumbnails": tree(self.env.thumbs_path), "models": tree(self.env.models_path), "free": shutil.disk_usage(self.env.data_dir).free},
            "search_ms": {"count": len(lat), "median": round(lat[len(lat) // 2], 1) if lat else None, "p95": round(lat[int(len(lat) * 0.95) - 1 if len(lat) > 1 else 0], 1) if lat else None},
            "indexing": [{"files": j["processed"], "seconds": round(j["seconds"], 1), "files_per_second": round(j["processed"] / max(j["seconds"], 0.1), 2)} for j in jobs],
            "uptime": round(time.time() - self.started_at), "threads": threading.active_count(),
        }
