"""Views that show the library as a whole: a map of all files, groups that
belong together, and things worth a look. Everything is read from the index."""

from __future__ import annotations

import json
import threading
import time
from collections import defaultdict
from typing import TYPE_CHECKING, Any

import numpy as np

from .models import REGISTRY

if TYPE_CHECKING:
    from .core import Core

MAP_LIMIT = 3000
CARD = "f.id AS file_id, f.name, f.rel_path, f.ext, f.category, f.size, f.fs_modified AS modified"


class Discover:
    def __init__(self, core: "Core"):
        self.core = core
        self.db = core.db
        self._lock = threading.Lock()
        self._map: tuple[Any, dict] | None = None

    # -- the constellation -----------------------------------------------------
    def _stamp(self) -> tuple:
        r = self.db.one("SELECT COUNT(*) n, MAX(last_indexed_at) t, SUM(hidden) h FROM files WHERE status='indexed'")
        s = self.core.settings
        return (r["n"], r["t"], r["h"], s.text_model, s.image_model, self.core.models.installed(s.text_model), self.core.models.installed(s.image_model))

    def constellation(self) -> dict:
        """Every file as a point in space; near means alike.

        Texts and pictures are understood by different models whose numbers
        cannot be compared, so they form two separate groups of stars."""
        with self._lock:
            stamp = self._stamp()
            if self._map and self._map[0] == stamp:
                return self._map[1]
            t0 = time.perf_counter()
            files = {r["file_id"]: dict(r) for r in self.db.all(
                f"SELECT {CARD}, f.content_id, c.word_count FROM files f JOIN contents c ON c.id=f.content_id WHERE f.status='indexed' AND NOT f.hidden ORDER BY f.fs_modified DESC LIMIT ?", (MAP_LIMIT,))}
            points: list[dict] = []
            links: list[list] = []
            groups: list[dict] = []
            placed: set[int] = set()
            for space, model, side in (("text", self.core.settings.text_model, -1.0), ("image", self.core.settings.image_model, 1.0)):
                mine = [f for f in files.values() if (f["category"] == "image") == (space == "image")]
                cids, means = self.core.vectors.content_means(space, model)
                at = {int(c): i for i, c in enumerate(cids)}
                lexical = space == "text" and not at and bool(mine)
                if lexical:
                    # Offline first run, before any optional model download.
                    from sklearn.feature_extraction.text import TfidfVectorizer
                    excerpts = {r[0]: r[1] for r in self.db.all(
                        "SELECT content_id, substr(text,1,1800) FROM chunks WHERE ord=0 AND content_id IN ("
                        + ",".join(str(int(f["content_id"])) for f in mine) + ")")}
                    docs = [f["name"] + " " + excerpts.get(f["content_id"], "") for f in mine]
                    m = TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 4), max_features=384,
                                        dtype=np.float32, sublinear_tf=True).fit_transform(docs).toarray()
                else:
                    mine = [f for f in mine if f["content_id"] in at]
                    if not mine:
                        continue
                    m = means[[at[f["content_id"]] for f in mine]]
                xyz = _arrange(m)
                spread = 34 * max(1.0, (len(mine) / 60) ** (1 / 3))
                xyz = xyz * spread + np.array([side * spread * 1.2, 0, 0])
                cut = 0.48 if lexical else REGISTRY[model].related_similarity
                sims = m @ m.T if len(m) <= 4000 else None
                if sims is not None:
                    np.fill_diagonal(sims, -1)
                    top = np.argsort(-sims, axis=1)[:, :3]
                    seen = set()
                    for i, row in enumerate(top):
                        for j in row:
                            k = (min(i, int(j)), max(i, int(j)))
                            if sims[i, j] >= cut and k not in seen:
                                seen.add(k)
                                links.append([mine[k[0]]["file_id"], mine[k[1]]["file_id"], round(float(sims[i, j]), 3)])
                lab = self.core.collections.cluster(m, cut * 0.82)
                for g in sorted(set(lab.tolist()) - {-1}):
                    idx = np.where(lab == g)[0]
                    ids = [mine[i]["content_id"] for i in idx]
                    centre = m[idx].mean(0)
                    name = (self.core.collections._name(ids)[0] if space == "text" else self.core.collections._name_images(ids, centre / max(float(np.linalg.norm(centre)), 1e-9))[0]) or None
                    if name:
                        groups.append({"id": len(groups), "name": name, "kind": space, "files": [mine[i]["file_id"] for i in idx], "at": [round(float(v), 2) for v in xyz[idx].mean(0)]})
                for f, p in zip(mine, xyz):
                    placed.add(f["file_id"])
                    points.append({"file_id": f["file_id"], "name": f["name"], "category": f["category"], "ext": f["ext"], "modified": f["modified"], "size": f["size"], "folder": f["rel_path"].replace("\\", "/").rpartition("/")[0], "at": [round(float(v), 2) for v in p]})
            of = {fid: g["id"] for g in groups for fid in g["files"]}
            for p in points:
                p["group"] = of.get(p["file_id"])
            out = {"points": points, "links": links, "groups": groups, "left_out": len(files) - len(placed), "total": self.db.scalar("SELECT COUNT(*) FROM files WHERE status='indexed' AND NOT hidden"), "took_ms": round((time.perf_counter() - t0) * 1000)}
            self._map = (stamp, out)
            return out

    def clusters(self, scope: set[int] | None = None) -> list[dict]:
        """The named groups of the constellation, with a few of their files."""
        c = self.constellation()
        by = {p["file_id"]: p for p in c["points"]}
        out = []
        for g in c["groups"]:
            ids = [i for i in g["files"] if scope is None or i in scope]
            if len(ids) >= 2:
                out.append({"id": g["id"], "name": g["name"], "kind": g["kind"], "total": len(ids), "files": [{k: by[i][k] for k in ("file_id", "name", "category", "ext")} for i in ids[:6]], "file_ids": ids})
        return sorted(out, key=lambda g: -g["total"])

    # -- the feed ----------------------------------------------------------------
    def _cards(self, ids: list[int]) -> list[dict]:
        rows = {r["file_id"]: dict(r) for r in self.db.all(f"SELECT {CARD} FROM files f WHERE f.id IN ({','.join(map(str, ids)) or 'NULL'}) AND f.status='indexed' AND NOT f.hidden")}
        return [rows[i] for i in ids if i in rows]

    def feed(self, scope: set[int] | None = None, limit: int = 24) -> list[dict]:
        """Connections you may not know about, each with its reason."""
        inside = lambda *ids: scope is None or all(i in scope for i in ids)
        kinds: dict[str, list[dict]] = defaultdict(list)

        def add(kind: str, title: str, reason: str, files: list[int], **more: Any) -> None:
            cards = self._cards(files)
            if cards:
                kinds[kind].append({"kind": kind, "title": title, "reason": reason, "files": cards, **more})

        project = {r["src"]: r["dst"] for r in self.db.all("SELECT src, dst FROM graph_edges WHERE type='BELONGS_TO'")}
        for r in self.db.all(
            """SELECT e.id, e.type, e.score, a.id AS na, b.id AS nb, a.file_id AS fa, b.file_id AS fb, a.name AS an, b.name AS bn FROM graph_edges e JOIN graph_nodes a ON a.id=e.src JOIN graph_nodes b ON b.id=e.dst
               WHERE e.type IN ('SIMILAR_TO','LOOKS_LIKE') ORDER BY e.score DESC LIMIT 400"""):
            if not inside(r["fa"], r["fb"]):
                continue
            if r["type"] == "LOOKS_LIKE":
                if len(kinds["alike"]) < 4:
                    add("alike", "Two pictures that look alike", "The image model sees nearly the same thing in both", [r["fa"], r["fb"]], score=r["score"], nodes=[r["na"], r["nb"]])
            elif project.get(r["na"]) != project.get(r["nb"]) and len(kinds["bridge"]) < 5:
                shared = [x["name"] for x in self.db.all(
                    """SELECT DISTINCT a.name FROM content_entities a JOIN content_entities b ON a.type=b.type AND a.key=b.key JOIN files x ON x.content_id=a.content_id JOIN files y ON y.content_id=b.content_id
                       WHERE x.id=? AND y.id=? LIMIT 3""", (r["fa"], r["fb"]))]
                add("bridge", "Related, but kept in different folders", f"Both mention {', '.join(shared)}" if shared else "Their contents are close in meaning", [r["fa"], r["fb"]], score=r["score"], nodes=[r["na"], r["nb"]])
        for r in self.db.all(
            """SELECT e.evidence, e.chunk_id, a.id AS na, b.id AS nb, a.file_id AS fa, b.file_id AS fb, a.name AS an, b.name AS bn FROM graph_edges e JOIN graph_nodes a ON a.id=e.src JOIN graph_nodes b ON b.id=e.dst
               WHERE e.type='REFERENCES' ORDER BY e.id DESC LIMIT 60"""):
            if inside(r["fa"], r["fb"]) and len(kinds["reference"]) < 4:
                add("reference", f"{r['an']} refers to {r['bn']}", f"“{_whole(r['evidence'])}”", [r["fa"], r["fb"]], nodes=[r["na"], r["nb"]], chunk_id=r["chunk_id"])
        for r in self.db.all(
            """SELECT n.id, n.name, n.type, COUNT(DISTINCT e.file_id) AS k, COUNT(DISTINCT p.dst) AS places, GROUP_CONCAT(DISTINCT e.file_id) AS ids FROM graph_nodes n JOIN graph_edges e ON e.dst=n.id
               LEFT JOIN graph_nodes fn ON fn.file_id=e.file_id LEFT JOIN graph_edges p ON p.src=fn.id AND p.type='BELONGS_TO'
               WHERE n.type IN ('person','organization','technology','topic','concept','location') GROUP BY n.id HAVING k>=2 ORDER BY places DESC, k DESC LIMIT 60"""):
            ids = [int(i) for i in r["ids"].split(",") if inside(int(i))]
            if len(ids) < 2:
                continue
            kind = "topic" if r["type"] in ("topic", "concept") else "thread"
            if len(kinds[kind]) < 5:
                add(kind, r["name"], f"Appears in {len(ids)} files" + (f" across {r['places']} projects or folders" if r["places"] > 1 else ""), ids[:6], node_id=r["id"], node_type=r["type"], total=len(ids))
        last = self.db.one("SELECT a.file_id, f.name FROM activity a JOIN files f ON f.id=a.file_id WHERE a.type IN ('opened','previewed') AND f.status='indexed' ORDER BY a.at DESC LIMIT 1")
        if last:
            near = [r for r in self.core.graph.related(last["file_id"], 5) if inside(r["file_id"])]
            if near:
                add("continue", f"Because you looked at {last['name']}", "Closest in content", [r["file_id"] for r in near])
        old = time.time() - 120 * 86400
        for r in self.db.all(
            """SELECT f.id, f.name, f.fs_modified, COUNT(*) AS k FROM files f JOIN graph_nodes n ON n.file_id=f.id JOIN graph_edges e ON e.src=n.id OR e.dst=n.id
               WHERE f.status='indexed' AND NOT f.hidden AND f.category!='image' AND f.fs_modified<? AND NOT EXISTS (SELECT 1 FROM activity a WHERE a.file_id=f.id AND a.type IN ('opened','previewed'))
               GROUP BY f.id ORDER BY k DESC LIMIT 30""", (old,)):
            if inside(r["id"]) and len(kinds["forgotten"]) < 4:
                add("forgotten", "Not opened here yet", f"{r['k']} connections to the rest of your library", [r["id"]])
        for g in self.core.collections.suggestions()[:4]:
            ids = [f["file_id"] for f in g.get("files", [])]
            if len(ids) >= 2 and (scope is None or any(i in scope for i in ids)):
                add("collection", g["name"], "These files could be a collection", ids[:6], suggestion_id=g["id"], total=len(ids))
        order = ["continue", "bridge", "thread", "alike", "topic", "reference", "collection", "forgotten"]
        out: list[dict] = []
        while len(out) < limit and any(kinds[k] for k in order):
            for k in order:
                if kinds[k] and len(out) < limit:
                    out.append(kinds[k].pop(0))
        for i, x in enumerate(out):
            x["id"] = f"{x['kind']}-{'-'.join(str(f['file_id']) for f in x['files'][:3])}-{i}"
        return out

    # -- history and activity ------------------------------------------------------
    def history(self, limit: int = 120, offset: int = 0, text: str = "", scope: str = "", start: float | None = None, end: float | None = None) -> list[dict]:
        """Past searches with the files each one found first."""
        rows = self.core.history.listing(limit, offset, text, scope, start, end)
        want: set[int] = set()
        for r in rows:
            r["top_files"] = json.loads(r["top_files"])
            want |= set(r["top_files"])
        cards = {c["file_id"]: c for c in self._cards(sorted(want))}
        for r in rows:
            r["files"] = [cards[i] for i in r.pop("top_files") if i in cards]
        return rows

    def activity(self, start: float | None, end: float | None, kinds: list[str], categories: list[str], text: str, limit: int, scope: str = "", args: list | None = None) -> dict:
        """What MindSearch did and what you did with it, newest first."""
        lo, hi = start or 0, end or 1e12
        like = "%" + text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        parts, bind = [], []
        file_kinds = [k for k in kinds if k not in ("search", "run", "question")] if kinds else None
        if file_kinds is None or file_kinds:
            w = ["a.at>=?", "a.at<?"]
            b: list[Any] = [lo, hi]
            if file_kinds:
                w.append(f"a.type IN ({','.join('?' * len(file_kinds))})")
                b += file_kinds
            if categories:
                w.append(f"COALESCE(f.category, a.category) IN ({','.join('?' * len(categories))})")
                b += categories
            if text:
                w.append("(COALESCE(f.name, a.name) LIKE ? ESCAPE '\\' OR a.detail LIKE ? ESCAPE '\\')")
                b += [like, like]
            if scope:
                w.append(scope)
                b += args or []
            parts.append(f"""SELECT a.type AS kind, a.at, a.file_id, COALESCE(f.name, a.name) AS name, COALESCE(f.category, a.category) AS category, f.ext, COALESCE(f.path, a.path) AS path, a.detail AS detail, a.id AS ref
                             FROM activity a LEFT JOIN files f ON f.id=a.file_id WHERE {' AND '.join(w)}""")
            bind += b
        if (not kinds or "search" in kinds) and not categories and not scope:
            parts.append("""SELECT 'search', at, NULL, query, NULL, NULL, NULL, json_object('results', result_count, 'mode', mode, 'filters', json(filters), 'took_ms', took_ms, 'scope', scope, 'status', status, 'provider', provider, 'web', json(web), 'web_count', web_count, 'name', name), id FROM search_history
                            WHERE at>=? AND at<? AND query LIKE ? ESCAPE '\\'""")
            bind += [lo, hi, like]
        if (not kinds or "run" in kinds) and not categories and not scope:
            parts.append("""SELECT 'run', j.started_at, NULL, COALESCE(d.label, 'All folders'), NULL, NULL, NULL,
                              json_object('kind', j.kind, 'status', j.status, 'processed', j.processed, 'failed', j.failed, 'removed', j.removed, 'skipped', j.skipped, 'finished_at', j.finished_at, 'note', j.detail, 'discovered', j.discovered, 'retries', j.retries, 'problems', json(j.problems), 'steps', json(j.steps)), j.id
                            FROM index_jobs j LEFT JOIN folders d ON d.id=j.folder_id WHERE j.started_at>=? AND j.started_at<? AND COALESCE(d.label, '') LIKE ? ESCAPE '\\'""")
            bind += [lo, hi, like]
        if (not kinds or "question" in kinds) and not categories and not scope:
            parts.append("""SELECT 'question', m.created_at, NULL, m.text, NULL, NULL, NULL, json_object('conversation_id', c.id, 'title', c.title, 'source', c.source), m.id
                            FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE m.role='user' AND m.created_at>=? AND m.created_at<? AND m.text LIKE ? ESCAPE '\\'""")
            bind += [lo, hi, like]
        if not parts:
            return {"items": [], "total": 0, "kinds": {}, "days": {}}
        union = " UNION ALL ".join(parts)
        from datetime import datetime

        tz = self.core.timeline.tz
        counts: dict[str, int] = defaultdict(int)
        days: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
        for r in self.db.con.execute(f"SELECT kind, at FROM ({union})", bind):
            counts[r["kind"]] += 1
            days[datetime.fromtimestamp(r["at"], tz).date().isoformat()][r["kind"]] += 1
        items = [{**dict(r), "detail": json.loads(r["detail"] or "{}")} for r in self.db.all(f"SELECT * FROM ({union}) ORDER BY at DESC, ref DESC LIMIT ?", (*bind, limit))]
        return {"items": items, "total": sum(counts.values()), "kinds": dict(counts), "days": {k: dict(v) for k, v in sorted(days.items())}}


