"""Copies of the database, so that a damaged disk does not cost the user their
history, conversations and collections.

They lie beside the database, on this computer. When something is deleted, the
older copies that still hold it are replaced as well."""

from __future__ import annotations

import logging
import shutil
import sqlite3
import threading
import time
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .core import Core

log = logging.getLogger("mindsearch.backups")
DAY = 86400


def sound(path: Path) -> bool:
    try:
        con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        try:
            return con.execute("PRAGMA quick_check(1)").fetchone()[0] == "ok" and con.execute("SELECT COUNT(*) FROM schema_migrations").fetchone()[0] > 0
        finally:
            con.close()
    except sqlite3.Error:
        return False


def newest(folder: Path) -> Path | None:
    """The latest copy that can still be read."""
    return next((p for p in sorted(folder.glob("mindsearch-*.db"), reverse=True) if sound(p)), None) if folder.is_dir() else None


def copy(db: Path, folder: Path, why: str = "daily") -> Path | None:
    """A consistent copy, made while the program keeps working."""
    size = db.stat().st_size
    folder.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(folder).free < size * 2 + (200 << 20):
        log.warning("No backup was made: the disk is nearly full")
        return None
    target = folder / f"mindsearch-{time.strftime('%Y%m%d-%H%M%S')}-{why}.db"
    tmp = target.with_suffix(".part")
    src = sqlite3.connect(db, timeout=30)
    dst = sqlite3.connect(tmp)
    try:
        src.backup(dst, pages=2000, sleep=0.002)
        dst.execute("PRAGMA journal_mode=DELETE")
    finally:
        dst.close()
        src.close()
    if not sound(tmp):
        tmp.unlink(missing_ok=True)
        log.error("A backup could not be verified and was thrown away")
        return None
    tmp.replace(target)
    return target


class Backups:
    def __init__(self, core: "Core"):
        self.core = core
        self.folder = core.env.backups_path
        self._lock = threading.Lock()

    def listing(self) -> list[dict]:
        out = []
        for p in sorted(self.folder.glob("mindsearch-*.db"), reverse=True) if self.folder.is_dir() else []:
            out.append({"name": p.name, "size": p.stat().st_size, "at": p.stat().st_mtime, "why": p.stem.rsplit("-", 1)[-1]})
        return out

    def make(self, why: str = "daily") -> dict | None:
        with self._lock:
            p = copy(self.core.env.db_path, self.folder, why)
            if p:
                self._trim(self.core.settings.backups_keep)
            return {"name": p.name, "size": p.stat().st_size} if p else None

    def _trim(self, keep: int) -> None:
        for p in sorted(self.folder.glob("mindsearch-*.db"), key=lambda p: p.stat().st_mtime, reverse=True)[max(keep, 1):]:
            p.unlink(missing_ok=True)

    def outdated(self) -> None:
        """Something was deleted that the copies still hold."""
        self.core.db.set_state("backups_outdated", True)

    def drop(self) -> None:
        with self._lock:
            shutil.rmtree(self.folder, ignore_errors=True)

    def tick(self) -> None:
        """Called now and then: one copy a day, and none that is outdated."""
        if self.core.settings.backups_keep == 0:
            if self.folder.is_dir():
                self.drop()
            return
        if self.core.db.get_state("backups_outdated", False):
            self.core.db.set_state("backups_outdated", False)
            old = [self.folder / b["name"] for b in self.listing()]
            if self.make("after-deleting"):
                for p in old:
                    p.unlink(missing_ok=True)
            return
        have = self.listing()
        if not have or time.time() - have[0]["at"] > DAY:
            self.make()
