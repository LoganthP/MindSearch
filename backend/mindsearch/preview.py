"""Safe previews. Files are parsed and returned as data or pictures; nothing
from a file is ever sent to the browser as active HTML."""

from __future__ import annotations

import io
import re
import threading
import zipfile
from pathlib import Path

from .extract import EXT_CATEGORY, LANGUAGE_BY_EXT, ExtractError, Options, extract_file
from .extract.images import flatten, open_image
from .extract.text import decode

MAX_TEXT = 1_500_000
_mupdf = threading.Lock()  # MuPDF is not thread-safe


def content(path: Path, name: str, max_mp: int = 80) -> dict:
    ext = Path(name).suffix.lower()
    cat = EXT_CATEGORY.get(ext)
    if ext == ".pdf":
        return {"kind": "pdf", **pdf_info(path)}
    if cat == "image":
        return {"kind": "image"}
    if ext == ".xlsx":
        return {"kind": "sheets", "sheets": _xlsx(path)}
    if ext == ".xls":
        return {"kind": "sheets", "sheets": _xls(path)}
    if ext == ".csv":
        import csv

        rows = list(_take(csv.reader(io.StringIO(decode(path.read_bytes()[:MAX_TEXT]))), 500))
        return {"kind": "sheets", "sheets": [{"name": Path(name).stem, "rows": rows, "more": len(rows) == 500}]}
    if ext in (".pptx", ".ppt"):
        from .extract import presentation_format

        if presentation_format(path) == ".pptx":
            return {"kind": "slides", **_pptx(path)}
        ex = extract_file(path, Options(ocr=False))
        return {"kind": "blocks", "blocks": [{"text": b.text, "heading": b.heading, "table": b.kind == "table", "page": b.page} for b in ex.blocks[:3000]], "title": ex.title}
    if ext in (".docx", ".doc", ".rtf", ".html", ".htm"):
        ex = extract_file(path, Options(ocr=False))
        return {"kind": "blocks", "blocks": [{"text": b.text, "heading": b.heading, "table": b.kind == "table", "page": b.page} for b in ex.blocks[:3000]], "title": ex.title}
    if ext == ".zip":
        with zipfile.ZipFile(path) as z:
            infos = [i for i in z.infolist() if not i.is_dir()]
            return {"kind": "archive", "entries": [{"name": i.filename[:300], "size": i.file_size} for i in infos[:2000]], "total": len(infos)}
    if cat in ("document", "code", "data"):
        with open(path, "rb") as fh:
            raw = fh.read(MAX_TEXT + 1)
        return {"kind": "markdown" if ext in (".md", ".markdown") else "code" if cat != "document" else "text", "text": decode(raw[:MAX_TEXT]).replace("\r\n", "\n"), "language": LANGUAGE_BY_EXT.get(ext) or ext[1:], "more": len(raw) > MAX_TEXT}
    raise ExtractError("There is no preview for this type of file")


def _take(it, n: int):
    for i, x in enumerate(it):
        if i >= n:
            return
        yield x


def _cell(v) -> str:
    if v is None:
        return ""
    if isinstance(v, float):
        return f"{v:.10g}"
    if hasattr(v, "isoformat"):
        s = v.isoformat(sep=" ") if hasattr(v, "hour") else v.isoformat()
        return s.removesuffix(" 00:00:00")
    return str(v)[:2000]


def _xlsx(path: Path) -> list[dict]:
    import openpyxl

    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    try:
        out = []
        for ws in wb.worksheets[:30]:
            rows = [[_cell(c) for c in r[:60]] for r in _take(ws.iter_rows(values_only=True), 500)]
            out.append({"name": ws.title, "rows": rows, "more": len(rows) == 500})
        return out
    finally:
        wb.close()


def _xls(path: Path) -> list[dict]:
    import xlrd

    wb = xlrd.open_workbook(str(path), logfile=io.StringIO())
    return [{"name": ws.name, "rows": [[_cell(v) for v in ws.row_values(r)[:60]] for r in range(min(ws.nrows, 500))], "more": ws.nrows > 500} for ws in wb.sheets()[:30]]


