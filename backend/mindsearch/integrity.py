"""Do the database, the vectors and the word index tell the same story?

`check` only looks. `repair` removes what belongs to nothing and has missing
parts made again by the ordinary indexing run."""

from __future__ import annotations

import logging
import sqlite3
import time
from typing import TYPE_CHECKING

import numpy as np

if TYPE_CHECKING:
    from .core import Core

log = logging.getLogger("mindsearch.integrity")

ASKS = {
    "database": "Database file is undamaged",
    "references": "Every record points to something that exists",
    "contents": "Every searchable file has its contents",
    "leftovers": "No contents without a file",
    "words": "Word index matches the passages",
    "names": "Every file can be found by its name",
    "text_vectors": "Every passage has its meaning vector",
    "image_vectors": "Every picture has its image vector",
    "stray_vectors": "No vectors without a passage or picture",
    "double_vectors": "No vector is stored twice",
}


class Integrity:
    def __init__(self, core: "Core"):
        self.core = core
        self.db = core.db

    def _vectors(self, space: str) -> dict | None:
        s = self.core.settings
        model = s.text_model if space == "text" else s.image_model
        if not self.core.models.installed(model):
            return None
        table = "chunks" if space == "text" else "images"
        unmade = {r[0] for r in self.db.con.execute(f"SELECT DISTINCT content_id FROM {table} t WHERE NOT EXISTS (SELECT 1 FROM embeddings e WHERE e.content_id=t.content_id AND e.space=? AND e.model=?)", (space, model))}
        want = {r[0]: r[1] for r in self.db.con.execute(f"SELECT t.id, t.content_id FROM {table} t JOIN embeddings e ON e.content_id=t.content_id AND e.space=? AND e.model=? AND e.vectors>0", (space, model))}
        all_items = {r[0] for r in self.db.con.execute(f"SELECT id FROM {table}")}
        items, contents = self.core.vectors.ids(space, model)
        uniq, n = np.unique(items, return_counts=True)
        have = set(uniq.tolist())
        # Contents still waiting in memory for the next write are not missing.
        waiting = {b[0] for b in (self.core.indexer._vec_text if space == "text" else self.core.indexer._vec_image)}
        missing = {want[i] for i in want.keys() - have} - waiting
        short = {r[0] for r in self.db.all("SELECT e.content_id FROM embeddings e WHERE e.space='text' AND e.model=? AND e.vectors != (SELECT COUNT(*) FROM chunks c WHERE c.content_id=e.content_id)", (model,))} if space == "text" else set()
        return {"model": model, "expected": len(want), "stored": len(items), "missing": sorted(missing | short | (unmade - waiting)), "stray": sorted(have - all_items), "double": sorted(uniq[n > 1].tolist())}

    def check(self, deep: bool = False) -> dict:
        t0 = time.time()
        db = self.db
        rows: list[dict] = []

        def add(key: str, bad: int, note: str = "", skipped: bool = False) -> None:
            rows.append({"key": key, "title": ASKS[key], "ok": bad == 0, "count": bad, "note": note, "skipped": skipped})

        with self.core.indexer.lock:
            try:
                res = db.scalar("PRAGMA quick_check(5)" if not deep else "PRAGMA integrity_check(5)")
                add("database", 0 if res == "ok" else 1, "" if res == "ok" else str(res)[:200])
            except sqlite3.DatabaseError as exc:
                add("database", 1, str(exc)[:200])
            add("references", len(db.all("PRAGMA foreign_key_check")))
            add("contents", db.scalar("SELECT COUNT(*) FROM files WHERE status='indexed' AND content_id IS NULL"))
            add("leftovers", db.scalar("SELECT COUNT(*) FROM contents WHERE id NOT IN (SELECT content_id FROM files WHERE content_id IS NOT NULL)"))
            try:
                with db.tx() as con:
                    con.execute("INSERT INTO chunks_fts(chunks_fts, rank) VALUES ('integrity-check', 1)")
                add("words", 0)
            except sqlite3.DatabaseError:
                add("words", 1, "The word index does not match")
            add("names", db.scalar("SELECT (SELECT COUNT(*) FROM files WHERE id NOT IN (SELECT rowid FROM names_fts)) + (SELECT COUNT(*) FROM names_fts WHERE rowid NOT IN (SELECT id FROM files))"))
            stray = double = 0
            for space in ("text", "image"):
                v = self._vectors(space)
                if v is None:
                    add(f"{space}_vectors", 0, "The model for this is not installed", True)
                    continue
                add(f"{space}_vectors", len(v["missing"]), f"{v['stored']:,} vectors")
                stray += len(v["stray"])
                double += len(v["double"])
            add("stray_vectors", stray)
            add("double_vectors", double)
        report = {"at": time.time(), "seconds": round(time.time() - t0, 2), "ok": all(r["ok"] for r in rows), "checks": rows, "files": db.scalar("SELECT COUNT(*) FROM files"), "passages": db.scalar("SELECT COUNT(*) FROM chunks"), "deep": deep}
        db.set_state("integrity", report)
        return report

    def last(self) -> dict | None:
        return self.db.get_state("integrity")

    def repair(self) -> dict:
        """Put right what `check` finds. No original file is touched, and
        collections, favourites, history and conversations stay."""
        before = self.check()
        done: list[str] = []
        ix, db = self.core.indexer, self.db
        bad = {r["key"]: r["count"] for r in before["checks"] if not r["ok"]}
        with ix.lock:
            if "words" in bad:  # first, because nothing can be deleted while it is wrong
                db.run("INSERT INTO chunks_fts(chunks_fts) VALUES ('rebuild')")
                done.append("Word index built anew")
            if "references" in bad:
                for r in db.all("PRAGMA foreign_key_check"):
                    if r["rowid"] is not None:
                        db.run(f"DELETE FROM {r['table']} WHERE rowid=?", (r["rowid"],))
                done.append(f"{bad['references']} records without a partner removed")
            if "contents" in bad:
                n = db.run("UPDATE files SET status='pending', attempts=0 WHERE status='indexed' AND content_id IS NULL")
                done.append(f"{n} files will be read again")
            if "leftovers" in bad:
                done.append(f"{ix.collect_garbage()} contents without a file removed")
            if "names" in bad:
                import os

                with db.tx() as con:
                    con.execute("DELETE FROM names_fts WHERE rowid NOT IN (SELECT id FROM files)")
                    for r in con.execute("SELECT id, name, rel_path FROM files WHERE id NOT IN (SELECT rowid FROM names_fts)").fetchall():
                        ix._name_index(con, r["id"], r["name"], os.path.dirname(r["rel_path"]))
                done.append(f"{bad['names']} file names put in order")
            for space in ("text", "image"):
                v = self._vectors(space)
                if not v:
                    continue
                if v["stray"]:
                    self.core.vectors.delete_items(space, v["model"], v["stray"])
                    done.append(f"{len(v['stray'])} stray vectors removed")
                again = set(v["missing"])
                if v["double"]:
                    t = "chunks" if space == "text" else "images"
                    marks = v["double"][:20000]
                    again |= {r[0] for s in range(0, len(marks), 500) for r in db.all(f"SELECT DISTINCT content_id FROM {t} WHERE id IN ({','.join(map(str, marks[s:s + 500]))})")}
                if again:
                    ids = sorted(again)
                    self.core.vectors.delete_contents_in(space, v["model"], ids)
                    with db.tx() as con:
                        con.executemany("DELETE FROM embeddings WHERE content_id=? AND space=? AND model=?", [(i, space, v["model"]) for i in ids])
                    done.append(f"{'Meaning' if space == 'text' else 'Image'} vectors of {len(ids)} {'file' if len(ids) == 1 else 'files'} will be made again")
        if done:
            log.warning("Repaired the index: %s", "; ".join(done))
            ix.models_changed()
        return {"found": sum(bad.values()), "done": done}

    def tick(self) -> None:
        """Once a day, while nothing else is going on."""
        last = self.last()
        if (not last or time.time() - last["at"] > 86400) and self.core.indexer.status()["state"] == "idle":
            if not self.check()["ok"]:
                self.repair()

    def at_start(self) -> None:
        """After every start, also after a crash: put right what was left half done."""
        try:
            if not self.check()["ok"]:
                self.repair()
        except Exception:
            log.exception("The check after starting did not finish")
