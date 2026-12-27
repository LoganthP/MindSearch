"""Persistent knowledge graph built from indexed content."""

from __future__ import annotations

import json
import os
import re
import time
from collections import defaultdict
from typing import TYPE_CHECKING, Any, Callable

import numpy as np

from .entities import ANALYSIS_VERSION, TopicMatcher, concepts, gazetteer, named_entities
from .extract import EXT_CATEGORY, LANGUAGE_BY_EXT
from .models import REGISTRY
from .textutil import STOPWORDS, WORD, fts_query, stem, terms

if TYPE_CHECKING:
    from .core import Core

EDGE_LABELS = {
    "DISCUSSES": "discusses", "ABOUT": "is about", "MENTIONS": "mentions", "USES": "references", "WRITTEN_IN": "is written in", "BELONGS_TO": "belongs to",
    "SIMILAR_TO": "is similar to", "LOOKS_LIKE": "looks like", "SAME_CONTENT": "is a copy of", "REFERENCES": "refers to",
}
FILE_TYPES = ("document", "image")
ENTITY_EDGE = {
    "topic": "DISCUSSES", "concept": "ABOUT", "technology": "USES", "language": "USES", "person": "MENTIONS", "organization": "MENTIONS", "location": "MENTIONS",
}
PROJECT_MARKERS = {
    "readme.md", "readme.txt", "package.json", "pyproject.toml", "requirements.txt", "cargo.toml", "go.mod", "pom.xml", "build.gradle",
    "dockerfile", "docker-compose.yml", "makefile", "cmakelists.txt",
}
ENTITY_TYPES = ("project", "topic", "concept", "technology", "language", "person", "organization", "location")
NEIGHBOURS = 5


