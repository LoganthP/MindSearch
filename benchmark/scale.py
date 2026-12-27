"""How MindSearch behaves with a large library.

    python benchmark/scale.py --models models --files 5000

Writes that many different text files to a temporary folder (two to six
paragraphs each, recombined from the sample library's own sentences plus unique
terms), indexes them, and measures speed, memory, search time, and how long it
takes to notice that nothing changed.
"""

from __future__ import annotations

import argparse
import json
import random
import statistics as st
import tempfile
import time
from pathlib import Path

from run import HERE, LIB, build


def write(folder: Path, n: int) -> int:
    rnd = random.Random(7)
    lines = [x.strip() for f in LIB.rglob("*") if f.suffix in (".md", ".txt") for x in f.read_text("utf-8", "ignore").replace("\n", " ").split(". ") if 40 < len(x) < 300]
    total = 0
    for i in range(n):
        d = folder / f"area{i % 40:02d}" / f"set{i % 11:02d}"
        d.mkdir(parents=True, exist_ok=True)
        text = f"# Note {i}\n\nReference zq{i:06d}.\n\n" + "\n\n".join(". ".join(rnd.sample(lines, 6)) + "." for _ in range(rnd.randint(2, 6)))
        (d / f"note {i:06d}.md").write_text(text, "utf-8")
        total += len(text)
    return total


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--models", type=Path, required=True)
    ap.add_argument("--files", type=int, default=5000)
    ap.add_argument("--out", type=Path)
    a = ap.parse_args()
    from mindsearch.config import Env
    from mindsearch.core import Core

    with tempfile.TemporaryDirectory() as tmp:
        lib = Path(tmp) / "library"
        size = write(lib, a.files)
        core = Core(Env(data_dir=Path(tmp) / "data", models_dir=a.models))
        res = {"files": a.files, "text_mb": round(size / 1e6, 1), "indexing": build(core, lib)}
        res["indexing"]["searchable_after_seconds"] = round(core.db.scalar("SELECT MAX(last_indexed_at) FROM files") - core.db.scalar("SELECT MIN(started_at) FROM index_jobs"), 1)
        res["passages"] = core.db.scalar("SELECT COUNT(*) FROM chunks")
        res["disk_mb"] = round(sum(f.stat().st_size for f in (Path(tmp) / "data").rglob("*") if f.is_file()) / 1e6)
        qs = [x["q"] for x in json.loads((HERE / "queries.json").read_text())["documents"]]
        for q in qs[:5]:
            core.search.search(q, record=False)
        ms = []
        for q in qs:
            t = time.perf_counter()
            core.search.search(q, record=False)
            ms.append((time.perf_counter() - t) * 1000)
        res["search_ms"] = {"median": round(st.median(ms)), "slowest": round(max(ms))}
        picks = random.Random(1).sample(range(a.files), 50)
        res["exact_reference_found_first"] = sum(core.search.search(f"zq{i:06d}", record=False)["results"][0]["name"] == f"note {i:06d}.md" for i in picks) / 50
        seen = core.db.scalar("SELECT last_scan_at FROM folders")
        t = time.time()
        core.indexer.request_scan()
        while core.db.scalar("SELECT last_scan_at FROM folders") == seen and time.time() - t < 120:
            time.sleep(0.02)
        res["check_unchanged_seconds"] = round(time.time() - t, 2)
        core.stop()
    print(json.dumps(res, indent=1))
    if a.out:
        a.out.write_text(json.dumps(res, indent=1) + "\n")


if __name__ == "__main__":
    main()
