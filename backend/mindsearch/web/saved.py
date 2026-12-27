"""Web pages the user keeps: as a link, or as a text copy in the library."""

from __future__ import annotations

import json
import re
import time
from pathlib import Path
from typing import TYPE_CHECKING, Any

from .net import WebError, clean_url
from .service import same, site_of, tidy

if TYPE_CHECKING:
    from ..core import Core

FIELDS = ("title", "snippet", "published", "author", "category", "provider", "query")


def as_markdown(p: dict) -> str:
    """A page as a readable text file that also says where it came from."""
    line = lambda t: " ".join(str(t).split())
    out = [f"# {line(p['title'])}", "", f"Source: {p['canonical'] or p['url']}", f"Website: {line(p['site'])}"]
    if p.get("author"):
        out.append(f"Author: {line(p['author'])}")
    if p.get("published"):
        out.append(f"Published: {p['published'][:10]}")
    out += [f"Saved: {time.strftime('%Y-%m-%d', time.localtime(p['fetched_at']))}", ""]
    for b in p["blocks"]:
        t = b["text"]
        if b["kind"] == "heading":
            out += ["", "#" * min(6, max(2, (b.get("level") or 2))) + " " + line(t), ""]
        elif b["kind"] == "item":
            out.append(f"- {t}")
        elif b["kind"] == "code":
            out += ["", "```", t.replace("```", "'''"), "```", ""]
        elif b["kind"] == "quote":
            out += ["", f"> {t}", ""]
        else:
            out += [t, ""]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(out)).strip() + "\n"


class Saved:
    def __init__(self, core: "Core"):
        self.core = core
        self.db = core.db

    def public(self, r: Any) -> dict:
        d = dict(r)
        path = d.pop("file_path")
        d["file_id"] = self.db.scalar("SELECT id FROM files WHERE path=?", (path,)) if path else None
        d["file_status"] = self.db.scalar("SELECT status FROM files WHERE path=?", (path,)) if path else None
        d["image"] = self.core.web.picture(d["image"]) if d["image"] else None
        d["collections"] = [dict(c) for c in self.db.all("SELECT c.id, c.name FROM collection_items i JOIN collections c ON c.id=i.collection_id WHERE i.item_id=? ORDER BY c.name", (d["id"],))]
        return d

    def listing(self, collection_id: int | None = None) -> list[dict]:
        if collection_id:
            return [self.public(r) for r in self.db.all("SELECT w.* FROM web_items w JOIN collection_items i ON i.item_id=w.id WHERE i.collection_id=? ORDER BY i.added_at DESC", (collection_id,))]
        return [self.public(r) for r in self.db.all("SELECT * FROM web_items ORDER BY saved_at DESC LIMIT 1000")]

    def _find(self, url: str) -> Any:
        k = same(url)
        return next((r for r in self.db.all("SELECT * FROM web_items WHERE site=?", (site_of(url),)) if same(r["url"]) == k), None)

    def save(self, item: dict, collection_id: int | None = None) -> dict:
        url = tidy(clean_url(item["url"]))
        old = self._find(url)
        if old is None:
            have = {k: str(item.get(k) or "")[:2000] or None for k in FIELDS}
            token = item.get("image")
            image = self.core.web._pictures.get(token) if token else None
            iid = self.db.run(
                "INSERT INTO web_items(url,title,site,snippet,published,author,image,category,provider,query,saved_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (url, have["title"] or site_of(url), site_of(url), have["snippet"] or "", have["published"], have["author"], image, have["category"] or "general", have["provider"], have["query"], time.time()))
            self.note("saved", have["title"] or url, url)
        else:
            iid = old["id"]
        if collection_id:
            self.collect(collection_id, [iid])
        return self.get(iid)

    def get(self, iid: int) -> dict:
        r = self.db.one("SELECT * FROM web_items WHERE id=?", (iid,))
        if not r:
            raise KeyError(iid)
        return self.public(r)

    def collect(self, cid: int, ids: list[int]) -> int:
        if not self.db.scalar("SELECT 1 FROM collections WHERE id=?", (cid,)):
            raise KeyError(cid)
        now, n = time.time(), 0
        with self.db.tx() as con:
            for i in ids:
                n += con.execute("INSERT OR IGNORE INTO collection_items SELECT ?, id, ? FROM web_items WHERE id=?", (cid, now, i)).rowcount
            con.execute("UPDATE collections SET updated_at=? WHERE id=?", (now, cid))
        return n

    def release(self, cid: int, ids: list[int]) -> int:
        return sum(self.db.run("DELETE FROM collection_items WHERE collection_id=? AND item_id=?", (cid, i)) for i in ids)

    def remove(self, iid: int) -> None:
        """Forget a saved page. A copy made by MindSearch goes with it."""
        r = self.db.one("SELECT * FROM web_items WHERE id=?", (iid,))
        if not r:
            raise KeyError(iid)
        if r["file_path"]:
            self._drop_copy(r["file_path"])
        self.db.run("DELETE FROM web_items WHERE id=?", (iid,))
        self.core.backups.outdated()

    def _drop_copy(self, path: str) -> None:
        p = Path(path)
        if p.parent == self.core.env.pages_path:  # only ever our own files
            p.unlink(missing_ok=True)
            if fid := self.db.scalar("SELECT id FROM files WHERE path=?", (path,)):
                self.core.indexer.remove_files([fid], record=True)

    def keep_copy(self, iid: int) -> dict:
        """Put the text of the page into the library, so that it is found,
        linked and quoted like any file."""
        r = self.db.one("SELECT * FROM web_items WHERE id=?", (iid,))
        if not r:
            raise KeyError(iid)
        page = self.core.web.run(self.core.web.page(r["url"]), 60)
        if page["words"] < 25:
            raise WebError("little_text", REASONS.get(next(iter(page["notes"]), ""), "This page has no readable text to keep"))
        folder = self.core.env.pages_path
        folder.mkdir(parents=True, exist_ok=True)
        path = Path(r["file_path"]) if r["file_path"] else None
        if path is None:
            name = re.sub(r"[^\w .,()'-]+", " ", page["title"], flags=re.U)
            name = " ".join(name.split()).strip(" .")[:90] or r["site"]
            path = folder / f"{name}.md"
            n = 2
            while path.exists():
                path = folder / f"{name} ({n}).md"
                n += 1
        tmp = path.with_suffix(".part")
        tmp.write_text(as_markdown(page), encoding="utf-8")
        tmp.replace(path)
        self.db.run("UPDATE web_items SET file_path=?, title=?, published=COALESCE(published,?), author=COALESCE(author,?) WHERE id=?", (str(path), page["title"], page["published"], page["author"], iid))
        self.core.add_pages_folder()
        self.note("kept", page["title"], r["url"])
        return self.get(iid)

    def note(self, action: str, title: str, url: str | None = None, **more: Any) -> None:
        if self.core.settings.record_activity:
            self.db.run("INSERT INTO activity(type,at,name,detail) VALUES ('web',?,?,?)", (time.time(), title[:300], json.dumps({"action": action, **({"url": url, "site": site_of(url)} if url else {}), **more})))
            self.core.bus.publish("library", {"reason": "activity"})


REASONS = {
    "javascript": "This page builds itself with JavaScript, which MindSearch does not run. Open the website to read it.",
    "paywall": "The website marks this page as only for subscribers, so there may be little to read here.",
    "little_text": "This page has almost no text.", "scan": "This PDF is a scan without text.", "clipped": "This page is very long. Only its first part was read.",
}
