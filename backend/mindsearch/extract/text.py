"""Plain text, Markdown, HTML, RTF, CSV, structured data and source code."""

from __future__ import annotations

import csv
import io
import json
import re
from pathlib import Path

from .base import LANGUAGE_BY_EXT, Block, Extracted, ExtractError, Options
from .office import _rows_to_blocks


def decode(raw: bytes) -> str:
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        return raw.decode("utf-16", "replace")
    try:
        return raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        pass
    if b"\x00" in raw[:4096]:
        raise ExtractError("This file contains binary data, not text")
    from charset_normalizer import from_bytes

    best = from_bytes(raw[:200_000]).best()
    return raw.decode(best.encoding if best else "latin-1", "replace")


def read(path: Path, opt: Options) -> str:
    raw = path.read_bytes()
    return decode(raw)[: opt.max_chars].replace("\r\n", "\n").replace("\r", "\n")


def plain(path: Path, opt: Options) -> Extracted:
    out = Extracted("document")
    line = 1
    for para in re.split(r"(\n\s*\n)", read(path, opt)):
        if para.strip():
            lead = len(para) - len(para.lstrip("\n"))
            out.blocks.append(Block(para.strip(), line=line + lead))
        line += para.count("\n")
    return out


def markdown(path: Path, opt: Options) -> Extracted:
    out = Extracted("document")
    heading, buf, start, fence = None, [], 1, False

    def flush():
        if t := "\n".join(buf).strip():
            out.blocks.append(Block(t, heading=heading, line=start))
        buf.clear()

    for n, line in enumerate(read(path, opt).split("\n"), 1):
        if line.lstrip().startswith("```"):
            fence = not fence
        m = None if fence else re.match(r"(#{1,6})\s+(.+?)\s*#*$", line)
        if m:
            flush()
            heading = m[2]
            out.title = out.title or (heading if len(m[1]) == 1 else None)
            start = n
            buf.append(heading)
        elif not line.strip() and not fence:
            flush()
            start = n + 1
        else:
            if not buf:
                start = n
            buf.append(line)
    flush()
    return out


def html(path: Path, opt: Options) -> Extracted:
    from bs4 import BeautifulSoup

    soup = BeautifulSoup(read(path, opt), "lxml")
    for tag in soup(["script", "style", "noscript", "template", "svg", "iframe", "object"]):
        tag.decompose()
    out = Extracted("web", title=soup.title.get_text(strip=True) if soup.title else None)
    heading = None
    for el in soup.find_all(["h1", "h2", "h3", "h4", "p", "li", "pre", "td", "th", "blockquote", "figcaption", "dt", "dd"]):
        if el.name in ("p", "li", "td", "blockquote", "dd") and el.find(["p", "li", "pre", "table"]):
            continue
        t = re.sub(r"[ \t]+", " ", el.get_text(" ", strip=True))
        if not t:
            continue
        if el.name[0] == "h" and el.name[1:].isdigit():
            heading = t
        out.blocks.append(Block(t, heading=heading if heading != t else None))
    if not out.blocks and (t := soup.get_text(" ", strip=True)):
        out.blocks.append(Block(t))
    return out


def rtf(path: Path, opt: Options) -> Extracted:
    from striprtf.striprtf import rtf_to_text

    raw = path.read_bytes()
    if not raw.lstrip().startswith(b"{\\rtf"):
        raise ExtractError("This is not a rich text document")
    try:
        t = rtf_to_text(raw.decode("latin-1"), errors="ignore")
    except Exception as exc:
        raise ExtractError("The rich text document is damaged") from exc
    return Extracted("document", blocks=[Block(p.strip()) for p in t.split("\n") if p.strip()])


def csv_file(path: Path, opt: Options) -> Extracted:
    text = read(path, opt)
    try:
        dialect = csv.Sniffer().sniff(text[:8192], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    out = Extracted("spreadsheet")
    try:
        _rows_to_blocks(out, path.stem, csv.reader(io.StringIO(text), dialect))
    except csv.Error as exc:
        raise ExtractError(f"The CSV file could not be read: {exc}") from exc
    return out


def data(path: Path, opt: Options) -> Extracted:
    text = read(path, opt)
    out = Extracted("data")
    if path.suffix.lower() == ".json" and text.count("\n") < 5 and len(text) < 2_000_000:
        # One-line JSON is unreadable in a snippet; use an indented copy.
        try:
            text = json.dumps(json.loads(text), indent=1, ensure_ascii=False)
        except (ValueError, RecursionError):
            out.notes.append("Not valid JSON; indexed as plain text")
    lines = text.split("\n")
    for i in range(0, len(lines), 40):
        if t := "\n".join(lines[i : i + 40]).strip("\n"):
            out.blocks.append(Block(t, kind="code", line=i + 1))
    return out


_DEF = {
    "Python": r"^(?:async\s+def|def|class)\s+(\w+)",
    "JavaScript": r"^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|interface|type|enum)\s+(\w+)",
    "Java": r"^\s{0,4}(?:public|private|protected|static|final|abstract|\s)*(?:class|interface|enum|[\w<>\[\], ]+)\s+(\w+)\s*(?:\(|\{|extends|implements)",
    "C": r"^(?!\s|#|//|return|if|for|while|else)(?:[\w:*&<>,~ ]+\s+[*&]?)([\w:~]+)\s*\(",
    "Go": r"^(?:func\s+(?:\([^)]*\)\s*)?|type\s+)(\w+)",
    "Rust": r"^\s{0,4}(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:fn|struct|enum|trait|impl(?:<[^>]*>)?|mod)\s+(\w+)",
    "SQL": r"(?i)^(?:create|alter)\s+(?:or\s+replace\s+)?(?:table|view|function|procedure|index|trigger)\s+(?:if\s+not\s+exists\s+)?([\w.\"]+)",
    "CSS": r"^([.#@:\w][^{]{0,80}?)\s*\{",
}
_DEF["TypeScript"] = _DEF["JavaScript"]
_DEF["C++"] = _DEF["C"]


def code(path: Path, opt: Options) -> Extracted:
    lang = LANGUAGE_BY_EXT.get(path.suffix.lower(), "Text")
    pat = re.compile(_DEF.get(lang, r"(?!x)x"))
    out = Extracted("code", meta={"language": lang})
    buf: list[str] = []
    name: str | None = None
    start = 1

    def flush():
        if t := "\n".join(buf).strip("\n"):
            if t.strip():
                out.blocks.append(Block(t, kind="code", heading=name, line=start))
        buf.clear()

    for n, line in enumerate(read(path, opt).split("\n"), 1):
        m = pat.match(line)
        # Start a new block at each definition, and split very long ones.
        if (m and sum(map(len, buf)) > 60) or len(buf) >= 60:
            carry = []
            while m and buf and re.match(r"\s*(?:@|//|/\*|\*|#(?!include|define)|--)", buf[-1]):
                carry.insert(0, buf.pop())  # comments and decorators belong to what follows
            flush()
            start = n - len(carry)
            buf.extend(carry)
        if m:
            name = m[1].strip()
        buf.append(line[:2000])
    flush()
    return out
