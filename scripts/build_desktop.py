"""Build the desktop app and its installer.

    python scripts/build_desktop.py                      this system
    python scripts/build_desktop.py --windows-from-linux  Windows installer, built on Linux

The bundle holds a private copy of Python with the locked packages, the local
indexing engine, and the built interface. Nothing is installed
system-wide and no Python is needed on the computer that uses it.

Needs: Node 22+, Rust, uv (https://docs.astral.sh/uv/), and what Tauri needs on
your system (https://v2.tauri.app/start/prerequisites/).
"""

import argparse
import hashlib
import urllib.request
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SHELL = ROOT / "desktop"
SERVER = SHELL / "src-tauri" / "server"
PYTHON = "3.12"
# Never imported by MindSearch at run time.
DROP = ["*/tests", "*/test", "*/__pycache__", "tcl", "tkinter", "idlelib", "ensurepip", "turtledemo", "pip", "pip-*"]


def run(*cmd: str, cwd: Path = ROOT, **env: str) -> None:
    print("  $", " ".join(map(str, cmd)), flush=True)
    exe = shutil.which(cmd[0])
    if not exe:
        sys.exit(f"{cmd[0]} is not installed or not on PATH")
    subprocess.run([exe, *map(str, cmd[1:])], cwd=cwd, check=True, env={**os.environ, **env})


def size(p: Path) -> int:
    return sum(f.stat().st_size for f in p.rglob("*") if f.is_file() and not f.is_symlink())


