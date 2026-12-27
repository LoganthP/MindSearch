"""Turn a file into text blocks and image descriptions."""

from __future__ import annotations

from pathlib import Path

from .base import CATEGORIES, EXT_CATEGORY, EXTRACTOR_VERSION, LANGUAGE_BY_EXT, Block, Extracted, ExtractError, ImageInfo, OcrPage, Options, Unsupported

__all__ = [
    "CATEGORIES", "EXT_CATEGORY", "EXTRACTOR_VERSION", "LANGUAGE_BY_EXT", "Block", "Extracted", "ExtractError", "ImageInfo",
    "OcrPage", "Options", "Unsupported", "extract_file", "presentation_format", "sniff_problem",
]

_ZIP = (b"PK\x03\x04", b"PK\x05\x06")
_OLE = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
_MAGIC: dict[str, tuple[bytes, ...]] = {
    ".pdf": (b"%PDF",), ".docx": _ZIP, ".pptx": _ZIP, ".xlsx": _ZIP, ".zip": _ZIP,
    ".doc": (_OLE, b"{\\rtf"), ".ppt": (_OLE,), ".xls": (_OLE, b"\x09\x08"),
    ".png": (b"\x89PNG",), ".jpg": (b"\xff\xd8\xff",), ".jpeg": (b"\xff\xd8\xff",), ".webp": (b"RIFF",), ".bmp": (b"BM",),
    ".tif": (b"II*\x00", b"MM\x00*", b"II+\x00"), ".tiff": (b"II*\x00", b"MM\x00*", b"II+\x00"),
}


def _describe_bytes(head: bytes) -> str:
    """Identify the likely real format from leading file bytes."""
    if not head:
        return "empty file"
    stripped = head.lstrip()
    low = stripped[:64].lower()
    if stripped.startswith(b"%PDF"):
        return "PDF document"
    if stripped.startswith(b"{\\rtf"):
        return "RTF document"
    if low.startswith((b"<!doctype html", b"<html", b"mime-version:")):
        return "HTML/MHTML web document"
    if low.startswith(b"<?xml"):
        return "XML document"
    if stripped[:1] in (b"{", b"["):
        return "JSON data"
    if head.startswith(b"\x89PNG"):
        return "PNG image"
    if head.startswith(b"\xff\xd8\xff"):
        return "JPEG image"
    if head.startswith((b"GIF87a", b"GIF89a")):
        return "GIF image"
    if head.startswith(b"BM"):
        return "BMP image"
    if head.startswith(b"RIFF") and head[8:12] == b"WEBP":
        return "WEBP image"
    if head.startswith(b"7z\xbc\xaf\x27\x1c"):
        return "7-Zip archive"
    if head.startswith(b"Rar!\x1a\x07"):
        return "RAR archive"
    if head.startswith(b"\x1f\x8b"):
        return "GZIP archive"
    if b"\x00" not in head[:256]:
        return "plain text"
    return "unrecognized binary format"


