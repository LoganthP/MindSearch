"""PDF, Word, PowerPoint and Excel, including the pre-2007 binary formats."""

from __future__ import annotations

import io
import re
import struct
from pathlib import Path

from .base import Block, Extracted, ExtractError, Options
from .images import describe, flatten, ocr, open_image, ocr_available

MAX_FIGURES = 12
MIN_FIGURE_PX = 180


def _clean(s: str) -> str:
    s = s.replace("\x00", "").replace("\u00ad", "")
    s = re.sub(r"(\w)-\n(\w)", r"\1\2", s)
    return re.sub(r"[ \t\u00a0]+", " ", s).strip()


def join_lines(lines: list[str]) -> str:
    """Undo line wrapping inside a paragraph, but keep lists and short lines."""
    out = ""
    for i, ln in enumerate(lines):
        ln = ln.strip()
        if not ln:
            continue
        if not out:
            out = ln
        elif re.match(r"(?:[-•*–▪◦]|\(?\d{1,2}[.)])\s", ln) or len(lines[i - 1].strip()) < 38:
            out += "\n" + ln
        elif out.endswith("-") and ln[:1].islower():
            out = out[:-1] + ln
        else:
            out += " " + ln
    return out


def _figure(out: Extracted, blob: bytes, page: int | None, opt: Options, seen: set[str]) -> None:
    if not opt.figures or len(out.images) >= MAX_FIGURES:
        return
    try:
        img = open_image(blob, opt.max_megapixels)
        if min(img.size) < MIN_FIGURE_PX:
            return
        info, _ = describe(img, "embedded", page)
    except ExtractError:
        return
    if info.phash not in seen:
        seen.add(info.phash)
        out.images.append(info)


def pdf(path: Path, opt: Options) -> Extracted:
    import pymupdf

    pymupdf.TOOLS.mupdf_display_errors(False)
    try:
        doc = pymupdf.open(path, filetype="pdf")
    except Exception as exc:
        raise ExtractError("The PDF is damaged and could not be opened") from exc
    with doc:
        if doc.needs_pass:
            raise ExtractError("The PDF is password-protected")
        if doc.page_count == 0:
            raise ExtractError("The PDF has no readable pages")
        out = Extracted("document", page_count=doc.page_count, title=(doc.metadata or {}).get("title") or None)
        out.meta = {k: v for k, v in (doc.metadata or {}).items() if k in ("author", "subject", "creator") and v}
        toc: dict[int, str] = {}
        for _lvl, title, pno in doc.get_toc(simple=True):
            toc.setdefault(pno, title.strip())
        heading: str | None = None
        seen: set[str] = set()
        ocr_pages = missed = 0
        can_ocr = opt.ocr and ocr_available()
        for page in doc:
            pno = page.number + 1
            heading = toc.get(pno, heading)
            data = page.get_text("dict", flags=pymupdf.TEXTFLAGS_DICT & ~pymupdf.TEXT_PRESERVE_IMAGES)
            sizes: dict[float, int] = {}
            paras: list[tuple[str, float]] = []
            for b in data["blocks"]:
                lines, top = [], 0.0
                for ln in b.get("lines", ()):
                    t = "".join(s["text"] for s in ln["spans"])
                    for s in ln["spans"]:
                        sizes[round(s["size"], 1)] = sizes.get(round(s["size"], 1), 0) + len(s["text"])
                        top = max(top, s["size"])
                    lines.append(t)
                if t := _clean(join_lines(lines)):
                    paras.append((t, top))
            body = max(sizes, key=sizes.get) if sizes else 0
            chars = 0
            for t, size in paras:
                chars += len(t)
                if size > body * 1.15 and len(t) < 140 and "\n" not in t.strip():
                    heading = t
                out.blocks.append(Block(t, heading=heading if heading != t else None, page=pno))
            sparse = chars < 40 and sum(c.isalnum() for t, _ in paras for c in t) < 12
            imgs = page.get_images(full=True) if sparse or (opt.figures and len(out.images)<MAX_FIGURES) else []
            if sparse and (imgs or page.get_drawings()):
                # A scanned page: the text only exists as pixels.
                if can_ocr and ocr_pages < opt.ocr_max_pages:
                    ocr_pages += 1
                    pix = page.get_pixmap(dpi=200, colorspace=pymupdf.csGRAY, alpha=False)
                    from PIL import Image

                    r = ocr(Image.frombytes("L", (pix.width, pix.height), pix.samples), opt.ocr_languages, pno)
                    if r:
                        out.ocr.append(r)
                        out.blocks.append(Block(r.text, kind="ocr", page=pno))
                else:
                    missed += 1
            elif opt.figures:
                for im in imgs[:20]:
                    if len(out.images) >= MAX_FIGURES:
                        break
                    if min(im[2], im[3]) >= MIN_FIGURE_PX:
                        try:
                            _figure(out, doc.extract_image(im[0])["image"], pno, opt, seen)
                        except Exception:
                            continue
        if missed:
            out.notes.append(f"{missed} scanned page{'s' if missed > 1 else ''} not read: " + ("above the page limit for text recognition" if can_ocr else "text recognition is off or not installed"))
        return out