def bundle(windows: bool) -> None:
    print("1. The interface")
    if not (ROOT / "frontend" / "node_modules").exists():
        run("npm", "ci", "--no-audit", "--no-fund", cwd=ROOT / "frontend")
    run("npx", "vite", "build", cwd=ROOT / "frontend")

    print("2. Python and the packages")
    shutil.rmtree(SERVER, ignore_errors=True)
    SERVER.mkdir(parents=True)
    with tempfile.TemporaryDirectory() as tmp:
        want = f"cpython-{PYTHON}-windows-x86_64-none" if windows else PYTHON
        run("uv", "python", "install", "--install-dir", tmp, "--no-bin", want)
        found = [p for p in Path(tmp).iterdir() if p.is_dir() and not p.is_symlink() and p.name.startswith("cpython-")]
        shutil.copytree(max(found, key=lambda p: len(p.name)), SERVER / "python", symlinks=True)
    site = SERVER / "python" / ("Lib" if windows else f"lib/python{PYTHON}") / "site-packages"
    target = ["--python-platform", "x86_64-pc-windows-msvc"] if windows and sys.platform != "win32" else []
    run("uv", "pip", "install", "--target", site, "--python-version", PYTHON, *target, "--only-binary", ":all:", "-r", ROOT / "backend" / "requirements.lock")
    shutil.copytree(ROOT / "backend" / "mindsearch", site / "mindsearch", ignore=shutil.ignore_patterns("__pycache__", "static"))
    if windows:
        # onnxruntime and PyMuPDF expect Microsoft's C++ runtime, which a fresh
        # Windows does not have. This package carries the redistributable DLLs.
        with tempfile.TemporaryDirectory() as tmp:
            run("uv", "pip", "install", "--target", tmp, "--python-version", PYTHON, *target, "--only-binary", ":all:", "msvc-runtime")
            for dll in Path(tmp).rglob("*.dll"):
                if not (SERVER / "python" / dll.name).exists():
                    shutil.copy2(dll, SERVER / "python" / dll.name)
        for extra in ("include", "libs", "Scripts"):
            shutil.rmtree(SERVER / "python" / extra, ignore_errors=True)
    for link in [p for p in SERVER.joinpath("python").rglob("*") if p.is_symlink() and not p.exists() or p.is_symlink() and str(p.readlink()).startswith("/")]:
        link.unlink()
    for pattern in DROP:
        for p in [*SERVER.joinpath("python").rglob(pattern)]:
            if p.is_dir():
                shutil.rmtree(p, ignore_errors=True)
    # Compiled ahead of time, so the first start is quick and the app never
    # writes into its own folder.
    subprocess.run([shutil.which("uv"), "run", "--no-project", "--python", PYTHON, "python", "-m", "compileall", "-q", "-j", "4", "--invalidation-mode", "unchecked-hash", str(SERVER / "python")], stdout=subprocess.DEVNULL)  # a few packages ship templates that do not compile
    shutil.copytree(ROOT / "frontend" / "dist", SERVER / "web")

    print("3. Tesseract, for reading text in images")
    ocr = os.environ.get("TESSERACT_DIR") or next((str(p) for p in [Path(os.environ.get("ProgramFiles", "")) / "Tesseract-OCR"] if windows and p.is_dir()), None)
    if ocr:
        shutil.copytree(ocr, SERVER / "Tesseract-OCR", ignore=shutil.ignore_patterns("doc", "*.html", "*uninstall*"))
        print("   included from", ocr)
    elif windows:
        # Portable English fallback. External installations can provide more languages.
        run("uv", "pip", "install", "--target", site, "--python-version", PYTHON, *target,
            "--only-binary", ":all:", "--no-deps", "tesserocr==2.13.0")
        data = SERVER / "ocr-data"
        data.mkdir()
        with urllib.request.urlopen("https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/eng.traineddata", timeout=120) as source:
            model = source.read()
        if hashlib.sha256(model).hexdigest() != "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2":
            raise ValueError("Unexpected Tesseract language model checksum")
        (data / "eng.traineddata").write_bytes(model)
        urllib.request.urlretrieve("https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/LICENSE", data / "LICENSE")
    else:
        print("   not found: the app will use Tesseract if it is installed on the computer")
    print(f"   bundle: {size(SERVER) / 1e6:.0f} MB")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--windows-from-linux", action="store_true", help="cross-build with MinGW and NSIS")
    ap.add_argument("--bundle-only", action="store_true", help="prepare the files but do not compile the shell")
    ap.add_argument("--skip-bundle", action="store_true", help="reuse the files of the last run")
    a = ap.parse_args()
    windows = a.windows_from_linux or sys.platform == "win32"
    if not windows and sys.platform != "darwin":
        ap.error("Use Windows or macOS for a desktop build, or --windows-from-linux for cross-compilation")
    if not a.skip_bundle:
        bundle(windows)
    else:
        # Refresh application sources even when reusing a provisioned runtime.
        site = SERVER / "python" / ("Lib" if windows else f"lib/python{PYTHON}") / "site-packages"
        if not (site / "mindsearch").is_dir():
            sys.exit("Prepare the runtime with --bundle-only first")
        run("npm", "run", "build", cwd=ROOT / "frontend")
        shutil.rmtree(site / "mindsearch")
        shutil.copytree(ROOT / "backend/mindsearch", site / "mindsearch", ignore=shutil.ignore_patterns("__pycache__"))
        shutil.rmtree(SERVER / "web", ignore_errors=True)
        shutil.copytree(ROOT / "frontend/dist", SERVER / "web")
    if a.bundle_only:
        return
    print("4. The desktop shell and installer")
    if not (SHELL / "node_modules").exists():
        run("npm", "ci", "--no-audit", "--no-fund", cwd=SHELL)
    args = ["--bundles", "nsis" if windows else "app,dmg"]
    if a.windows_from_linux:
        args += ["--target", "x86_64-pc-windows-gnu"]
    if sys.platform == "darwin":
        for key in list(os.environ):
            if key.startswith("APPLE_") and not os.environ[key]:
                del os.environ[key]
    run("npx", "tauri", "build", *args, cwd=SHELL)
    out = SHELL / "src-tauri" / "target"
    for f in [*out.rglob("bundle/nsis/*.exe"), *out.rglob("bundle/dmg/*.dmg"), *out.rglob("bundle/macos/*.app")]:
        print("Built", f.relative_to(ROOT))


if __name__ == "__main__":
    main()