def presentation_format(path: Path) -> str:
    """Return the actual parser suffix, independent of the display filename."""
    import zipfile
    with path.open("rb") as stream:
        head = stream.read(512)
    if not head:
        raise ExtractError("The presentation file is empty. Restore a valid copy before retrying.")
    magic = head[:8]
    if magic.startswith(_ZIP):
        try:
            with zipfile.ZipFile(path) as package:
                names = {n.lower() for n in package.namelist()}
                if "ppt/presentation.xml" in names:
                    return ".pptx"
                if "word/document.xml" in names:
                    other, fix = "Word document", "rename it to .docx or export a PowerPoint copy"
                elif "xl/workbook.xml" in names:
                    other, fix = "Excel workbook", "rename it to .xlsx or export a PowerPoint copy"
                else:
                    other, fix = "ZIP archive", "rename it to .zip or extract the presentation inside"
                raise ExtractError(f"This is a {other} without a PowerPoint presentation. Please {fix}.")
        except zipfile.BadZipFile as exc:
            raise ExtractError("Damaged presentation package. Restore a copy or use Open and Repair in PowerPoint.") from exc
    if magic == _OLE:
        import olefile
        try:
            with olefile.OleFileIO(str(path)) as ole:
                if ole.exists("EncryptedPackage"):
                    raise ExtractError("Encrypted presentation. Save an unlocked copy to index it.")
                if ole.exists("PowerPoint Document"):
                    return ".ppt"
                if ole.exists("WordDocument"):
                    raise ExtractError("This is a legacy Word (.doc) file saved with a .ppt extension. Rename it to .doc or export a PowerPoint copy.")
                if ole.exists("Workbook") or ole.exists("Book"):
                    raise ExtractError("This is a legacy Excel (.xls) file saved with a .ppt extension. Rename it to .xls or export a PowerPoint copy.")
        except ExtractError:
            raise
        except (OSError, ValueError):
            pass
        raise ExtractError("Legacy Office container is missing the PowerPoint Document stream. Use Open and Repair in PowerPoint.")
    kind = _describe_bytes(head)
    raise ExtractError(f"PowerPoint signature missing (detected: {kind}). Check the file extension or export a new PPTX copy.")


def sniff_problem(path: Path) -> str | None:
    if path.suffix.lower() in (".ppt", ".pptx"):
        try:
            presentation_format(path)
        except ExtractError as exc:
            return str(exc)
        return None
    """Check that the contents match the extension before any parser runs."""
    magic = _MAGIC.get(path.suffix.lower())
    with open(path, "rb") as fh:
        head = fh.read(1024)
    if not head:
        return "The file is empty"
    if magic and not head.startswith(magic) and not (path.suffix.lower() == ".pdf" and b"%PDF" in head):
        return f"The contents do not match the {path.suffix.lower()} extension"
    return None


def _office_bomb(path: Path) -> bool:
    """Office files are ZIPs too; refuse ones that expand unreasonably."""
    import zipfile

    try:
        with zipfile.ZipFile(path) as z:
            infos = z.infolist()
            total = sum(i.file_size for i in infos)
            return total > 1 << 30 or (total > 100 << 20 and total / max(path.stat().st_size, 1) > 200) or len(infos) > 50_000
    except zipfile.BadZipFile:
        return False


def extract_file(path: Path, opt: Options) -> Extracted:
    from . import archive, office, text

    path = Path(path)
    ext = path.suffix.lower()
    cat = EXT_CATEGORY.get(ext)
    if cat is None:
        raise Unsupported(f"{ext or 'Files without an extension'} is not a supported type")
    original = ext
    if ext in (".ppt", ".pptx"):
        ext = presentation_format(path)
    elif problem := sniff_problem(path):
        raise ExtractError(problem)
    if ext in (".docx", ".pptx", ".xlsx") and _office_bomb(path):
        raise ExtractError("The file expands to an unreasonable size and was not opened")
    if cat == "image":
        return office.scanned(path, opt)
    if cat == "archive":
        if not opt.archives:
            raise Unsupported("Archive indexing is turned off")
        return archive.extract_zip(path, opt)
    if cat == "code":
        return text.code(path, opt)
    if cat == "data":
        return text.data(path, opt)
    if cat == "web":
        return text.html(path, opt)
    fn = {
        ".pdf": office.pdf, ".docx": office.docx, ".doc": office.doc, ".pptx": office.pptx, ".ppt": office.ppt,
        ".xlsx": office.xlsx, ".xls": office.xls, ".csv": text.csv_file, ".rtf": text.rtf, ".txt": text.plain,
        ".md": text.markdown, ".markdown": text.markdown,
    }[ext]
    result = fn(path, opt)
    if original != ext:
        result.meta["detected_format"] = ext
        result.notes.append(f"Read as {ext} using the internal file signature. Original unchanged.")
    return result
