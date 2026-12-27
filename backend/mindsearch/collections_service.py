"""Collections, and suggestions for new ones.

Suggestions only ever describe MindSearch metadata. Nothing here touches the
user's files, and nothing is grouped until the user accepts it.
"""

from __future__ import annotations

import hashlib
import json
import logging
import time
from collections import Counter, defaultdict
from typing import TYPE_CHECKING, Callable

import numpy as np

from .models import REGISTRY
from .textutil import STOPWORDS, WORD, stem

if TYPE_CHECKING:
    from .core import Core

log = logging.getLogger("mindsearch.collections")

# Everyday scenes used to name groups of photographs. CLIP picks the closest.
SCENES = [
    "mountains", "beaches and sea", "forests", "deserts", "city streets", "bridges", "buildings", "cars", "trains and railways", "boats", "aircraft", "bicycles", "animals", "birds", "cats", "dogs",
    "flowers", "food", "coffee and drinks", "people", "laptops and desks", "books", "musical instruments", "concerts", "cameras and gadgets", "sunsets", "snow", "sports", "night scenes", "farmland",
]
TYPE_ORDER = {"topic": 0, "concept": 1, "technology": 2, "language": 3, "organization": 4, "location": 5, "person": 6}


class Collections:
    def __init__(self, core: "Core"):
        self.core = core
        self.db = core.db

    # -- editing -------------------------------------------------------------
    def create(self, name: str, description: str = "", tags: list[str] | None = None, file_ids: list[int] | None = None, origin: str = "manual") -> int:
        now = time.time()
        with self.db.tx():
            cid = self.db.run("INSERT INTO collections(name,description,tags,origin,created_at,updated_at) VALUES (?,?,?,?,?,?)", (name.strip(), description, json.dumps(tags or []), origin, now, now))
            self.add_files(cid, file_ids or [], "user" if origin == "manual" else "suggestion")
        return cid

    def add_files(self, cid: int, file_ids: list[int], by: str = "user") -> int:
        now, n = time.time(), 0
        with self.db.tx() as con:
            for f in file_ids:
                n += con.execute("INSERT OR IGNORE INTO collection_files(collection_id,file_id,added_at,added_by) SELECT ?,id,?,? FROM files WHERE id=?", (cid, now, by, f)).rowcount
            con.execute("UPDATE collections SET updated_at=?, summary=CASE WHEN ? THEN NULL ELSE summary END WHERE id=?", (now, n > 0, cid))
        return n

    def remove_files(self, cid: int, file_ids: list[int]) -> int:
        with self.db.tx() as con:
            n = sum(con.execute("DELETE FROM collection_files WHERE collection_id=? AND file_id=?", (cid, f)).rowcount for f in file_ids)
            con.execute("UPDATE collections SET updated_at=?, summary=NULL WHERE id=?", (time.time(), cid))
        return n

    def merge(self, target: int, sources: list[int]) -> None:
        with self.db.tx() as con:
            for s in sources:
                if s == target:
                    continue
                con.execute("INSERT OR IGNORE INTO collection_files SELECT ?, file_id, added_at, added_by FROM collection_files WHERE collection_id=?", (target, s))
                tags = json.loads(con.execute("SELECT tags FROM collections WHERE id=?", (target,)).fetchone()[0]) + json.loads(con.execute("SELECT tags FROM collections WHERE id=?", (s,)).fetchone()[0])
                con.execute("UPDATE collections SET tags=?, summary=NULL, updated_at=? WHERE id=?", (json.dumps(list(dict.fromkeys(tags))), time.time(), target))
                con.execute("DELETE FROM collections WHERE id=?", (s,))

    def split(self, cid: int, name: str, file_ids: list[int]) -> int:
        with self.db.tx():
            new = self.create(name, file_ids=file_ids)
            self.remove_files(cid, file_ids)
        return new

    # -- vectors -------------------------------------------------------------
    def _space(self, space: str) -> tuple[dict[int, int], np.ndarray]:
        s = self.core.settings
        cids, m = self.core.vectors.content_means(space, s.text_model if space == "text" else s.image_model)
        return {int(c): i for i, c in enumerate(cids)}, m

    def _files(self) -> dict[int, dict]:
        return {r["id"]: dict(r) for r in self.db.all(
            """SELECT f.id, f.name, f.path, f.category, f.content_id, c.word_count FROM files f JOIN contents c ON c.id=f.content_id
               WHERE f.status='indexed' AND NOT f.hidden""")}

    @staticmethod
    def _space_of(f: dict) -> str | None:
        if f["category"] == "image":
            return "image"
        return "text" if f["word_count"] >= 15 and f["category"] != "archive" else None

    # -- naming --------------------------------------------------------------
    def _name(self, content_ids: list[int]) -> tuple[str | None, list[dict]]:
        """A name most members support, preferring what is rare elsewhere."""
        marks = ",".join(map(str, set(content_ids)))
        total = self.db.scalar("SELECT COUNT(DISTINCT content_id) FROM content_entities") or 1
        rows = self.db.all(
            f"""SELECT type, key, name, COUNT(*) AS k, AVG(COALESCE(score, 0.5)) AS s, (SELECT COUNT(*) FROM content_entities x WHERE x.type=e.type AND x.key=e.key) AS df
                FROM content_entities e WHERE content_id IN ({marks}) GROUP BY type, key HAVING k >= 2""")
        n = len(set(content_ids))
        scored = []
        for r in rows:
            cover = r["k"] / n
            rarity = np.log((1 + total) / r["df"])
            scored.append((cover * (0.5 + rarity) * {"topic": 1.35, "concept": 1.1}.get(r["type"], 0.8), cover, r))
        scored.sort(key=lambda t: -t[0])
        shared = [{"type": r["type"], "name": r["name"], "files": r["k"]} for _, c, r in scored if c >= 0.3][:6]
        good = [r for _, c, r in scored if c >= 0.5 and r["type"] in ("topic", "concept", "technology")]
        if not good:
            return self._name_from_words(content_ids), shared
        name = good[0]["name"]
        return name[0].upper() + name[1:], shared

    def _name_from_words(self, content_ids: list[int]) -> str | None:
        """Short notes yield no key phrases; use words most of them share."""
        seen: Counter[str] = Counter()
        surface: dict[str, Counter[str]] = defaultdict(Counter)
        ids = set(content_ids)
        for c in ids:
            text = " ".join(r[0] for r in self.db.all("SELECT text FROM chunks WHERE content_id=? ORDER BY ord LIMIT 6", (c,)))
            words = [w for w in WORD.findall(text) if len(w) >= 4 and w.isalpha() and w.lower() not in STOPWORDS]
            for w in words:
                surface[stem(w)][w.lower()] += 1
            seen.update({stem(w) for w in words})
        total = self.db.scalar("SELECT COUNT(*) FROM contents") or 1
        ranked = []
        for w, k in seen.items():
            if k < max(2, 0.6 * len(ids)):
                continue
            name = surface[w].most_common(1)[0][0]
            df = self.db.scalar("SELECT COUNT(DISTINCT c.content_id) FROM chunks_fts JOIN chunks c ON c.id=chunks_fts.rowid WHERE chunks_fts MATCH ?", (f'"{name}"',)) or 1
            if df > max(len(ids) * 1.5, 0.5 * total) and total > len(ids) * 2:
                continue  # a word the whole library uses says nothing here
            ranked.append((k * np.log(1 + total / df) + 0.1 * sum(surface[w].values()), name))
        ranked.sort(reverse=True)
        return " and ".join(n for _, n in ranked[:2]).capitalize() or None

    def _name_images(self, content_ids: list[int], centroid: np.ndarray) -> tuple[str | None, list[dict]]:
        marks = ",".join(map(str, content_ids))
        kinds = Counter(r[0] for r in self.db.all(f"SELECT visual_type FROM images WHERE source='file' AND content_id IN ({marks})") if r[0])
        top, n = kinds.most_common(1)[0] if kinds else ("photo", 0)
        shared = [{"type": "visual type", "name": k, "files": v} for k, v in kinds.most_common(4)]
        if kinds.get("photo", 0) < len(content_ids) / 2:
            if n >= 0.6 * len(content_ids):
                return {"diagram": "Diagrams", "chart": "Charts", "table": "Table screenshots", "scanned document": "Scanned documents"}.get(top, f"{top.capitalize()} screenshots"), shared
            return "Screenshots", shared
        model = self.core.inference.get(self.core.settings.image_model)
        if model is None:
            return None, shared
        sims = model.texts([f"a photo of {x}" for x in SCENES]) @ centroid
        i = int(sims.argmax())
        if sims[i] < REGISTRY[model.spec.id].min_similarity:
            return None, shared
        return f"Photos of {SCENES[i]}", [{"type": "scene", "name": SCENES[i], "similarity": round(float(sims[i]), 3)}, *shared]

    # -- clustering ----------------------------------------------------------
    @staticmethod
    def cluster(m: np.ndarray, cut: float) -> np.ndarray:
        """Groups of related vectors; -1 means "belongs with nothing".

        Small libraries use average-link clustering cut at the model's
        calibrated "related" similarity; HDBSCAN needs more points before its
        density estimate means anything.
        """
        n = len(m)
        if n < 3:
            return np.full(n, -1)
        if n <= 400:
            from sklearn.cluster import AgglomerativeClustering

            lab = AgglomerativeClustering(n_clusters=None, distance_threshold=1 - cut, metric="cosine", linkage="average").fit_predict(m)
        else:
            from sklearn.cluster import HDBSCAN

            lab = HDBSCAN(min_cluster_size=max(4, n // 400), min_samples=3, metric="euclidean", cluster_selection_method="leaf", copy=True).fit_predict(m)
        sizes = Counter(lab.tolist())
        return np.array([l if l >= 0 and sizes[l] >= 3 else -1 for l in lab])

    def refresh(self, gate: Callable[[], None] = lambda: None) -> int:
        """Recompute suggestions. Decisions the user made are remembered."""
        files = self._files()
        by_content: dict[int, list[int]] = defaultdict(list)
        for f in files.values():
            by_content[f["content_id"]].append(f["id"])
        member: dict[int, set[int]] = defaultdict(set)
        for r in self.db.all("SELECT collection_id, file_id FROM collection_files"):
            member[r["collection_id"]].add(r["file_id"])
        decided = [(r["status"], {x[0] for x in self.db.all("SELECT file_id FROM suggestion_files WHERE suggestion_id=?", (r["id"],))})
                   for r in self.db.all("SELECT id, status FROM collection_suggestions WHERE kind='new' AND status!='pending'")]
        fresh: list[dict] = []
        for space in ("text", "image"):
            gate()
            index, m = self._space(space)
            cids = [c for c in index if any(self._space_of(files[f]) == space for f in by_content.get(c, []))]
            if len(cids) < 3:
                continue
            vecs = m[[index[c] for c in cids]]
            model = self.core.settings.text_model if space == "text" else self.core.settings.image_model
            cut = REGISTRY[model].related_similarity
            labels = self.cluster(vecs, cut * 0.98)
            for lab in sorted(set(labels.tolist()) - {-1}):
                pick = np.where(labels == lab)[0]
                if len(pick) > max(40, len(cids) // 2):
                    continue  # "most of your library" is not a useful collection
                centre = vecs[pick].mean(0)
                centre /= max(float(np.linalg.norm(centre)), 1e-9)
                sims = vecs[pick] @ centre
                contents = [cids[i] for i in pick]
                ids = [f for c in contents for f in by_content[c]]
                sid = set(ids)
                if any(len(sid & v) >= 0.7 * len(sid) for v in member.values()):
                    continue
                if any(len(sid & v) / max(len(sid | v), 1) >= 0.6 for _, v in decided):
                    continue
                name, shared = self._name(contents) if space == "text" else self._name_images(contents, centre)
                if not name:
                    continue  # nothing in the contents supports a name
                fresh.append({
                    "kind": "new", "collection_id": None, "name": name, "score": float(sims.mean()), "evidence": {"space": space, "cohesion": round(float(sims.mean()), 3), "shared": shared},
                    "files": [(f, round(float(s), 3)) for c, s in zip(contents, sims) for f in by_content[c]],
                })
            # Files that now fit an existing collection
            for coll, ids in member.items():
                gate()
                inside = [files[f]["content_id"] for f in ids if f in files and self._space_of(files[f]) == space and files[f]["content_id"] in index]
                if len(set(inside)) < 2:
                    continue
                v = m[[index[c] for c in set(inside)]]
                centre = v.mean(0) / max(float(np.linalg.norm(v.mean(0))), 1e-9)
                inner = v @ centre
                limit = max(cut, float(inner.mean()) * 0.85)
                sims = vecs @ centre
                for i in np.argsort(-sims)[:30]:
                    if sims[i] < limit:
                        break
                    cands = [f for f in by_content[cids[i]] if f not in ids]
                    if not cands or len(cands) < len(by_content[cids[i]]):
                        continue
                    shared = self.db.all(
                        f"""SELECT a.type, a.name, COUNT(DISTINCT b.content_id) k FROM content_entities a JOIN content_entities b ON a.type=b.type AND a.key=b.key
                            WHERE a.content_id=? AND b.content_id IN ({','.join(map(str, set(inside)))}) GROUP BY a.type, a.key ORDER BY k DESC LIMIT 5""", (cids[i],))
                    cname = self.db.scalar("SELECT name FROM collections WHERE id=?", (coll,))
                    fresh.append({
                        "kind": "add", "collection_id": coll, "name": cname, "score": float(sims[i]),
                        "evidence": {"space": space, "similarity": round(float(sims[i]), 3), "typical_member": round(float(inner.mean()), 3), "shared": [{"type": s["type"], "name": s["name"], "files": s["k"]} for s in shared]},
                        "files": [(cands[0], round(float(sims[i]), 3))],
                    })
        names = Counter(x["name"] for x in fresh if x["kind"] == "new")
        for x in fresh:
            if x["kind"] == "new" and names[x["name"]] > 1:  # two groups on one topic: add what tells them apart
                other = next((s["name"] for s in x["evidence"]["shared"] if s["name"].lower() != x["name"].lower()), None)
                x["name"] = f"{x['name']}: {other}" if other else x["name"]
        with self.db.tx() as con:
            con.execute("DELETE FROM collection_suggestions WHERE status='pending'")
            for x in fresh:
                sig = hashlib.sha1(json.dumps([x["kind"], x["collection_id"], sorted(files[f]["path"] for f, _ in x["files"])]).encode()).hexdigest()
                sid = con.execute(
                    "INSERT OR IGNORE INTO collection_suggestions(signature,kind,collection_id,name,score,evidence,created_at) VALUES (?,?,?,?,?,?,?)",
                    (sig, x["kind"], x["collection_id"], x["name"], x["score"], json.dumps(x["evidence"]), time.time()))
                if sid.rowcount:
                    con.executemany("INSERT INTO suggestion_files VALUES (?,?,?)", [(sid.lastrowid, f, s) for f, s in x["files"]])
        self.core.bus.publish("library", {"reason": "suggestions"})
        return len(fresh)

    def suggestions(self) -> list[dict]:
        out = []
        for r in self.db.all("SELECT * FROM collection_suggestions WHERE status='pending' ORDER BY kind DESC, score DESC"):
            fs = [dict(f) for f in self.db.all(
                "SELECT f.id AS file_id, f.name, f.category, f.ext, s.similarity FROM suggestion_files s JOIN files f ON f.id=s.file_id WHERE s.suggestion_id=? ORDER BY s.similarity DESC", (r["id"],))]
            if fs:
                out.append({"id": r["id"], "kind": r["kind"], "collection_id": r["collection_id"], "name": r["name"], "score": r["score"], "evidence": json.loads(r["evidence"]), "files": fs})
        return out

    def decide(self, sid: int, accept: bool, name: str | None = None, file_ids: list[int] | None = None) -> int | None:
        r = self.db.one("SELECT * FROM collection_suggestions WHERE id=? AND status='pending'", (sid,))
        if not r:
            raise KeyError(sid)
        ids = [x[0] for x in self.db.all("SELECT file_id FROM suggestion_files WHERE suggestion_id=?", (sid,))]
        if file_ids is not None:
            ids = [i for i in ids if i in set(file_ids)]
        cid = None
        with self.db.tx() as con:
            if accept and r["kind"] == "new":
                cid = self.create(name or r["name"], file_ids=ids, origin="suggested")
            elif accept:
                cid = r["collection_id"]
                self.add_files(cid, ids, "suggestion")
            con.execute("UPDATE collection_suggestions SET status=? WHERE id=?", ("accepted" if accept else "dismissed", sid))
        return cid

    # -- reading -------------------------------------------------------------
    def listing(self) -> list[dict]:
        out = []
        for c in self.db.all("SELECT * FROM collections ORDER BY favourite DESC, updated_at DESC"):
            cats = {r[0]: r[1] for r in self.db.all("SELECT f.category, COUNT(*) FROM collection_files m JOIN files f ON f.id=m.file_id WHERE m.collection_id=? GROUP BY f.category", (c["id"],))}
            covers = [dict(r) for r in self.db.all(
                "SELECT f.id AS file_id, f.name, f.category, f.ext FROM collection_files m JOIN files f ON f.id=m.file_id WHERE m.collection_id=? ORDER BY (f.category='image' OR f.ext='.pdf') DESC, m.added_at DESC LIMIT 4", (c["id"],))]
            topics = [r[0] for r in self.db.all(
                """SELECT e.name FROM collection_files m JOIN files f ON f.id=m.file_id JOIN content_entities e ON e.content_id=f.content_id
                   WHERE m.collection_id=? AND e.type IN ('topic','concept','technology') GROUP BY e.type, e.key ORDER BY COUNT(*) DESC, e.type='topic' DESC LIMIT 4""", (c["id"],))]
            out.append({**self._row(c), "files": sum(cats.values()), "pages": self.db.scalar("SELECT COUNT(*) FROM collection_items WHERE collection_id=?", (c["id"],)), "categories": cats, "covers": covers, "topics": topics})
        return out

    @staticmethod
    def _row(c) -> dict:
        return {"id": c["id"], "name": c["name"], "description": c["description"], "tags": json.loads(c["tags"]), "favourite": bool(c["favourite"]), "origin": c["origin"], "summary": c["summary"], "created_at": c["created_at"], "updated_at": c["updated_at"]}

    def detail(self, cid: int) -> dict | None:
        c = self.db.one("SELECT * FROM collections WHERE id=?", (cid,))
        if not c:
            return None
        rows = self.db.all("SELECT f.*, m.added_at, m.added_by FROM collection_files m JOIN files f ON f.id=m.file_id WHERE m.collection_id=? ORDER BY m.added_at DESC", (cid,))
        fit = self._fit(rows)
        files = [
            {"file_id": r["id"], "name": r["name"], "path": r["path"], "category": r["category"], "ext": r["ext"], "size": r["size"], "modified": r["fs_modified"], "added_at": r["added_at"], "added_by": r["added_by"], "status": r["status"], "fit": fit["per_file"].get(r["id"])}
            for r in rows
        ]
        cats = Counter(f["category"] for f in files)
        exts = Counter(f["ext"] for f in files)
        topics = [dict(r) for r in self.db.all(
            """SELECT e.type, e.name, COUNT(DISTINCT f.id) AS files, n.id AS node_id FROM collection_files m JOIN files f ON f.id=m.file_id JOIN content_entities e ON e.content_id=f.content_id
               LEFT JOIN graph_nodes n ON n.type=e.type AND n.key=e.key WHERE m.collection_id=? GROUP BY e.type, e.key ORDER BY files DESC, e.type='topic' DESC LIMIT 14""", (cid,))]
        return {
            **self._row(c), "files": files,
            "insights": {
                "total": len(files), "documents": len(files) - cats.get("image", 0), "images": cats.get("image", 0), "types": dict(exts.most_common()), "categories": dict(cats),
                "latest": sorted(files, key=lambda f: -f["modified"])[:5], "recent": files[:5], "topics": topics, "quality": fit["quality"], "outliers": fit["outliers"], "related": self.related(cid),
            },
        }

    def _fit(self, rows) -> dict:
        """How well each file sits with the others: cosine to the centroid of
        the remaining members."""
        per: dict[int, float] = {}
        outliers: list[int] = []
        quality = None
        for space in ("text", "image"):
            index, m = self._space(space)
            ids = [r["id"] for r in rows if r["content_id"] in index and (r["category"] == "image") == (space == "image")]
            cont = {r["id"]: r["content_id"] for r in rows}
            if len({cont[i] for i in ids}) < 2:
                continue
            v = m[[index[cont[i]] for i in ids]]
            total = v.sum(0)
            vals = []
            for i, x in zip(ids, v):
                rest = total - x
                vals.append(float(x @ rest / max(float(np.linalg.norm(rest)), 1e-9)))
                per[i] = round(vals[-1], 3)
            med = float(np.median(vals))
            outliers += [i for i, s in zip(ids, vals) if s < med * 0.6 and len(ids) >= 4]
            model = self.core.settings.text_model if space == "text" else self.core.settings.image_model
            if quality is None or len(ids) > quality["measured_files"]:
                rel = REGISTRY[model].related_similarity
                quality = {"cohesion": round(float(np.mean(vals)), 3), "measured_files": len(ids), "space": space, "label": "Closely related" if np.mean(vals) >= rel * 1.2 else "Related" if np.mean(vals) >= rel * 0.95 else "Mixed"}
        return {"per_file": per, "outliers": outliers, "quality": quality}

    def related(self, cid: int) -> list[dict]:
        """Other collections, by shared files and by closeness of contents."""
        mine = {r[0] for r in self.db.all("SELECT file_id FROM collection_files WHERE collection_id=?", (cid,))}
        index, m = self._space("text")

        def centre(ids: set[int]) -> np.ndarray | None:
            if not ids:
                return None
            c = [r[0] for r in self.db.all(f"SELECT content_id FROM files WHERE category!='image' AND id IN ({','.join(map(str, ids))})") if r[0] in index]
            if not c:
                return None
            v = m[[index[x] for x in c]].mean(0)
            return v / max(float(np.linalg.norm(v)), 1e-9)

        me = centre(mine)
        out = []
        for o in self.db.all("SELECT id, name FROM collections WHERE id!=?", (cid,)):
            ids = {r[0] for r in self.db.all("SELECT file_id FROM collection_files WHERE collection_id=?", (o["id"],))}
            c = centre(ids)
            sim = float(me @ c) if me is not None and c is not None else None
            both = len(mine & ids)
            if both or (sim is not None and sim >= REGISTRY[self.core.settings.text_model].related_similarity):
                out.append({"id": o["id"], "name": o["name"], "shared_files": both, "overlap": round(both / max(len(mine | ids), 1), 3), "similarity": round(sim, 3) if sim is not None else None})
        return sorted(out, key=lambda x: (-x["shared_files"], -(x["similarity"] or 0)))[:6]

    def split_plan(self, cid: int) -> dict:
        """Two groups inside one collection, for the user to review."""
        rows = self.db.all("SELECT f.id, f.name, f.content_id, f.category FROM collection_files m JOIN files f ON f.id=m.file_id WHERE m.collection_id=?", (cid,))
        index, m = self._space("text")
        use = [r for r in rows if r["content_id"] in index and r["category"] != "image"]
        pics = [r for r in rows if r["category"] == "image"]
        if len(use) < 4:
            if use and len(pics) >= 2:
                return {"groups": [{"name": "Documents", "files": [r["id"] for r in rows if r["category"] != "image"]}, {"name": "Images", "files": [r["id"] for r in pics]}], "separation": None}
            return {"groups": [], "separation": None}
        from sklearn.cluster import AgglomerativeClustering
        from sklearn.metrics import silhouette_score

        v = m[[index[r["content_id"]] for r in use]]
        lab = AgglomerativeClustering(n_clusters=2, metric="cosine", linkage="average").fit_predict(v)
        groups = []
        for k in (0, 1):
            part = [r for r, x in zip(use, lab) if x == k]
            name, _ = self._name([r["content_id"] for r in part])
            groups.append({"name": name or part[0]["name"], "files": [r["id"] for r in part]})
        return {"groups": sorted(groups, key=lambda g: -len(g["files"])), "separation": round(float(silhouette_score(v, lab, metric="cosine")), 3)}

    # -- maintenance ---------------------------------------------------------
    def duplicates(self) -> dict:
        exact = []
        for r in self.db.all("SELECT content_id, COUNT(*) k FROM files WHERE content_id IS NOT NULL AND NOT hidden GROUP BY content_id HAVING k>1 ORDER BY k DESC LIMIT 200"):
            exact.append([dict(x) for x in self.db.all("SELECT id AS file_id, name, path, size, category, ext, fs_modified AS modified FROM files WHERE content_id=? ORDER BY fs_modified", (r["content_id"],))])
        rows = self.db.all(
            """SELECT i.content_id, i.phash, i.width, i.height, f.id AS file_id, f.name, f.path, f.size, f.category, f.ext, f.fs_modified AS modified FROM images i JOIN files f ON f.content_id=i.content_id
               WHERE i.source='file' AND i.phash IS NOT NULL AND NOT f.hidden GROUP BY i.content_id""")
        near = []
        if len(rows) > 1:
            h = np.array([int(r["phash"], 16) for r in rows], dtype=np.uint64)
            index, m = self._space("image")
            used: set[int] = set()
            for i in range(len(rows)):
                if i in used:
                    continue
                dist = np.bitwise_count(h ^ h[i])
                group = [i]
                for j in np.where(dist <= 10)[0]:
                    j = int(j)
                    if j <= i or j in used:
                        continue
                    a, b = index.get(rows[i]["content_id"]), index.get(rows[j]["content_id"])
                    # Flat screenshots can share a hash, so the image model must agree.
                    if a is not None and b is not None and float(m[a] @ m[b]) < 0.93:
                        continue
                    group.append(j)
                if len(group) > 1:
                    used |= set(group)
                    near.append([{**{k: rows[j][k] for k in ("file_id", "name", "path", "size", "category", "ext", "modified", "width", "height")}, "distance": int(dist[j])} for j in group])
        return {"exact": exact, "near": near}

    def orphans(self, limit: int = 100) -> list[dict]:
        return [dict(r) for r in self.db.all(
            """SELECT f.id AS file_id, f.name, f.path, f.category, f.ext, f.fs_modified AS modified FROM files f WHERE f.status='indexed' AND NOT f.hidden
               AND NOT EXISTS (SELECT 1 FROM collection_files m WHERE m.file_id=f.id)
               AND NOT EXISTS (SELECT 1 FROM suggestion_files s JOIN collection_suggestions g ON g.id=s.suggestion_id WHERE s.file_id=f.id AND g.status='pending') ORDER BY f.fs_modified DESC LIMIT ?""", (limit,))]

    def overlaps(self) -> list[dict]:
        sets = {r["id"]: (r["name"], {x[0] for x in self.db.all("SELECT file_id FROM collection_files WHERE collection_id=?", (r["id"],))}) for r in self.db.all("SELECT id, name FROM collections")}
        out = []
        ids = list(sets)
        for i, a in enumerate(ids):
            for b in ids[i + 1 :]:
                both, union = len(sets[a][1] & sets[b][1]), len(sets[a][1] | sets[b][1])
                if both and both / union >= 0.4:
                    out.append({"a": {"id": a, "name": sets[a][0]}, "b": {"id": b, "name": sets[b][0]}, "shared_files": both, "overlap": round(both / union, 3)})
        return sorted(out, key=lambda x: -x["overlap"])
