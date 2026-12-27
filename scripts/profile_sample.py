"""Profile sample-library and optional file arguments on disposable copies."""
import json, shutil, collections
import os
import sys
import tempfile
import time
from pathlib import Path

import psutil

sys.path.insert(0, os.getenv("MS_ENGINE", str(Path(__file__).resolve().parents[1] / "backend")))


def measure(root):
    from mindsearch import storage
    from mindsearch.config import Env
    from mindsearch.core import Core
    disk = root / "fixture"
    from mindsearch import indexer, inference
    shutil.copytree(Path(__file__).resolve().parents[1] / "sample-library", disk)
    for name in sys.argv[1:]:
        shutil.copy2(name, disk / Path(name).name)
    times = collections.Counter()
    calls = collections.Counter()
    def wrap(obj, name):
        orig = getattr(obj,name)
        def timed(*args, **kwargs):
            t=time.perf_counter()
            try:
                return orig(*args, **kwargs)
            finally:
                times[name]+=time.perf_counter()-t
                calls[name]+=1
        setattr(obj,name,timed)
    for obj, names in [(indexer, ["_hash","chunk_blocks"]), (inference.TextEmbedder,["passages"]),
                       (inference.ImageEmbedder,["images"]), (inference.EntityTagger,["tag"])]:
        for name in names: wrap(obj,name)
    t=time.perf_counter()
    list(storage.discover())
    times["volume_probe"]=time.perf_counter()-t
    storage.identity = lambda mount: ("fixture", "Sample", "Fixed")
    c = Core(Env(data_dir=root / "data", models_dir=os.environ.get("MS_MODELS")))
    for obj,names in [(c.indexer,["_look","_apply","_store","_link","_next","_flush_vectors"]),
                      (c.vectors,["add_many"]), (c.graph,["analyse","update"]), (c,["knowledge_pass"])]:
        for name in names: wrap(obj,name)
    proc = psutil.Process()
    c.db.set_state("auto_storage", True)
    c.update_settings({"workers": 2})
    c.indexer.start()
    try:
        for cycle in ("initial", "unchanged"):
            calls.clear()
            start = time.monotonic()
            cpu = {}
            peak = 0
            calm = 0
            if cycle == "initial":
                c.storage.sync([("fixture", str(disk), "Sample", "Fixed", 0, 0)])
            else:
                c.indexer.request_scan()
            while calm < 5:
                rss = 0
                for p in [proc, *proc.children(recursive=True)]:
                    try:
                        rss += p.memory_info().rss
                        t = p.cpu_times()
                        cpu.setdefault(p.pid, [t.user+t.system if p == proc or cycle == "unchanged" else 0, 0])[1] = t.user+t.system
                    except psutil.NoSuchProcess:
                        pass
                peak = max(peak, rss)
                status = c.indexer.status()
                busy = c.indexer._scan or status["state"] != "idle" or status["waiting"] or status["job"]
                calm = 0 if busy else calm+1
                if time.monotonic()-start > 420:
                    raise TimeoutError(status)
                time.sleep(0.15)
            seconds = time.monotonic()-start
            print("stage seconds", {k:round(v,3) for k,v in times.items()},dict(calls),flush=True)
            times.clear()
            result = c.search.search("tidal", record=False)
            print(json.dumps(dict(cycle=cycle, seconds=round(seconds,2),
                cpu_seconds=round(sum(b-a for a,b in cpu.values()),2), peak_rss_mib=round(peak/1048576,1),
                indexed=c.db.scalar("SELECT count(*) FROM files WHERE status='indexed'"),
                distinct_contents=c.db.scalar("SELECT count(*) FROM contents"),
                index_bytes=sum(p.stat().st_size for p in c.env.data_dir.rglob("*") if p.is_file()),
                search_ms=result["took_ms"], hits=result["total"])), flush=True)
    finally:
        c.stop()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="mindsearch-measure-") as tmp:
        measure(Path(tmp))
