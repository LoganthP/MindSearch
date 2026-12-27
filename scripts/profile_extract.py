"""Isolated parser timings, no database writes or source filenames in output."""
import os, sys, tempfile, time, collections, hashlib
from pathlib import Path
root = Path(__file__).resolve().parents[1]
sys.path.insert(0,os.getenv("MS_ENGINE",str(root/"backend")))
from mindsearch import worker, extract
from mindsearch.extract import office
stats = collections.Counter()
def wrap(obj, fn):
    orig = getattr(obj, fn)
    def timed(*a, **kw):
        start = time.monotonic()
        try: return orig(*a,**kw)
        finally: stats[fn]+=time.monotonic()-start
    setattr(obj, fn, timed)
for key in ["pdf","pptx","ppt","docx","xlsx","xls","scanned","ocr"]:
    wrap(office,key)
wrap(extract,"sniff_problem")
wrap(worker,"_thumbnail")
if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        for path in (map(Path,sys.argv[1:]) if sys.argv[1:] else sorted((root/"sample-library").rglob("*"))):
            if not path.is_file(): continue
            start=time.monotonic()
            status, result=worker.work(str(path),hashlib.sha256(str(path).encode()).hexdigest(),extract.Options(**({"progress_path":str(Path(tmp)/"progress")} if os.getenv("MS_ISOLATE") and path.suffix.lower()==".zip" else {})),tmp)
            stats["total"]+=time.monotonic()-start
            if sys.argv[1:]:
                print(path.suffix,status,len(getattr(result,"blocks",[])),getattr(result,"page_count",None),getattr(result,"meta",{}).get("entries"),round(time.monotonic()-start,3),flush=True)
    print({k:round(v,4) for k,v in stats.items()})
