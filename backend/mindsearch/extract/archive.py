"""ZIP archives, inspected without unpacking them to disk.

Members are read one at a time with hard byte limits, so a crafted archive
cannot fill the disk or memory. Names are used only as labels, never as paths.
"""

from __future__ import annotations

import tempfile
import multiprocessing
import time
from dataclasses import replace
from typing import Any
import zipfile
from pathlib import Path, PurePosixPath

from .base import EXT_CATEGORY, Extracted, ExtractError, Options

MAX_RATIO = 200
MAX_MEMBER = 40 << 20


class _Budget:
    def __init__(self, opt: Options):
        self.bytes = opt.archive_max_bytes
        self.entries = opt.archive_max_entries
        self.chars = opt.max_chars
        self.pool = None
        self.member_opt = replace(opt, figures=False, thumbnail=None, progress_path=None)
        self.limit = opt.archive_entry_seconds
        self.isolate = opt.progress_path is not None

    def close(self):
        if self.pool:
            self.pool.terminate()
            self.pool.join()
            self.pool = None

    def read(self, path):
        if not self.isolate:
            return _parse_entry(path, self.member_opt)
        if not self.pool:
            from ..worker import init_worker
            self.pool = multiprocessing.get_context("spawn").Pool(1, initializer=init_worker)
        try:
            return self.pool.apply_async(_parse_entry, (path, self.member_opt)).get(self.limit)
        except multiprocessing.TimeoutError:
            self.close()
            raise ExtractError(f"entry exceeded {self.limit}s limit") from None
        except (OSError, EOFError, BrokenPipeError) as exc:
            self.close()
            raise ExtractError(f"parser process stopped unexpectedly ({type(exc).__name__})") from exc


def _write_progress(path: str, text: str) -> None:
    target = Path(path)
    tmp = target.with_suffix(".tmp")
    try:
        tmp.write_text(text, encoding="utf8")
        tmp.replace(target)
    except OSError:
        try:
            target.write_text(text, encoding="utf8")
        except OSError:
            pass


def _parse_entry(path, options):
    from . import extract_file
    result = extract_file(path, options)
    result.images.clear()  # archive search keeps text and OCR only
    return result


def safe_label(name: str) -> str | None:
    p = PurePosixPath(name.replace("\\", "/"))
    if p.is_absolute() or ".." in p.parts or (p.parts and ":" in p.parts[0]) or "\x00" in name:
        return None
    return str(p)


def extract_zip(path: Path, opt: Options) -> Extracted:
    out = Extracted("archive")
    names: list[str] = []
    skipped: dict[str, int] = {}
    stats: dict[str, Any] = {"processed": 0, "failed": 0, "slow_entries": [], "failed_entries": []}
    budget = _Budget(opt)
    try:
        _walk(path, opt, out, budget, "", 0, names, skipped, stats)
    finally:
        budget.close()
    out.meta = {"entries": len(names), "names": names[:300], "entry_stats": {**stats, "skipped": skipped}}
    if names:
        from .base import Block

        out.blocks.insert(0, Block("Archive contents\n" + "\n".join(names[:300]), heading="Contents"))
    for why, n in skipped.items():
        out.notes.append(f"{n} {'entry' if n == 1 else 'entries'} skipped: {why}")
    return out


