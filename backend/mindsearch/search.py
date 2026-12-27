"""Hybrid and multimodal retrieval.

Each source (meaning, words, file name, picture) returns its own ranked list.
The lists are merged with Reciprocal Rank Fusion, which needs only ranks, so
scores from different models are never added together or invented.
"""

from __future__ import annotations

import json
import re
import sqlite3
import time
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any

import numpy as np

from .inference import VISUAL_TYPES
from .models import REGISTRY
from .query import ParsedQuery, parse
from .textutil import WORD, fts_query, highlight_spans, name_words, snippet, stem, terms

if TYPE_CHECKING:
    from .core import Core

RRF_K = 60
POOL = 120  # candidates taken from each source
RERANK = 16  # passages the second model reads
RERANK_FLOOR = -4.0
ID_LIMIT = 20_000
# Reference numbers and the like: letters with digits, or a long number.
REFERENCE = re.compile(r"(?<![\w-])(?=[\w-]*\d)(?:(?=[\w-]*[A-Za-z])[\w-]{5,}|\d{5,})(?![\w-])")
SOURCES = {"meaning": 1.0, "words": 1.0, "name": 0.7, "picture": 1.0, "colour": 0.8, "kind": 0.6, "example": 1.4}


@dataclass
class Filters:
    categories: list[str] = field(default_factory=list)
    extensions: list[str] = field(default_factory=list)
    folder_ids: list[int] = field(default_factory=list)
    collection_id: int | None = None
    file_ids: list[int] | None = None
    path_prefix: str | None = None
    tag: str | None = None
    favourites: bool = False
    modified_from: float | None = None
    modified_to: float | None = None
    created_from: float | None = None
    created_to: float | None = None
    indexed_from: float | None = None
    indexed_to: float | None = None
    size_min: int | None = None
    size_max: int | None = None
    width_min: int | None = None
    height_min: int | None = None
    orientation: str | None = None  # landscape | portrait | square
    visual_types: list[str] = field(default_factory=list)
    background: str | None = None
    node_id: int | None = None  # files connected to one item of the knowledge graph
    within: dict | None = None  # the workspace focus: narrows everything else

    def active(self) -> bool:
        return self != Filters()

    def where(self) -> tuple[str, list[Any]]:
        sql, args = ["f.status='indexed'", "NOT f.hidden"], []

        def add(s: str, *a: Any) -> None:
            sql.append(s)
            args.extend(a)

        def inside(col: str, vals: list) -> None:
            add(f"{col} IN ({','.join('?' * len(vals))})", *vals)

        if self.categories:
            inside("f.category", self.categories)
        if self.extensions:
            inside("f.ext", self.extensions)
        if self.folder_ids:
            inside("f.folder_id", self.folder_ids)
        if self.file_ids is not None:
            add(f"f.id IN ({','.join(str(int(i)) for i in self.file_ids) or 'NULL'})")
        if self.collection_id:
            add("f.id IN (SELECT file_id FROM collection_files WHERE collection_id=?)", self.collection_id)
        if self.node_id:
            add("f.id IN (SELECT file_id FROM graph_edges WHERE src=? UNION SELECT file_id FROM graph_edges WHERE dst=?)", self.node_id, self.node_id)
        if self.within:
            w = self.within
            s, a = Filters(collection_id=w.get("collection_id"), folder_ids=[w["folder_id"]] if w.get("folder_id") else [], node_id=w.get("node_id")).where()
            add(s, *a)
        if self.path_prefix:
            add("substr(f.path,1,?)=?", len(self.path_prefix), self.path_prefix)
        if self.tag:
            add("f.id IN (SELECT file_id FROM file_tags WHERE tag=?)", self.tag)
        if self.favourites:
            add("f.id IN (SELECT file_id FROM favourites)")
        for col, lo, hi in (("f.fs_modified", self.modified_from, self.modified_to), ("f.fs_created", self.created_from, self.created_to), ("f.last_indexed_at", self.indexed_from, self.indexed_to), ("f.size", self.size_min, self.size_max)):
            if lo is not None:
                add(f"{col}>=?", lo)
            if hi is not None:
                add(f"{col}<?", hi)
        im = []
        if self.width_min:
            im.append(f"i.width>={int(self.width_min)}")
        if self.height_min:
            im.append(f"i.height>={int(self.height_min)}")
        if self.orientation in ("landscape", "portrait", "square"):
            im.append({"landscape": "i.width>i.height*1.1", "portrait": "i.height>i.width*1.1", "square": "i.width BETWEEN i.height*0.9 AND i.height*1.1"}[self.orientation])
        extra: list[Any] = []
        if self.visual_types:
            im.append(f"i.visual_type IN ({','.join('?' * len(self.visual_types))})")
            extra += self.visual_types
        if self.background:
            im.append("i.background=?")
            extra.append(self.background)
        if im:
            add(f"EXISTS (SELECT 1 FROM images i WHERE i.content_id=f.content_id AND i.source='file' AND {' AND '.join(im)})", *extra)
        return " AND ".join(sql), args


