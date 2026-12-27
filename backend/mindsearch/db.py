"""SQLite access: one connection per thread, serialised writers, migrations."""

from __future__ import annotations

import json
import logging
import re
import shutil
import sqlite3
import threading
import time
from contextlib import contextmanager
from importlib import resources
from pathlib import Path
from typing import Any, Iterable, Iterator

from .backups import copy, newest
from .config import UserSettings, merge_settings

log = logging.getLogger("mindsearch.db")


class Database:
    def __init__(self, path: Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._local = threading.local()
        self._write_lock = threading.RLock()
        self._all: list[sqlite3.Connection] = []
        self.restored: str | None = None  # the backup in use after damage
        self._recover()
        self.migrate()

    # -- connections -------------------------------------------------------
    def _connect(self) -> sqlite3.Connection:
        con = sqlite3.connect(self.path, timeout=30, isolation_level=None, check_same_thread=False)
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA journal_mode=WAL")
        con.execute("PRAGMA synchronous=NORMAL")
        con.execute("PRAGMA foreign_keys=ON")
        con.execute("PRAGMA temp_store=MEMORY")
        con.execute("PRAGMA cache_size=-16000")
        # Deleted text must not linger in free pages.
        con.execute("PRAGMA secure_delete=ON")
        self._all.append(con)
        return con

    @property
    def con(self) -> sqlite3.Connection:
        con = getattr(self._local, "con", None)
        if con is None:
            con = self._local.con = self._connect()
        return con

    def close(self) -> None:
        for con in self._all:
            try:
                con.close()
            except sqlite3.Error:
                pass
        self._all.clear()
        self._local = threading.local()

    @contextmanager
    def tx(self) -> Iterator[sqlite3.Connection]:
        """A write transaction. Nested use joins the outer transaction."""
        with self._write_lock:
            con = self.con
            if con.in_transaction:
                yield con
                return
            con.execute("BEGIN IMMEDIATE")
            try:
                yield con
            except BaseException:
                con.execute("ROLLBACK")
                raise
            con.execute("COMMIT")

    # -- helpers -----------------------------------------------------------
    def all(self, sql: str, args: Iterable[Any] = ()) -> list[sqlite3.Row]:
        return self.con.execute(sql, tuple(args)).fetchall()

    def one(self, sql: str, args: Iterable[Any] = ()) -> sqlite3.Row | None:
        return self.con.execute(sql, tuple(args)).fetchone()

    def scalar(self, sql: str, args: Iterable[Any] = ()) -> Any:
        row = self.one(sql, args)
        return row[0] if row else None

    def run(self, sql: str, args: Iterable[Any] = ()) -> int:
        with self.tx() as con:
            cur = con.execute(sql, tuple(args))
            return cur.lastrowid if sql.lstrip()[:6].upper() == "INSERT" else cur.rowcount

    # -- recovery and migrations -------------------------------------------
    def _recover(self) -> None:
        """If the database file is damaged, set it aside and go on with the
        latest backup. Without one, start clean: the index can always be rebuilt
        from the original files, and the damaged copy is kept.
        """
        if not self.path.exists():
            return
        try:
            con = sqlite3.connect(self.path)
            try:
                ok = con.execute("PRAGMA quick_check(1)").fetchone()[0] == "ok"
            finally:
                con.close()
        except sqlite3.DatabaseError:
            ok = False
        if not ok:
            aside = self.path.with_name(f"{self.path.stem}.damaged-{int(time.time())}.db")
            shutil.move(self.path, aside)
            for suffix in ("-wal", "-shm"):
                Path(str(self.path) + suffix).unlink(missing_ok=True)
            if good := newest(self.path.parent / "backups"):
                shutil.copy2(good, self.path)
                self.restored = good.name
                log.error("Database was damaged; moved to %s and continuing with the backup %s", aside, good.name)
            else:
                log.error("Database was damaged; moved to %s and starting a new index", aside)

    def migrate(self) -> None:
        with self._write_lock:
            self.con.execute(
                "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at REAL)"
            )
            done = {r[0] for r in self.all("SELECT version FROM schema_migrations")}
            todo = [(m, e) for e in sorted(resources.files("mindsearch.migrations").iterdir(), key=lambda e: e.name) if (m := re.match(r"(\d+)_.*\.sql$", e.name)) and int(m[1]) not in done]
            if done and todo:  # a way back, in case the new version does not suit
                copy(self.path, self.path.parent / "backups", "before-update")
            for m, entry in todo:
                sql = entry.read_text(encoding="utf-8")
                name = entry.name.replace("'", "")
                self.con.executescript(
                    f"BEGIN;\n{sql}\nINSERT INTO schema_migrations VALUES ({int(m[1])}, '{name}', {time.time()});\nCOMMIT;"
                )
                log.info("Applied migration %s", entry.name)

    # -- settings ----------------------------------------------------------
    def settings(self) -> UserSettings:
        data = {r["key"]: json.loads(r["value"]) for r in self.all("SELECT key, value FROM settings WHERE key NOT LIKE '\\_%' ESCAPE '\\'")}
        known = {k: v for k, v in data.items() if k in UserSettings.model_fields}
        try:
            return UserSettings.model_validate(known)
        except ValueError:
            log.warning("Stored settings are invalid; using defaults")
            return UserSettings()

    def update_settings(self, patch: dict[str, Any]) -> UserSettings:
        merged = merge_settings(self.settings(), patch)
        data = merged.model_dump()
        with self.tx() as con:
            for key in patch:
                con.execute("INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, json.dumps(data[key])))
        return merged

    def get_state(self, key: str, default: Any = None) -> Any:
        v = self.scalar("SELECT value FROM settings WHERE key=?", (f"_{key}",))
        return default if v is None else json.loads(v)

    def set_state(self, key: str, value: Any) -> None:
        self.run("INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (f"_{key}", json.dumps(value)))
