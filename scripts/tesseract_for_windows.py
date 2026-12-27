"""Collect Tesseract for the Windows installer when building on Linux.

    python scripts/tesseract_for_windows.py OUTPUT_DIR [eng hin kan ...]

Takes the official conda-forge package and keeps only tesseract.exe, the
libraries it loads and the chosen languages. Needs micromamba and the MinGW
objdump. On Windows this is not needed: the build uses the installed Tesseract.
"""

import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    out, langs = Path(sys.argv[1]), sys.argv[2:] or ["eng"]
    if out.exists():
        sys.exit(f"{out} already exists")
    with tempfile.TemporaryDirectory() as tmp:
        env = Path(tmp) / "env"
        subprocess.run(["micromamba", "create", "-y", "-q", "-r", f"{tmp}/root", "-p", str(env), "--platform", "win-64", "-c", "conda-forge", "--override-channels", "tesseract"], check=True)
        bin_ = env / "Library" / "bin"
        have = {p.name.lower(): p for p in [*bin_.glob("*.dll"), *env.glob("*.dll")]}
        out.mkdir(parents=True)
        todo, seen = [bin_ / "tesseract.exe"], set()
        while todo:
            f = todo.pop()
            if f.name.lower() in seen:
                continue
            seen.add(f.name.lower())
            shutil.copy2(f, out / f.name)
            head = subprocess.run(["x86_64-w64-mingw32-objdump", "-p", str(f)], capture_output=True, text=True, check=True).stdout
            for name in map(str.lower, re.findall(r"DLL Name: (\S+)", head)):
                if name in have and not name.startswith("api-ms") and name != "ucrtbase.dll":  # part of Windows
                    todo.append(have[name])
        data = next(env.rglob("eng.traineddata")).parent
        (out / "tessdata").mkdir()
        for lang in {*langs, "osd"}:
            shutil.copy2(data / f"{lang}.traineddata", out / "tessdata")
        for d in ("configs", "tessconfigs"):
            shutil.copytree(data / d, out / "tessdata" / d)
    print("Tesseract is in", out)


if __name__ == "__main__":
    main()