class Graph:
    def __init__(self, core: "Core"):
        self.core = core
        self.db = core.db
        self.topics = TopicMatcher()

    # -- building -----------------------------------------------------------
    def mark_dirty(self, file_id: int) -> None:
        self.db.run("UPDATE files SET graph_dirty=1 WHERE id=?", (file_id,))

    def signature(self) -> str:
        s = self.core.settings
        return f"v{ANALYSIS_VERSION}|{s.text_model if self.core.models.installed(s.text_model) else '-'}|{self.core.models.first_installed('ner') or '-'}"

    def analyse(self, gate: Callable[[], None], note: Callable[[str], None], limit: int = 200) -> int:
        """Extract entities from contents that have not been analysed yet.

        Handles up to ``limit`` of them and returns how many it did."""
        sig = self.signature()
        s = self.core.settings
        rows = self.db.all(
            """SELECT c.id, c.category, (SELECT name FROM files WHERE content_id=c.id LIMIT 1) AS name FROM contents c
               LEFT JOIN content_analysis a ON a.content_id=c.id WHERE a.signature IS NULL OR a.signature != ?""", (sig,))
        total, rows = len(rows), rows[:limit]
        embedder = self.core.inference.get(s.text_model)
        tagger = self.core.inference.by_kind("ner")
        # Fetch all vectors for this batch in a single LanceDB query instead of per-document round-trips.
        vec_by_item: dict[int, int] = {}
        all_vecs = np.zeros((0, 1), np.float32)
        if embedder and rows:
            need_ids = [r["id"] for r in rows if r["category"] not in ("code", "data", "archive")]
            if need_ids:
                item_ids, _, all_vecs = self.core.vectors.fetch("text", s.text_model, need_ids)
                vec_by_item = {int(i): k for k, i in enumerate(item_ids)}
        for n, r in enumerate(rows):
            gate()
            note(f"{r['name']} ({total - n:,} to go)")
            chunks = [dict(c) for c in self.db.all("SELECT id, kind, text, heading, member FROM chunks WHERE content_id=? ORDER BY ord LIMIT 400", (r["id"],))]
            ents = gazetteer(chunks)
            if r["category"] not in ("code", "data"):
                vecs = np.zeros((0, 1), np.float32)
                words = sum(len(c["text"].split()) for c in chunks)
                have: list[dict] = []
                if embedder and words >= 25 and r["category"] != "archive" and vec_by_item:
                    have = [c for c in chunks if c["id"] in vec_by_item]
                    if have:
                        vecs = all_vecs[[vec_by_item[c["id"]] for c in have]]
                if r["category"] not in ("image", "archive"):
                    ents += named_entities(tagger, chunks)
                if words >= 25 and r["category"] != "archive":
                    mean = vecs.mean(0) / max(float(np.linalg.norm(vecs.mean(0))), 1e-9) if len(vecs) else None
                    if r["category"] != "spreadsheet":
                        ents += concepts(embedder, chunks, mean)
                    if len(vecs):
                        ents += self.topics.match(embedder, have, vecs)
            with self.core.indexer.lock, self.db.tx() as con:
                if not con.execute("SELECT 1 FROM contents WHERE id=?", (r["id"],)).fetchone():
                    continue
                con.execute("DELETE FROM content_entities WHERE content_id=?", (r["id"],))
                con.executemany(
                    "INSERT OR IGNORE INTO content_entities VALUES (?,?,?,?,?,?,?,?,?)",
                    [(r["id"], e.type, e.key, e.name, e.mentions, e.score, e.score_kind, e.chunk_id, e.evidence) for e in ents],
                )
                con.execute("INSERT OR REPLACE INTO content_analysis VALUES (?,?,?)", (r["id"], sig, time.time()))
                con.execute("UPDATE files SET graph_dirty=1 WHERE content_id=?", (r["id"],))
        return len(rows)

    def update(self, gate: Callable[[], None], note: Callable[[str], None]) -> int:
        """Rebuild the nodes and edges of files that changed."""
        dirty = [r["id"] for r in self.db.all("SELECT id FROM files WHERE graph_dirty=1 AND status='indexed'")]
        gone = self.db.all("SELECT n.id FROM graph_nodes n JOIN files f ON f.id=n.file_id WHERE f.status!='indexed'")
        if gone:
            with self.db.tx() as con:
                con.executemany("DELETE FROM graph_nodes WHERE id=?", [(r["id"],) for r in gone])
        if not dirty:
            if gone:
                self.prune()
            return 0
        note("projects")
        projects = self._projects()
        # Batch graph updates in transactions of 50 files to avoid per-file fsync/BEGIN overhead.
        for start in range(0, len(dirty), 50):
            gate()
            note(f"links for {start + 1} of {len(dirty)} files")
            with self.core.indexer.lock, self.db.tx():
                for fid in dirty[start : start + 50]:
                    self._update_file(fid, projects)
        gate()
        note("similar files")
        with self.core.indexer.lock:
            self._similar(dirty, "text", self.core.settings.text_model, "SIMILAR_TO")
            self._similar(dirty, "image", self.core.settings.image_model, "LOOKS_LIKE")
            self._refresh_projects(projects)
            with self.db.tx() as con:
                con.executemany("UPDATE files SET graph_dirty=0 WHERE id=?", [(i,) for i in dirty])
            self.prune()
        self.core.bus.publish("library", {"reason": "graph"})
        return len(dirty)

    def _node(self, con, type_: str, key: str, name: str, file_id: int | None = None, meta: dict | None = None) -> int:
        now = time.time()
        return con.execute(
            """INSERT INTO graph_nodes(type,key,name,file_id,meta,created_at,updated_at) VALUES (?,?,?,?,?,?,?)
               ON CONFLICT(type,key) DO UPDATE SET name=excluded.name, meta=excluded.meta, updated_at=excluded.updated_at RETURNING id""",
            (type_, key, name, file_id, json.dumps(meta or {}), now, now),
        ).fetchone()[0]

    @staticmethod
    def _edge(con, src: int, dst: int, type_: str, file_id: int, evidence: str, chunk_id: int | None = None, score: float | None = None, score_kind: str | None = None, mentions: int | None = None) -> None:
        if src != dst:
            con.execute(
                """INSERT INTO graph_edges(src,dst,type,score,score_kind,mentions,evidence,file_id,chunk_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)
                   ON CONFLICT(src,dst,type) DO UPDATE SET score=excluded.score, mentions=excluded.mentions, evidence=excluded.evidence, chunk_id=excluded.chunk_id, file_id=excluded.file_id""",
                (src, dst, type_, score, score_kind, mentions, evidence, file_id, chunk_id, time.time()),
            )

    def _file_node(self, con, f) -> int:
        kind = "image" if f["category"] == "image" else "document"
        con.execute("DELETE FROM graph_nodes WHERE file_id=? AND type!=?", (f["id"], kind))
        return self._node(con, kind, f"file:{f['id']}", f["name"], f["id"], {"category": f["category"], "ext": f["ext"]})

    def _update_file(self, fid: int, projects: dict[str, dict]) -> None:
        f = self.db.one("SELECT * FROM files WHERE id=? AND status='indexed'", (fid,))
        if not f:
            return
        with self.db.tx() as con:
            me = self._file_node(con, f)
            con.execute("DELETE FROM graph_edges WHERE file_id=?", (fid,))
            for e in con.execute("SELECT * FROM content_entities WHERE content_id=?", (f["content_id"],)).fetchall():
                node = self._node(con, e["type"], e["key"], e["name"])
                self._edge(con, me, node, ENTITY_EDGE[e["type"]], fid, e["evidence"], e["chunk_id"], e["score"], e["score_kind"], e["mentions"])
            if lang := LANGUAGE_BY_EXT.get(f["ext"]):
                self._edge(con, me, self._node(con, "language", lang.lower(), lang), "WRITTEN_IN", fid, f"File extension {f['ext']}")
            if p := self._project_of(f["path"], projects):
                self._edge(con, me, self._node(con, "project", p["path"], p["name"], None, {"path": p["path"]}), "BELONGS_TO", fid, p["evidence"])
            for o in con.execute("SELECT id, name, category, ext FROM files WHERE content_id=? AND id!=? AND status='indexed'", (f["content_id"], fid)).fetchall():
                a, b = sorted((me, self._file_node(con, o)))
                self._edge(con, a, b, "SAME_CONTENT", fid, "Both files contain exactly the same bytes")
            self._references(con, f, me)

    def _references(self, con, f, me: int) -> None:
        exts = "|".join(e[1:] for e in EXT_CATEGORY)
        # Names this file mentions
        named: dict[str, tuple[int, str]] = {}
        for c in con.execute("SELECT id, text FROM chunks WHERE content_id=? LIMIT 400", (f["content_id"],)).fetchall():
            for m in re.finditer(rf"[\w][\w\-. ]{{1,80}}\.(?:{exts})\b", c["text"], re.I):
                words = m[0].split(" ")
                for i in range(len(words)):
                    named.setdefault(" ".join(words[i:]).lower(), (c["id"], c["text"][max(0, m.start() - 80) : m.end() + 60]))
        if named and f["category"] != "archive":
            for s in range(0, len(names := list(named)), 400):
                part = names[s : s + 400]
                q = f"SELECT id, name, category, ext FROM files WHERE lower(name) IN ({','.join('?' * len(part))}) AND id!=? AND status='indexed'"
                for o in con.execute(q, (*part, f["id"])).fetchall():
                    if len(o["name"]) >= 6:
                        cid, ev = named[o["name"].lower()]
                        self._edge(con, me, self._file_node(con, o), "REFERENCES", f["id"], re.sub(r"\s+", " ", ev).strip(), cid)
        # Files that mention this one
        w = terms(re.sub(r"[_.\-]", " ", f["name"]))
        if len(f["name"]) >= 6 and w:
            hits = con.execute(
                """SELECT c.id, c.text, o.id AS oid, o.name, o.category, o.ext FROM chunks_fts JOIN chunks c ON c.id=chunks_fts.rowid JOIN files o ON o.content_id=c.content_id
                   WHERE chunks_fts MATCH ? AND o.id!=? AND o.status='indexed' AND o.category!='archive' LIMIT 60""", (fts_query(w, "AND"), f["id"])).fetchall()
            for h in hits:
                i = h["text"].lower().find(f["name"].lower())
                if i >= 0 and (i == 0 or not re.match(r"[\w-]", h["text"][i - 1])):
                    ev = re.sub(r"\s+", " ", h["text"][max(0, i - 80) : i + len(f["name"]) + 60]).strip()
                    self._edge(con, self._file_node(con, {"id": h["oid"], "name": h["name"], "category": h["category"], "ext": h["ext"]}), me, "REFERENCES", h["oid"], ev, h["id"])

    def _projects(self) -> dict[str, dict]:
        """Folders that look like projects: they hold a marker file, or are a
        top-level folder of the library with at least three indexed files."""
        out: dict[str, dict] = {}
        roots = [r["path"] for r in self.db.all("SELECT path FROM folders")]
        counts: dict[str, int] = defaultdict(int)
        for r in self.db.all("SELECT path, name FROM files WHERE status='indexed'"):
            d = os.path.dirname(r["path"])
            root = next((x for x in roots if r["path"].startswith(x.rstrip("/\\") + os.sep)), None)
            if not root or d == root:
                continue
            if r["name"].lower() in PROJECT_MARKERS:
                out[d] = {"path": d, "name": os.path.basename(d), "evidence": f"The folder “{os.path.basename(d)}” contains {r['name']}"}
            top = os.path.join(root, os.path.relpath(r["path"], root).split(os.sep)[0])
            counts[top] += 1
        for top, n in counts.items():
            if n >= 3:
                out.setdefault(top, {"path": top, "name": os.path.basename(top), "evidence": f"The folder “{os.path.basename(top)}” groups {n} indexed files"})
        return out

    @staticmethod
    def _project_of(path: str, projects: dict[str, dict]) -> dict | None:
        d = os.path.dirname(path)
        while d and d != os.path.dirname(d):
            if d in projects:
                return projects[d]
            d = os.path.dirname(d)
        return None

    def _refresh_projects(self, projects: dict[str, dict]) -> None:
        """A folder can become a project after some of its files were linked."""
        with self.db.tx() as con:
            for f in con.execute(
                """SELECT f.* FROM files f WHERE f.status='indexed' AND NOT EXISTS
                   (SELECT 1 FROM graph_edges e WHERE e.file_id=f.id AND e.type='BELONGS_TO')""").fetchall():
                if p := self._project_of(f["path"], projects):
                    self._edge(con, self._file_node(con, f), self._node(con, "project", p["path"], p["name"], None, {"path": p["path"]}), "BELONGS_TO", f["id"], p["evidence"])

    def threshold(self, space: str, model: str) -> float:
        base = REGISTRY[model].related_similarity
        return (self.core.settings.graph_similarity or base) if space == "text" else base

    def _similar(self, dirty: list[int], space: str, model: str, type_: str) -> None:
        cids, means = self.core.vectors.content_means(space, model)
        if len(cids) < 2:
            return
        marks = ",".join(map(str, dirty))
        want = {r["content_id"]: r["id"] for r in self.db.all(f"SELECT id, content_id FROM files WHERE id IN ({marks}) AND content_id IS NOT NULL")}
        rep: dict[int, Any] = {}
        extra = "AND f.category='image'" if space == "image" else "AND f.category NOT IN ('image','archive')"
        for r in self.db.all(f"SELECT f.id, f.name, f.category, f.ext, f.content_id FROM files f WHERE f.status='indexed' AND f.content_id IS NOT NULL {extra} ORDER BY f.id DESC"):
            rep[r["content_id"]] = r
        index = {int(c): i for i, c in enumerate(cids)}
        keep = np.array([int(c) in rep for c in cids])
        cut = self.threshold(space, model)
        with self.db.tx() as con:
            for cid in want:
                i = index.get(cid)
                if i is None or cid not in rep:
                    continue
                sims = means @ means[i]
                sims[i] = -1
                sims[~keep] = -1
                for j in np.argsort(-sims)[:NEIGHBOURS]:
                    if sims[j] < cut:
                        break
                    o, f = rep[int(cids[j])], rep[cid]
                    a, b = sorted((self._file_node(con, f), self._file_node(con, o)))
                    what = "Their contents are close in meaning" if space == "text" else "The two images look alike to the image model"
                    self._edge(con, a, b, type_, f["id"], what, None, round(float(sims[j]), 3), "cosine similarity")

    def prune(self) -> None:
        """Entities that no file supports any more disappear."""
        self.db.run("DELETE FROM graph_nodes WHERE file_id IS NULL AND id NOT IN (SELECT src FROM graph_edges UNION SELECT dst FROM graph_edges)")

    # -- reading ------------------------------------------------------------
    def stats(self) -> dict:
        return {
            "nodes": {r[0]: r[1] for r in self.db.all("SELECT type, COUNT(*) FROM graph_nodes GROUP BY type")},
            "edges": {r[0]: r[1] for r in self.db.all("SELECT type, COUNT(*) FROM graph_edges GROUP BY type")},
        }

    def _pack(self, ids: set[int], edge_types: list[str] | None = None, min_score: float = 0.0) -> dict:
        if not ids:
            return {"nodes": [], "edges": []}
        marks = ",".join(map(str, ids))
        deg = {r[0]: r[1] for r in self.db.all(
            f"SELECT n, COUNT(*) FROM (SELECT src AS n FROM graph_edges WHERE src IN ({marks}) UNION ALL SELECT dst FROM graph_edges WHERE dst IN ({marks})) GROUP BY n")}
        nodes = [
            {"id": r["id"], "type": r["type"], "name": r["name"], "file_id": r["file_id"], "degree": deg.get(r["id"], 0), "category": json.loads(r["meta"]).get("category")}
            for r in self.db.all(f"SELECT * FROM graph_nodes WHERE id IN ({marks})")
        ]
        et = f"AND type IN ({','.join('?' * len(edge_types))})" if edge_types else ""
        edges = [
            {"id": r["id"], "source": r["src"], "target": r["dst"], "type": r["type"], "label": EDGE_LABELS[r["type"]], "score": r["score"], "mentions": r["mentions"]}
            for r in self.db.all(f"SELECT * FROM graph_edges WHERE src IN ({marks}) AND dst IN ({marks}) {et} AND (score_kind IS NOT 'cosine similarity' OR score >= ?)", (*(edge_types or ()), min_score))
        ]
        return {"nodes": nodes, "edges": edges}

    def _neighbours(self, ids: set[int], types: list[str] | None, limit: int) -> list[int]:
        marks = ",".join(map(str, ids))
        tf = f"AND n.type IN ({','.join('?' * len(types))})" if types else ""
        return [r["id"] for r in self.db.all(
            f"""SELECT n.id, COUNT(*) AS k, (SELECT COUNT(*) FROM graph_edges x WHERE x.src=n.id OR x.dst=n.id) AS deg FROM (
                  SELECT dst AS o FROM graph_edges WHERE src IN ({marks}) UNION ALL SELECT src FROM graph_edges WHERE dst IN ({marks})
                ) JOIN graph_nodes n ON n.id=o WHERE n.id NOT IN ({marks}) {tf} GROUP BY n.id ORDER BY k DESC, deg DESC LIMIT ?""", (*(types or ()), limit))]

    def view(self, mode: str, node_id: int | None, types: list[str] | None, edge_types: list[str] | None, limit: int, min_score: float = 0.0) -> dict:
        """global | project | topic | technology | file"""
        total = self.db.scalar("SELECT COUNT(*) FROM graph_nodes") or 0
        if node_id:
            ids = {node_id}
            files = self._neighbours(ids, [t for t in FILE_TYPES if not types or t in types], limit)
            ids |= set(files) | set(self._neighbours({node_id}, types, limit))
            if len(ids) < limit and mode != "file":
                # What the files of a project, topic or technology have in common.
                ids |= {n for n in self._neighbours(set(files) or ids, types, limit - len(ids)) if self._shared(n, files)}
            elif len(ids) < limit:
                ids |= {n for n in self._neighbours(ids, types, limit - len(ids)) if self._shared(n, list(ids))}
            ids = {node_id, *[i for i in ids if i != node_id][: limit - 1]}
        else:
            focus = {"project": ["project"], "topic": ["topic"], "technology": ["technology", "language"]}.get(mode)
            tf = f"AND n.type IN ({','.join('?' * len(types))})" if types else ""
            # An entity seen in one file only connects nothing, so the overview leaves it out.
            base = f"""SELECT n.id FROM graph_nodes n WHERE (n.file_id IS NOT NULL OR (SELECT COUNT(*) FROM graph_edges e WHERE e.src=n.id OR e.dst=n.id) >= 2) {tf}
                       ORDER BY {"n.type IN (" + ",".join("?" * len(focus)) + ") DESC," if focus else ""} (SELECT COUNT(*) FROM graph_edges e WHERE e.src=n.id OR e.dst=n.id) DESC LIMIT ?"""
            if focus:
                first = [r[0] for r in self.db.all(base, (*(types or ()), *focus, limit))]
                focus_ids = {r[0] for r in self.db.all(f"SELECT id FROM graph_nodes WHERE type IN ({','.join('?' * len(focus))})", focus)} & set(first)
                ids = set(list(focus_ids)[: limit // 2])
                if ids:
                    ids |= set(self._neighbours(ids, list(FILE_TYPES), limit - len(ids)))
            else:
                ids = {r[0] for r in self.db.all(base, (*(types or ()), limit))}
        return {**self._pack(ids, edge_types, min_score), "total_nodes": total, "focus": node_id}

    # -- focus, paths and comparison ------------------------------------------
    def files_within(self, f: Any) -> list[int]:
        """Ids of the files a focus (collection, folder or graph item) covers."""
        where, args = f.where()
        return [r[0] for r in self.db.all(f"SELECT f.id FROM files f WHERE {where}", args)]

    def within(self, file_ids: list[int], types: list[str] | None, edge_types: list[str] | None, limit: int, min_score: float = 0.0) -> dict:
        """The part of the graph that these files and what they mention form."""
        total = self.db.scalar("SELECT COUNT(*) FROM graph_nodes") or 0
        marks = ",".join(map(str, file_ids)) or "NULL"
        files = {r[0] for r in self.db.all(
            f"SELECT n.id FROM graph_nodes n WHERE n.file_id IN ({marks}) ORDER BY (SELECT COUNT(*) FROM graph_edges e WHERE e.src=n.id OR e.dst=n.id) DESC LIMIT ?", (max(5, int(limit * 0.7)),))}
        ids = set(files)
        if files:
            near = self._neighbours(files, [t for t in ENTITY_TYPES if not types or t in types], limit - len(ids))
            ids |= set(near)
        if types and not any(t in types for t in FILE_TYPES):
            ids -= files
        return {**self._pack(ids, edge_types, min_score), "total_nodes": total, "focus": None}

    def paths(self, a: int, b: int, want: int = 3) -> dict:
        """How two items are connected, over relationships that exist.

        Dijkstra over the stored edges. Every relationship costs one step;
        "is in the same folder" costs more, and passing through an item that
        half the library touches costs a little, so the answer prefers links
        that say something. Later paths avoid the items earlier ones used."""
        import heapq

        ends = {r["id"]: r for r in self.db.all("SELECT id, name, type, file_id FROM graph_nodes WHERE id IN (?,?)", (a, b))}
        if a not in ends or b not in ends:
            raise KeyError
        if a == b:
            return {"paths": [], "nodes": [], "edges": [], "reason": "Choose two different items"}
        near: dict[int, list[tuple[int, int, float]]] = defaultdict(list)
        for e in self.db.con.execute("SELECT id, src, dst, type, score FROM graph_edges"):
            cost = 2.2 if e["type"] == "BELONGS_TO" else 1.0 if e["score"] is None or e["type"] not in ("SIMILAR_TO", "LOOKS_LIKE") else 1.0 + (1 - e["score"]) * 0.6
            near[e["src"]].append((e["dst"], e["id"], cost))
            near[e["dst"]].append((e["src"], e["id"], cost))
        busy = {n: 0.18 * float(np.log1p(len(x))) for n, x in near.items()}
        extra: dict[int, float] = defaultdict(float)
        found: list[list[tuple[int, int | None]]] = []
        for _ in range(want):
            best = {a: 0.0}
            back: dict[int, tuple[int, int]] = {}
            heap = [(0.0, a)]
            while heap:
                d, n = heapq.heappop(heap)
                if n == b:
                    break
                if d > best.get(n, 1e18):
                    continue
                for o, e, c in near[n]:
                    nd = d + c + (0 if o == b else busy[o] + extra[o]) + (1.5 if {n, o} == {a, b} and found else 0) * len(found)
                    if nd < best.get(o, 1e18):
                        best[o] = nd
                        back[o] = (n, e)
                        heapq.heappush(heap, (nd, o))
            if b not in back:
                break
            path: list[tuple[int, int | None]] = [(b, None)]
            while path[-1][0] != a:
                n, e = back[path[-1][0]]
                path.append((n, e))
            path.reverse()
            if len(path) > 9 or any([x[0] for x in path] == [x[0] for x in q] for q in found):
                break
            found.append(path)
            for n, _e in path[1:-1]:
                extra[n] += 4
            if len(path) == 2:
                # A direct link is the first answer; look for others that go round.
                direct = path[0][1]
                near[a] = [x for x in near[a] if x[1] != direct]
                near[b] = [x for x in near[b] if x[1] != direct]
        ids = {n for p in found for n, _ in p}
        eids = {e for p in found for _, e in p if e}
        packed = self._pack(ids)
        info = {}
        if eids:
            for e in self.db.all(
                f"""SELECT e.*, c.page, c.line_start, c.heading, f.name AS source_name FROM graph_edges e LEFT JOIN chunks c ON c.id=e.chunk_id JOIN files f ON f.id=e.file_id
                    WHERE e.id IN ({','.join(map(str, eids))})"""):
                info[e["id"]] = {"edge_id": e["id"], "source": e["src"], "target": e["dst"], "type": e["type"], "label": EDGE_LABELS[e["type"]], "score": e["score"], "evidence": e["evidence"], "chunk_id": e["chunk_id"],
                                 "page": e["page"], "line": e["line_start"], "heading": e["heading"], "source_file_id": e["file_id"], "source_name": e["source_name"]}
        return {
            "paths": [{"nodes": [n for n, _ in p], "steps": [info[e] for _, e in p if e]} for p in found], **packed,
            "reason": None if found else "Nothing in the indexed files connects these two",
        }

    def compare(self, ids: list[int]) -> dict:
        """What several items are connected to: together, and each alone."""
        ids = list(dict.fromkeys(ids))
        nodes = {r["id"]: r for r in self.db.all(f"SELECT id, name, type, file_id FROM graph_nodes WHERE id IN ({','.join(map(str, ids))})")}
        if len(nodes) < 2:
            raise KeyError
        ids = [i for i in ids if i in nodes]
        near: dict[int, dict[int, str]] = {}
        for i in ids:
            near[i] = {r["o"]: r["type"] for r in self.db.all("SELECT dst AS o, type FROM graph_edges WHERE src=? UNION ALL SELECT src, type FROM graph_edges WHERE dst=?", (i, i))}
        count: dict[int, int] = defaultdict(int)
        for i in ids:
            for o in near[i]:
                count[o] += 1
        every = {r["id"]: r for r in self.db.all(f"SELECT id, name, type, file_id FROM graph_nodes WHERE id IN ({','.join(map(str, count)) or 'NULL'})")}
        card = lambda o: {"id": o, "name": every[o]["name"], "type": every[o]["type"], "file_id": every[o]["file_id"], "in": sum(o in near[i] for i in ids)}
        order = lambda o: (-count[o], every[o]["file_id"] is not None, every[o]["name"].lower())
        return {
            "items": [{"id": i, "name": nodes[i]["name"], "type": nodes[i]["type"], "file_id": nodes[i]["file_id"], "connections": len(near[i])} for i in ids],
            "shared": [card(o) for o in sorted((o for o in count if count[o] == len(ids)), key=order)][:60],
            "partly": [card(o) for o in sorted((o for o in count if 1 < count[o] < len(ids)), key=order)][:40],
            "unique": {i: [card(o) for o in sorted((o for o in near[i] if count[o] == 1 and o not in ids), key=order)][:40] for i in ids},
            "direct": [{"a": x, "b": y, "type": near[x][y], "label": EDGE_LABELS[near[x][y]]} for k, x in enumerate(ids) for y in ids[k + 1 :] if y in near[x]],
        }

    def _shared(self, node: int, files: list[int]) -> bool:
        if not files:
            return False
        marks = ",".join(map(str, files))
        return (self.db.scalar(f"SELECT COUNT(*) FROM graph_edges WHERE (dst=? AND src IN ({marks})) OR (src=? AND dst IN ({marks}))", (node, node)) or 0) >= 2

    def expand(self, node_id: int, known: list[int], limit: int = 25) -> dict:
        ids = {node_id, *known}
        fresh = set(self._neighbours({node_id}, None, limit + len(ids))) - set(known)
        return self._pack(ids | set(list(fresh)[:limit]))

    def search(self, q: str, limit: int = 20) -> list[dict]:
        like = "%" + re.sub(r"([%_\\])", r"\\\1", q.strip()) + "%"
        return [
            {"id": r["id"], "type": r["type"], "name": r["name"], "file_id": r["file_id"], "degree": r["deg"]}
            for r in self.db.all(
                """SELECT n.*, (SELECT COUNT(*) FROM graph_edges e WHERE e.src=n.id OR e.dst=n.id) AS deg FROM graph_nodes n
                   WHERE n.name LIKE ? ESCAPE '\\' ORDER BY n.name LIKE ? ESCAPE '\\' DESC, deg DESC LIMIT ?""", (like, like[1:], limit))
        ]

    def node_for_file(self, file_id: int) -> int | None:
        return self.db.scalar("SELECT id FROM graph_nodes WHERE file_id=?", (file_id,))

    def node(self, node_id: int) -> dict | None:
        n = self.db.one("SELECT * FROM graph_nodes WHERE id=?", (node_id,))
        if not n:
            return None
        links = []
        for e in self.db.all(
            """SELECT e.*, o.id AS oid, o.name AS oname, o.type AS otype, o.file_id AS ofile, c.page, c.heading, c.line_start, c.member, f.name AS source_name, f.category AS source_category, f.ext AS source_ext
               FROM graph_edges e JOIN graph_nodes o ON o.id = CASE WHEN e.src=? THEN e.dst ELSE e.src END
               LEFT JOIN chunks c ON c.id=e.chunk_id JOIN files f ON f.id=e.file_id
               WHERE e.src=? OR e.dst=? ORDER BY e.score DESC, e.mentions DESC LIMIT 300""", (node_id, node_id, node_id)):
            links.append({
                "edge_id": e["id"], "type": e["type"], "label": EDGE_LABELS[e["type"]], "outgoing": e["src"] == node_id, "score": e["score"], "score_kind": e["score_kind"], "mentions": e["mentions"],
                "evidence": e["evidence"], "chunk_id": e["chunk_id"], "page": e["page"], "heading": e["heading"], "line": e["line_start"], "member": e["member"],
                "source_file_id": e["file_id"], "source_name": e["source_name"], "source_category": e["source_category"], "source_ext": e["source_ext"], "node": {"id": e["oid"], "name": e["oname"], "type": e["otype"], "file_id": e["ofile"]},
            })
        similar = []
        if n["file_id"] is None:
            # Entities that appear in the same files most often.
            similar = [
                {"id": r["id"], "name": r["name"], "type": r["type"], "shared_files": r["k"]}
                for r in self.db.all(
                    """SELECT o.id, o.name, o.type, COUNT(DISTINCT b.file_id) AS k FROM graph_edges a JOIN graph_edges b ON b.src=a.src AND b.dst!=a.dst
                       JOIN graph_nodes o ON o.id=b.dst WHERE a.dst=? AND o.file_id IS NULL AND o.type!='project' GROUP BY o.id HAVING k>=2 ORDER BY k DESC LIMIT 8""", (node_id,))
            ]
        return {
            "id": n["id"], "type": n["type"], "name": n["name"], "file_id": n["file_id"], "meta": json.loads(n["meta"]), "created_at": n["created_at"], "updated_at": n["updated_at"],
            "links": links, "similar": similar, "file_count": len({x["source_file_id"] for x in links}),
        }

    def related(self, file_id: int, limit: int = 12) -> list[dict]:
        """Files similar in meaning, with the entities both contain."""
        f = self.db.one("SELECT content_id, category FROM files WHERE id=?", (file_id,))
        if not f or not f["content_id"]:
            return []
        s = self.core.settings
        space, model = ("image", s.image_model) if f["category"] == "image" else ("text", s.text_model)
        cids, means = self.core.vectors.content_means(space, model)
        at = np.where(cids == f["content_id"])[0]
        if not len(at):
            return []
        sims = means @ means[at[0]]
        cut = self.threshold(space, model) * 0.93
        out = []
        for j in np.argsort(-sims):
            if sims[j] < cut or len(out) >= limit:
                break
            if cids[j] == f["content_id"]:
                continue
            o = self.db.one("SELECT id FROM files WHERE content_id=? AND status='indexed' AND NOT hidden LIMIT 1", (int(cids[j]),))
            if not o or (space == "image" and self.db.scalar("SELECT category FROM files WHERE id=?", (o["id"],)) != "image"):
                continue
            shared = self.db.all(
                "SELECT a.type, a.name FROM content_entities a JOIN content_entities b ON a.type=b.type AND a.key=b.key WHERE a.content_id=? AND b.content_id=? ORDER BY a.mentions+b.mentions DESC LIMIT 8",
                (f["content_id"], int(cids[j])))
            both = [dict(x) for x in shared]
            if len(both) < 3 and space == "text":
                have = {x["name"].lower() for x in both}
                both += [{"type": "word", "name": w} for w in self._shared_words(f["content_id"], int(cids[j])) if w.lower() not in have][: 5 - len(both)]
            out.append({"file_id": o["id"], "similarity": round(float(sims[j]), 3), "shared": both})
        return out

    def _shared_words(self, a: int, b: int, top: int = 5) -> list[str]:
        """Words both files contain that few other files do."""
        def words(cid: int) -> dict[str, str]:
            text = " ".join(r[0] for r in self.db.all("SELECT text FROM chunks WHERE content_id=? ORDER BY ord LIMIT 30", (cid,)))
            return {stem(w): w for w in WORD.findall(text) if len(w) >= 5 and w.isalpha() and w.lower() not in STOPWORDS}

        wa, wb = words(a), words(b)
        both = [wa[k] for k in wa.keys() & wb.keys()][:80]
        df = {w: self.db.scalar("SELECT COUNT(DISTINCT c.content_id) FROM chunks_fts JOIN chunks c ON c.id=chunks_fts.rowid WHERE chunks_fts MATCH ?", (f'"{w}"',)) or 1 for w in both}
        limit = max(3, (self.db.scalar("SELECT COUNT(*) FROM contents") or 1) * 0.15)
        return sorted((w for w in both if df[w] <= limit), key=lambda w: (df[w], -len(w)))[:top]
