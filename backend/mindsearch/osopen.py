"""Open or reveal a file with the operating system (native mode only)."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

from .extract import EXT_CATEGORY

# "Opening" these on Windows can run them, so they go to a text editor.
TEXT_ONLY = {"code", "data"}


def _spawn(args: list[str]) -> None:
    subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=os.name != "nt", close_fds=True)


def open_file(path: Path) -> None:
    ext = path.suffix.lower()
    cat = EXT_CATEGORY.get(ext)
    if cat is None:
        raise PermissionError("Only supported document types can be opened from MindSearch")
    if sys.platform == "win32":
        if cat in TEXT_ONLY:
            _spawn([os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "notepad.exe"), str(path)])
        else:
            os.startfile(str(path))  # type: ignore[attr-defined]
    elif sys.platform == "darwin":
        _spawn(["open", "-t", str(path)] if cat in TEXT_ONLY else ["open", str(path)])
    else:
        _spawn(["xdg-open", str(path)])


def reveal(path: Path) -> None:
    if sys.platform == "win32":
        subprocess.Popen(f'explorer /select,"{path}"')
    elif sys.platform == "darwin":
        _spawn(["open", "-R", str(path)])
    else:
        _spawn(["xdg-open", str(path.parent)])
