"""Start MindSearch for the browser tests: fresh data, private sample copy."""
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

if __name__ == "__main__":
    root = Path(__file__).resolve().parents[2]
    work = Path(tempfile.gettempdir()) / "mindsearch-e2e"
    if not os.environ.get("MINDSEARCH_REUSE_FIXTURE") or not (work / "library").is_dir():
        shutil.rmtree(work, ignore_errors=True)
        shutil.copytree(root / "sample-library", work / "library", copy_function=shutil.copy2)
        (work / "empty").mkdir()
    os.environ.update({
        "MINDSEARCH_MODE": "docker",  # no native window, so Open and Reveal must be absent
        "MINDSEARCH_PORT": sys.argv[1],
        "MINDSEARCH_DATA_DIR": str(work / "data"),
        "MINDSEARCH_STATIC_DIR": str(root / "frontend" / "dist"),
        "MINDSEARCH_LIBRARY_ROOTS": str(work / "library"),
        "MINDSEARCH_AUTO_ADD_LIBRARY": "0",
        "MINDSEARCH_OLLAMA_URL": "http://127.0.0.1:9",  # nothing listens here
    })
    # Real search engines if the tester has a SearXNG, otherwise a stand-in.
    if real := os.environ.get("MINDSEARCH_TEST_SEARXNG"):
        os.environ["MINDSEARCH_SEARXNG_URL"] = real
    else:
        subprocess.Popen([sys.executable, str(Path(__file__).with_name("search_double.py")), str(int(sys.argv[1]) + 1)])
        os.environ["MINDSEARCH_SEARXNG_URL"] = f"http://127.0.0.1:{int(sys.argv[1]) + 1}"
    os.environ.setdefault("MINDSEARCH_MODELS_DIR", str(root / "models"))
    os.chdir(root / "backend")
    sys.path.insert(0, str(root / "backend"))
    from mindsearch.__main__ import main
    sys.argv = ["mindsearch", "serve"]
    main()
