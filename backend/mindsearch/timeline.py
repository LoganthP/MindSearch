"""Files and activity over time, from recorded timestamps only.

Two families of events are kept apart: "file" events come from the operating
system's timestamps, "app" events from what MindSearch itself did.
"""

from __future__ import annotations

import difflib
import json
from collections import defaultdict
from datetime import datetime, timedelta
from typing import TYPE_CHECKING
from zoneinfo import ZoneInfo

if TYPE_CHECKING:
    from .core import Core

FILE_EVENTS = ("file_modified", "file_created")
APP_EVENTS = ("indexed", "modified", "renamed", "removed", "failed", "opened", "previewed", "search")


class Timeline:
    def __init__(self, core: "Core"):
        self.core = core
        self.db = core.db

    @property
    def tz(self) -> ZoneInfo:
        return ZoneInfo(self.core.settings.timezone)

    def _scope(self, f: dict) -> tuple[str, list]:
        sql, args = [], []
        if f.get("categories"):
            sql.append(f"f.category IN ({','.join('?' * len(f['categories']))})")
            args += f["categories"]
        if f.get("folder_id"):
            sql.append("f.folder_id=?")
            args.append(f["folder_id"])
        if f.get("collection_id"):
            sql.append("f.id IN (SELECT file_id FROM collection_files WHERE collection_id=?)")
            args.append(f["collection_id"])
        if f.get("project_id"):
            sql.append("f.id IN (SELECT file_id FROM graph_edges WHERE type='BELONGS_TO' AND dst=?)")
            args.append(f["project_id"])
        if f.get("node_id"):
            sql.append("f.id IN (SELECT file_id FROM graph_edges WHERE src=? UNION SELECT file_id FROM graph_edges WHERE dst=?)")
            args += [f["node_id"], f["node_id"]]
        if f.get("text"):
            sql.append("f.name LIKE ? ESCAPE '\\'")
            args.append("%" + f["text"].replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%")
        return (" AND " + " AND ".join(sql)) if sql else "", args

    def events(self, start: float, end: float, f: dict, limit: int = 5000) -> tuple[list[dict], bool]:
        where, args = self._scope(f)
        kinds = set(f.get("kinds") or (*FILE_EVENTS, *APP_EVENTS))
        scoped = bool(where)
        out: list[dict] = []
        cols = "f.id AS file_id, f.name, f.category, f.ext, f.path"
        if "file_modified" in kinds:
            # Every modification time MindSearch recorded, including older versions.
            out += [dict(r) for r in self.db.all(
                f"""SELECT 'file_modified' AS kind, v.fs_modified AS at, {cols}, v.id AS version_id FROM file_versions v JOIN files f ON f.id=v.file_id
                    WHERE v.fs_modified>=? AND v.fs_modified<? AND NOT f.hidden {where} ORDER BY at DESC LIMIT ?""", (start, end, *args, limit))]
        if "file_created" in kinds:
            out += [dict(r) for r in self.db.all(
                f"""SELECT 'file_created' AS kind, f.fs_created AS at, {cols} FROM files f WHERE f.fs_created>=? AND f.fs_created<? AND f.status='indexed' AND NOT f.hidden {where} ORDER BY at DESC LIMIT ?""",
                (start, end, *args, limit))]
        app = [k for k in ("indexed", "modified", "renamed", "removed", "failed", "opened", "previewed") if k in kinds]
        if app:
            join = "JOIN" if scoped else "LEFT JOIN"
            out += [{**dict(r), "detail": json.loads(r["detail"])} for r in self.db.all(
                f"""SELECT a.type AS kind, a.at, a.file_id, COALESCE(f.name, a.name) AS name, COALESCE(f.category, a.category) AS category, f.ext, COALESCE(f.path, a.path) AS path, a.detail
                    FROM activity a {join} files f ON f.id=a.file_id WHERE a.at>=? AND a.at<? AND a.type IN ({','.join('?' * len(app))}) {where} ORDER BY a.at DESC LIMIT ?""",
                (start, end, *app, *args, limit))]
        if "search" in kinds and not scoped:
            out += [dict(r) for r in self.db.all("SELECT 'search' AS kind, at, query AS name, result_count, mode, id AS search_id FROM search_history WHERE at>=? AND at<? ORDER BY at DESC LIMIT ?", (start, end, limit))]
        elif "search" in kinds and f.get("text") and not any(f.get(k) for k in ("categories", "folder_id", "collection_id", "project_id", "node_id")):
            out += [dict(r) for r in self.db.all("SELECT 'search' AS kind, at, query AS name, result_count, mode, id AS search_id FROM search_history WHERE at>=? AND at<? AND query LIKE ? LIMIT ?", (start, end, f"%{f['text']}%", limit))]
        out.sort(key=lambda e: -e["at"])
        return out[:limit], len(out) > limit

    def day_start(self, iso: str) -> datetime:
        return datetime.fromisoformat(iso[:10]).replace(tzinfo=self.tz)

    def _day(self, ts: float) -> str:
        return datetime.fromtimestamp(ts, self.tz).date().isoformat()

    def heatmap(self, start: str, end: str, f: dict) -> dict:
        """Counts per local calendar day."""
        a, b = self.day_start(start), self.day_start(end) + timedelta(days=1)
        ev, more = self.events(a.timestamp(), b.timestamp(), f, 200_000)
        days: dict[str, dict] = defaultdict(lambda: {"total": 0, "kinds": defaultdict(int), "categories": defaultdict(int)})
        for e in ev:
            d = days[self._day(e["at"])]
            d["total"] += 1
            d["kinds"][e["kind"]] += 1
            if e["kind"] in FILE_EVENTS:
                d["categories"][e["category"]] += 1
        return {"start": start, "end": end, "timezone": str(self.tz), "days": {k: {"total": v["total"], "kinds": dict(v["kinds"]), "categories": dict(v["categories"])} for k, v in sorted(days.items())}, "truncated": more}

    def groups(self, start: str, end: str, unit: str, f: dict, per_group: int = 60) -> dict:
        """Events grouped by day, week or month, newest first."""
        a, b = self.day_start(start), self.day_start(end) + timedelta(days=1)
        ev, more = self.events(a.timestamp(), b.timestamp(), f, 20_000)
        groups: dict[str, list] = defaultdict(list)
        for e in ev:
            d = datetime.fromtimestamp(e["at"], self.tz).date()
            key = d if unit == "day" else d - timedelta(days=d.weekday()) if unit == "week" else d.replace(day=1)
            groups[key.isoformat()].append(e)
        return {
            "timezone": str(self.tz), "truncated": more,
            "groups": [{"key": k, "total": len(v), "categories": self._cats(v), "kinds": self._kinds(v), "events": v[:per_group]} for k, v in sorted(groups.items(), reverse=True)],
        }

    @staticmethod
    def _cats(v: list) -> dict:
        c: dict[str, int] = defaultdict(int)
        for e in v:
            if e.get("category"):
                c[e["category"]] += 1
        return dict(c)

    @staticmethod
    def _kinds(v: list) -> dict:
        c: dict[str, int] = defaultdict(int)
        for e in v:
            c[e["kind"]] += 1
        return dict(c)

    def bounds(self) -> dict:
        r = self.db.one("SELECT MIN(fs_modified) a, MAX(fs_modified) b FROM files WHERE status='indexed'")
        app = self.db.scalar("SELECT MIN(at) FROM activity")
        no_created = self.db.scalar("SELECT COUNT(*) FROM files WHERE status='indexed' AND fs_created IS NULL") or 0
        total = self.db.scalar("SELECT COUNT(*) FROM files WHERE status='indexed'") or 0
        return {"first": self._day(r["a"]) if r["a"] else None, "last": self._day(r["b"]) if r["b"] else None, "app_since": self._day(app) if app else None, "today": datetime.now(self.tz).date().isoformat(), "missing_created": no_created, "files": total}

    # -- versions ------------------------------------------------------------
    def versions(self, file_id: int) -> dict:
        rows = self.db.all("SELECT id, sha256, size, fs_modified, recorded_at, text_snapshot IS NOT NULL AS has_text FROM file_versions WHERE file_id=? ORDER BY id DESC", (file_id,))
        cur = self.db.scalar("SELECT c.sha256 FROM files f JOIN contents c ON c.id=f.content_id WHERE f.id=?", (file_id,))
        return {"versions": [{**dict(r), "has_text": bool(r["has_text"]), "current": r["sha256"] == cur and i == 0} for i, r in enumerate(rows)], "history_enabled": self.core.settings.keep_text_history}

    def _version_text(self, r) -> str | None:
        if r["text_snapshot"] is not None:
            return r["text_snapshot"]
        cid = self.db.scalar("SELECT c.id FROM files f JOIN contents c ON c.id=f.content_id WHERE f.id=? AND c.sha256=?", (r["file_id"], r["sha256"]))
        if cid is None:
            return None  # never pretend to have an old version we did not keep
        return "\n\n".join(x["text"] for x in self.db.all("SELECT text FROM chunks WHERE content_id=? ORDER BY ord", (cid,)))

    def diff(self, a: int, b: int) -> dict:
        ra, rb = (self.db.one("SELECT * FROM file_versions WHERE id=?", (i,)) for i in (a, b))
        if not ra or not rb or ra["file_id"] != rb["file_id"]:
            raise KeyError("version")
        ta, tb = self._version_text(ra), self._version_text(rb)
        base = {"same_bytes": ra["sha256"] == rb["sha256"], "size_change": rb["size"] - ra["size"]}
        if ta is None or tb is None:
            return {**base, "available": False, "message": "MindSearch recorded that this version existed but did not keep its text. Turn on text history in Settings to compare future versions."}
        split = lambda t: [x for x in t.split("\n") if x.strip()]
        lines = []
        for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, A := split(ta), B := split(tb), autojunk=False).get_opcodes():
            if tag == "equal":
                block = A[i1:i2]
                lines += [{"op": "same", "text": t} for t in (block if len(block) <= 4 else [*block[:2], f"… {len(block) - 4} unchanged lines …", *block[-2:]])]
            else:
                lines += [{"op": "removed", "text": t} for t in A[i1:i2]] + [{"op": "added", "text": t} for t in B[j1:j2]]
        return {**base, "available": True, "lines": lines[:2000], "added": sum(x["op"] == "added" for x in lines), "removed": sum(x["op"] == "removed" for x in lines)}
