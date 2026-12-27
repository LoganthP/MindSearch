"""Runs in separate processes, so a file that crashes a parser cannot take
MindSearch down with it."""

from __future__ import annotations

import multiprocessing
import os
import sys
import threading
from pathlib import Path

from .extract import EXT_CATEGORY, Extracted, ExtractError, Options, extract_file

THUMB = 640


def _leave_with(parent) -> None:
    parent.join()
    os._exit(0)


def init_worker() -> None:
    if parent := multiprocessing.parent_process():
        # Never outlive the server, however it ended.
        threading.Thread(target=_leave_with, args=(parent,), daemon=True).start()
    os.environ.setdefault("OMP_THREAD_LIMIT", "1")  # one Tesseract thread per worker
    try:
        if sys.platform != "win32":
            import resource

            os.nice(5)
            resource.setrlimit(resource.RLIMIT_AS, (6 << 30, resource.getrlimit(resource.RLIMIT_AS)[1]))
        else:
            import psutil

            psutil.Process().nice(psutil.BELOW_NORMAL_PRIORITY_CLASS)
    except Exception:
        pass


def _thumbnail(path: Path, sha: str, thumbs: Path, opt: Options) -> None:
    target = thumbs / sha[:2] / f"{sha}.webp"
    if target.exists():
        return
    ext = path.suffix.lower()
    try:
        if EXT_CATEGORY.get(ext) == "image":
            from .extract.images import flatten, open_image

            img = flatten(open_image(path, opt.max_megapixels))
        elif ext == ".pdf":
            import pymupdf
            from PIL import Image

            pymupdf.TOOLS.mupdf_display_errors(False)
            with pymupdf.open(path, filetype="pdf") as doc:
                page = doc[0]
                zoom = THUMB / max(page.rect.width, page.rect.height, 1)
                pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
                img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
        else:
            return
        img.thumbnail((THUMB, THUMB))
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(f".{os.getpid()}.tmp")
        img.save(tmp, "WEBP", quality=80)
        tmp.replace(target)
    except Exception:
        pass  # a missing thumbnail is not an indexing failure


def work(path: str, sha: str, opt: Options, thumbs: str) -> tuple[str, Extracted | str]:
    p = Path(path)
    if EXT_CATEGORY.get(p.suffix.lower()) == "image" and sha != "0" * 64:
        from dataclasses import replace
        opt = replace(opt, thumbnail=str(Path(thumbs) / sha[:2] / f"{sha}.webp"))
    try:
        res = extract_file(p, opt)
    except ExtractError as exc:
        return type(exc).__name__, str(exc)
    except PermissionError:
        return "PermissionError", "No permission to read this file"
    except MemoryError:
        return "ExtractError", "The file needs too much memory to read"
    except RecursionError:
        return "ExtractError", "The file is nested too deeply to read"
    if sha != "0" * 64:
        _thumbnail(p, sha, Path(thumbs), opt)
    return "ok", res


def ensure_thumbnail(path: str, sha: str, opt: Options, thumbs: str) -> None:
    _thumbnail(Path(path), sha, Path(thumbs), opt)
