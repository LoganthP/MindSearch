"""Image decoding, perceptual hashing, colours and local OCR."""

from __future__ import annotations

import io
import math
import os
import shutil
import sys
import warnings
import threading
from functools import lru_cache
from importlib.util import find_spec
from pathlib import Path

import numpy as np
from PIL import ExifTags, Image, ImageOps

from .base import ExtractError, ImageInfo, OcrPage

CLIP_SIZE = 224
ALLOWED_FORMATS = ("PNG", "JPEG", "WEBP", "BMP", "TIFF", "MPO")

# Named reference colours in sRGB. Used to answer "with a blue background".
COLOURS = {
    "black": (18, 18, 20), "white": (245, 245, 245), "grey": (128, 128, 128), "red": (205, 40, 40), "orange": (235, 130, 35),
    "yellow": (238, 205, 60), "green": (60, 150, 70), "teal": (30, 140, 140), "blue": (45, 95, 205), "purple": (120, 60, 180),
    "pink": (230, 130, 175), "brown": (120, 78, 48), "beige": (222, 205, 175),
    # Extra anchors so dark and light tints keep their hue.
    "blue ": (20, 32, 72), "blue  ": (140, 180, 235), "purple ": (45, 28, 80), "green ": (25, 60, 35), "red ": (90, 20, 25),
    "purple  ": (180, 150, 235), "green  ": (170, 215, 165), "brown ": (60, 40, 26), "grey ": (70, 72, 76), "grey  ": (190, 192, 195),
}


def _lab(rgb: np.ndarray) -> np.ndarray:
    c = rgb.astype(np.float64) / 255
    c = np.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)
    xyz = c @ np.array([[0.4124, 0.2126, 0.0193], [0.3576, 0.7152, 0.1192], [0.1805, 0.0722, 0.9505]])
    xyz = xyz / np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16 / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


_NAMES = [n.strip() for n in COLOURS]
_ANCHORS = _lab(np.array(list(COLOURS.values())))
_UNIQUE = list(dict.fromkeys(_NAMES))


def _name_colours(pixels: np.ndarray) -> np.ndarray:
    d = ((_lab(pixels)[:, None, :] - _ANCHORS[None]) ** 2).sum(-1)
    idx = np.array([_UNIQUE.index(n) for n in _NAMES])
    return idx[d.argmin(1)]


def colours(img: Image.Image) -> tuple[str | None, list[dict]]:
    """Share of each named colour, and the background if the border is mostly one colour."""
    small = np.asarray(img.convert("RGB").resize((48, 48), Image.Resampling.BILINEAR))
    names = _name_colours(small.reshape(-1, 3)).reshape(48, 48)
    counts = np.bincount(names.ravel(), minlength=len(_UNIQUE)) / names.size
    palette = [{"name": _UNIQUE[i], "share": round(float(counts[i]), 3)} for i in counts.argsort()[::-1] if counts[i] >= 0.05]
    border = np.concatenate([names[:4].ravel(), names[-4:].ravel(), names[4:-4, :4].ravel(), names[4:-4, -4:].ravel()])
    bc = np.bincount(border, minlength=len(_UNIQUE)) / border.size
    return (_UNIQUE[int(bc.argmax())] if bc.max() >= 0.55 else None), palette


def _dct_matrix(n: int) -> np.ndarray:
    k = np.arange(n)[:, None]
    m = np.cos(math.pi * (2 * np.arange(n) + 1) * k / (2 * n)) * math.sqrt(2 / n)
    m[0] /= math.sqrt(2)
    return m


_DCT = _dct_matrix(32)


def phash(img: Image.Image) -> str:
    """64-bit perceptual hash (DCT). Small Hamming distance means near-duplicate."""
    g = np.asarray(img.convert("L").resize((32, 32), Image.Resampling.LANCZOS), dtype=np.float64)
    low = (_DCT @ g @ _DCT.T)[:8, :8].ravel()
    bits = low > np.median(low[1:])
    return f"{int(''.join('1' if b else '0' for b in bits), 2):016x}"


def flatness(img: Image.Image) -> float:
    """Share of the picture where neighbouring pixels are the same colour.

    Screens, diagrams and scans are mostly flat; photographs hardly are."""
    a = np.asarray(img.convert("L").resize((256, 256), Image.Resampling.NEAREST), dtype=np.int16)
    same = (np.abs(np.diff(a, axis=1))[:-1] <= 1) & (np.abs(np.diff(a, axis=0))[:, :-1] <= 1)
    return round(float(same.mean()), 3)


def open_image(source: Path | bytes, max_megapixels: int) -> Image.Image:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            img = Image.open(io.BytesIO(source) if isinstance(source, bytes) else source, formats=ALLOWED_FORMATS)
            # The header is enough to refuse decompression bombs before decoding.
            if img.width * img.height > max_megapixels * 1_000_000:
                raise ExtractError(f"Image is {img.width}×{img.height}, above the {max_megapixels} megapixel limit")
            img.draft("RGB", (2400, 2400))
            img.load()
    except ExtractError:
        raise
    except Exception as exc:
        raise ExtractError("The image is damaged or is not really an image") from exc
    return img


