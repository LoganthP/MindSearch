"""Shared types for extractors. Extractors run in a separate process."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

EXTRACTOR_VERSION = 1

CATEGORIES: dict[str, tuple[str, ...]] = {
    "document": (".pdf", ".docx", ".doc", ".txt", ".rtf", ".md", ".markdown"),
    "presentation": (".pptx", ".ppt"),
    "spreadsheet": (".xlsx", ".xls", ".csv"),
    "image": (".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff"),
    "web": (".html", ".htm"),
    "data": (".json", ".xml", ".yaml", ".yml"),
    "code": (".py", ".js", ".ts", ".jsx", ".tsx", ".java", ".c", ".h", ".cpp", ".hpp", ".cc", ".go", ".rs", ".sql", ".css"),
    "archive": (".zip",),
}
EXT_CATEGORY = {ext: cat for cat, exts in CATEGORIES.items() for ext in exts}
LANGUAGE_BY_EXT = {
    ".py": "Python", ".js": "JavaScript", ".jsx": "JavaScript", ".ts": "TypeScript", ".tsx": "TypeScript", ".java": "Java",
    ".c": "C", ".h": "C", ".cpp": "C++", ".hpp": "C++", ".cc": "C++", ".go": "Go", ".rs": "Rust", ".sql": "SQL", ".css": "CSS",
}


class ExtractError(Exception):
    """A problem worth showing to the user in plain words."""


class Unsupported(ExtractError):
    pass


@dataclass
class Block:
    text: str
    kind: str = "text"  # text | ocr | code | table
    heading: str | None = None
    page: int | None = None
    line: int | None = None  # 1-based first line in the original file
    member: str | None = None  # path inside an archive


@dataclass
class ImageInfo:
    width: int
    height: int
    format: str | None
    phash: str
    background: str | None
    palette: list[dict[str, Any]]
    pixels: bytes  # 224x224x3 uint8, ready for the image model
    source: str = "file"
    page: int | None = None
    taken_at: str | None = None
    meta: dict[str, Any] = field(default_factory=dict)


@dataclass
class OcrPage:
    page: int | None
    text: str
    confidence: float | None


@dataclass
class Extracted:
    category: str
    blocks: list[Block] = field(default_factory=list)
    images: list[ImageInfo] = field(default_factory=list)
    ocr: list[OcrPage] = field(default_factory=list)
    title: str | None = None
    page_count: int | None = None
    meta: dict[str, Any] = field(default_factory=dict)
    # Something the user should know although the file was indexed
    # ("3 entries skipped", "text recognition is off").
    notes: list[str] = field(default_factory=list)


@dataclass
class Options:
    ocr: bool = True
    ocr_languages: str = "eng"
    ocr_max_pages: int = 40
    max_megapixels: int = 80
    archives: bool = True
    archive_max_bytes: int = 200 << 20
    archive_max_entries: int = 2000
    archive_max_depth: int = 2
    archive_entry_seconds: int = 60
    progress_path: str | None = None
    figures: bool = True
    thumbnail: str | None = None
    max_chars: int = 5_000_000
