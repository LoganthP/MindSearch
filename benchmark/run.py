"""Measure search quality on the labelled sample library.

    python benchmark/run.py --data /tmp/bench [--model all-minilm-l6-v2] [--out benchmark/results.json]

Reports Precision@5, Recall@10, MRR and nDCG@10 for full-text, vector and
hybrid retrieval, plus latency, throughput and memory. Every number is
measured on the machine it runs on.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import platform
import shutil
import statistics as st
import time
from pathlib import Path

HERE = Path(__file__).parent
LIB = HERE.parent / "sample-library"


def scores(ranked: list[str], rel: dict[str, int]) -> dict:
    top = ranked[:10]
    dcg = sum((2 ** rel.get(f, 0) - 1) / math.log2(i + 2) for i, f in enumerate(top))
    ideal = sum((2**g - 1) / math.log2(i + 2) for i, g in enumerate(sorted(rel.values(), reverse=True)[:10]))
    first = next((i for i, f in enumerate(ranked) if f in rel), None)
    return {
        # Most queries have one or two relevant files, so P@5 is divided by
        # the best value possible; the raw value is reported too.
        "p5_raw": sum(f in rel for f in ranked[:5]) / 5, "p5": sum(f in rel for f in ranked[:5]) / min(5, len(rel)),
        "r10": sum(f in rel for f in top) / len(rel), "mrr": 1 / (first + 1) if first is not None else 0.0, "ndcg10": dcg / ideal, "hit1": float(first == 0),
    }


def mean(rows: list[dict]) -> dict:
    return {k: round(st.mean(r[k] for r in rows), 3) for k in rows[0]} if rows else {}


def build(core, lib: Path) -> dict:
    import psutil

    me = psutil.Process()
    peak = {"server": 0, "workers": 0}
    t = time.time()
    core.indexer.start()
    core.add_folder(str(lib))
    time.sleep(0.5)
    while True:
        s = core.indexer.status()
        peak["server"] = max(peak["server"], me.memory_info().rss)
        try:
            peak["workers"] = max(peak["workers"], sum(c.memory_info().rss for c in me.children(recursive=True)))
        except psutil.Error:
            pass
        if s["state"] == "idle" and not core.indexer._scan and not s["job"] and not s["waiting"] and core.db.scalar("SELECT COUNT(*) FROM index_jobs WHERE status='completed'"):
            break
        time.sleep(0.1)
    n = core.db.scalar("SELECT COUNT(*) FROM files WHERE status='indexed'")
    sec = time.time() - t
    return {"files": n, "seconds": round(sec, 1), "files_per_second": round(n / sec, 2), "peak_server_mb": round(peak["server"] / 1e6), "peak_workers_mb": round(peak["workers"] / 1e6)}


def run(core, data: dict, lib: Path, verbose: bool = False) -> dict:
    from mindsearch.query import parse
    from mindsearch.search import Filters

    ids = {r["rel_path"].replace(os.sep, "/"): (r["id"], r["content_id"]) for r in core.db.all("SELECT id, rel_path, content_id FROM files")}
    names = {}
    for rel, (_i, c) in ids.items():
        names.setdefault(c, []).append(rel)
    canon = {rel: min(names[c]) if c else rel for rel, (_i, c) in ids.items()}

    def rank(q: str, method: str, rerank: bool) -> list[str]:
        core._settings = core._settings.model_copy(update={"rerank_enabled": rerank})
        p = parse(q)
        f = Filters(categories=p.categories, extensions=p.extensions, visual_types=p.visual_types if method == "hybrid" else [])
        return [min(names[h.content_id]) for h in core.search.retrieve(p, f, "all", method)]

    out: dict = {"quality": {}}
    methods = {"full-text": ("fulltext", False), "vector": ("vector", False), "hybrid": ("hybrid", False), "hybrid + reranker": ("hybrid", True)}
    for name, (m, rr) in methods.items():
        groups = {}
        everything = []
        for g in ("documents", "code", "exact", "scanned", "images"):
            rows = []
            for item in data[g]:
                rel = {canon[k]: v for k, v in item["rel"].items()}
                got = rank(item["q"], m, rr)
                s = scores(got, rel)
                rows.append(s)
                if verbose and name == "hybrid + reranker" and (s["hit1"] < 1 or s["r10"] < 1):
                    print(f"  [{g}] {item['q']!r}: mrr {s['mrr']:.2f} r10 {s['r10']:.2f} -> {got[:4]}")
            groups[g] = mean(rows)
            everything += rows
        empty = [len(rank(q, m, rr)) for q in data["nothing"]]
        held = []
        for item in data["holdout"]:
            got = rank(item["q"], m, rr)
            held.append(scores(got, {canon[k]: v for k, v in item["rel"].items()}))
            if verbose and name == "hybrid + reranker" and held[-1]["hit1"] < 1:
                print(f"  [holdout] {item['q']!r}: mrr {held[-1]['mrr']:.2f} -> {got[:4]}")
        quiet = sum(not rank(q, m, rr) for q in data["holdout_nothing"])
        out["quality"][name] = {"holdout": mean(held), "holdout_queries": len(held), "holdout_nonsense_rejected": f"{quiet}/{len(data['holdout_nothing'])}", "all": mean(everything), "groups": groups, "queries": len(everything), "results_for_nonsense": round(st.mean(empty), 1)}
        if verbose and name == "hybrid + reranker":
            for q in data["nothing"]:
                print("  [nothing]", q, rank(q, m, rr)[:4])
    core._settings = core._settings.model_copy(update={"rerank_enabled": True})

    lat = []
    qs = [i["q"] for g in ("documents", "code", "images") for i in data[g]]
    for q in qs:
        t = time.perf_counter()
        core.search.search(q, record=False)
        lat.append((time.perf_counter() - t) * 1000)
    lat = []
    for _ in range(3):
        for q in qs:
            t = time.perf_counter()
            core.search.search(q, record=False)
            lat.append((time.perf_counter() - t) * 1000)
    lat.sort()
    out["latency_ms"] = {"queries": len(lat), "median": round(st.median(lat), 1), "p95": round(lat[int(len(lat) * 0.95)], 1)}
    core._settings = core._settings.model_copy(update={"rerank_enabled": False})
    lat2 = sorted((lambda t: (core.search.search(q, record=False), (time.perf_counter() - t) * 1000)[1])(time.perf_counter()) for q in qs)
    out["latency_ms"]["median_without_reranker"] = round(st.median(lat2), 1)
    core._settings = core._settings.model_copy(update={"rerank_enabled": True})

    # Image to image
    rows = []
    for item in data["similar_images"]:
        fid, cid = ids[item["file"]]
        _, _, v = core.vectors.fetch("image", core.settings.image_model, [cid])
        r = core.search.search("", image_vec=v[0], exclude_content=cid, record=False, mode="images")
        got = [x["rel_path"].replace(os.sep, "/") for x in r["results"]]
        rows.append(scores(got, {k: 2 for k in item["rel"]}))
        if verbose:
            print("  [similar]", item["file"], [(x["rel_path"], x["why"][0]["value"]) for x in r["results"][:4]])
    out["image_to_image"] = mean(rows)

    # Questions
    good_cite = page_ok = answered = 0
    paged = [x for x in data["questions"] if "page" in x]
    for item in data["questions"]:
        src, info = core.assistant.retrieve(item["q"], {}, [])
        text = core.assistant._extract(item["q"], src, info["searched_for"]) if src else ""
        used = {s.marker: s for s in src if f"[{s.marker}]" in text}
        ok = any(canon[core.db.scalar("SELECT rel_path FROM files WHERE id=?", (s.file_id,)).replace(os.sep, "/")] == canon[item["doc"]] for s in used.values())
        good_cite += ok
        has = item["expect"].lower() in text.lower()
        answered += has
        if "page" in item:
            page_ok += any(s.page == item["page"] and item["expect"].lower() in s.text.lower() for s in used.values())
        if verbose:
            print("  [question ok]" if ok and has else "  [QUESTION MISS]", item["q"], "->", [(s.name, s.page, round(s.score, 2)) for s in src][:4], "|", text[:160].replace("\n", " / "))
    refused = 0
    for q in data["unanswerable"]:
        src, _ = core.assistant.retrieve(q, {}, [])
        refused += not src
        if verbose and src:
            print("  [should refuse]", q, [(s.name, round(s.score, 2)) for s in src][:4])
    out["questions"] = {"asked": len(data["questions"]), "cited_right_file": good_cite, "answer_in_quotes": answered, "right_page": f"{page_ok}/{len(paged)}", "unanswerable": len(data["unanswerable"]), "refused": refused}
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, default=Path("/tmp/mindsearch-benchmark"))
    ap.add_argument("--models", type=Path, required=True, help="folder with the downloaded models")
    ap.add_argument("--model", default="all-minilm-l6-v2")
    ap.add_argument("--keep", action="store_true", help="reuse the index from the last run")
    ap.add_argument("--out", type=Path)
    ap.add_argument("-v", action="store_true")
    a = ap.parse_args()
    from mindsearch.config import Env
    from mindsearch.core import Core

    if not a.keep:
        shutil.rmtree(a.data, ignore_errors=True)
    core = Core(Env(data_dir=a.data, models_dir=a.models))
    core._settings = core.db.update_settings({"text_model": a.model})
    res = {"model": a.model, "machine": {"cpu_cores": os.cpu_count(), "system": platform.platform()}}
    if not a.keep:
        res["indexing"] = build(core, LIB)
    res |= run(core, json.loads((HERE / "queries.json").read_text()), LIB, a.v)
    print(json.dumps(res, indent=1))
    if a.out:
        a.out.write_text(json.dumps(res, indent=1) + "\n")
    core.stop()


if __name__ == "__main__":
    main()
