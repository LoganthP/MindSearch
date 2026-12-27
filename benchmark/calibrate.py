"""Show how well a model separates right answers from wrong ones, which is how
the cut-offs in backend/mindsearch/models.py were chosen.

    python benchmark/calibrate.py --models models --model all-minilm-l6-v2

Run it before adding a text model: every model has its own scale, so a cut-off
that suits one is meaningless for another. The held-out queries are left out on
purpose, so that they stay an honest test.
"""

from __future__ import annotations

import argparse
import json
import tempfile
from pathlib import Path

import numpy as np
from run import HERE, LIB, build


def line(name: str, v: list[float]) -> None:
    print(f"{name:<44}" + " ".join(f"{x:6.3f}" for x in np.percentile(v, [0, 10, 50, 90, 100])))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--models", type=Path, required=True)
    ap.add_argument("--model", default="all-minilm-l6-v2")
    a = ap.parse_args()
    from mindsearch.config import Env
    from mindsearch.core import Core
    from mindsearch.models import REGISTRY
    from mindsearch.query import parse

    data = json.loads((HERE / "queries.json").read_text())
    with tempfile.TemporaryDirectory() as tmp:
        core = Core(Env(data_dir=Path(tmp), models_dir=a.models))
        core._settings = core.db.update_settings({"text_model": a.model})
        build(core, LIB)
        db, spec = core.db, REGISTRY[a.model]
        cid = {r["rel_path"].replace("\\", "/"): r["content_id"] for r in db.all("SELECT rel_path, content_id FROM files WHERE content_id IS NOT NULL")}
        chunk = {r["id"]: r["content_id"] for r in db.all("SELECT id, content_id FROM chunks")}

        def study(kind: str, model: str, groups: tuple[str, ...], embed, owner) -> None:
            ids, _, vecs = core.vectors.fetch(kind, model)
            right, wrong, none = [], [], []
            for g in groups:
                for item in data[g]:
                    want = {cid[k] for k in item["rel"]}
                    s = vecs @ embed(parse(item["q"]).text)
                    right.append(max(x for x, i in zip(s, ids) if owner[int(i)] in want))
                    wrong.append(max(x for x, i in zip(s, ids) if owner[int(i)] not in want))
            for q in data["nothing"]:
                none.append(float((vecs @ embed(q)).max()))
            print(f"\n{model}" + " " * (44 - len(model)) + "   min    p10    p50    p90    max")
            line("right answer, best passage", right)
            line("wrong answers, best passage", wrong)
            line("queries with no answer, best passage", none)
            print("right answer ranked above every wrong one:", f"{sum(r > w for r, w in zip(right, wrong))}/{len(right)}")

        text = core.inference.get(a.model)
        study("text", a.model, ("documents", "code", "scanned"), text.query, chunk)
        print(f"in use: min {spec.min_similarity}, strong {spec.strong_similarity}")
        if clip := core.inference.by_kind("image"):
            image = {r["id"]: r["content_id"] for r in db.all("SELECT id, content_id FROM images")}
            study("image", clip.spec.id, ("images",), clip.query, image)
            print(f"in use: min {clip.spec.min_similarity}, strong {clip.spec.strong_similarity}")
        core.stop()


if __name__ == "__main__":
    main()