def docx(path: Path, opt: Options) -> Extracted:
    import docx as _docx
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    try:
        d = _docx.Document(str(path))
    except Exception as exc:
        raise ExtractError("The Word document is damaged and could not be opened") from exc
    p = d.core_properties
    out = Extracted("document", title=p.title or None, meta={k: v for k, v in {"author": p.author}.items() if v})
    heading = None
    for el in d.element.body.iterchildren():
        if el.tag.endswith("}p"):
            para = Paragraph(el, d)
            t = _clean(para.text)
            if not t:
                continue
            style = (para.style.name if para.style is not None else "") or ""
            if style.startswith(("Heading", "Title")):
                heading = t
                out.title = out.title or (t if style == "Title" else None)
                out.blocks.append(Block(t))
            else:
                out.blocks.append(Block(t, heading=heading))
        elif el.tag.endswith("}tbl"):
            rows = [[_clean(c.text) for c in r.cells] for r in Table(el, d).rows[:500]]
            if any(any(r) for r in rows):
                out.blocks.append(Block("\n".join(" | ".join(r) for r in rows), kind="table", heading=heading))
    for s in d.sections:
        for part in (s.header, s.footer):
            if not part.is_linked_to_previous and (t := _clean("\n".join(x.text for x in part.paragraphs))):
                out.blocks.append(Block(t, heading="Header and footer"))
    seen: set[str] = set()
    for rel in list(d.part.rels.values()):
        if "image" in rel.reltype and not rel.is_external:
            _figure(out, rel.target_part.blob, None, opt, seen)
    return out


def _shapes(shapes, depth=0):
    for s in shapes:
        if s.shape_type == 6 and depth < 5:  # group
            yield from _shapes(s.shapes, depth + 1)
        else:
            yield s


def pptx(path: Path, opt: Options) -> Extracted:
    from pptx import Presentation

    try:
        prs = Presentation(str(path))
    except Exception as exc:
        raise ExtractError("The presentation is damaged and could not be opened") from exc
    out = Extracted("presentation", page_count=len(prs.slides), title=prs.core_properties.title or None)
    seen: set[str] = set()
    for n, slide in enumerate(prs.slides, 1):
        title = _clean(slide.shapes.title.text_frame.text) if slide.shapes.title is not None and slide.shapes.title.has_text_frame else None
        parts = []
        for s in _shapes(slide.shapes):
            if s.has_text_frame and (t := _clean(s.text_frame.text)):
                parts.append(t)
            elif getattr(s, "has_table", False) and s.has_table:
                parts.append("\n".join(" | ".join(_clean(c.text) for c in r.cells) for r in s.table.rows))
            elif opt.figures and s.shape_type == 13:
                try:
                    _figure(out, s.image.blob, n, opt, seen)
                except Exception:
                    pass
        if parts:
            out.blocks.append(Block("\n".join(parts), heading=title, page=n))
        if slide.has_notes_slide and (t := _clean(slide.notes_slide.notes_text_frame.text if slide.notes_slide.notes_text_frame else "")):
            out.blocks.append(Block(t, heading=f"{title or 'Slide'} (speaker notes)", page=n))
    return out


