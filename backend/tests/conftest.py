from __future__ import annotations

import os
import shutil
import time
from pathlib import Path

import pytest

from mindsearch.config import Env
from mindsearch.core import Core

REPO = Path(__file__).resolve().parents[2]
SAMPLE = REPO / "sample-library"
MODELS = Path(os.environ.get("MINDSEARCH_TEST_MODELS", Path.home() / ".cache" / "mindsearch-models"))
HAVE_MODELS = all((MODELS / m / ".verified").exists() for m in ("all-minilm-l6-v2", "clip-vit-b32", "ms-marco-minilm-l6"))
needs_models = pytest.mark.skipif(not HAVE_MODELS, reason="local models are not downloaded (set MINDSEARCH_TEST_MODELS)")


def settle(core: Core, timeout: float = 180) -> None:
    """Wait until the indexer has nothing left to do."""
    end = time.time() + timeout
    calm = 0
    while time.time() < end:
        s = core.indexer.status()
        busy = s["state"] == "working" or core.indexer._scan or (core.indexer._retry_knowledge and s["state"] != "paused") or s["job"] or (s["waiting"] and s["state"] != "paused")
        calm = 0 if busy else calm + 1
        if calm >= 4:
            return
        time.sleep(0.05)
    raise AssertionError(f"Indexing did not finish: {core.indexer.status()}")


def rescan(core: Core) -> None:
    core.indexer.request_scan()
    time.sleep(0.05)
    settle(core)


@pytest.fixture
def make_core(tmp_path):
    made: list[Core] = []

    def build(models: bool = False, name: str = "data", **env) -> Core:
        e = Env(data_dir=tmp_path / name, models_dir=MODELS if models else tmp_path / "no-models", **env)
        c = Core(e)
        c.indexer.start()
        made.append(c)
        return c

    yield build
    for c in made:
        c.stop()


@pytest.fixture
def lib(tmp_path) -> Path:
    d = tmp_path / "library"
    d.mkdir()
    return d


@pytest.fixture(scope="session")
def sample(tmp_path_factory):
    """The full sample library, indexed once with the real models."""
    if not HAVE_MODELS:
        pytest.skip("local models are not downloaded")
    base = tmp_path_factory.mktemp("sample")
    shutil.copytree(SAMPLE, base / "library")
    c = Core(Env(data_dir=base / "data", models_dir=MODELS))
    c.indexer.start()
    c.add_folder(str(base / "library"))
    settle(c, 300)
    yield c
    c.stop()


def fid(core: Core, rel: str) -> int:
    r = core.db.scalar("SELECT id FROM files WHERE replace(rel_path, '\\', '/')=?", (rel,))
    assert r, f"{rel} is not in the library"
    return r


def names(res: dict) -> list[str]:
    return [r["rel_path"].replace(os.sep, "/") for r in res["results"]]
