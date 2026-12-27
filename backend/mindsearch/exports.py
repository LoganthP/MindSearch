"""Real multi-format export generators and atomic file writer."""

from __future__ import annotations

import csv
import io
import json
import os
import tempfile
from pathlib import Path
from typing import Any

MIME_TYPES = {
    "md": "text/markdown; charset=utf-8",
    "txt": "text/plain; charset=utf-8",
    "json": "application/json; charset=utf-8",
    "jsonl": "application/x-ndjson; charset=utf-8",
    "csv": "text/csv; charset=utf-8",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}


def rows_to_csv(rows: list[dict[str, Any]], columns: list[str] | None = None) -> bytes:
    if not rows:
        cols = columns or []
    else:
        cols = columns or list(rows[0].keys())
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=cols, extrasaction="ignore")
    writer.writeheader()
    for r in rows:
        writer.writerow({k: (json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else v) for k, v in r.items()})
    return buf.getvalue().encode("utf-8")


def rows_to_jsonl(rows: list[dict[str, Any]]) -> bytes:
    return "".join(json.dumps(r, ensure_ascii=False, default=str) + "\n" for r in rows).encode("utf-8")


def rows_to_xlsx(rows: list[dict[str, Any]], sheet_name: str = "Export", columns: list[str] | None = None) -> bytes:
    import openpyxl

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = (sheet_name or "Export")[:31]
    cols = columns or (list(rows[0].keys()) if rows else [])
    if cols:
        ws.append(cols)
        for r in rows:
            ws.append([
                json.dumps(r.get(k), ensure_ascii=False, default=str) if isinstance(r.get(k), (dict, list)) else r.get(k)
                for k in cols
            ])
    buf = io.BytesIO()
    wb.save(buf)
    wb.close()
    return buf.getvalue()


def rows_to_markdown(title: str, rows: list[dict[str, Any]], columns: list[str] | None = None) -> str:
    cols = columns or (list(rows[0].keys()) if rows else [])
    lines = [f"# {title}", ""]
    if not rows or not cols:
        lines.append("_No entries._")
        return "\n".join(lines)
    lines.append("| " + " | ".join(cols) + " |")
    lines.append("| " + " | ".join("---" for _ in cols) + " |")
    for r in rows:
        vals = [str(r.get(c, "") or "").replace("\n", " ").replace("|", "\\|")[:300] for c in cols]
        lines.append("| " + " | ".join(vals) + " |")
    return "\n".join(lines) + "\n"


def text_to_pdf(title: str, text: str) -> bytes:
    """Create a clean, paginated PDF using PyMuPDF."""
    import pymupdf

    doc = pymupdf.open()
    page_w, page_h = 595, 842  # A4
    margin = 48
    max_w = page_w - margin * 2
    fontsize = 10.5
    line_h = 14.5
    page = doc.new_page(width=page_w, height=page_h)
    y = margin
    # Title
    page.insert_text((margin, y + 14), title[:120], fontsize=15, fontname="helv")
    y += 30
    page.draw_line((margin, y), (page_w - margin, y), color=(0.75, 0.78, 0.84), width=0.7)
    y += 16

    def wrap(line: str, limit: int = 92) -> list[str]:
        if len(line) <= limit:
            return [line]
        words = line.split(" ")
        out: list[str] = []
        cur = ""
        for w in words:
            if not cur:
                cur = w
            elif len(cur) + 1 + len(w) <= limit:
                cur += " " + w
            else:
                out.append(cur)
                cur = w
        if cur:
            out.append(cur)
        return out or [""]

    for raw in text.replace("\r\n", "\n").split("\n"):
        if raw.startswith("# "):
            wrapped = wrap(raw[2:], 68)
            fs = 13
            lh = 18
        elif raw.startswith("## "):
            wrapped = wrap(raw[3:], 78)
            fs = 11.5
            lh = 16
        else:
            wrapped = wrap(raw, 94)
            fs = fontsize
            lh = line_h
        for chunk in wrapped:
            if y + lh > page_h - margin:
                page = doc.new_page(width=page_w, height=page_h)
                y = margin
            # Ensure characters render safely in built-in PDF Helvetica (ASCII/Latin-1 fallback).
            safe = chunk.encode("latin-1", "replace").decode("latin-1")
            page.insert_text((margin, y + fs), safe, fontsize=fs, fontname="helv")
            y += lh
        if max_w and raw == "":
            y += 4
    data = doc.tobytes(deflate=True)
    doc.close()
    return data


def text_to_docx(title: str, text: str) -> bytes:
    """Create a valid DOCX file using python-docx."""
    import docx

    d = docx.Document()
    d.add_heading(title, level=0)
    for raw in text.replace("\r\n", "\n").split("\n"):
        s = raw.strip()
        if not s:
            continue
        if s.startswith("# "):
            d.add_heading(s[2:].strip(), level=1)
        elif s.startswith("## "):
            d.add_heading(s[3:].strip(), level=2)
        elif s.startswith("### "):
            d.add_heading(s[4:].strip(), level=3)
        elif s.startswith("- "):
            d.add_paragraph(s[2:].strip(), style="List Bullet")
        elif s.startswith("> "):
            p = d.add_paragraph(s[2:].strip())
            p.paragraph_format.left_indent = docx.shared.Inches(0.35)
        else:
            d.add_paragraph(s)
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()


def write_export_file(target_path: str, data: bytes, overwrite: bool = True) -> dict[str, Any]:
    """Atomically write export bytes to a user-selected native destination path."""
    if not target_path or "\x00" in target_path:
        raise ValueError("Invalid export path")
    p = Path(target_path).expanduser()
    if not p.is_absolute():
        raise ValueError("Export path must be absolute")
    if p.exists() and p.is_dir():
        raise ValueError("Selected destination is a folder, not a file")
    if p.exists() and not overwrite:
        raise FileExistsError(f"File already exists: {p}")
    p.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(p.parent), prefix=".mindsearch-export-")
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
        os.replace(tmp_name, p)
    except BaseException:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise
    return {"path": str(p), "bytes": len(data)}
