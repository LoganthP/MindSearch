"""Compare documents from their extracted text. Every finding is a pair of
real passages; nothing is claimed that the text does not show."""

from __future__ import annotations

import re
from typing import TYPE_CHECKING


from .textutil import sentences
from .web.net import WebError

if TYPE_CHECKING:
    from .core import Core

MAX_SENTENCES = 350


def _norm(t: str) -> str:
    return re.sub(r"\W+", " ", t).lower().strip()


class Comparer:
    def __init__(self, core: "Core"):
        self.core = core
        self.db = core.db

    def _load(self, file_id: int) -> dict:
        f = self.db.one("SELECT f.*, c.page_count, c.word_count, c.title FROM files f JOIN contents c ON c.id=f.content_id WHERE f.id=? AND f.status='indexed'", (file_id,))
        if not f:
            raise KeyError(file_id)
        sents: list[dict] = []
        seen: set[str] = set()
        for c in self.db.all("SELECT * FROM chunks WHERE content_id=? ORDER BY ord", (f["content_id"],)):
            for s in c["text"].split("\n") if c["kind"] in ("code", "table") else sentences(c["text"]):
                s = re.sub(r"\s+", " ", s).strip()
                key = _norm(s)
                if len(key.split()) < 4 or key in seen:  # headings and chunk overlap
                    continue
                seen.add(key)
                sents.append({"text": s, "chunk_id": c["id"], "page": c["page"], "heading": c["heading"], "line": c["line_start"]})
        return {"file_id": f["id"], "name": f["name"], "category": f["category"], "pages": f["page_count"], "words": f["word_count"], "content_id": f["content_id"], "sentences": sents[:MAX_SENTENCES], "clipped": len(sents) > MAX_SENTENCES}

    def compare(self, file_ids: list[int]) -> dict:
        docs = [self._load(i) for i in dict.fromkeys(file_ids)]
        if len(docs) < 2:
            raise ValueError("Choose at least two documents")
        model = self.core.inference.get(self.core.settings.text_model)
        for d in docs:
            d["vecs"] = model.passages([s["text"] for s in d["sentences"]]) if model and d["sentences"] else None

        def cite(d: dict, s: dict) -> dict:
            return {"file_id": d["file_id"], "file_name": d["name"], "chunk_id": s["chunk_id"], "page": s["page"], "heading": s["heading"], "line": s["line"], "passage": s["text"][:400]}

        same_as, changed, unique = [], [], {d["file_id"]: [] for d in docs}
        # Cosine cut-offs for "says the same" and "nothing like it", per model.
        hi, lo = (model.spec.same_statement, model.spec.other_statement) if model else (0.9, 0.5)
        for i, a in enumerate(docs):
            others = [b for j, b in enumerate(docs) if j != i]
            for k, s in enumerate(a["sentences"]):
                key = _norm(s["text"])
                best, partner, where = -1.0, None, None
                for b in others:
                    if b["vecs"] is not None and a["vecs"] is not None and len(b["vecs"]):
                        sims = b["vecs"] @ a["vecs"][k]
                        j = int(sims.argmax())
                        v = float(sims[j])
                    else:
                        j = next((n for n, t in enumerate(b["sentences"]) if _norm(t["text"]) == key), -1)
                        v = 1.0 if j >= 0 else 0.0
                    if v > best:
                        best, partner, where = v, b, j
                if partner is None or best < lo:
                    unique[a["file_id"]].append((best, cite(a, s)))
                elif i < docs.index(partner) and best >= hi:
                    t = partner["sentences"][where]
                    pair = {"similarity": round(best, 3), "a": cite(a, s), "b": cite(partner, t)}
                    if _norm(t["text"]) == key:
                        same_as.append(pair)
                    else:
                        wa, wb = set(key.split()), set(_norm(t["text"]).split())
                        pair["only_a"], pair["only_b"] = sorted(wa - wb)[:12], sorted(wb - wa)[:12]
                        # A changed figure is a real difference even when the sentence reads alike.
                        pair["figures_differ"] = set(re.findall(r"\d[\d.,%]*", s["text"])) != set(re.findall(r"\d[\d.,%]*", t["text"]))
                        changed.append(pair)
        marks = ",".join(str(d["content_id"]) for d in docs)
        ents: dict[tuple, dict] = {}
        for r in self.db.all(f"SELECT * FROM content_entities WHERE content_id IN ({marks}) AND type IN ('topic','concept','technology','language','organization','person','location')"):
            e = ents.setdefault((r["type"], r["key"]), {"type": r["type"], "name": r["name"], "in": {}})
            for d in docs:
                if d["content_id"] == r["content_id"]:
                    e["in"][d["file_id"]] = {"mentions": r["mentions"], "evidence": r["evidence"], "chunk_id": r["chunk_id"]}
        shared = [e for e in ents.values() if len(e["in"]) == len(docs)] if len(docs) == 2 else [e for e in ents.values() if len(e["in"]) >= 2]
        order = {"topic": 0, "concept": 1, "technology": 2, "language": 3}
        shared.sort(key=lambda e: (-len(e["in"]), order.get(e["type"], 9)))
        only = {d["file_id"]: [{"type": e["type"], "name": e["name"], **e["in"][d["file_id"]]} for e in ents.values() if list(e["in"]) == [d["file_id"]]][:14] for d in docs}
        tech = [e for e in [*ents.values()] if e["type"] in ("technology", "language")]
        changed.sort(key=lambda p: (-p["figures_differ"], -p["similarity"]))
        ranked = sorted(docs, key=lambda d: (len(d["sentences"]), d["words"]), reverse=True)
        return {
            "documents": [{k: d[k] for k in ("file_id", "name", "category", "pages", "words", "clipped")} | {"statements": len(d["sentences"]), "terms": sum(1 for e in ents.values() if d["file_id"] in e["in"])} for d in docs],
            "shared_topics": shared[:20], "unique_topics": only, "technologies": [{"name": e["name"], "files": list(e["in"])} for e in tech],
            "same": same_as[:30], "changed": changed[:30], "unique": {k: [c for _, c in sorted(v, key=lambda t: t[0])[:14]] for k, v in unique.items()},
            "counts": {"same": len(same_as), "changed": len(changed), "unique": {k: len(v) for k, v in unique.items()}},
            "more_detailed": {"file_id": ranked[0]["file_id"], "name": ranked[0]["name"], "reason": f"{len(ranked[0]['sentences'])} statements and {ranked[0]['words']:,} words, against " + ", ".join(f"{len(d['sentences'])} and {d['words']:,} in {d['name']}" for d in ranked[1:])} if len(ranked[0]["sentences"]) != len(ranked[1]["sentences"]) else None,
            "method": "meaning" if model else "exact text",
        }

    def pages(self, pages: list[dict]) -> dict:
        """What web pages have in common, and what only one of them says."""
        docs = []
        for p in pages:
            sents, seen = [], set()
            for b in p["blocks"]:
                if b["kind"] in ("heading", "code", "row"):
                    continue
                for s in sentences(b["text"]):
                    s = re.sub(r"\s+", " ", s).strip()
                    key = _norm(s)
                    if 6 <= len(key.split()) <= 80 and key not in seen:
                        seen.add(key)
                        sents.append(s)
            docs.append({"url": p["url"], "title": p["title"], "site": p["domain"], "published": p["published"], "words": p["words"], "sentences": sents[:220], "clipped": len(sents) > 220})
        model = self.core.inference.get(self.core.settings.text_model)
        if model is None:
            raise WebError("unsupported", "Comparing pages needs the text model. Install it in Settings, under Models.")
        for d in docs:
            d["vecs"] = model.passages(d["sentences"])
        hi, lo = model.spec.same_statement, model.spec.other_statement
        agree, only = [], {d["url"]: [] for d in docs}
        for i, a in enumerate(docs):
            for k, s in enumerate(a["sentences"]):
                best = []
                for j, b in enumerate(docs):
                    if j == i or not len(b["vecs"]):
                        continue
                    sims = b["vecs"] @ a["vecs"][k]
                    n = int(sims.argmax())
                    best.append((float(sims[n]), j, n))
                if not best:
                    continue
                top = max(best)
                if top[0] < lo:
                    only[a["url"]].append((top[0], s))
                match = [(v, j, n) for v, j, n in best if v >= hi and j > i]
                if match:
                    said = [{"url": a["url"], "site": a["site"], "text": s[:400]}] + [{"url": docs[j]["url"], "site": docs[j]["site"], "text": docs[j]["sentences"][n][:400]} for _, j, n in match]
                    nums = [set(re.findall(r"\d[\d.,]*\d|\d", x["text"])) for x in said]
                    agree.append({"similarity": round(max(v for v, _, _ in match), 3), "said": said, "figures_differ": any(n != nums[0] for n in nums[1:]) and all(nums)})
        agree.sort(key=lambda x: (-len(x["said"]), -x["similarity"]))
        return {"pages": [{k: d[k] for k in ("url", "title", "site", "published", "words", "clipped")} | {"statements": len(d["sentences"])} for d in docs], "agree": agree[:24], "only": {u: [t for _, t in sorted(v)[:8]] for u, v in only.items()}, "count": len(agree)}
