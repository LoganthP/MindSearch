"""Build sample-library/ from scripts/sample.

    python scripts/make_sample_library.py [target]

Needs reportlab, and optionally Playwright with Chrome (screenshots) and
LibreOffice (pre-2007 Office files). The result is committed to the
repository, so this only has to run when the texts change.
"""

from __future__ import annotations

import csv
import os
import random
import shutil
import subprocess
import sys
import tempfile
import zipfile
from datetime import datetime, timedelta
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

sys.path.insert(0, str(Path(__file__).parent))
from sample import shots, texts as T  # noqa: E402

ROOT = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).parents[1] / "sample-library").resolve()
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf"


def out(rel: str) -> Path:
    p = ROOT / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    return p


def pdf(rel: str, title: str, pages: list, figure: Path | None = None) -> None:
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.lib.units import cm
    from reportlab.platypus import Image as RLImage, PageBreak, Paragraph, SimpleDocTemplate, Spacer

    st = getSampleStyleSheet()
    body = st["BodyText"]
    body.fontSize, body.leading = 11.5, 17
    flow = [Paragraph(title, st["Title"]), Spacer(1, 14)]
    for i, (h, t) in enumerate(pages):
        if i and i % 2 == 0:
            flow.append(PageBreak())
        flow += [Paragraph(h, st["Heading2"]), Paragraph(t, body), Spacer(1, 12)]
        if figure and i == 2:
            flow += [RLImage(str(figure), 15 * cm, 8 * cm), Spacer(1, 12)]
    SimpleDocTemplate(str(out(rel)), pagesize=A4, title=title, author="MindSearch sample library", leftMargin=2.3 * cm, rightMargin=2.3 * cm, invariant=1).build(flow)


def docx(rel: str, title: str, sections: list, table: list | None) -> None:
    import docx as D

    d = D.Document()
    d.core_properties.title, d.core_properties.author = title, "MindSearch sample library"
    d.add_heading(title, 0)
    for h, t in sections:
        d.add_heading(h, 1)
        d.add_paragraph(t)
    if table:
        t = d.add_table(rows=0, cols=len(table[0]), style="Light Grid Accent 1")
        for r in table:
            cells = t.add_row().cells
            for c, v in zip(cells, r):
                c.text = v
    d.save(out(rel))


def pptx(rel: str, slides: list) -> None:
    from pptx import Presentation

    p = Presentation()
    for i, (title, points, notes) in enumerate(slides):
        s = p.slides.add_slide(p.slide_layouts[0 if i == 0 else 1])
        s.shapes.title.text = title
        s.placeholders[1].text = "\n".join(points)
        if notes:
            s.notes_slide.notes_text_frame.text = notes
    p.core_properties.title = slides[0][0]
    p.save(out(rel))


def xlsx(rel: str, sheets: dict) -> None:
    import openpyxl

    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    for name, rows in sheets.items():
        ws = wb.create_sheet(name)
        for r in rows:
            ws.append(r)
    wb.save(out(rel))


def html(rel: str, title: str, sections: list) -> None:
    b = "".join(f"<h2>{h}</h2><p>{t}</p>" for h, t in sections)
    out(rel).write_text(f"<!doctype html><html lang='en'><head><meta charset='utf-8'><title>{title}</title><style>body{{font-family:serif}}</style><script>window.neverRun = true</script></head><body><h1>{title}</h1>{b}</body></html>", "utf-8")


def rtf(rel: str, paras: list) -> None:
    out(rel).write_text(r"{\rtf1\ansi\deff0{\fonttbl{\f0 Georgia;}}\f0\fs24 " + r"\par\par ".join(paras) + "}", "ascii")


def scan(lines: list[tuple[str, int]], seed: int, size=(1240, 1100)) -> Image.Image:
    """A page that exists only as pixels: rotated, uneven and noisy."""
    rnd = random.Random(seed)
    im = Image.new("L", size, 246)
    d = ImageDraw.Draw(im)
    y = 80
    for text, px in lines:
        d.text((90, y), text, fill=38, font=ImageFont.truetype(FONT, px))
        y += int(px * 1.75)
    im = im.rotate(rnd.uniform(-0.8, 0.8), expand=False, fillcolor=246, resample=Image.Resampling.BICUBIC)
    noise = Image.effect_noise(size, 16)
    im = Image.blend(im, noise, 0.08).filter(ImageFilter.GaussianBlur(0.5))
    return im


def legacy() -> None:
    soffice = shutil.which("soffice") or shutil.which("libreoffice")
    if not soffice:
        print("LibreOffice not found: skipping .doc, .ppt and .xls")
        return
    import docx as D
    import openpyxl
    from pptx import Presentation

    with tempfile.TemporaryDirectory() as tmp:
        t = Path(tmp)
        d = D.Document()
        d.add_heading(T.LEGACY_DOC[0], 1)
        for p in T.LEGACY_DOC[1]:
            d.add_paragraph(p)
        d.save(t / "Club minutes 2019.docx")
        pr = Presentation()
        for title, text in T.LEGACY_PPT:
            s = pr.slides.add_slide(pr.slide_layouts[1])
            s.shapes.title.text, s.placeholders[1].text = title, text
        pr.save(t / "Biology revision.pptx")
        wb = openpyxl.Workbook()
        wb.active.title = "Stock"
        for r in T.LEGACY_XLS:
            wb.active.append(r)
        wb.save(t / "Lab equipment.xlsx")
        for name, ext in (("Club minutes 2019.docx", "doc"), ("Biology revision.pptx", "ppt"), ("Lab equipment.xlsx", "xls")):
            subprocess.run([soffice, "--headless", "--convert-to", ext, "--outdir", str(out("Archive/x").parent), str(t / name)], check=True, capture_output=True, env={**os.environ, "HOME": tmp})