def _whole(text: str, size: int = 170) -> str:
    """A quote without half words at its ends."""
    t = " ".join(text.split())
    if t[:1].islower() and " " in t[:24]:
        t = "… " + t.split(" ", 1)[1]
    return t if len(t) <= size else t[:size].rsplit(" ", 1)[0] + " …"


def _arrange(m: np.ndarray) -> np.ndarray:
    """Positions in space where similar vectors end up close together.

    Starts from the three main directions of the data and then lets each file
    be pulled by its nearest neighbours and pushed by a random few others, the
    idea behind UMAP. The same library always gives the same picture."""
    n = len(m)
    if n == 1:
        return np.zeros((1, 3))
    c = m - m.mean(0)
    u, s, _ = np.linalg.svd(c if n <= 800 else c[np.random.default_rng(1).choice(n, 800, replace=False)], full_matrices=False)
    basis = _[:3] if len(_) >= 3 else np.vstack([_, np.zeros((3 - len(_), m.shape[1]))])
    p = c @ basis.T
    p = p / max(float(np.abs(p).max()), 1e-9)
    rng = np.random.default_rng(7)
    p = p + rng.normal(0, 0.05, p.shape)
    k = min(6, n - 1)
    sims = m @ m.T
    np.fill_diagonal(sims, -2)
    near = np.argpartition(-sims, k - 1, axis=1)[:, :k]
    w = np.clip(np.take_along_axis(sims, near, 1), 0, 1)
    w = (w - w.min()) / max(float(w.max() - w.min()), 1e-6) * 0.8 + 0.2
    gap = 1.5 / max(n, 8) ** (1 / 3)
    for step in range(260):
        heat = 0.09 * (1 - step / 260) + 0.004
        d = p[near] - p[:, None]
        r = np.linalg.norm(d, axis=2, keepdims=True) + 1e-6
        move = (d / r * np.clip(r - gap * 0.7, 0, 1.2) * w[..., None]).sum(1)
        o = p[rng.integers(0, n, (n, 14))] - p[:, None]
        q = np.linalg.norm(o, axis=2, keepdims=True) + 1e-3
        move -= (o / q * np.clip(gap * 2.6 - q, 0, None) * 1.1 / 14 * min(n, 60) / 10).sum(1)
        p = p + np.clip(move, -1.5, 1.5) * heat
    p = p - p.mean(0)
    return p / max(float(np.percentile(np.linalg.norm(p, axis=1), 95)), 1e-9)
