"""Topics that are searched for again and again. Nothing runs unless the user
set a topic up, and each one can be paused or deleted."""

from __future__ import annotations

import json
import logging
import time
from typing import TYPE_CHECKING

from .net import WebError
from .providers import CATEGORIES, Ask
from .service import same, sites

if TYPE_CHECKING:
    from ..core import Core

log = logging.getLogger("mindsearch.alerts")
MOST = 20


class Alerts:
    def __init__(self, core: "Core"):
        self.core = core
        self.db = core.db

    def listing(self) -> list[dict]:
        out = []
        for r in self.db.all("SELECT a.*, (SELECT COUNT(*) FROM web_alert_hits h WHERE h.alert_id=a.id AND NOT h.seen) AS fresh, (SELECT COUNT(*) FROM web_alert_hits h WHERE h.alert_id=a.id) AS total FROM web_alerts a ORDER BY a.created_at DESC"):
            hits = [dict(h) for h in self.db.all("SELECT url, title, site, snippet, published, found_at, seen FROM web_alert_hits WHERE alert_id=? ORDER BY found_at DESC, published DESC LIMIT 30", (r["id"],))]
            out.append({**dict(r), "options": json.loads(r["options"]), "enabled": bool(r["enabled"]), "next_run_at": (r["last_run_at"] or r["created_at"]) + r["every_hours"] * 3600 if r["enabled"] else None, "hits": hits})
        return out

    def create(self, query: str, category: str, every_hours: int, where: list[str]) -> int:
        if (self.db.scalar("SELECT COUNT(*) FROM web_alerts") or 0) >= MOST:
            raise WebError("invalid", f"There can be {MOST} topics. Delete one first.")
        if category not in CATEGORIES:
            raise WebError("invalid", "Unknown category")
        return self.db.run("INSERT INTO web_alerts(query,options,every_hours,created_at) VALUES (?,?,?,?)", (" ".join(query.split()), json.dumps({"category": category, "sites": sites(where)}), every_hours, time.time()))

    def run(self, aid: int) -> int:
        """Search once. The first run only learns what is already there."""
        r = self.db.one("SELECT * FROM web_alerts WHERE id=?", (aid,))
        if not r:
            raise KeyError(aid)
        o, s = json.loads(r["options"]), self.core.settings
        err, new = None, 0
        try:
            res = self.core.web.run(self.core.web.search(Ask(r["query"], o.get("category", "news"), sites=o.get("sites", []), language=s.web_language, region=s.web_region, safe=s.web_safe)), 45)
            known = {same(h["url"]) for h in self.db.all("SELECT url FROM web_alert_hits WHERE alert_id=?", (aid,))}
            now = time.time()
            with self.db.tx() as con:
                for h in res["results"][:40]:
                    if same(h["url"]) not in known:
                        con.execute("INSERT OR IGNORE INTO web_alert_hits VALUES (?,?,?,?,?,?,?,?)", (aid, h["url"], h["title"], h["site"], h["snippet"][:400], h["published"], now, 0 if r["last_run_at"] else 1))
                        new += bool(r["last_run_at"])
                con.execute("DELETE FROM web_alert_hits WHERE alert_id=? AND url NOT IN (SELECT url FROM web_alert_hits WHERE alert_id=? ORDER BY found_at DESC LIMIT 300)", (aid, aid))
        except WebError as exc:
            err = exc.text
        self.db.run("UPDATE web_alerts SET last_run_at=?, last_error=? WHERE id=?", (time.time(), err, aid))
        if new:
            self.core.saved.note("alert", r["query"], new=new)
            self.core.bus.publish("library", {"reason": "alert", "query": r["query"], "new": new})
        return new

    def tick(self) -> None:
        if not self.core.settings.web_enabled:
            return
        for r in self.db.all("SELECT id, every_hours, last_run_at, created_at FROM web_alerts WHERE enabled"):
            if r["last_run_at"] is None or time.time() - r["last_run_at"] >= r["every_hours"] * 3600:
                try:
                    self.run(r["id"])
                except Exception:
                    log.exception("Alert %s", r["id"])