def screenshots() -> None:
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        b = p.chromium.launch(channel="chrome")
        for rel, (w, h, page) in shots.SHOTS.items():
            pg = b.new_page(viewport={"width": w, "height": h})
            pg.set_content(page)
            pg.screenshot(path=str(out(rel)))
            pg.close()
        b.close()


def main() -> None:
    screenshots()
    pdf("Final Year Project/Proposal.pdf", T.PROPOSAL["title"], T.PROPOSAL["pages"], out("Final Year Project/Architecture.png"))
    pdf("Final Year Project/Proposal (cloud alternative).pdf", T.PROPOSAL_ALT["title"], T.PROPOSAL_ALT["pages"])
    for rel, (title, pages) in T.PDF.items():
        pdf(rel, title, pages)
    for rel, args in T.DOCX.items():
        docx(rel, *args)
    for group in (T.MD, T.TXT, T.CODE, T.DATA):
        for rel, text in group.items():
            out(rel).write_text(text, "utf-8", newline="\n")
    for rel, (title, sections) in T.HTML.items():
        html(rel, title, sections)
    for rel, paras in T.RTF.items():
        rtf(rel, paras)
    for rel, slides in T.SLIDES.items():
        pptx(rel, slides)
    for rel, sheets in T.SHEETS.items():
        xlsx(rel, sheets)
    for rel, rows in T.CSV.items():
        with open(out(rel), "w", newline="", encoding="utf-8") as fh:
            csv.writer(fh).writerows(rows)
    out("Final Year Project/requirements.txt").write_text("tensorflow==2.15.0\nnumpy==1.26.4\npillow==10.3.0\n")
    legacy()

    # Scans: text that exists only as an image
    scan([("SRI LAKSHMI HARDWARE", 44), ("12 Station Road, Mysuru", 26), ("Bill no. 4471      Date 09-03-2025", 28), ("", 20), ("Ceiling fan 1200 mm          1    2,450.00", 28), ("Regulator, five step         1      310.00", 28), ("Copper wire 2.5 sq mm      20 m     940.00", 28), ("", 20), ("Total paid in cash             Rs 3,700.00", 32), ("Goods once sold are exchanged within 7 days", 24)], 3).save(out("Scans/scan0007.png"))
    letter = scan([("NORTHFIELD INSTRUMENTS", 42), ("Bengaluru", 26), ("", 16), ("To whom it may concern", 30), ("", 12), ("This certifies that the student named below completed", 28), ("an internship in the signal processing group from", 28), ("1 August to 26 September 2025. The work on an", 28), ("adaptive threshold detector was of high quality.", 28), ("", 16), ("Certificate reference NI-2025-0388", 28), ("Sunita Iyer, Group Lead", 28)], 5)
    letter.convert("RGB").save(out("Scans/scan0012.pdf"), resolution=150)

    # Duplicates: one exact copy, one resized and recompressed photograph
    shutil.copyfile(out("Final Year Project/Proposal.pdf"), out("Archive/Proposal copy.pdf"))
    photos = sorted((ROOT / "Photos").glob("IMG_*.jpg"))
    if photos:
        src = Image.open(ROOT / "Photos" / "IMG_2164.jpg")
        src.resize((720, 480), Image.Resampling.LANCZOS).save(out("Archive/red cup small.jpg"), quality=70)

    with zipfile.ZipFile(out("Archive/Old coursework.zip"), "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("essays/Silk road.txt", "Caravans rarely travelled the whole way from Chang'an to the Mediterranean. Goods changed hands at oasis towns such as Samarkand and Kashgar, and prices rose at every stop. Paper, printing and the plague moved along the same tracks as silk and spices.")
        z.writestr("lab/Pendulum.txt", "The period of a simple pendulum depends on its length and on gravity, not on the mass of the bob. With a length of 0.994 metres one swing took 2.00 seconds, which gives g as 9.81 metres per second squared.")
        z.writestr("installer.exe", b"MZ not a real program")

    # Files that must fail politely
    out("Damaged/broken report.pdf").write_bytes(b"%PDF-1.7\nthis file was cut off")
    whole = out("Personal/Hampi trip.docx").read_bytes()
    out("Damaged/half a document.docx").write_bytes(whole[: len(whole) // 2])
    out("Damaged/not really a picture.png").write_text("This is text with the wrong extension.")
    out("Damaged/empty.txt").write_text("")
    out("Damaged/firmware.bin").write_bytes(bytes(range(256)) * 4)
    set_dates()
    print(f"{sum(1 for p in ROOT.rglob('*') if p.is_file())} files in {ROOT}")


def set_dates() -> None:
    """Spread modification times over two years so time filters have work to do."""
    now = datetime(2026, 12, 20, 11, 0)
    rnd = random.Random(11)
    folders = {"Final Year Project": (20, 120), "Internship": (430, 500), "Study": (150, 400), "Research": (60, 300), "Security notes": (90, 260), "Personal": (5, 200), "Code": (30, 420), "Screenshots": (3, 90), "Scans": (100, 420), "Photos": (200, 720), "Archive": (500, 730), "Damaged": (300, 310)}
    for p in sorted(ROOT.rglob("*")):
        if p.is_file():
            lo, hi = folders.get(p.relative_to(ROOT).parts[0], (1, 30))
            t = (now - timedelta(days=rnd.uniform(lo, hi))).timestamp()
            os.utime(p, (t, t))


if __name__ == "__main__":
    main() if "--dates" not in sys.argv else set_dates()