def flatten(img: Image.Image) -> Image.Image:
    img = ImageOps.exif_transpose(img)
    if img.mode in ("RGBA", "LA", "PA") or (img.mode == "P" and "transparency" in img.info):
        rgba = img.convert("RGBA")
        base = Image.new("RGB", rgba.size, (255, 255, 255))
        base.paste(rgba, mask=rgba.getchannel("A"))
        return base
    if img.mode.startswith("I;16") or img.mode in ("I", "F"):
        a = np.asarray(img, dtype=np.float32)
        a = (a - a.min()) / max(float(a.max() - a.min()), 1e-6) * 255
        return Image.fromarray(a.astype(np.uint8)).convert("RGB")
    return img.convert("RGB")


def clip_pixels(img: Image.Image) -> bytes:
    """Shortest side to 224, centre crop. Wide screenshots keep more of their sides."""
    w, h = img.size
    ratio = max(w, h) / min(w, h)
    if ratio > 1.25:
        # Squeeze moderately instead of cropping away the ends.
        target = 1.25
        img = img.resize((round(h * target), h) if w > h else (w, round(w * target)), Image.Resampling.BICUBIC)
        w, h = img.size
    s = CLIP_SIZE / min(w, h)
    img = img.resize((max(CLIP_SIZE, round(w * s)), max(CLIP_SIZE, round(h * s))), Image.Resampling.BICUBIC)
    l, t = (img.width - CLIP_SIZE) // 2, (img.height - CLIP_SIZE) // 2
    return img.crop((l, t, l + CLIP_SIZE, t + CLIP_SIZE)).tobytes()


def _exif(img: Image.Image) -> tuple[str | None, dict]:
    meta: dict = {}
    taken = None
    try:
        exif = img.getexif()
        base = {ExifTags.TAGS.get(k, str(k)): v for k, v in exif.items()}
        sub = {ExifTags.TAGS.get(k, str(k)): v for k, v in exif.get_ifd(ExifTags.IFD.Exif).items()}
        for key in ("Make", "Model", "Software"):
            if isinstance(base.get(key), str):
                meta[key.lower()] = base[key].strip("\x00 ")[:120]
        raw = sub.get("DateTimeOriginal") or base.get("DateTime")
        if isinstance(raw, str) and len(raw) >= 19 and raw[:4].isdigit() and raw[:4] != "0000":
            taken = raw[:10].replace(":", "-") + "T" + raw[11:19]
        # GPS position is deliberately not stored.
    except Exception:
        pass
    return taken, meta


def describe(img: Image.Image, source: str = "file", page: int | None = None) -> tuple[ImageInfo, Image.Image]:
    w, h = img.size
    taken, meta = _exif(img)
    fmt = img.format
    rgb = flatten(img)
    if rgb.size != (w, h) and rgb.size == (h, w):
        w, h = h, w
    bg, palette = colours(rgb)
    meta["flat"] = flatness(rgb)
    return (
        ImageInfo(width=w, height=h, format=fmt, phash=phash(rgb), background=bg, palette=palette, pixels=clip_pixels(rgb), source=source, page=page, taken_at=taken, meta=meta),
        rgb,
    )


# -- OCR --------------------------------------------------------------------

def tesseract_path() -> str | None:
    found = os.environ.get("TESSERACT_CMD") or shutil.which("tesseract")
    if found:
        return found
    if sys.platform == "win32":
        for base in (os.environ.get("MINDSEARCH_BUNDLE_DIR"), os.environ.get("ProgramFiles"), os.environ.get("LOCALAPPDATA")):
            if base:
                for p in (Path(base) / "Tesseract-OCR" / "tesseract.exe", Path(base) / "Programs" / "Tesseract-OCR" / "tesseract.exe"):
                    if p.exists():
                        return str(p)
    return None


@lru_cache(maxsize=1)
def embedded_data() -> Path | None:
    root = os.environ.get("MINDSEARCH_BUNDLE_DIR")
    if not root:
        return None
    data = Path(root) / "ocr-data"
    if (data/"eng.traineddata").is_file() and find_spec("tesserocr") is not None:
        return data
    return None


def ocr_available() -> bool:
    return bool(tesseract_path() or embedded_data())


_ocr_lock = threading.Lock()


@lru_cache(maxsize=1)
def _ocr_engine(directory: Path, languages: str):
    from tesserocr import PyTessBaseAPI
    return PyTessBaseAPI(path=str(directory), lang=languages)


def _embedded_words(image, directory: Path, languages: str, psm: int):
    # Tesseract owns mutable image state. Reuse one session per process and
    # clear all page-specific data before handing it to another request.
    with _ocr_lock:
        engine = _ocr_engine(directory, languages)
        try:
            engine.SetPageSegMode(psm)
            engine.SetImage(image)
            if not engine.Recognize(60_000):
                raise ExtractError("Text recognition exceeded its one-minute page limit")
            rows = engine.GetTSVText(0).splitlines()
        finally:
            engine.Clear()
            engine.ClearAdaptiveClassifier()
    fields = {"block_num":2, "par_num":3, "line_num":4, "left":6, "top":7, "height":9}
    data = {k:[] for k in (*fields,"conf","text")}
    for row in rows:
        cols = row.split("\t",11)
        if len(cols)!=12 or cols[0]!="5":
            continue
        for key,i in fields.items():
            data[key].append(int(cols[i]))
        data["conf"].append(float(cols[10]))
        data["text"].append(cols[11])
    return data