@dataclass
class Hit:
    """Everything known about why one content matched."""

    content_id: int
    ranks: dict[str, int] = field(default_factory=dict)
    similarity: float | None = None  # best passage, text model
    picture: float | None = None  # image model
    example: float | None = None  # image-to-image
    rerank: float | None = None
    chunks: dict[int, float] = field(default_factory=dict)  # chunk id -> fused passage score
    image_id: int | None = None
    coverage: float = 0.0  # share of the search words found in text or name
    fused: float = 0.0


class Cancelled(Exception):
    pass


class SearchEngine:
    def __init__(self, core: "Core"):
        self.core = core
        self.db = core.db

    # -- capability ----------------------------------------------------------
    def abilities(self) -> dict:
        s, m = self.core.settings, self.core.models
        return {"meaning": m.installed(s.text_model), "pictures": m.installed(s.image_model), "rerank": bool(m.first_installed("rerank")) and s.rerank_enabled}

    # -- individual sources --------------------------------------------------
    def _allowed(self, f: Filters) -> list[int] | None:
        """Content ids that pass the filters, or None when nothing is filtered."""
        if not f.active() and not self.db.scalar("SELECT 1 FROM files WHERE hidden LIMIT 1"):
            return None
        where, args = f.where()
        return [r[0] for r in self.db.all(f"SELECT DISTINCT f.content_id FROM files f WHERE {where} AND f.content_id IS NOT NULL", args)]

    def _vector(self, space: str, model: str, vec: np.ndarray, allowed: list[int] | None, limit: int) -> list[tuple[int, int, float]]:
        if allowed is not None and len(allowed) > ID_LIMIT:
            keep = set(allowed)
            return [h for h in self.core.vectors.search(space, model, vec, limit * 8) if h[1] in keep][:limit]
        return self.core.vectors.search(space, model, vec, limit, allowed)

    def by_meaning(self, text: str, allowed: list[int] | None, limit: int = POOL) -> list[tuple[int, int, float]]:
        model = self.core.inference.get(self.core.settings.text_model)
        if model is None or not text:
            return []
        hits = self._vector("text", model.spec.id, model.query(text), allowed, limit)
        if not hits:
            return []
        # Clear the calibrated floor, and stay within reach of the best match.
        lo, hi = model.spec.min_similarity, model.spec.strong_similarity
        floor = max(lo, hits[0][2] - 1.6 * (hi - lo))
        return [h for h in hits if h[2] >= floor]

    def by_words(self, words: list[str], phrases: list[str], allowed: list[int] | None, limit: int = POOL, strict: bool = True, cover: dict[int, float] | None = None) -> list[tuple[int, int, float]]:
        """BM25 over passages. Phrases are required; loose words are optional."""
        parts = [fts_query([p]) for p in phrases]
        if words and not phrases:
            parts = [f"({fts_query(words)})"]
        if not parts:
            return []
        args: list[Any] = [" AND ".join(parts)]
        filt = ""
        if allowed is not None:
            filt = "AND c.content_id IN (SELECT value FROM json_each(?))"
            args.append(json.dumps(allowed))
        try:
            rows = self.db.all(
                f"SELECT c.id, c.content_id, bm25(chunks_fts, 1.0, 2.0) AS s, c.text, c.heading FROM chunks_fts JOIN chunks c ON c.id=chunks_fts.rowid WHERE chunks_fts MATCH ? {filt} ORDER BY s LIMIT ?",
                (*args, limit * 3))
        except sqlite3.OperationalError:
            return []
        out = []
        need = 1 if len(words) <= 2 or not strict else 2 if len(words) <= 5 else 3
        stems = {stem(w) for w in words}
        for r in rows:
            if not phrases and need > 1:
                have = {stem(w) for w in WORD.findall(f"{r['heading'] or ''} {r['text']}")} & stems
                if len(have) < need:
                    continue  # one common word out of a long request is not a match
            out.append((r["id"], r["content_id"], -r["s"], 1.0 if phrases else len({stem(w) for w in WORD.findall(f"{r['heading'] or ''} {r['text']}")} & stems) / max(len(stems), 1)))
        # Passages with more of the words come first; BM25 orders the rest.
        if strict:
            out.sort(key=lambda t: (-round(t[3] * 3), -t[2]))
        if cover is not None:
            for _, cid, _, c in out[:limit]:
                cover[cid] = max(cover.get(cid, 0), c)
        return [t[:3] for t in out[:limit]]

    def by_name(self, words: list[str], phrases: list[str], allowed: list[int] | None, limit: int = POOL) -> list[tuple[int, float]]:
        toks = words or [t for p in phrases for t in terms(p)]
        if not toks:
            return []
        q = " OR ".join(f'"{w}"' + ("*" if len(w) >= 3 else "") for w in toks)
        rows = self.db.all(
            """SELECT f.content_id, bm25(names_fts, 1.0, 0.4) AS s, names_fts.name, names_fts.folder FROM names_fts JOIN files f ON f.id=names_fts.rowid
               WHERE names_fts MATCH ? AND f.status='indexed' AND f.content_id IS NOT NULL AND NOT f.hidden ORDER BY s LIMIT ?""", (q, limit * 2))
        keep = set(allowed) if allowed is not None else None
        out, seen = [], set()
        for r in rows:
            c = r["content_id"]
            if c in seen or (keep is not None and c not in keep):
                continue
            in_name, in_folder = ({stem(w) for w in WORD.findall(r[k])} for k in ("name", "folder"))
            # The folder is weaker evidence than the file's own name.
            cover = sum(1.0 if any(h.startswith(stem(w)) for h in in_name) else 0.5 if any(h.startswith(stem(w)) for h in in_folder) else 0.0 for w in toks) / len(toks)
            if cover >= 0.5:
                seen.add(c)
                out.append((c, cover))
        out.sort(key=lambda t: -t[1])
        return out[:limit]

    def by_picture(self, text: str, allowed: list[int] | None, limit: int = POOL, cut: float | None = None) -> list[tuple[int, int, float]]:
        model = self.core.inference.get(self.core.settings.image_model)
        if model is None or not text:
            return []
        hits = self._vector("image", model.spec.id, model.query(text), allowed, limit)
        if not hits:
            return []
        # A match must clear the calibrated floor and stay near the best one.
        floor = max(model.spec.min_similarity if cut is None else cut, hits[0][2] - 0.075)
        return [h for h in hits if h[2] >= floor]

    # -- fusion --------------------------------------------------------------
    @staticmethod
    def _fuse(hits: dict[int, Hit], source: str, ranked: list[int], weight: float = 1.0) -> None:
        for rank, cid in enumerate(ranked, 1):
            h = hits.setdefault(cid, Hit(cid))
            if source not in h.ranks:
                h.ranks[source] = rank
                h.fused += weight * SOURCES[source] / (RRF_K + rank)

    def retrieve(self, p: ParsedQuery, filters: Filters, mode: str = "all", method: str = "hybrid", image_vec: np.ndarray | None = None, image_cut: float | None = None, exclude: set[int] = frozenset()) -> list[Hit]:
        """mode: all | documents | images. method: hybrid | vector | fulltext."""
        if mode == "images":
            filters.categories = ["image"]
        elif mode == "documents" and not filters.categories:
            filters.categories = ["document", "presentation", "spreadsheet", "web", "data", "code", "archive"]
        allowed = self._allowed(filters)
        text, words = p.text, terms(p.text)
        hits: dict[int, Hit] = {}

        if method in ("hybrid", "vector") and image_vec is None or (text and image_vec is not None):
            found = self.by_meaning(text, allowed) if not (p.phrases and method == "hybrid" and set(terms(" ".join(p.phrases))) >= set(words)) else []
            order: list[int] = []
            for iid, cid, sim in found:
                h = hits.setdefault(cid, Hit(cid))
                h.similarity = max(h.similarity or -1, sim)
                h.chunks[iid] = h.chunks.get(iid, 0) + 1 / (RRF_K + len(order) + 1)
                if cid not in order:
                    order.append(cid)
            self._fuse(hits, "meaning", order)
        if method in ("hybrid", "fulltext"):
            order = []
            cover: dict[int, float] = {}
            for n, (iid, cid, _s) in enumerate(self.by_words(words, p.phrases, allowed, strict=method == "hybrid", cover=cover), 1):
                h = hits.setdefault(cid, Hit(cid))
                h.chunks[iid] = h.chunks.get(iid, 0) + 1 / (RRF_K + n)
                if cid not in order:
                    order.append(cid)
            self._fuse(hits, "words", order)
            if method == "hybrid":
                named = self.by_name(words, p.phrases, allowed)
                self._fuse(hits, "name", [c for c, _ in named])
                for c, v in [*cover.items(), *named]:
                    hits[c].coverage = max(hits[c].coverage, v)
        refs = REFERENCE.findall(text) if method == "hybrid" and not p.phrases else []
        exact = {c for ref in refs for _, c, _ in self.by_words([], [ref], allowed)}
        for c in exact:  # whoever types a reference number wants that number
            hits.setdefault(c, Hit(c)).fused += 2 / (RRF_K + 1)
        if method == "hybrid" and self.core.settings.rerank_enabled and image_vec is None and not p.phrases and len(words) >= 2:
            self._rerank(p, hits)
        if method in ("hybrid", "vector") and mode != "documents" and not p.phrases and image_vec is None:
            self._pictures(p, hits, allowed, p.wants_image or mode == "images", method == "hybrid")
        if image_vec is not None:
            model = self.core.settings.image_model
            cut = REGISTRY[model].related_similarity - 0.1 if image_cut is None else image_cut
            order = []
            for iid, cid, sim in self._vector("image", model, image_vec, allowed, POOL):
                if sim < cut or cid in exclude:
                    continue
                h = hits.setdefault(cid, Hit(cid))
                if h.example is None or sim > h.example:
                    h.example, h.image_id = sim, iid
                if cid not in order:
                    order.append(cid)
            self._fuse(hits, "example", order)
        out = [h for h in hits.values() if h.ranks and h.content_id not in exclude]
        for h in out:
            if "picture" not in h.ranks:
                h.image_id = h.image_id if "example" in h.ranks else None
        if method == "hybrid" and not p.phrases and len(words) >= 2:
            # Once something clearly answers, files that merely share one of
            # the words are clutter.
            spec = REGISTRY[self.core.settings.text_model]
            if any((h.similarity or 0) >= spec.strong_similarity or (h.rerank or -99) > 0 for h in out):
                out = [h for h in out if h.coverage >= 0.6 or (h.similarity or 0) >= spec.min_similarity or "reread" in h.ranks or {"picture", "example"} & h.ranks.keys()]
        if exact and text.strip() == refs[0]:
            out = [h for h in out if h.content_id in exact or "name" in h.ranks]
        if p.phrases and method == "hybrid":
            out = [h for h in out if "words" in h.ranks or "name" in h.ranks]
        if image_vec is not None and text:
            # Text refines the example picture rather than replacing it.
            both = [h for h in out if "example" in h.ranks]
            out = both or out
        out.sort(key=lambda h: (-h.fused, h.content_id))
        return out

    def _pictures(self, p: ParsedQuery, hits: dict[int, Hit], allowed: list[int] | None, wanted: bool, extras: bool) -> None:
        """Add images that match the description.

        Text and image similarities are not comparable, so when nobody asked
        for a picture the images only lead if no text clearly answers."""
        spec = REGISTRY[self.core.settings.image_model]
        pics = self.by_picture(p.scene or p.text, allowed)
        order: list[int] = []
        asked = {stem(w) for w in terms(p.original)}
        # "terminal error" names "terminal" fully and "error message" by half.
        named = {k: sum(stem(w) in asked for w in k.split()) / len(k.split()) for k in VISUAL_TYPES if k != "photo"}
        for iid, cid, sim in pics:
            h = hits.setdefault(cid, Hit(cid))
            if h.picture is None or sim > h.picture:
                h.picture, h.image_id = sim, iid
            if cid not in order:
                order.append(cid)
        if wanted:
            keep = set(allowed) if allowed is not None else None
            self._fuse(hits, "picture", order, 1.5)
            if extras and p.background:
                rows = self.db.all(f"SELECT content_id, background, palette FROM images WHERE source='file' AND background IN ({','.join('?' * len(p.background))})", p.background)
                share = {r["content_id"]: sum(c["share"] for c in json.loads(r["palette"]) if c["name"] in p.background) for r in rows if keep is None or r["content_id"] in keep}
                self._fuse(hits, "colour", sorted(share, key=share.get, reverse=True), 2.2 if len(terms(p.scene)) <= 2 else 1.0)
            if extras and re.search(r"\bphoto(?:s|graphs?)?\b", p.original, re.I):
                # "Photo" means a photograph, not a screenshot or a diagram.
                for r in self.db.all("SELECT content_id FROM images WHERE source='file' AND visual_type='photo'"):
                    if r[0] in hits and "picture" in hits[r[0]].ranks:
                        hits[r[0]].fused += SOURCES["kind"] / (RRF_K + 1)
            if extras and any(named.values()):
                rows = [r for r in self.db.all("SELECT content_id, visual_type, visual_type_score FROM images WHERE source='file' AND visual_type IS NOT NULL") if named.get(r["visual_type"]) and (keep is None or r["content_id"] in keep)]
                rows.sort(key=lambda r: (-named[r["visual_type"]], -(r["visual_type_score"] or 0)))
                self._fuse(hits, "kind", [r["content_id"] for r in rows])
            return
        text_spec = REGISTRY[self.core.settings.text_model]
        middle = (text_spec.strong_similarity + text_spec.min_similarity) / 2
        best = max((h.similarity or 0 for h in hits.values()), default=0)
        read = max((h.rerank if h.rerank is not None else -99 for h in hits.values()), default=-99)
        clear_text = best >= text_spec.strong_similarity or read > -2
        strong = [c for c in order if hits[c].picture >= spec.strong_similarity]
        if clear_text:
            self._fuse(hits, "picture", [c for c in strong if hits[c].picture >= spec.strong_similarity + 0.01], 0.35)
        else:
            # Between "no text matches" and "the text answers it", show both.
            self._fuse(hits, "picture", strong, 1.7 if best >= middle else 2.5)
            kinds = [k for k, v in named.items() if v == 1] if extras else []
            if kinds:  # "bar chart" names a kind of picture without saying picture
                rows = self.db.all(f"SELECT content_id FROM images WHERE source='file' AND visual_type IN ({','.join('?' * len(kinds))}) ORDER BY visual_type_score DESC", kinds)
                keep = set(allowed) if allowed is not None else None
                self._fuse(hits, "kind", [r["content_id"] for r in rows if keep is None or r["content_id"] in keep], 2.5)

    def _rerank(self, p: ParsedQuery, hits: dict[int, Hit]) -> None:
        """Let a cross-encoder read the best passages, as one more ranked list.

        In calibration a high score was always right, but a low one often went
        to correct matches in other words. So it can promote a result and never
        demotes one."""
        rr = self.core.inference.by_kind("rerank")
        # A file found by its name alone still deserves to have its text read.
        bare = [h.content_id for h in hits.values() if h.ranks and not h.chunks]
        for r in self.db.all(f"SELECT id, content_id FROM chunks WHERE ord=0 AND content_id IN ({','.join(map(str, bare)) or 'NULL'})"):
            hits[r["content_id"]].chunks[r["id"]] = 0.0
        head = sorted((h for h in hits.values() if h.chunks and h.ranks), key=lambda h: -h.fused)[:RERANK]
        if rr is None or len(head) < 2:
            return
        best = [sorted(h.chunks, key=h.chunks.get, reverse=True) for h in head]
        # Everyone's best passage first, then second ones while there is time.
        pairs: list[tuple[Hit, int]] = [(h, b[k]) for k in (0, 1) for h, b in zip(head, best) if len(b) > k][:RERANK]
        rows = {r["id"]: r for r in self.db.all(
            f"SELECT c.id, c.text, c.heading, (SELECT name FROM files WHERE content_id=c.content_id LIMIT 1) AS name FROM chunks c WHERE c.id IN ({','.join(str(c) for _, c in pairs)})")}
        pairs = [(h, c) for h, c in pairs if c in rows]
        scores = rr.score(p.text, [f"{name_words(Path(rows[c]['name'] or '').stem)}. {rows[c]['heading'] or ''}\n{rows[c]['text']}"[:900] for _, c in pairs])
        for (h, c), s in zip(pairs, scores):
            if h.rerank is None or s > h.rerank:
                h.rerank = float(s)
                if s > RERANK_FLOOR:
                    h.chunks[c] += 1  # show the passage the reranker preferred
        order = sorted((h for h in head if h.rerank is not None and h.rerank > RERANK_FLOOR), key=lambda h: -h.rerank)
        for rank, h in enumerate(order, 1):
            h.ranks["reread"] = rank
            h.fused += 1.5 / (RRF_K / 3 + rank)

    # -- public --------------------------------------------------------------
    def search(self, query: str, filters: Filters | None = None, mode: str = "all", sort: str = "relevance", limit: int = 40, offset: int = 0,
               ignore: tuple[str, ...] = (), image_vec: np.ndarray | None = None, image_cut: float | None = None, exclude_content: int | None = None, record: bool = True, track: str | None = None, scope: str = "local") -> dict:
        t0 = time.perf_counter()
        filters = filters or Filters()
        s = self.core.settings
        p = parse(query, s.timezone, ignore=ignore)
        shown = json.loads(json.dumps(filters.__dict__))
        if p.categories and not filters.categories and mode == "all":
            filters.categories = p.categories
        if p.extensions and not filters.extensions:
            filters.extensions = p.extensions
        if p.visual_types and not filters.visual_types and self.abilities()["pictures"]:
            filters.visual_types = p.visual_types
        if p.date:
            lo, hi = f"{p.date.field}_from", f"{p.date.field}_to"
            if getattr(filters, lo) is None and getattr(filters, hi) is None:
                setattr(filters, lo, p.date.start)
                setattr(filters, hi, p.date.end)
        notes: list[str] = []
        browse = not p.text and image_vec is None
        if browse and not (filters.active() or p.chips):
            hits: list[Hit] = []
        elif browse:
            where, args = filters.where()
            hits = [Hit(r[0]) for r in self.db.all(f"SELECT f.content_id, MAX(f.fs_modified) m FROM files f WHERE {where} AND f.content_id IS NOT NULL GROUP BY f.content_id ORDER BY m DESC LIMIT ?", (*args, s.results_limit))]
        else:
            hits = self.retrieve(p, filters, mode, image_vec=image_vec, image_cut=image_cut, exclude={exclude_content} if exclude_content else frozenset())
            can = self.abilities()
            if not can["meaning"]:
                notes.append("Search by meaning is off because its model is not installed. Showing word and file-name matches.")
            if not can["pictures"] and (p.wants_image or mode == "images"):
                notes.append("Describing pictures needs the image model. Showing images whose text or name matches.")
        hits = hits[: s.results_limit]
        results = self._present(hits, p, filters)
        if sort != "relevance":
            key = {"modified": lambda r: r["modified"], "created": lambda r: r["created"] or 0, "size": lambda r: r["size"], "name": lambda r: r["name"].lower()}[sort]
            results.sort(key=key, reverse=sort != "name")
        took = (time.perf_counter() - t0) * 1000
        facets: dict[str, int] = defaultdict(int)
        for r in results:
            facets[r["category"]] += 1
        out = {
            "query": query, "understood": {"text": p.text, "chips": p.chips}, "total": len(results), "took_ms": round(took, 1), "facets": facets,
            "notes": notes, "matched": [r["file_id"] for r in results], "results": results[offset : offset + limit], "abilities": self.abilities(),
        }
        if record and offset == 0:
            self.core.history.note(query, key=track, scope=scope, mode=mode, filters=shown, files=[r["file_id"] for r in results], count=len(results), took=took)
        return out

    # -- presentation --------------------------------------------------------
    def _present(self, hits: list[Hit], p: ParsedQuery, filters: Filters) -> list[dict]:
        if not hits:
            return []
        ids = ",".join(str(h.content_id) for h in hits)
        where, args = filters.where()
        files: dict[int, list] = defaultdict(list)
        for r in self.db.all(f"SELECT f.* FROM files f WHERE f.content_id IN ({ids}) AND {where} ORDER BY f.fs_modified DESC", args):
            files[r["content_id"]].append(r)
        contents = {r["id"]: r for r in self.db.all(f"SELECT * FROM contents WHERE id IN ({ids})")}
        images: dict[int, list] = defaultdict(list)
        for r in self.db.all(f"SELECT * FROM images WHERE content_id IN ({ids})"):
            images[r["content_id"]].append(r)
        best = {h.content_id: sorted(h.chunks, key=h.chunks.get, reverse=True)[:3] for h in hits}
        cids = [c for cs in best.values() for c in cs]
        chunks = {r["id"]: r for r in self.db.all(f"SELECT * FROM chunks WHERE id IN ({','.join(map(str, cids)) or 'NULL'})")}
        first = {r["content_id"]: r for r in self.db.all(f"SELECT * FROM chunks WHERE content_id IN ({ids}) AND ord=0")}
        favs = {r[0] for r in self.db.all("SELECT file_id FROM favourites")}
        words = terms(p.text)
        out = []
        roots = {r["id"]: r for r in self.db.all("SELECT id,label,available,kind FROM folders")}
        for h in hits:
            fs = files.get(h.content_id)
            if not fs:
                continue
            fs.sort(key=lambda item: not roots[item["folder_id"]]["available"])
            f, c = fs[0], contents[h.content_id]
            root = roots[f["folder_id"]]
            passages = [self._passage(chunks[i], words, p.phrases) for i in best[h.content_id] if i in chunks]
            if not passages and h.content_id in first and f["category"] != "image":
                passages = [self._passage(first[h.content_id], words, p.phrases)]
            im = next((i for i in images[h.content_id] if i["id"] == h.image_id), None) or next((i for i in images[h.content_id] if i["source"] == "file"), None)
            matched = sorted({w for w in words for q in passages if any(stem(q["text"][a:b]) == stem(w) for a, b in q["highlights"])}, key=words.index)
            out.append({
                "origin": root["label"], "offline": not root["available"], "origin_kind": root["kind"],
                "file_id": f["id"], "content_id": h.content_id, "name": f["name"], "path": f["path"], "rel_path": f["rel_path"], "folder_id": f["folder_id"], "ext": f["ext"], "category": f["category"],
                "size": f["size"], "modified": f["fs_modified"], "created": f["fs_created"], "title": c["title"], "pages": c["page_count"], "words": c["word_count"], "note": f["reason"],
                "favourite": f["id"] in favs, "copies": [{"file_id": x["id"], "path": x["path"]} for x in fs[1:]],
                "has_thumbnail": f["category"] == "image" or f["ext"] == ".pdf",
                "image": None if im is None else {"id": im["id"], "width": im["width"], "height": im["height"], "visual_type": im["visual_type"], "background": im["background"], "embedded_page": im["page"] if im["source"] == "embedded" else None, "embedded": im["source"] == "embedded", "taken_at": im["taken_at"]},
                "passages": passages, "why": self._why(h, f, im, matched, passages, p, words),
            })
        return out

    @staticmethod
    def _passage(c, words: list[str], phrases: list[str]) -> dict:
        return {"chunk_id": c["id"], "kind": c["kind"], "heading": c["heading"], "page": c["page"], "line": c["line_start"], "member": c["member"], **snippet(c["text"], words, phrases)}

    def _why(self, h: Hit, f, im, matched: list[str], passages: list[dict], p: ParsedQuery, words: list[str]) -> list[dict]:
        """Plain statements of the evidence. Measurements are labelled as what
        they are; nothing is turned into a made-up percentage."""
        why = []
        if h.similarity is not None:
            why.append({"kind": "meaning", "text": "Close in meaning to your search", "measure": "cosine similarity", "value": round(h.similarity, 3), "rank": h.ranks.get("meaning")})
        if "words" in h.ranks:
            ocr = any(x["kind"] == "ocr" and x["highlights"] for x in passages)
            label = "Contains the exact phrase" if p.phrases else "Contains " + (", ".join(f"“{w}”" for w in matched) if matched else "related word forms")
            why.append({"kind": "ocr" if ocr else "words", "text": label + (" (read from the image)" if ocr else ""), "keywords": matched, "rank": h.ranks["words"]})
        if "name" in h.ranks:
            low = {stem(w) for w in WORD.findall(name_words(f["name"]))}
            inname = [w for w in words if any(x.startswith(stem(w)) for x in low)]
            why.append({"kind": "name", "text": "File name matches " + ", ".join(f"“{w}”" for w in inname) if inname else "Folder name matches", "rank": h.ranks["name"]})
        if "picture" in h.ranks:
            where = f"A figure on page {im['page']} matches your description" if im and im["source"] == "embedded" and im["page"] else "A picture inside this file matches your description" if im and im["source"] == "embedded" else "The picture matches your description"
            why.append({"kind": "picture", "text": where, "measure": "cosine similarity", "value": round(h.picture, 3), "rank": h.ranks["picture"]})
        if "example" in h.ranks:
            why.append({"kind": "example", "text": "Looks like your example image", "measure": "cosine similarity", "value": round(h.example, 3), "rank": h.ranks["example"]})
        if "reread" in h.ranks:
            why.append({"kind": "reread", "text": "A second model read this passage and judged it relevant" if h.rerank > 0 else "A second model judged this passage loosely related", "measure": "reranker score", "value": round(h.rerank, 2), "rank": h.ranks.get("reread")})
        if "kind" in h.ranks and im:
            why.append({"kind": "kind", "text": f"Recognised as: {im['visual_type']}", "rank": h.ranks["kind"]})
        if "colour" in h.ranks and im:
            why.append({"kind": "colour", "text": f"Measured background colour is {im['background']}"})
        if not why:
            why.append({"kind": "filter", "text": "Matches your filters"})
        return why

    def suggest(self, q: str, limit: int = 8) -> list[dict]:
        q = q.strip()
        out: list[dict] = []
        like = "%" + re.sub(r"([%_\\])", r"\\\1", q) + "%"
        for r in self.db.all("SELECT query, MAX(at) a FROM search_history WHERE query LIKE ? ESCAPE '\\' AND query!=? GROUP BY query ORDER BY a DESC LIMIT 4", (like, q)):
            out.append({"kind": "recent", "text": r["query"]})
        if len(q) >= 2:
            for r in self.db.all(
                "SELECT n.name, n.type, (SELECT COUNT(*) FROM graph_edges e WHERE e.dst=n.id) d FROM graph_nodes n WHERE n.file_id IS NULL AND n.name LIKE ? ESCAPE '\\' ORDER BY n.name LIKE ? ESCAPE '\\' DESC, d DESC LIMIT 4", (like, like[1:])):
                out.append({"kind": "topic", "text": r["name"], "detail": r["type"], "files": r["d"]})
            for c in self.db.all("SELECT f.id, f.name, f.category FROM files f WHERE f.status='indexed' AND NOT f.hidden AND f.name LIKE ? ESCAPE '\\' ORDER BY f.fs_modified DESC LIMIT 4", (like,)):
                out.append({"kind": "file", "text": c["name"], "file_id": c["id"], "category": c["category"]})
        return out[:limit]


def expand_highlights(text: str, words: list[str], phrases: list[str]) -> list[list[int]]:
    return [list(s) for s in highlight_spans(text, words, phrases)]
