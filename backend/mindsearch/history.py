"""What was searched for. SQLite is the only place this is kept."""

from __future__ import annotations

import json
import time
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from .core import Core


def _like(t: str) -> str:
    return "%" + t.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


class History:
    def __init__(self, core: "Core"):
        self.core = core
        self.db = core.db

    def note(self, query: str, *, key: str | None, scope: str, mode: str | None = None, filters: dict | None = None, files: list[int] | None = None, count: int | None = None, took: float | None = None,
             web: dict | None = None, web_count: int | None = None, provider: str | None = None, status: str | None = None) -> None:
        """Write down a search, or the second half of one.

        A search of both the library and the web arrives in two parts with the
        same key. Each part fills in what it knows."""
        query = query.strip()
        if not query or not self.core.settings.save_search_history:
            return
        if scope == "both" and status == "failed":
            status = "partial"  # the library still answered
        now = time.time()
        have: dict[str, Any] = {"at": now, "scope": scope}
        for k, v in (("mode", mode), ("filters", None if filters is None else json.dumps({a: b for a, b in filters.items() if b})), ("top_files", None if files is None else json.dumps(files[:8])), ("result_count", count), ("took_ms", took),
                     ("web", None if web is None else json.dumps(web)), ("web_count", web_count), ("provider", provider)):
            if v is not None:
                have[k] = v
        with self.db.tx() as con:
            row = con.execute("SELECT id, status FROM search_history WHERE key=?", (key,)).fetchone() if key else None
            if row is None:
                # The same search made again right away is one search.
                last = con.execute("SELECT id, query, scope, at, status, key FROM search_history ORDER BY id DESC LIMIT 1").fetchone()
                if last and last["query"] == query and last["scope"] == scope and now - last["at"] < 600:
                    row = last
                    have |= {"key": key or last["key"], "status": "complete"}
            if row is None:
                have |= {"query": query, "key": key, "status": status or "complete"}
                have.setdefault("result_count", 0)
                have.setdefault("took_ms", 0)
                con.execute(f"INSERT INTO search_history({','.join(have)}) VALUES ({','.join('?' * len(have))})", tuple(have.values()))
            else:
                worst = {"complete": 0, "partial": 1, "cancelled": 2, "failed": 3}
                if status and worst.get(status, 0) > worst.get(have.get("status", row["status"]), 0):
                    have["status"] = status
                con.execute(f"UPDATE search_history SET {','.join(f'{k}=?' for k in have)} WHERE id=?", (*have.values(), row["id"]))
        self.core.bus.publish("library", {"reason": "history"})

    @staticmethod
    def row(r: Any) -> dict:
        d = dict(r)
        d.pop("key", None)
        d["filters"], d["web"] = json.loads(d["filters"]), json.loads(d["web"])
        return d

    def listing(self, limit: int = 120, offset: int = 0, text: str = "", scope: str = "", start: float | None = None, end: float | None = None) -> list[dict]:
        w, a = ["1"], []
        if text.strip():
            w.append("(query LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\')")
            a += [_like(text.strip())] * 2
        if scope:
            w.append("scope=?")
            a.append(scope)
        if start:
            w.append("at>=?")
            a.append(start)
        if end:
            w.append("at<?")
            a.append(end)
        return [self.row(r) for r in self.db.all(f"SELECT * FROM search_history WHERE {' AND '.join(w)} ORDER BY at DESC LIMIT ? OFFSET ?", (*a, limit, offset))]

    def rename(self, hid: int, name: str | None) -> None:
        if not self.db.run("UPDATE search_history SET name=? WHERE id=?", ((name or "").strip() or None, hid)):
            raise KeyError(hid)

    def delete(self, hid: int) -> None:
        self.db.run("DELETE FROM search_history WHERE id=?", (hid,))
        self.core.backups.outdated()

    def clear(self) -> None:
        self.db.run("DELETE FROM search_history")
        self.core.backups.outdated()