def _walk(path: Path, opt: Options, out: Extracted, budget: _Budget, prefix: str, depth: int, names: list[str], skipped: dict[str, int], stats: dict[str, Any]) -> None:
    def skip(why: str) -> None:
        skipped[why] = skipped.get(why, 0) + 1

    try:
        zf = zipfile.ZipFile(path)
    except Exception as exc:
        raise ExtractError("The archive is damaged and could not be opened") from exc
    with zf:
        infos = zf.infolist()
        total_hint = min(len(infos), opt.archive_max_entries)
        for info in infos:
            if info.is_dir():
                continue
            budget.entries -= 1
            if budget.entries < 0:
                skip("the archive has more entries than the limit")
                return
            label = safe_label(info.filename)
            if label is None:
                skip("unsafe path")
                stats["failed_entries"].append({"entry": info.filename[:200], "reason": "unsafe path (path traversal blocked)"}) if len(stats["failed_entries"]) < 50 else None
                continue
            full = f"{prefix}{label}"
            if budget.chars <= 0 or len(out.blocks) >= 100000:
                skip("searchable text limit reached")
                return
            full = full[:512]
            names.append(full)
            if opt.progress_path:
                _write_progress(opt.progress_path, f"{len(names)} / {total_hint}  {full}")
            if (info.external_attr >> 16) & 0o170000 == 0o120000:
                skip("symbolic link")
                continue
            if info.flag_bits & 1:
                skip("password-protected")
                stats["failed_entries"].append({"entry": full, "reason": "password-protected"}) if len(stats["failed_entries"]) < 50 else None
                continue
            ext = PurePosixPath(label).suffix.lower()
            if ext not in EXT_CATEGORY:
                skip("unsupported type")
                continue
            if info.file_size > MAX_MEMBER:
                skip("too large")
                stats["failed_entries"].append({"entry": full, "reason": f"exceeds {MAX_MEMBER >> 20} MiB member limit"}) if len(stats["failed_entries"]) < 50 else None
                continue
            if info.file_size > 1 << 20 and info.file_size / max(info.compress_size, 1) > MAX_RATIO:
                skip("suspicious compression ratio")
                stats["failed_entries"].append({"entry": full, "reason": "suspicious compression ratio (possible zip bomb)"}) if len(stats["failed_entries"]) < 50 else None
                continue
            if info.file_size > budget.bytes:
                skip("the total size limit was reached")
                continue
            if ext == ".zip" and depth + 1 > opt.archive_max_depth:
                skip("nested too deeply")
                continue
            with tempfile.TemporaryDirectory(prefix="mindsearch-") as tmp:
                # A fixed name: nothing from the archive reaches the filesystem.
                member = Path(tmp) / f"member{ext}"
                try:
                    # Count real bytes; the size in the header can lie.
                    got = 0
                    with zf.open(info) as src, open(member, "wb") as dst:
                        while block := src.read(1 << 16):
                            got += len(block)
                            budget.bytes -= len(block)
                            if got > MAX_MEMBER or budget.bytes < 0:
                                raise ExtractError("too large")
                            dst.write(block)
                    if ext == ".zip":
                        _walk(member, opt, out, budget, f"{full}/", depth + 1, names, skipped, stats)
                        continue
                    started = time.monotonic()
                    inner = budget.read(member)
                    elapsed = time.monotonic() - started
                    stats["processed"] += 1
                    if elapsed >= 5 and len(stats["slow_entries"]) < 30:
                        stats["slow_entries"].append({"entry": full, "seconds": round(elapsed, 2)})
                    if elapsed >= 10 and len(out.notes) < 30:
                        out.notes.append(f"{full}: took {elapsed:.1f}s")
                except ExtractError as exc:
                    stats["failed"] += 1
                    msg = str(exc)[:200]
                    if len(stats["failed_entries"]) < 50:
                        stats["failed_entries"].append({"entry": full, "reason": msg})
                    if len(out.notes) < 30:
                        out.notes.append(f"{full}: {msg}")
                    skip(msg if msg == "too large" else "could not be read")
                    continue
                except Exception as exc:
                    stats["failed"] += 1
                    msg = type(exc).__name__
                    if len(stats["failed_entries"]) < 50:
                        stats["failed_entries"].append({"entry": full, "reason": msg})
                    if len(out.notes) < 30:
                        out.notes.append(f"{full}: {msg}")
                    skip("could not be read")
                    continue
                for b in inner.blocks:
                    if budget.chars < len(b.text) or len(out.blocks) >= 100000:
                        skip("searchable text limit reached")
                        budget.chars = 0
                        return
                    budget.chars -= len(b.text)
                    b.member = full
                    out.blocks.append(b)
                for o in inner.ocr:
                    out.ocr.append(o)
