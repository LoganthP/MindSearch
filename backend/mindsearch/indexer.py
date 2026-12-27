"""Folder scanning and the indexing pipeline.

One orchestrator thread owns all index writes. Extraction happens in worker
processes; embedding happens here in batches. The queue is the ``files`` table
(status = 'pending'), so an interrupted run continues where it stopped.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
from .storage import forbidden
import re
import sqlite3
import stat
import tempfile
import threading
import time
from collections import deque
from concurrent.futures import FIRST_COMPLETED, Future, ProcessPoolExecutor, ThreadPoolExecutor, wait
from concurrent.futures.process import BrokenProcessPool
from multiprocessing import get_context
from pathlib import Path
from typing import TYPE_CHECKING, Any

import numpy as np

from . import private, worker
from .extract import EXT_CATEGORY, EXTRACTOR_VERSION, LANGUAGE_BY_EXT, Extracted, Options
from .textutil import Chunk, chunk_blocks, name_words

if TYPE_CHECKING:
    from .core import Core

log = logging.getLogger("mindsearch.indexer")
FILE_TIMEOUT = 240
VECTOR_FLUSH = 48
QUIET = 1.5  # seconds a file must rest before it is read
RETRY_AFTER = (2, 8, 30)  # for files that another program holds open
UNFINISHED = re.compile(r"\.(?:tmp|temp|part|partial|crdownload|download|swp|swo|lock)$|~$|^\.?~|^~\$", re.I)
STAGES = ("discover", "read", "recognise", "understand", "store", "connect")


LOCKED = "Another program is using this file, or MindSearch lacks permission to read it"
TROUBLE = {"read": "could not be read", "store": "could not be stored", "understand": "have no meaning index yet", "connect": "could not be linked"}


class Cancelled(Exception):
    pass


def _why(exc: BaseException) -> str:
    t = str(exc).lower()
    if "disk is full" in t or "no space" in t:
        return "the disk is full"
    if "locked" in t or "busy" in t:
        return "the database is busy"
    if isinstance(exc, PermissionError):
        return "no permission to write its data"
    return type(exc).__name__


def _hash(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb", buffering=0) as fh:
        while block := fh.read(1 << 20):
            h.update(block)
    return h.hexdigest()


def _created(st: os.stat_result) -> float | None:
    """Creation time where the operating system records one."""
    if hasattr(st, "st_birthtime"):
        return st.st_birthtime
    return st.st_ctime if os.name == "nt" else None  # on Linux ctime is not creation time


def _is_hidden(e: os.DirEntry) -> bool:
    if e.name.startswith(".") or e.name.startswith("~$"):
        return True
    if os.name == "nt":
        attrs = e.stat(follow_symlinks=False).st_file_attributes
        return bool(attrs & (stat.FILE_ATTRIBUTE_HIDDEN | stat.FILE_ATTRIBUTE_SYSTEM))
    return False


class Indexer:
    def __init__(self, core: "Core"):
        self.core = core
        self.db = core.db
        self.lock = threading.RLock()  # held while one file is committed
        self._wake = threading.Condition()
        self._scan: set[int] = set()
        self._stop = threading.Event()
        self._cancel = threading.Event()
        self.folder: dict | None = None  # the one being checked or read
        self._retry_knowledge = True
        self._thread: threading.Thread | None = None
        self._pool: ProcessPoolExecutor | None = None
        self._hash_pool: ThreadPoolExecutor | None = None
        self._text_batch = []
        self._image_batch = []
        self._vec_text: list[tuple[int, list[int], np.ndarray]] = []
        self._vec_image: list[tuple[int, list[int], np.ndarray]] = []
        self._last_flush = time.monotonic()
        self._progress = tempfile.TemporaryDirectory(prefix="mindsearch-progress-")
        self.paused = bool(self.db.get_state("paused", False))
        self.job: dict[str, Any] | None = None
        self.current: dict[int, dict] = {}
        self.stage: str | None = None
        self._kind: str | None = None  # set by a rebuild
        self.stage_detail: str | None = None
        self._estimate_cache = (0.0, {})
        self._ticks: deque[float] = deque(maxlen=400)
        self._last_emit = 0.0
        self._last_saved = 0.0
        self._later: dict[int, tuple[float, int]] = {}  # files to look at again: when, tries so far
        self._trouble = 0  # runs in a row that ended in an unexpected error
        self._again_at = 0.0
        # A run that was cut off, by a crash or by closing the program, goes on
        # as the same run, with the progress it had written down.
        self._seen: dict[int, tuple[int, int]] = {}  # size and date of a file when its reading began
        self._unfinished = self.db.one("SELECT * FROM index_jobs WHERE status IN ('running','interrupted') AND id=(SELECT MAX(id) FROM index_jobs)")
        self.db.run("UPDATE index_jobs SET status='interrupted', finished_at=COALESCE(updated_at, started_at) WHERE status='running'")

    # -- lifecycle ----------------------------------------------------------
    def start(self) -> None:
        self._thread = threading.Thread(target=self._run, name="indexer", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self.wake()
        if self._thread:
            self._thread.join(timeout=20)
        self._kill_pool()
        hp, self._hash_pool = self._hash_pool, None
        if hp:
            hp.shutdown(wait=False, cancel_futures=True)

    def wake(self) -> None:
        with self._wake:
            self._wake.notify_all()

    def _kill_pool(self) -> None:
        pool, self._pool = self._pool, None
        if pool:
            for p in list((getattr(pool, "_processes", None) or {}).values()):
                p.kill()
            pool.shutdown(wait=False, cancel_futures=True)

    def _executor(self) -> ProcessPoolExecutor:
        if self._pool is None:
            self._pool = ProcessPoolExecutor(
                max_workers=self.core.settings.workers, mp_context=get_context("spawn"), initializer=worker.init_worker, max_tasks_per_child=500
            )
        return self._pool

    def settings_changed(self) -> None:
        with self.lock:
            self._kill_pool()
        self.core.inference.set_threads(self.core.settings.inference_threads)
        self.request_scan()

    # -- controls -----------------------------------------------------------
    def request_scan(self, folder_id: int | None = None) -> None:
        with self._wake:
            self._scan |= {folder_id} if folder_id else {r["id"] for r in self.db.all("SELECT id FROM folders")}
            self._wake.notify_all()

    def pause(self) -> None:
        self.paused = True
        self.db.set_state("paused", True)
        self.emit(True)

    def resume(self) -> None:
        self.paused = False
        self.db.set_state("paused", False)
        self.wake()
        self.emit(True)

    def cancel(self) -> int:
        """Drop everything still waiting. Files already indexed stay indexed."""
        self._cancel.set()
        self._later.clear()
        n = self.db.run("UPDATE files SET status='skipped', reason='Cancelled by you' WHERE status='pending'")
        self.wake()
        return n

    def retry(self, file_id: int | None = None) -> int:
        where, args = ("AND id=?", (file_id,)) if file_id else ("", ())
        n = self.db.run(f"UPDATE files SET status='pending', attempts=0, reason=NULL WHERE (status='failed' OR reason='Cancelled by you') {where}", args)
        self.db.run("DELETE FROM processing_errors WHERE file_id=?" if file_id else
                    "DELETE FROM processing_errors WHERE file_id IN (SELECT id FROM files WHERE status='pending')", args)
        if file_id:
            self._later.pop(file_id,None)
        else:
            self._later.clear()
        self._trouble, self._again_at = 0, 0.0
        self.wake()
        return n

    def rebuild(self, folder_id: int | None = None) -> None:
        """Forget extracted content and read every file again. Collections,
        favourites and tags belong to files and are kept."""
        with self.lock:
            where, args = ("folder_id=?", (folder_id,)) if folder_id else ("1", ())
            self.db.run(f"UPDATE files SET content_id=NULL, status='pending', attempts=0, reason=NULL WHERE status!='unsupported' AND {where}", args)
            self.collect_garbage()
            self.db.run(f"DELETE FROM processing_errors WHERE file_id IN (SELECT id FROM files WHERE {where})", args)
        self._trouble, self._again_at = 0, 0.0
        self._kind = "rebuild"
        self.request_scan(folder_id)

    # -- status -------------------------------------------------------------
    def pending(self) -> int:
        return self.db.scalar("SELECT COUNT(*) FROM files f JOIN folders d ON d.id=f.folder_id WHERE f.status='pending' AND NOT d.paused AND d.available") or 0

    def estimates(self):
        """Predict only represented size/type buckets, calibrated by recent wall throughput."""
        now = time.monotonic()
        current_job = self.job
        if not current_job or self.paused:
            return {}
        if now < self._estimate_cache[0]:
            return self._estimate_cache[1]
        job = current_job["id"]
        samples = self.db.all("""
            SELECT folder_id,ext,size,t.finished-t.started AS cost,t.finished
            FROM file_timing t JOIN files f ON f.id=t.file_id
            WHERE t.job=? AND t.finished IS NOT NULL AND t.started IS NOT NULL
            ORDER BY t.finished DESC LIMIT 160""", (job,))
        result = {}
        bucket = lambda size: 0 if size < 65536 else 1 if size < 1048576 else 2 if size < 10485760 else 3
        costs = {}
        for r in samples:
            costs.setdefault((r["ext"],bucket(r["size"])), []).append(r["cost"])
        for item in list(self.current.values()):
            group = costs.get((Path(item["name"]).suffix.lower(), bucket(item["size"])), [])
            item["expected"] = sum(group)/len(group) if len(group) >= 3 else None
        if len(samples) >= 8:
            span = samples[0]["finished"] - samples[-1]["finished"]
            total = sum(r["cost"] for r in samples[:-1])
            if span > 0.2 and total > 0:
                remaining = self.db.all("""SELECT f.folder_id,ext,
                    CASE WHEN size<65536 THEN 0 WHEN size<1048576 THEN 1 WHEN size<10485760 THEN 2 ELSE 3 END AS bucket,
                    count(*) AS n FROM files f JOIN folders d ON d.id=f.folder_id
                    WHERE status='pending' AND NOT d.paused AND d.available GROUP BY f.folder_id,ext,bucket""")
                for r in remaining:
                    fid = r["folder_id"]
                    group = costs.get((r["ext"],r["bucket"]),[])
                    if len(group)<2 or result.get(fid,0) is None:
                        result[fid] = None
                    else:
                        result[fid] = result.get(fid,0) + r["n"]*sum(group)/len(group)*span/total
                if result and None not in result.values():
                    result[0] = sum(result.values())
        self._estimate_cache = (now+3, result)
        return result

    def status(self) -> dict:
        now = time.monotonic()
        recent = [t for t in self._ticks if now - t < 30]
        rate = len(recent) / max(now - recent[0], 1.0) if len(recent) >= 3 else None
        waiting = self.pending()
        estimates = self.estimates() if waiting else {}
        eta = max(1,round(estimates[0])) if estimates.get(0) else None
        state = "paused" if self.paused else ("working" if (self.stage or waiting > 0) else "idle")
        return {
            "folder_eta": estimates, "state": state, "stage": self.stage, "stage_detail": self.stage_detail, "job": self.job, "waiting": waiting,
            "deferred": len(self._later), "trouble": self._trouble, "retry_at": self._again_at if self._trouble else None,
            "folder": self.folder if state != "idle" else None, "started_at": self.job["started_at"] if self.job else None,
            "current": sorted(self.current.values(), key=lambda c: c["started"]), "rate": round(rate, 2) if rate else None, "eta_seconds": eta,
        }

    def emit(self, force: bool = False) -> None:
        now = time.monotonic()
        if force or now - self._last_emit > 0.4:
            self._last_emit = now
            self.core.bus.publish("index", self.status())
        if self.job and (force or now - self._last_saved > 1):
            self._save_job()

    def _set_stage(self, stage: str | None, detail: str | None = None) -> None:
        changed = stage != self.stage
        self.stage, self.stage_detail = stage, detail
        self.emit(changed)

    # -- main loop ----------------------------------------------------------
    def _gate(self) -> None:
        """Stop here while paused; raise if asked to stop or cancel."""
        while self.paused and not self._stop.is_set() and not self._cancel.is_set():
            with self._wake:
                self._wake.wait(1)
        if self._stop.is_set() or self._cancel.is_set():
            raise Cancelled

    def _run(self) -> None:
        self.core.integrity.at_start()
        while not self._stop.is_set():
            if self._trouble and time.time() < self._again_at and not self._cancel.is_set():
                with self._wake:
                    self._wake.wait(1)
                continue
            try:
                self._cycle()
                self._trouble, self._again_at = 0, 0.0
            except Cancelled:
                self._cancel.clear()
                if not self._stop.is_set():
                    self._flush_vectors()
                    if self._unfinished:
                        self._begin("update")
                    self._finish("cancelled")
            except Exception as exc:
                # Not the fault of one file: a full disk, a locked database. Wait
                # longer every time, and go on with the same run.
                log.exception("Indexing cycle failed")
                self._trouble += 1
                self._again_at = time.time() + min(600, 5 * 3 ** (self._trouble - 1))
                self._pause_job("failed", f"Stopped by an unexpected problem ({_why(exc)}). It goes on by itself in a moment, from where it was.")
            self.current.clear()
            self._set_stage(None)
            with self._wake:
                if not (self._scan or self._stop.is_set()) and (self.paused or not (self._retry_knowledge or self.pending())):
                    self._wake.wait(timeout=30)
        self._flush_vectors()
        self._pause_job("interrupted", None)

    def _cycle(self) -> None:
        while True:
            with self._wake:
                ids, self._scan = self._scan, set()
            if self._unfinished:
                self._begin("update")
            if ids:
                self._gate()
                self.scan(ids)
            if self.pending():
                self._process()
                continue
            if not ids and not self._scan:
                break
        if self.paused:
            return
        # Taken before the work, so that a model installed meanwhile gets its own turn.
        again, self._retry_knowledge = self._retry_knowledge, False
        changed = self._backfill()
        if changed or self.job or again:
            self._set_stage("connect")
            self.core.knowledge_pass(self._gate, lambda d: self._set_stage("connect", d))
            self.core.vectors.optimize()
        if self.job and self.core.models.installed(self.core.settings.text_model):
            self.job["problems"].pop("understand", None)
            if n := self.db.scalar("SELECT COUNT(*) FROM contents c WHERE NOT EXISTS (SELECT 1 FROM embeddings e WHERE e.content_id=c.id AND e.space='text' AND e.model=?)", (self.core.settings.text_model,)):
                self._problem("understand", n)
        self._seen.clear()
        self._finish("completed")

    COUNTS = ("discovered", "processed", "skipped", "failed", "removed")

    def _begin(self, kind: str, folder_id: int | None = None) -> None:
        if self.job is not None:
            return
        old, self._unfinished = self._unfinished, None
        self._estimate_cache = (0.0, {})
        self._ticks.clear()
        if old is not None:
            self.db.run("UPDATE index_jobs SET status='running', finished_at=NULL, detail=NULL, retries=retries+1, updated_at=? WHERE id=?", (time.time(), old["id"]))
            self.job = {"id": old["id"], "kind": old["kind"], **{k: old[k] for k in self.COUNTS}, "started_at": old["started_at"], "retries": old["retries"] + 1, "steps": json.loads(old["steps"]), "problems": json.loads(old["problems"])}
            return
        kind, self._kind = self._kind or kind, None
        now = time.time()
        jid = self.db.run("INSERT INTO index_jobs(kind, folder_id, status, started_at, updated_at) VALUES (?,?,'running',?,?)", (kind, folder_id, now, now))
        self.job = {"id": jid, "kind": kind, **dict.fromkeys(self.COUNTS, 0), "started_at": now, "retries": 0, "steps": {}, "problems": {}}

    def _count(self, **kw: int) -> None:
        if self.job:
            for k, v in kw.items():
                self.job[k] += v

    def _step(self, **kw: int) -> None:
        """How many files went through each stage of the work, really counted."""
        if self.job:
            for k, v in kw.items():
                self.job["steps"][k] = self.job["steps"].get(k, 0) + v

    def _problem(self, stage: str, n: int = 1) -> None:
        if self.job:
            self.job["problems"][stage] = self.job["problems"].get(stage, 0) + n

    def _save_job(self, **more: Any) -> None:
        if job := self.job:
            self._last_saved = time.monotonic()
            have = {**{k: job[k] for k in self.COUNTS}, "steps": json.dumps(job["steps"]), "problems": json.dumps(job["problems"]), "stage": self.stage, "updated_at": time.time(), **more}
            self.db.run(f"UPDATE index_jobs SET {','.join(f'{k}=?' for k in have)} WHERE id=?", (*have.values(), job["id"]))

    def _pause_job(self, status: str, detail: str | None) -> None:
        """Put the run aside, to go on with it later."""
        if self.job:
            try:
                self._save_job(status=status, finished_at=time.time(), detail=detail)
                self._unfinished = self.db.one("SELECT * FROM index_jobs WHERE id=?", (self.job["id"],))
            except Exception:
                log.exception("The run could not be written down")
            self.job = None
        self.emit(True)

    def _finish(self, status: str, detail: str | None = None) -> None:
        if job := self.job:
            if status == "completed" and (job["failed"] or job["problems"]) and not detail:
                parts = [f"{n} {'file' if n == 1 else 'files'} {TROUBLE.get(k, k)}" for k, n in job["problems"].items()]
                detail = "; ".join(parts) or None
            self._save_job(status=status, finished_at=time.time(), detail=detail, stage=None)
            self.job = None
            self.core.bus.publish("library", {"reason": "job", "job": {**job, "status": status}})
        self.emit(True)

    # -- scanning -----------------------------------------------------------
    def walk(self, root: Path, excluded_dirs: set[str], unreadable: list[str], automatic=False):
        """Yield (DirEntry, stat). Never follows links out of the folder."""
        s = self.core.settings
        root_real = os.path.realpath(root)
        visited: set[str] = {root_real}
        stack = [str(root)]
        lowered = {d.lower() for d in excluded_dirs}
        omit = {os.path.normcase(r[0]) for r in self.db.all("SELECT path FROM folders WHERE kind!='drive'")} if automatic else set()
        omit.add(os.path.normcase(str(self.core.env.data_dir)))
        if os.getenv("MINDSEARCH_BUNDLE_DIR"):
            omit.add(os.path.normcase(os.environ["MINDSEARCH_BUNDLE_DIR"]))
        home = Path.home()
        guard = threading.Lock()
        def inspect(d):
            children, files = [], []
            try:
                entries = list(os.scandir(d))
            except OSError:
                unreadable.append(d)
                return children, files
            for e in entries:
                try:
                    if automatic or self.core.env.lifeline:
                        if forbidden(e.name) or os.path.normcase(e.path) in omit:
                            continue
                        if automatic and Path(d).name.lower() == "users" and Path(e.path) != home:
                            continue
                        info = e.stat(follow_symlinks=False)
                        if (getattr(info, "st_file_attributes", 0) & 0x441406
                                or getattr(info, "st_flags", 0) & 0x40000000 or e.is_symlink()):
                            continue
                    if not s.index_hidden and _is_hidden(e):
                        continue
                    link = e.is_symlink() or (hasattr(e, "is_junction") and e.is_junction())
                    if link:
                        if not s.follow_symlinks:
                            continue
                        real = os.path.realpath(e.path)
                        if os.path.commonpath([root_real, real]) != root_real:
                            continue  # points outside the folder the user chose
                    if e.is_dir():
                        rel = os.path.relpath(e.path, root).replace(os.sep, "/").lower()
                        if e.name.lower() in lowered or rel in lowered:
                            continue
                        real = os.path.realpath(e.path) if s.follow_symlinks else e.path
                        if s.follow_symlinks:
                            with guard:
                                if real in visited:
                                    continue
                                visited.add(real)
                        children.append(e.path)
                    elif e.is_file():
                        files.append((e, e.stat()))
                except (OSError, ValueError):
                    unreadable.append(e.path)

            return children, files

        slots = min(4, s.workers)
        with ThreadPoolExecutor(max_workers=slots, thread_name_prefix="discovery") as pool:
            pending = deque()
            while stack or pending:
                if self._thread is threading.current_thread():
                    self._gate()
                while stack and len(pending) < slots:
                    pending.append(pool.submit(inspect, stack.pop()))
                children, files = pending.popleft().result()
                stack.extend(children)
                yield from files

    def scan(self, ids: set[int]) -> None:
        """Compare folders with what is known about them.

        First every folder is looked at, then the changes are written. Only so
        can a file that moved from one folder to another be recognised."""
        looks = [x for x in (self._look(i) for i in sorted(ids)) if x]
        if any(k["missing"] for k in looks):  # it may have gone to a folder that nobody asked about
            others = {r["id"] for r in self.db.all("SELECT id FROM folders WHERE NOT paused AND available")} - {k["folder"]["id"] for k in looks} - ids
            looks += [x for x in (self._look(i) for i in sorted(others)) if x]
        missing = [(k, r) for k in looks for r in k["missing"]]
        new = [(k, n) for k in looks for n in k["new"]]
        moved = self._match_moves(missing, new) if missing else []
        for k in looks:
            self._apply(k, [(old, item, src) for old, item, src, dst in moved if dst is k], [r for m, r in missing if m is k], [n for m, n in new if m is k])

    def scan_folder(self, folder_id: int) -> None:
        self.scan({folder_id})

    def _look(self, folder_id: int) -> dict | None:
        """What differs between one folder and the index. Changes nothing but
        the note about whether the folder can be read."""
        folder = self.db.one("SELECT * FROM folders WHERE id=?", (folder_id,))
        if not folder or folder["paused"]:
            return None
        root = Path(folder["path"])
        automatic = folder["kind"] == "drive"
        if automatic and not self.core.storage.valid(folder_id, root):
            return None
        self.folder = {"id": folder["id"], "label": folder["label"], "path": folder["path"]}
        self._set_stage("discover", folder["label"])
        known = {r["path"]: r for r in self.db.all("SELECT id, path, name, size, mtime_ns, ctime_ns, status, reason, attempts, content_id, (SELECT extractor_version FROM contents WHERE id=files.content_id) AS version FROM files WHERE folder_id=?", (folder_id,))}

        def gone(note: str) -> None:
            # A disconnected drive must not look like "everything was deleted".
            if folder["available"] or folder["note"] != note:
                self.db.run("UPDATE folders SET available=0, note=? WHERE id=?", (note, folder_id))
                self.core.bus.publish("library", {"reason": "folder"})

        if not automatic and not self.core.storage.valid(folder_id, root):
            return gone("The original volume is offline")
        single = folder["kind"] == "file"
        if single and (not root.is_file() or root.is_symlink() or root.resolve() != root):
            return gone("Imported file is unavailable")
        if not single and not root.is_dir():
            return gone("This folder cannot be reached. Its files stay in the index until it is back.")
        s = self.core.settings
        excluded = set(s.excluded_dirs) | set(json.loads(folder["excluded_dirs"]))
        no_ext = set(s.excluded_extensions) | set(json.loads(folder["excluded_extensions"]))
        seen: set[str] = set()
        unreadable: list[str] = []
        new: list[tuple] = []
        changed: list[tuple] = []
        touched: list[tuple] = []  # same size and date, but the system says something was written
        if single:
            from types import SimpleNamespace
            entries = [(SimpleNamespace(name=root.name, path=str(root)), root.stat())]
        else:
            entries = self.walk(root, excluded, unreadable, automatic)
        for n, (e, st) in enumerate(entries):
            if n % 500 == 0:
                if self._stop.is_set() or self._cancel.is_set():
                    raise Cancelled
                self._set_stage("discover", f"{folder['label']}: {n:,} files seen")
            ext = os.path.splitext(e.name)[1].lower()
            if ext in no_ext or UNFINISHED.search(e.name):
                continue
            if automatic and ext not in EXT_CATEGORY:
                continue
            seen.add(e.path)
            cat = EXT_CATEGORY.get(ext, "other")
            if cat == "other":
                status, reason = "unsupported", f"{ext or 'Files without an extension'} is not a supported type"
            elif st.st_size > s.max_file_mb << 20 and cat != "archive":
                status, reason = "skipped", f"Larger than the {s.max_file_mb} MB limit"
            elif cat == "archive" and not s.index_archives:
                status, reason = "skipped", "Archive indexing is turned off"
            else:
                status, reason = "pending", None
            old = known.get(e.path)
            if old is None:
                new.append((e, st, ext, cat, status, reason))
            elif (old["status"] == "indexed" and old["version"] != EXTRACTOR_VERSION) or old["size"] != st.st_size or old["mtime_ns"] != st.st_mtime_ns or (
                old["status"] in ("skipped", "unsupported") and (status == "pending" and old["reason"] != "Cancelled by you")
            ) or (status == "skipped" and old["status"] != "skipped"):
                changed.append((old["id"], st, status, reason))
            elif old["status"] == "failed" and old["reason"] == LOCKED and old["attempts"] < 12 and os.access(e.path, os.R_OK):
                changed.append((old["id"], st, status, reason, old["attempts"]))  # it was locked before, perhaps it is free now
            elif os.name != "nt" and status == "pending" and old["status"] == "indexed" and old["ctime_ns"] != st.st_ctime_ns:
                touched.append((old, st, e.path))
        if not self.core.storage.valid(folder_id, root):
            return None
        here = os.stat(root)
        identity = f"{here.st_dev}:{here.st_ino}"
        if known and not seen and not unreadable and folder["kind"] == "folder" and identity != folder["identity"] and not any(os.scandir(root)):
            # Not the folder that was indexed: a drive is not connected, or a
            # mount is late. Taking that for "everything was deleted" would cost
            # the user their collections and favourites.
            return gone("This folder is empty now. Its files stay in the index, in case a drive is not connected. If you emptied it yourself, remove it from the library.")
        if len(touched) > 200 and len(touched) > len(known) * 0.5 and any(o["ctime_ns"] is not None for o, _, _ in touched):
            log.info("%s: the system's change times are not dependable here", folder["label"])
            fresh = [(st.st_ctime_ns, o["id"]) for o, st, _ in touched]
        else:
            fresh = []
            for i, (o, st, path) in enumerate(touched):
                if i % 50 == 0 and (self._stop.is_set() or self._cancel.is_set()):
                    raise Cancelled
                try:  # the first time only the number is noted
                    if o["ctime_ns"] is not None and _hash(path) != self.db.scalar("SELECT sha256 FROM contents WHERE id=?", (o["content_id"],)):
                        changed.append((o["id"], st, "pending", None))
                        continue
                except OSError:
                    continue
                fresh.append((st.st_ctime_ns, o["id"]))
        # Rows below a directory we could not list are left alone.
        blocked = tuple(p + os.sep for p in unreadable) + tuple(unreadable)
        missing = [r for p, r in known.items() if p not in seen and not (blocked and p.startswith(blocked))]
        return {"folder": folder, "root": root, "new": new, "changed": changed, "fresh": fresh, "missing": missing, "unreadable": unreadable, "seen": len(seen), "identity": identity}

    def _apply(self, look: dict, moved: list, missing: list, new: list) -> None:
        """Write the changes of one folder in one transaction."""
        folder, root, now = look["folder"], look["root"], time.time()
        folder_id = folder["id"]
        with self.lock:
            if folder["kind"] == "drive" and (not self.core.storage.valid(folder_id, root)
                    or not self.db.scalar("SELECT 1 FROM folders WHERE id=? AND NOT paused", (folder_id,))):
                return
            with self.db.tx() as con:
                con.execute("UPDATE folders SET available=1, note=NULL, identity=?, last_scan_at=? WHERE id=?", (look["identity"], now, folder_id))
                con.executemany("UPDATE files SET ctime_ns=? WHERE id=?", look["fresh"])
                for old, (e, st, ext, cat, status, reason), src in moved:
                    con.execute(
                        "UPDATE files SET folder_id=?, path=?, rel_path=?, name=?, ext=?, category=?, mtime_ns=?, ctime_ns=?, fs_modified=? WHERE id=?",
                        (folder_id, e.path, os.path.relpath(e.path, root), e.name, ext, cat, st.st_mtime_ns, st.st_ctime_ns, st.st_mtime, old["id"]),
                    )
                    self._name_index(con, old["id"], e.name, os.path.dirname(os.path.relpath(e.path, root)))
                    self.core.record(con, "renamed", old["id"], {"from": old["path"], "to": e.path, **({"folder": folder["label"]} if src is not look else {})})
                    con.execute("DELETE FROM graph_edges WHERE file_id=? AND type IN ('BELONGS_TO','WRITTEN_IN')", (old["id"],))
                    self.core.graph.mark_dirty(old["id"])
                for e, st, ext, cat, status, reason in new:
                    fid = con.execute(
                        "INSERT INTO files(folder_id,path,rel_path,name,ext,category,size,mtime_ns,ctime_ns,fs_created,fs_modified,status,reason,discovered_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        (folder_id, e.path, os.path.relpath(e.path, root), e.name, ext, cat, st.st_size, st.st_mtime_ns, st.st_ctime_ns, _created(st), st.st_mtime, status, reason, now),
                    ).lastrowid
                    self._name_index(con, fid, e.name, os.path.dirname(os.path.relpath(e.path, root)))
                for fid, st, status, reason, *tries in look["changed"]:
                    con.execute(
                        "UPDATE files SET size=?, mtime_ns=?, ctime_ns=?, fs_modified=?, status=?, reason=?, attempts=? WHERE id=?",
                        (st.st_size, st.st_mtime_ns, st.st_ctime_ns, st.st_mtime, status, reason, tries[0] if tries else 0, fid),
                    )
                    self._later.pop(fid, None)
                for r in missing:
                    self._hand_over(con, r)
            if missing:
                self.remove_files([r["id"] for r in missing], record=True)
        n_new = sum(1 for x in new if x[4] == "pending") + sum(1 for x in look["changed"] if x[2] == "pending")
        n_skip = sum(1 for x in new if x[4] != "pending")
        if n_new or n_skip or missing or moved:
            self._begin("update" if folder["last_scan_at"] else "first index", folder_id)
            self._count(discovered=n_new + n_skip, skipped=n_skip, removed=len(missing))
            self._step(**{k: v for k, v in (("found", n_new + n_skip), ("moved", len(moved))) if v})
            self.core.bus.publish("library", {"reason": "scan"})
        for p in look["unreadable"]:
            if not self.db.scalar("SELECT 1 FROM processing_errors WHERE path=? AND stage='discover'", (p,)):
                self.db.run("INSERT INTO processing_errors(path,stage,message,at) VALUES (?,?,?,?)", (p, "discover", "No permission to open this location", now))
        if look["unreadable"]:
            for r in self.db.all("SELECT id, path FROM processing_errors WHERE stage='discover'"):
                if r["path"] not in look["unreadable"] and r["path"].startswith(str(root)):
                    self.db.run("DELETE FROM processing_errors WHERE id=?", (r["id"],))
        else:
            self.db.run("DELETE FROM processing_errors WHERE stage='discover' AND substr(path,1,?)=?", (len(str(root)), str(root)))

    def _match_moves(self, missing: list[tuple], new: list[tuple]) -> list[tuple]:
        """A missing file and a new file with the same bytes are one moved file,
        with everything the user attached to it. Matches leave both lists."""
        moved = []
        by_size: dict[int, list] = {}
        for m in missing:
            by_size.setdefault(m[1]["size"], []).append(m)
        for item in list(new):
            dst, (e, st, ext, *_rest) = item
            cands = [m for m in by_size.get(st.st_size, []) if os.path.splitext(m[1]["path"])[1].lower() == ext]
            if not cands:
                continue
            sha, hit = None, None
            # The same folder first, then the same name: copies are told apart that way.
            for m in sorted(cands, key=lambda m: (m[0] is not dst, m[1]["name"] != e.name)):
                r = m[1]
                if r["content_id"]:
                    try:
                        sha = sha or _hash(e.path)
                    except OSError:
                        break
                    if self.db.scalar("SELECT sha256 FROM contents WHERE id=?", (r["content_id"],)) == sha:
                        hit = m
                        break
                elif r["name"] == e.name and r["mtime_ns"] == st.st_mtime_ns:  # not read yet, or it could not be read
                    hit = m
                    break
            if hit:
                moved.append((hit[1], item[1], hit[0], dst))
                by_size[st.st_size].remove(hit)
                missing.remove(hit)
                new.remove(item)
        return moved

    def _hand_over(self, con, old) -> None:
        """A file that disappears may live on as a copy that was found earlier.
        Then the copy inherits collections, favourites and tags."""
        if not old["content_id"]:
            return
        heir = con.execute("SELECT id FROM files WHERE content_id=? AND id!=? AND status='indexed' ORDER BY name!=?, discovered_at DESC LIMIT 1", (old["content_id"], old["id"], old["name"])).fetchone()
        if heir:
            for t, extra in (("collection_files", "collection_id, {}, added_at, added_by"), ("favourites", "{}, added_at"), ("file_tags", "{}, tag")):
                con.execute(f"INSERT OR IGNORE INTO {t} SELECT {extra.format(heir['id'])} FROM {t} WHERE file_id=?", (old["id"],))

    @staticmethod
    def _name_index(con, file_id: int, name: str, rel_dir: str) -> None:
        con.execute("DELETE FROM names_fts WHERE rowid=?", (file_id,))
        con.execute("INSERT INTO names_fts(rowid,name,folder) VALUES (?,?,?)", (file_id, name_words(name) + " " + name, name_words(rel_dir)))

    # -- removal ------------------------------------------------------------
    def remove_files(self, ids: list[int], record: bool) -> None:
        with self.lock:
            with self.db.tx() as con:
                for fid in ids:
                    if record:
                        self.core.record(con, "removed", fid)
                    con.execute("DELETE FROM names_fts WHERE rowid=?", (fid,))
                    con.execute("DELETE FROM files WHERE id=?", (fid,))
            self.collect_garbage()
            self.core.graph.prune()

    def collect_garbage(self) -> int:
        """Delete contents (with chunks, vectors, thumbnails) no file uses."""
        rows = self.db.all("SELECT id, sha256 FROM contents WHERE id NOT IN (SELECT content_id FROM files WHERE content_id IS NOT NULL)")
        if rows:
            ids = [r["id"] for r in rows]
            discarded = set(ids)
            for buffer in (self._vec_text, self._vec_image, self._text_batch, self._image_batch):
                buffer[:] = [v for v in buffer if v[0] not in discarded]
            self.core.vectors.delete_contents(ids)
            with self.db.tx() as con:
                con.executemany("DELETE FROM contents WHERE id=?", [(i,) for i in ids])
            for r in rows:
                self.core.thumb_path(r["sha256"]).unlink(missing_ok=True)
        return len(rows)

    # -- processing ---------------------------------------------------------
    def _options(self) -> Options:
        s = self.core.settings
        return Options(
            ocr=s.ocr_enabled, ocr_languages=s.ocr_languages, ocr_max_pages=s.ocr_max_pages, max_megapixels=s.max_image_megapixels, archives=s.index_archives,
            archive_entry_seconds=s.archive_entry_seconds, archive_max_bytes=s.archive_max_mb << 20, archive_max_entries=s.archive_max_entries, archive_max_depth=s.archive_max_depth,
        )

    def _defer(self, row, tries: int | None = None, wait_for: float = QUIET) -> int:
        """Look at a file again a little later. Returns how often that was done."""
        n = (self._later.get(row["id"], (0, 0))[1] if tries is None else tries) + 1
        self._later[row["id"]] = (time.time() + wait_for, n)
        return n

    def _next(self, busy: set[int]) -> Any:
        now = time.time()
        busy = busy | {i for i, (t, _) in self._later.items() if t > now}
        skip = f"AND f.id NOT IN ({','.join(map(str, busy))})" if busy else ""
        # Small and recent files first, so useful results appear early.
        return self.db.one(
            f"""SELECT f.* FROM files f JOIN folders d ON d.id=f.folder_id WHERE f.status='pending' AND NOT d.paused AND d.available {skip}
                ORDER BY f.size > 5000000, f.fs_modified DESC LIMIT 1"""
        )

    def _process(self) -> None:
        self._begin("update")
        futures: dict[Future, tuple[Any, str, float]] = {}
        suspects: list[int] = []  # were running when a worker crashed; retried alone
        try:
            while True:
                self._gate()
                limit = 1 if suspects else self.core.settings.workers
                while len(futures) < limit:
                    busy = {f["id"] for f, _, _ in futures.values()}
                    if suspects:
                        row = self.db.one("SELECT * FROM files WHERE id=? AND status='pending'", (suspects.pop(0),))
                        if row is None:
                            continue
                    else:
                        row = self._next(busy)
                    if row is None:
                        break
                    started = time.time()
                    self.db.run("""INSERT INTO file_timing(file_id,queued,started,job)
                        SELECT id,?,?,? FROM files WHERE id=? ON CONFLICT(file_id) DO UPDATE SET
                        started=excluded.started,job=excluded.job,finished=NULL""",
                        (started,started,self.job["id"],row["id"]))
                    if sha := self._prepare(row):
                        options = self._options()
                        if row["category"] == "archive":
                            progress = Path(self._progress.name) / str(row["id"])
                            progress.unlink(missing_ok=True)
                            options.progress_path = str(progress)
                        try:
                            fut = self._executor().submit(worker.work, row["path"], sha, options, str(self.core.env.thumbs_path))
                        except BrokenProcessPool:
                            # A parser can die between submissions. Drain the broken
                            # futures below so their files are retried individually.
                            if futures:
                                break
                            self._kill_pool()
                            raise
                        futures[fut] = (row, sha, time.monotonic())
                        self.current[row["id"]] = {"id": row["id"], "name": row["name"], "category": row["category"], "size": row["size"], "started": started}
                        if not self.folder or self.folder["id"] != row["folder_id"]:
                            d = self.db.one("SELECT id, label, path FROM folders WHERE id=?", (row["folder_id"],))
                            self.folder = dict(d) if d else None
                        self._set_stage("recognise" if row["category"] == "image" and self.core.settings.ocr_enabled else "read", row["name"])
                if not futures:
                    if suspects:
                        continue
                    if self.pending() and self._later:  # only files that must rest first
                        self._flush_vectors()
                        self._set_stage("read", "Waiting for files that are still being written")
                        with self._wake:
                            self._wake.wait(0.4)
                        continue
                    break
                done, _ = wait(futures, timeout=0.5, return_when=FIRST_COMPLETED)
                for fut in done:
                    if fut not in futures:
                        continue
                    row, sha, _t = futures.pop(fut)
                    self.current.pop(row["id"], None)
                    try:
                        kind, res = fut.result()
                    except BrokenProcessPool:
                        others = [r["id"] for r, _, _ in futures.values()]
                        futures.clear()
                        self.current.clear()
                        self._kill_pool()
                        if others:
                            suspects += [row["id"], *others]
                        else:
                            self._fail(row, "read", "Reading this file crashed its parser, so it was set aside")
                        break
                    except Exception as exc:
                        log.exception("Worker error for %s", row["name"])
                        self._fail(row, "read", f"Unexpected problem while reading: {type(exc).__name__}")
                        continue
                    if kind == "ok":
                        if self._moved_on(row):
                            continue
                        try:
                            self._store(row, sha, res)
                        except (sqlite3.OperationalError, OSError, MemoryError):
                            raise  # the computer's problem, not this file's
                        except Exception as exc:
                            log.exception("Storing %s failed", row["name"])
                            self._fail(row, "store", f"Its contents could not be stored ({type(exc).__name__})")
                    elif kind == "Unsupported":
                        self.db.run("UPDATE files SET status='unsupported', reason=? WHERE id=?", (res, row["id"]))
                        self._count(skipped=1)
                    else:
                        self._fail(row, "read", LOCKED if kind == "PermissionError" else res, retry=kind == "PermissionError")
                now = time.monotonic()
                late = []
                for k, (active, _, t) in futures.items():
                    if k.done():
                        continue
                    if active["category"] == "archive":
                        progress = Path(self._progress.name) / str(active["id"])
                        try:
                            self.current[active["id"]]["entry"] = progress.read_text(encoding="utf8")
                            if time.time()-progress.stat().st_mtime < self.core.settings.archive_entry_seconds + 90:
                                continue
                        except (OSError, UnicodeError):
                            pass
                    if now - t > FILE_TIMEOUT:
                        late.append(k)
                if late:
                    timed_out = set(late)
                    for k in late:
                        active = futures[k][0]
                        detail = ""
                        if active["category"] == "archive" and self.current.get(active["id"], {}).get("entry"):
                            detail = f" (last entry: {self.current[active['id']]['entry'][:120]})"
                        self._fail(active, "read", f"Reading took longer than {FILE_TIMEOUT // 60} minutes and was stopped{detail}")
                    # Non-timed-out siblings stay pending in SQLite and are re-queued cleanly without failing.
                    requeue = [futures[k][0]["id"] for k in futures if k not in timed_out]
                    futures.clear()
                    self.current.clear()
                    self._kill_pool()
                    for rid in requeue:
                        self._later.pop(rid, None)
                if time.monotonic() - self._last_flush > 4 or len(self._vec_text) + len(self._vec_image) >= VECTOR_FLUSH:
                    self._flush_vectors()
                self.emit()
        except Cancelled:
            self.current.clear()
            for k in futures:
                k.cancel()
            raise
        self._flush_vectors()

    def _prepare(self, row) -> str | None:
        """Hash the file. Known content is linked without reading it again."""
        try:
            device = self.db.one("SELECT mount FROM volumes WHERE folder=?", (row["folder_id"],))
            if not device and self.core.env.lifeline and not self.core.storage.valid(row["folder_id"], None):
                self.db.run("UPDATE folders SET available=0 WHERE id=?", (row["folder_id"],))
                raise Cancelled
            if device and (not self.core.storage.valid(row["folder_id"], device[0])
                           or row["path"] != os.path.join(device[0], row["rel_path"])):
                self.core.storage.poll(True)
                raise Cancelled
            st = os.stat(row["path"])
            if 0 <= time.time() - st.st_mtime < QUIET and self._later.get(row["id"], (0, 0))[1] < 40:
                self._defer(row)  # somebody is writing to it right now
                return None
            if (st.st_size, st.st_mtime_ns) != (row["size"], row["mtime_ns"]):
                self.db.run("UPDATE files SET size=?, mtime_ns=?, ctime_ns=?, fs_modified=? WHERE id=?", (st.st_size, st.st_mtime_ns, st.st_ctime_ns, st.st_mtime, row["id"]))
            self._seen[row["id"]] = (st.st_size, st.st_mtime_ns)
            sha = _hash(row["path"])
        except FileNotFoundError:
            self.remove_files([row["id"]], record=True)
            return None
        except OSError:
            self._fail(row, "read", LOCKED, retry=True)
            return None
        content = self.db.one("SELECT id, extractor_version FROM contents WHERE sha256=? AND category=?", (sha, row["category"]))
        if content and content["extractor_version"] == EXTRACTOR_VERSION:
            if self._moved_on(row):
                return None
            with self.lock:
                self._link(row, content["id"], sha, None)
            self._count(processed=1)
            self._step(checked=1, known=1)
            self._ticks.append(time.monotonic())
            self.emit()
            return None
        self._step(checked=1)
        return sha

    def _moved_on(self, row) -> bool:
        """Was the file written to while it was being read? Then what was read
        may be half old and half new. Leave it for later."""
        try:
            st = os.stat(row["path"])
        except OSError:
            return False
        if (st.st_size, st.st_mtime_ns) == self._seen.get(row["id"], (st.st_size, st.st_mtime_ns)):
            self._later.pop(row["id"], None)
            return False
        return self._defer(row) < 60

    def _fail(self, row, stage: str, message: str, retry: bool = False) -> None:
        attempts = row["attempts"] + 1
        again = retry and attempts <= len(RETRY_AFTER)
        if again:  # give the other program time to finish
            self._defer(row, attempts, RETRY_AFTER[attempts - 1])
        else:
            self._later.pop(row["id"], None)
        with self.lock, self.db.tx() as con:
            if not con.execute("SELECT 1 FROM files WHERE id=?", (row["id"],)).fetchone():
                return
            con.execute("UPDATE files SET status=?, reason=?, attempts=?, content_id=NULL WHERE id=?", ("pending" if again else "failed", message, attempts, row["id"]))
            if not again:
                con.execute("DELETE FROM processing_errors WHERE file_id=?", (row["id"],))
                con.execute("INSERT INTO processing_errors(file_id,path,stage,message,at) VALUES (?,?,?,?,?)", (row["id"], row["path"], stage, message, time.time()))
                self.core.record(con, "failed", row["id"], {"reason": message})
        if not again:
            self.collect_garbage()
            self._count(failed=1)
            self._problem(stage)
        self._ticks.append(time.monotonic())
        self.emit()

    def _link(self, row, content_id: int, sha: str, text: str | None) -> None:
        """Point a file at its content and record the version."""
        now = time.time()
        with self.db.tx() as con:
            cur = con.execute("SELECT content_id, first_indexed_at FROM files WHERE id=?", (row["id"],)).fetchone()
            if cur is None:
                return
            last = con.execute("SELECT sha256 FROM file_versions WHERE file_id=? ORDER BY id DESC LIMIT 1", (row["id"],)).fetchone()
            con.execute(
                "UPDATE files SET content_id=?, status='indexed', reason=(SELECT note FROM contents WHERE id=?), attempts=0, first_indexed_at=COALESCE(first_indexed_at,?), last_indexed_at=? WHERE id=?",
                (content_id, content_id, now, now, row["id"]),
            )
            con.execute("DELETE FROM processing_errors WHERE file_id=?", (row["id"],))
            if last is None or last["sha256"] != sha:
                if text is None and self.core.settings.keep_text_history:
                    text = "\n\n".join(r["text"] for r in con.execute("SELECT text FROM chunks WHERE content_id=? ORDER BY ord", (content_id,)))
                con.execute(
                    "INSERT INTO file_versions(file_id,sha256,size,fs_modified,recorded_at,text_snapshot) VALUES (?,?,?,?,?,?)",
                    (row["id"], sha, row["size"], row["fs_modified"], now, text if self.core.settings.keep_text_history else None),
                )
                self.core.record(con, "modified" if last else "indexed", row["id"])
            con.execute("UPDATE files SET graph_dirty=1 WHERE id=?", (row["id"],))
        if cur["content_id"] and cur["content_id"] != content_id:
            self.collect_garbage()

    def _store(self, row, sha: str, ex: Extracted) -> None:
        self._set_stage("store", row["name"])
        chunks = chunk_blocks(ex.blocks)
        s = self.core.settings
        with self.lock:
            if not self.db.scalar("SELECT 1 FROM files WHERE id=?", (row["id"],)):
                return  # the folder was removed while this file was being read
            stale = self.db.one("SELECT id, extractor_version, category FROM contents WHERE sha256=?", (sha,))
            if stale and stale["extractor_version"] == EXTRACTOR_VERSION and stale["category"] == row["category"]:
                # A copy was read at the same moment by another worker.
                self._link(row, stale["id"], sha, None)
                self._count(processed=1)
                self._ticks.append(time.monotonic())
                return
            with self.db.tx() as con:
                sharing: list[int] = []
                if stale:
                    self.core.vectors.delete_contents([stale["id"]])
                    sharing = [r[0] for r in con.execute("SELECT id FROM files WHERE content_id=? AND id!=?", (stale["id"], row["id"]))]
                    con.execute("DELETE FROM contents WHERE id=?", (stale["id"],))
                cid = con.execute(
                    "INSERT INTO contents(sha256,size,category,title,page_count,word_count,meta,note,extractor_version,extracted_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                    (sha, row["size"], row["category"], ex.title, ex.page_count, sum(len(c.text.split()) for c in chunks), json.dumps(ex.meta, default=str),
                     "; ".join(ex.notes) or None, EXTRACTOR_VERSION, time.time()),
                ).lastrowid
                chunk_ids = [
                    con.execute(
                        "INSERT INTO chunks(content_id,ord,kind,text,heading,page,line_start,line_end,member) VALUES (?,?,?,?,?,?,?,?,?)",
                        (cid, i, c.kind, c.text, c.heading, c.page, c.line_start, c.line_end, c.member),
                    ).lastrowid
                    for i, c in enumerate(chunks)
                ]
                image_ids = [
                    con.execute(
                        "INSERT INTO images(content_id,source,page,width,height,format,phash,taken_at,background,palette,meta) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                        (cid, im.source, im.page, im.width, im.height, im.format, im.phash, im.taken_at, im.background, json.dumps(im.palette), json.dumps(im.meta)),
                    ).lastrowid
                    for im in ex.images
                ]
                for o in ex.ocr:
                    con.execute("INSERT INTO ocr_results(content_id,page,text,mean_confidence,languages) VALUES (?,?,?,?,?)", (cid, o.page, o.text, o.confidence, s.ocr_languages))
                private.note(con, cid, [c.text for c in chunks])
                con.executemany("UPDATE files SET content_id=?, graph_dirty=1 WHERE id=?", [(cid, i) for i in sharing])
                self._link(row, cid, sha, "\n\n".join(b.text for b in ex.blocks))
        self._set_stage("understand", row["name"])
        try:
            if len(chunk_ids) >= 32:
                self._embed_text(cid, chunk_ids, chunks, row["name"], ex.title)
            elif self.core.models.installed(s.text_model):
                self._text_batch.append((cid, chunk_ids, [self.passage(c, row["name"], ex.title) for c in chunks]))
            if image_ids and self.core.models.installed(s.image_model):
                self._image_batch.append((cid, image_ids, [im.pixels for im in ex.images]))
            if (len(self._text_batch) >= 32 or sum(len(r[1]) for r in self._text_batch) >= 64
                    or sum(len(r[1]) for r in self._image_batch) >= 8):
                self._drain_batches()
        except Exception:
            log.exception("Embedding failed for %s", row["name"])  # the backfill pass tries again
        self._count(processed=1)
        self._step(read=1, passages=len(chunk_ids), stored=1, **{k: 1 for k, on in (("recognised", ex.ocr), ("pictures", image_ids)) if on})
        self._ticks.append(time.monotonic())
        self.emit()

    # -- embeddings ---------------------------------------------------------
    @staticmethod
    def passage(c: Chunk | Any, name: str, title: str | None) -> str:
        """What the text model sees: where the passage is from, then the passage."""
        heading = c["heading"] if not isinstance(c, Chunk) else c.heading
        text = c["text"] if not isinstance(c, Chunk) else c.text
        stem, ext = os.path.splitext(name)
        parts = [title or name_words(stem), heading]
        if lang := LANGUAGE_BY_EXT.get(ext.lower()):
            # Identifiers carry the meaning of code, so spell them out.
            parts = [f"{lang} code: {name_words(stem)}", name_words(heading) if heading else None]
        head = " - ".join(dict.fromkeys(x for x in parts if x))
        return f"{head}\n{text}" if head else text

    def _embed_text(self, cid: int, ids: list[int], chunks: list, name: str, title: str | None) -> None:
        model = self.core.inference.get(self.core.settings.text_model)
        if model is None:
            return
        for s in range(0, len(ids), 64):
            if len(ids) > 64:
                self._gate()
            vecs = model.passages([self.passage(c, name, title) for c in chunks[s : s + 64]])
            self._vec_text.append((cid, ids[s : s + 64], vecs))
        if not ids:
            self._vec_text.append((cid, [], np.zeros((0, model.spec.dim), np.float32)))
        if len(self._vec_text) >= VECTOR_FLUSH:
            self._flush_vectors()

    def _embed_images(self, cid: int, ids: list[int], pixels: list[bytes]) -> None:
        model = self.core.inference.get(self.core.settings.image_model)
        if model is None or not ids:
            return
        vecs = model.images(pixels)
        self._classify(model, ids, vecs)
        self._vec_image.append((cid, ids, vecs))

    def _classify(self, model, ids, vecs):
        with self.db.tx() as con:
            flat = {r["id"]: json.loads(r["meta"]).get("flat") for r in con.execute(f"SELECT id, meta FROM images WHERE id IN ({','.join(map(str, ids))})")}
        labels = model.classify(vecs, [flat.get(i) for i in ids])
        with self.db.tx() as con:
            con.executemany("UPDATE images SET visual_type=?, visual_type_score=? WHERE id=?",
                            [(label, round(score, 3), iid) for iid, (label, score) in zip(ids, labels)])

    def _drain_batches(self):
        # Keep CPU inference out of the SQLite transaction and split vectors
        # back by content ID so durable backfill can recover interrupted work.
        for space, batch in (("text", self._text_batch), ("image", self._image_batch)):
            if not batch:
                continue
            rows = batch[:]
            batch.clear()
            model = self.core.inference.get(getattr(self.core.settings, space + "_model"))
            if not model:
                continue
            inputs = [x for _, _, values in rows for x in values]
            if space == "image":
                vectors = model.images(inputs)
                ids = [i for _, items, _ in rows for i in items]
                self._classify(model, ids, vectors)
            else:
                vectors = model.passages(inputs)
            pos = 0
            for cid, ids, _ in rows:
                target = self._vec_image if space == "image" else self._vec_text
                target.append((cid, ids, vectors[pos:pos+len(ids)]))
                pos += len(ids)

    def _flush_vectors(self) -> None:
        self._drain_batches()
        with self.lock:
            s = self.core.settings
            for space, model, buf in (("text", s.text_model, self._vec_text), ("image", s.image_model, self._vec_image)):
                if not buf:
                    continue
                alive = {r[0] for r in self.db.all(f"SELECT id FROM contents WHERE id IN ({','.join(str(b[0]) for b in buf)})")}
                rows = [b for b in buf if b[0] in alive]
                buf.clear()
                item_ids = [i for _, ids, _ in rows for i in ids]
                if item_ids:
                    vecs = np.concatenate([v for _, _, v in rows if len(v)])
                    self.core.vectors.add_many(space, model, [c for c, ids, _ in rows for _ in ids], item_ids, vecs)
                counts: dict[int, int] = {}
                for c, ids, _ in rows:
                    counts[c] = counts.get(c, 0) + len(ids)
                with self.db.tx() as con:
                    con.executemany("INSERT OR REPLACE INTO embeddings VALUES (?,?,?,?,?)", [(c, space, model, n, time.time()) for c, n in counts.items()])
                self._step(vectors=len(item_ids))
            self._last_flush = time.monotonic()

    def _backfill(self) -> bool:
        """Embed contents that were indexed before the current models existed."""
        s = self.core.settings
        did = False
        if self.core.models.installed(s.text_model):
            rows = self.db.all(
                """SELECT c.id, c.title, (SELECT name FROM files WHERE content_id=c.id LIMIT 1) AS name FROM contents c
                   WHERE NOT EXISTS (SELECT 1 FROM embeddings e WHERE e.content_id=c.id AND e.space='text' AND e.model=?)""", (s.text_model,))
            if rows:
                self._begin("model update")
                self._count(discovered=len(rows))
                did = True
                self.core.vectors.delete_contents_in("text", s.text_model, [r["id"] for r in rows])
            for r in rows:
                self._gate()
                self._set_stage("understand", r["name"])
                chunks = self.db.all("SELECT id, text, heading FROM chunks WHERE content_id=? ORDER BY ord", (r["id"],))
                try:
                    if len(chunks) >= 32:
                        self._embed_text(r["id"], [c["id"] for c in chunks], chunks, r["name"] or "", r["title"])
                    elif chunks:
                        self._text_batch.append((r["id"], [c["id"] for c in chunks], [self.passage(c, r["name"] or "", r["title"]) for c in chunks]))
                        if len(self._text_batch) >= 32 or sum(len(b[1]) for b in self._text_batch) >= 64:
                            self._drain_batches()
                    else:
                        self._embed_text(r["id"], [], [], r["name"] or "", r["title"])
                except (Cancelled, sqlite3.OperationalError, OSError, MemoryError):
                    raise
                except Exception:
                    log.exception("Embedding failed for %s", r["name"])
                    self._vec_text = [v for v in self._vec_text if v[0] != r["id"]]
                    self._text_batch = [v for v in self._text_batch if v[0] != r["id"]]
                self._count(processed=1)
                self._ticks.append(time.monotonic())
            self._drain_batches()
        if self.core.models.installed(s.image_model):
            rows = self.db.all(
                """SELECT c.id, c.category, f.path, f.name FROM contents c JOIN files f ON f.content_id=c.id
                   WHERE EXISTS (SELECT 1 FROM images i WHERE i.content_id=c.id)
                   AND NOT EXISTS (SELECT 1 FROM embeddings e WHERE e.content_id=c.id AND e.space='image' AND e.model=?) GROUP BY c.id""", (s.image_model,))
            if rows:
                self._begin("model update")
                self._count(discovered=len(rows))
                did = True
                self.core.vectors.delete_contents_in("image", s.image_model, [r["id"] for r in rows])
            opt = self._options()
            opt.ocr = False  # the text is already stored; only pixels are needed
            for r in rows:
                self._gate()
                self._set_stage("understand", r["name"])
                try:
                    kind, res = self._executor().submit(worker.work, r["path"], "0" * 64, opt, str(self.core.env.thumbs_path)).result(timeout=FILE_TIMEOUT)
                    ids = [x["id"] for x in self.db.all("SELECT id FROM images WHERE content_id=? ORDER BY id", (r["id"],))]
                    if kind == "ok" and len(res.images) == len(ids):
                        self._embed_images(r["id"], ids, [i.pixels for i in res.images])
                except Cancelled:
                    raise
                except Exception:
                    self._kill_pool()
                    log.warning("Could not prepare %s for the image model", r["name"])
                if not any(b[0] == r["id"] for b in self._vec_image):
                    # Remember the attempt so it is not repeated on every pass.
                    self.db.run("INSERT OR REPLACE INTO embeddings VALUES (?,?,?,0,?)", (r["id"], "image", s.image_model, time.time()))
                self._count(processed=1)
                self._ticks.append(time.monotonic())
        self._flush_vectors()
        return did

    def models_changed(self) -> None:
        self._retry_knowledge = True
        self.wake()


class Watcher:
    """Filesystem events where the platform delivers them, plus a periodic
    rescan, because bind mounts and network drives often stay silent."""

    def __init__(self, core: "Core"):
        self.core = core
        self._dirty: dict[int, float] = {}
        self._observer = None
        self._watched: dict[int, str] = {}
        self._stop = threading.Event()
        self._last_rescan = self._last_volume_scan = time.monotonic()

    def start(self) -> None:
        threading.Thread(target=self._loop, name="watcher", daemon=True).start()

    def stop(self) -> None:
        self._stop.set()
        self._shutdown_observer()

    def _shutdown_observer(self) -> None:
        if self._observer:
            try:
                self._observer.stop()
                self._observer.join(3)
            except Exception:
                pass
            self._observer = None

    def refresh(self) -> None:
        """Match the observer to the current folder list."""
        from watchdog.events import FileSystemEventHandler
        from watchdog.observers import Observer

        want = {r["id"]: r["path"] for r in self.core.db.all("SELECT id, path FROM folders WHERE NOT paused AND available AND kind!='file'")} if self.core.settings.watch_enabled else {}
        if want == self._watched:
            return
        self._shutdown_observer()
        self._watched = want
        if not want:
            return
        outer = self
        drives = {r[0] for r in self.core.db.all("SELECT folder FROM volumes WHERE folder IS NOT NULL")}

        class Handler(FileSystemEventHandler):
            def __init__(self, fid: int):
                self.fid = fid

            def on_any_event(self, event):
                if (self.fid in drives and (event.is_directory or Path(event.src_path).suffix.lower() not in EXT_CATEGORY)):
                    return
                if outer.core.env.lifeline and any(forbidden(p) for p in Path(event.src_path).parts[1:]):
                    return
                if event.event_type not in ("opened", "closed_no_write"):
                    outer._dirty[self.fid] = time.monotonic()

        obs = Observer()
        for fid, path in want.items():
            try:
                obs.schedule(Handler(fid), path, recursive=True)
            except Exception as exc:
                log.warning("Live updates are unavailable for %s (%s); it will be rescanned periodically", path, exc)
        try:
            obs.daemon = True
            obs.start()
            self._observer = obs
        except Exception as exc:
            log.warning("Live updates are unavailable (%s)", exc)

    def _loop(self) -> None:
        while not self._stop.wait(0.5):
            try:
                self.core.storage.poll()
                self.refresh()
                now = time.monotonic()
                for fid, t in list(self._dirty.items()):
                    if now - t > 1.2:  # let a burst of writes settle
                        self._dirty.pop(fid, None)
                        self.core.indexer.request_scan(fid)
                if now - self._last_rescan > self.core.settings.rescan_seconds:
                    self._last_rescan = now
                    # Native drive notifications handle routine changes. A slower
                    # sweep catches missed events without walking all disks every two minutes.
                    include_drives = now - self._last_volume_scan >= max(3600, self.core.settings.rescan_seconds)
                    if include_drives:
                        self._last_volume_scan = now
                    for row in self.core.db.all("SELECT id, kind FROM folders WHERE NOT paused"):
                        if include_drives or row["kind"] != "drive":
                            self.core.indexer.request_scan(row["id"])
                    self.core.cleanup_uploads()
            except Exception:
                log.exception("Watcher problem")