def _rows_to_blocks(out: Extracted, sheet: str, rows, page: int | None = None) -> None:
    """Keep the header with every group of rows so each chunk makes sense alone."""
    header: str | None = None
    buf: list[str] = []
    first = 1
    total = 0
    empty_run = 0
    for i, row in enumerate(rows, 1):
        cells = ["" if v is None else (f"{v:g}" if isinstance(v, float) else str(v)).strip() for v in row]
        if not any(cells):
            empty_run += 1
            if empty_run >= 2000:
                break
            continue
        empty_run = 0
        line = " | ".join(cells).strip(" |")
        total += len(line)
        if total > 1_500_000:
            out.notes.append(f"Sheet “{sheet}” is very large; only its first {i - 1} rows are searchable")
            break
        if header is None:
            header, first = line, i
            continue
        if not buf:
            first = i
        buf.append(line)
        if sum(map(len, buf)) > 900:
            out.blocks.append(Block("\n".join([header, *buf]), kind="table", heading=sheet, line=first, page=page))
            buf = []
    if buf or (header and not any(b.heading == sheet for b in out.blocks)):
        out.blocks.append(Block("\n".join([header or "", *buf]).strip(), kind="table", heading=sheet, line=first, page=page))


def xlsx(path: Path, opt: Options) -> Extracted:
    import openpyxl

    try:
        wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    except Exception as exc:
        raise ExtractError("The workbook is damaged and could not be opened") from exc
    out = Extracted("spreadsheet", page_count=len(wb.sheetnames), meta={"sheets": wb.sheetnames[:50]})
    try:
        for n, ws in enumerate(wb.worksheets, 1):
            ws.reset_dimensions()  # ignore stale, often huge worksheet dimensions
            _rows_to_blocks(out, ws.title, ws.iter_rows(values_only=True), n)
    finally:
        wb.close()
    return out


def xls(path: Path, opt: Options) -> Extracted:
    import xlrd

    try:
        wb = xlrd.open_workbook(str(path), on_demand=True, logfile=io.StringIO())
    except Exception as exc:
        raise ExtractError("The workbook is damaged and could not be opened") from exc
    out = Extracted("spreadsheet", page_count=wb.nsheets, meta={"sheets": wb.sheet_names()[:50]})

    def rows(ws):
        for r in range(ws.nrows):
            vals = []
            for c in ws.row(r):
                if c.ctype == xlrd.XL_CELL_DATE:
                    try:
                        vals.append(xlrd.xldate_as_datetime(c.value, wb.datemode).date().isoformat())
                        continue
                    except Exception:
                        pass
                vals.append(c.value)
            yield vals

    for n in range(wb.nsheets):
        ws = wb.sheet_by_index(n)
        _rows_to_blocks(out, ws.name, rows(ws), n + 1)
    return out


# -- Binary Word 97-2003 ------------------------------------------------------

def doc(path: Path, opt: Options) -> Extracted:
    """Read the text of a .doc through its piece table ([MS-DOC] 2.4.1)."""
    import olefile

    if not olefile.isOleFile(str(path)):
        head = path.open("rb").read(512).lstrip()
        if head.startswith(b"{\\rtf"):
            from .text import rtf

            return rtf(path, opt)
        raise ExtractError("This is not a Word 97–2003 document")
    try:
        with olefile.OleFileIO(str(path)) as ole:
            word = ole.openstream("WordDocument").read()
            flags = struct.unpack_from("<H", word, 0x0A)[0]
            if flags & 0x0100:
                raise ExtractError("The Word document is password-protected")
            table = ole.openstream("1Table" if flags & 0x0200 else "0Table").read()
            ccp = struct.unpack_from("<i", word, 0x4C)[0]
            fc_clx, lcb_clx = struct.unpack_from("<II", word, 0x01A2)
            clx = table[fc_clx : fc_clx + lcb_clx]
            pos = 0
            while pos < len(clx) and clx[pos] == 1:
                pos += 3 + struct.unpack_from("<H", clx, pos + 1)[0]
            if pos >= len(clx) or clx[pos] != 2:
                raise ExtractError("The Word document has no readable text")
            size = struct.unpack_from("<I", clx, pos + 1)[0]
            plc = clx[pos + 5 : pos + 5 + size]
            n = (size - 4) // 12
            cps = struct.unpack_from(f"<{n + 1}I", plc, 0)
            parts = []
            for i in range(n):
                fc = struct.unpack_from("<I", plc, 4 * (n + 1) + 8 * i + 2)[0]
                count = cps[i + 1] - cps[i]
                if fc & 0x40000000:
                    start = (fc & 0x3FFFFFFF) // 2
                    parts.append(word[start : start + count].decode("cp1252", "replace"))
                else:
                    parts.append(word[fc : fc + 2 * count].decode("utf-16-le", "replace"))
            text = "".join(parts)[: max(ccp, 0) or None]
    except ExtractError:
        raise
    except Exception as exc:
        raise ExtractError("The Word document is damaged and could not be read") from exc
    text = re.sub(r"\x13[^\x14\x15]*\x14?", "", text).replace("\x15", "")  # field codes
    text = text.replace("\x07", " | ").replace("\x0b", "\n").replace("\x0c", "\r")
    out = Extracted("document")
    for para in text.split("\r"):
        if t := _clean(re.sub(r"[\x00-\x08\x0e-\x1f]", "", para)):
            out.blocks.append(Block(t))
    return out


