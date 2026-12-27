"""Exercise only an extracted Python runtime with disposable app data."""
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path


def run(server, data, first):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    def api(path, body=None):
        req = urllib.request.Request(f"http://127.0.0.1:{port}/api/{path}",
            data=None if body is None else json.dumps(body).encode(),
            headers={"X-MindSearch":"1", "Content-Type":"application/json"})
        with urllib.request.urlopen(req, timeout=40) as response:
            return json.load(response)

    env = {k:v for k,v in os.environ.items() if not k.startswith("MINDSEARCH_")}
    env.update(MINDSEARCH_PORT=str(port), MINDSEARCH_HOST="127.0.0.1", MINDSEARCH_MODE="native",
               MINDSEARCH_DATA_DIR=str(data), MINDSEARCH_STATIC_DIR=str(server / "web"),
               MINDSEARCH_BUNDLE_DIR=str(server), MINDSEARCH_LIFELINE="true")
    start = time.monotonic()
    proc = subprocess.Popen([server / "python/python.exe", "-I", "-B", "-m", "mindsearch", "serve"],
                            cwd=server, env=env, stdin=subprocess.PIPE)
    try:
        while time.monotonic() - start < 100 and proc.poll() is None:
            try:
                if api("health")["indexer"]:
                    break
            except OSError:
                time.sleep(0.25)
        else:
            raise RuntimeError("Startup timeout")
        scope = api("storage")
        assert not scope["enabled"]
        print("Startup", round(time.monotonic()-start, 2), "seconds, volumes", len(scope["devices"]), flush=True)
        settings = api("settings")
        assert settings["search_scope"] == "web"
        assert api("web/status")["using"] == "open"
        if first:
            path = Path(__file__).resolve().parents[1] / "README.md"
            fid = api("import", {"path":str(path)})["id"]
            for _ in range(90):
                entries = api(f"library/{fid}")["entries"]
                if entries and entries[0]["status"] == "indexed":
                    break
                time.sleep(1)
            query = {"query":"SQLite", "track":"a1234567", "scope":"both"}
            hits = api("search", query)["results"]
            assert hits[0]["name"] == "README.md" and not hits[0]["offline"]
            web = api("web/search", query)["results"]
            print("Hybrid result counts", len(hits), len(web), flush=True)
            assert web
            if (server/"ocr-data").is_dir():
                assert api("app")["ocr"]["available"]
                image = path.parent / "sample-library/Scans/scan0007.png"
                api("import", {"path":str(image)})
                for _ in range(60):
                    report = api("index/files?status=indexed&ext=.png")
                    if report["total"]:
                        break
                    time.sleep(1)
                row = report["files"][0]
                assert row["queued"] <= row["started"] <= row["finished"]
                hits = api("search",{"query":"ceiling fan","record":False})["results"]
                assert any(h["name"]==image.name for h in hits)
                print("Bundled receipt OCR, timing and keyword search verified",flush=True)
            request = urllib.request.Request(f"http://127.0.0.1:{port}/api/settings",
                data=b'{"theme":"light"}', method="PATCH",
                headers={"Content-Type":"application/json","X-MindSearch":"1"})
            with urllib.request.urlopen(request) as response:
                assert json.load(response)["theme"]=="light"
        else:
            assert any(h["query"]=="SQLite" for h in api("search/history?scope=both"))
            assert api("search", {"query":"SQLite","record":False})["results"][0]["name"]=="README.md"
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/theme.js") as response:
                assert b'window.__msInitialTheme="light"' in response.read()
            print("History, initial theme and index verified on restart", flush=True)
    finally:
        proc.stdin.close()
        proc.wait(timeout=40)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="mindsearch-smoke-") as space:
        for first in (True, False):
            run(Path(sys.argv[1]).resolve(), Path(space), first)