def _reflow(lines: list[str]) -> str:
    """Join wrapped prose. A new row starts with a capital or a number."""
    out = lines[0]
    for prev, ln in zip(lines, lines[1:]):
        out += (" " if len(prev) >= 30 and ln[:1].islower() else "\n") + ln
    return out


def _layout(lines: dict[tuple, list[str]], boxes: dict[tuple, list[int]]) -> str:
    """Rebuild rows and paragraphs from recognised lines.

    Tables and receipts come back as separate columns. Short pieces at the same
    height are one row; long pieces side by side are columns of prose and stay
    apart."""
    rows: list[list[tuple]] = []
    for k in lines:
        mid, height = (boxes[k][1] + boxes[k][2]) / 2, boxes[k][2] - boxes[k][1]
        home = None
        if len(lines[k]) <= 6:
            for r in rows:
                f = r[0]
                if f[0] != k[0] and len(lines[f]) <= 6 and abs((boxes[f][1] + boxes[f][2]) / 2 - mid) < 0.5 * min(height, boxes[f][2] - boxes[f][1]):
                    home = r
                    break
        home.append(k) if home else rows.append([k])
    out: list[str] = []
    para: list[str] = []
    last = None
    for r in rows:
        r.sort(key=lambda k: boxes[k][0])
        text = "  ".join(" ".join(lines[k]) for k in r)
        if len(r) > 1 or r[0][:2] != last:
            if para:
                out.append(_reflow(para))
            para = []
        para.append(text)
        last = r[0][:2] if len(r) == 1 else None
    if para:
        out.append(_reflow(para))
    return "\n".join(out)


def ocr(img: Image.Image, languages: str, page: int | None = None) -> OcrPage | None:
    """Recognise text. Returns None when nothing legible was found."""
    cmd = tesseract_path()
    data = embedded_data() if not cmd else None
    if cmd:
        import pytesseract
        pytesseract.pytesseract.tesseract_cmd = cmd
    elif data is None:
        return None
    g = img.convert("L")
    long_side = max(g.size)
    g = ImageOps.autocontrast(g, cutoff=1)
    if long_side < 2400:
        f = min(3.0, 2400 / long_side)
        g = g.resize((round(g.width * f), round(g.height * f)), Image.Resampling.LANCZOS)
    elif long_side > 4000:
        g.thumbnail((4000, 4000), Image.Resampling.LANCZOS)
    # Tesseract expects dark text on a light page.
    if np.asarray(g).mean() < 110:
        g = ImageOps.invert(g)
    def recognise(psm: int) -> tuple[str, list[float], float]:
        try:
            if data is not None:
                d = _embedded_words(g,data,languages,psm)
            else:
                d = pytesseract.image_to_data(g, lang=languages, config=f"--psm {psm}", output_type=pytesseract.Output.DICT, timeout=60)
        except RuntimeError as exc:
            raise ExtractError(f"Text recognition failed: {str(exc)[:160]}") from exc
        lines: dict[tuple, list[str]] = {}
        boxes: dict[tuple, list[int]] = {}
        confs: list[float] = []
        for i, word in enumerate(d["text"]):
            conf = float(d["conf"][i])
            if not word.strip() or conf < 45:
                continue
            k = (d["block_num"][i], d["par_num"][i], d["line_num"][i])
            lines.setdefault(k, []).append(word)
            b = boxes.setdefault(k, [d["left"][i], d["top"][i], d["top"][i] + d["height"][i]])
            b[0], b[1], b[2] = min(b[0], d["left"][i]), min(b[1], d["top"][i]), max(b[2], d["top"][i] + d["height"][i])
            confs.append(conf)
        return _layout(lines, boxes), confs, len(confs) / max(len(lines), 1)

    text, confs, per_line = recognise(3)
    if len(confs) >= 8 and per_line < 7:
        # Short lines suggest a receipt, form or table, which the row-wise
        # mode often reads more completely.
        t2, c2, _ = recognise(4)
        if sum(c2) > sum(confs):
            text, confs = t2, c2
    letters = sum(c.isalnum() for c in text)
    # Photographs often yield a few stray glyphs; they are noise, not text.
    if letters < 6 or (letters < 25 and float(np.mean(confs)) < 75):
        return None
    return OcrPage(page=page, text=text, confidence=round(float(np.mean(confs)), 1))


def save_thumbnail(img, target):
    import os
    if target.exists():
        return
    try:
        img.thumbnail((640, 640))
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(f".{os.getpid()}.tmp")
        img.save(tmp, "WEBP", quality=75, method=1)
        tmp.replace(target)
    except OSError:
        pass