def ppt(path: Path, opt: Options) -> Extracted:
    """Read slide text from a PowerPoint 97-2003 file ([MS-PPT] text atoms)."""
    import olefile

    try:
        with olefile.OleFileIO(str(path)) as ole:
            data = ole.openstream("PowerPoint Document").read()
    except Exception as exc:
        raise ExtractError("The presentation is damaged and could not be opened") from exc
    out = Extracted("presentation")
    slides: list[list[str]] = []

    def walk(start: int, end: int, depth: int, target: list[str] | None) -> None:
        pos = start
        while pos + 8 <= end and depth < 12:
            ver, rtype, length = struct.unpack_from("<HHI", data, pos)
            body = pos + 8
            stop = min(body + length, end)
            if rtype == 1006:  # SlideContainer
                cur: list[str] = []
                slides.append(cur)
                walk(body, stop, depth + 1, cur)
            elif rtype == 1016:  # MainMaster holds only placeholder prompts
                pass
            elif ver & 0xF == 0xF:
                walk(body, stop, depth + 1, target)
            elif target is not None and rtype == 4000:
                target.append(data[body:stop].decode("utf-16-le", "replace"))
            elif target is not None and rtype == 4008:
                target.append(data[body:stop].decode("latin-1"))
            pos = stop if stop > pos else end

    walk(0, len(data), 0, None)
    if not any(slides):
        # Older writers keep slide text in the outline list instead.
        outline: list[str] = []
        slides = [outline]
        walk(0, len(data), 0, outline)
    n = 0
    for parts in slides:
        texts = [t for t in (_clean(p.replace("\r", "\n").replace("\x0b", "\n")) for p in parts) if t and t != "*"]
        n += 1
        if texts:
            out.blocks.append(Block("\n".join(texts), heading=texts[0].split("\n")[0][:120], page=n))
    out.page_count = n
    return out


def scanned(img_path: Path, opt: Options) -> Extracted:
    """A standalone image: described visually, and read with OCR."""
    img = open_image(img_path, opt.max_megapixels)
    info, rgb = describe(img)
    if opt.thumbnail:
        # Reuse the decoded pixels, while retaining the full resolution for OCR.
        from .images import save_thumbnail
        save_thumbnail(rgb.copy(), Path(opt.thumbnail))
    out = Extracted("image", images=[info])
    frames = min(getattr(img, "n_frames", 1), opt.ocr_max_pages or 1) if img.format == "TIFF" else 1
    out.page_count = frames if frames > 1 else None
    if opt.ocr and ocr_available() and (frames > 1 or min(rgb.size) >= 32):
        for i in range(frames):
            if i:
                img.seek(i)
                rgb = flatten(img)
            page = i + 1 if frames > 1 else None
            if r := ocr(rgb, opt.ocr_languages, page):
                out.ocr.append(r)
                out.blocks.append(Block(r.text, kind="ocr", page=page))
    elif opt.ocr and not ocr_available():
        out.notes.append("Text in this image was not read: Tesseract is not installed")
    return out