def _pptx(path: Path) -> dict:
    """Text and pictures at their real positions, as fractions of the slide."""
    from pptx import Presentation

    from .extract.office import _shapes

    prs = Presentation(str(path))
    w, h = prs.slide_width or 9144000, prs.slide_height or 6858000
    slides = []
    for n, slide in enumerate(prs.slides, 1):
        items = []
        for k, s in enumerate(_shapes(slide.shapes)):
            if s.left is None or s.width is None:
                continue
            box = {"x": s.left / w, "y": s.top / h, "w": s.width / w, "h": s.height / h}
            if getattr(s, "has_table", False) and s.has_table:
                items.append({**box, "type": "table", "rows": [[c.text for c in r.cells] for r in s.table.rows][:40]})
            elif s.shape_type == 13:
                items.append({**box, "type": "picture", "index": k})
            elif s.has_text_frame and s.text_frame.text.strip():
                sizes = [r.font.size.pt for p in s.text_frame.paragraphs for r in p.runs if r.font.size]
                title = slide.shapes.title is not None and s.shape_id == slide.shapes.title.shape_id
                items.append({**box, "type": "text", "title": title, "size": (max(sizes) if sizes else 32 if title else 18) * 12700 / h, "paragraphs": [{"text": p.text, "level": p.level} for p in s.text_frame.paragraphs if p.text.strip()]})
        notes = slide.notes_slide.notes_text_frame.text.strip() if slide.has_notes_slide and slide.notes_slide.notes_text_frame else ""
        slides.append({"number": n, "items": items, "notes": notes})
        if n >= 300:
            break
    return {"slides": slides, "aspect": w / h}


def slide_picture(path: Path, number: int, index: int, max_mp: int) -> bytes:
    from pptx import Presentation

    from .extract.office import _shapes

    slide = list(Presentation(str(path)).slides)[number - 1]
    shape = list(_shapes(slide.shapes))[index]
    return _webp(flatten(open_image(shape.image.blob, max_mp)), 1600)


def _webp(img, limit: int) -> bytes:
    img.thumbnail((limit, limit))
    buf = io.BytesIO()
    img.save(buf, "WEBP", quality=86)
    return buf.getvalue()


def image(path: Path, limit: int, max_mp: int) -> bytes:
    """Re-encoded, so a browser only ever decodes a file we produced."""
    return _webp(flatten(open_image(path, max_mp)), limit)


# -- PDF ----------------------------------------------------------------------

def pdf_info(path: Path) -> dict:
    import pymupdf

    with _mupdf, pymupdf.open(path, filetype="pdf") as doc:
        sizes = [[round(p.rect.width, 1), round(p.rect.height, 1)] for p in doc]
        return {"pages": len(sizes), "sizes": sizes}


def pdf_page(path: Path, number: int, width: int) -> bytes:
    import pymupdf

    with _mupdf, pymupdf.open(path, filetype="pdf") as doc:
        if not 1 <= number <= doc.page_count:
            raise IndexError(number)
        page = doc[number - 1]
        zoom = min(width / max(page.rect.width, 1), 5)
        return page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False).tobytes("png")


def pdf_matches(path: Path, number: int, passage: str | None, words: list[str]) -> dict:
    """Where the matching passage and words are on the page, as fractions."""
    import pymupdf

    from .textutil import WORD, stem

    with _mupdf, pymupdf.open(path, filetype="pdf") as doc:
        if not 1 <= number <= doc.page_count:
            raise IndexError(number)
        page = doc[number - 1]
        W, H = page.rect.width, page.rect.height
        ws = page.get_text("words")
        frac = lambda r: [round(r[0] / W, 4), round(r[1] / H, 4), round((r[2] - r[0]) / W, 4), round((r[3] - r[1]) / H, 4)]
        area: list[list[float]] = []
        set(range(len(ws)))
        if passage:
            # Find the run of page words that spells out the passage.
            norm = lambda t: re.sub(r"\W", "", t).lower()
            page_w = [norm(w[4]) for w in ws]
            want = [x for x in (norm(t) for t in passage.split()) if x]
            idx = [i for i, t in enumerate(page_w) if t]
            seq = [page_w[i] for i in idx]
            from difflib import SequenceMatcher

            m = SequenceMatcher(None, seq, want, autojunk=False)
            hit = {idx[b.a + k] for b in m.get_matching_blocks() if b.size >= 3 for k in range(b.size)}
            if hit:
                lines: dict[tuple, list] = {}
                for i in sorted(hit):
                    w = ws[i]
                    k = (w[5], w[6])
                    r = lines.setdefault(k, [w[0], w[1], w[2], w[3]])
                    r[0], r[1], r[2], r[3] = min(r[0], w[0]), min(r[1], w[1]), max(r[2], w[2]), max(r[3], w[3])
                area = [frac(r) for r in lines.values()]
        stems = {stem(w) for w in words}
        found = [frac(w) for i, w in enumerate(ws) if any(stem(t) in stems for t in WORD.findall(w[4]))]
        return {"passage": area, "words": found[:400], "has_text": bool(ws)}
