"""Chunking, tokenising and snippets."""

from __future__ import annotations

import re
from functools import lru_cache
from dataclasses import dataclass

from .extract.base import Block

TARGET_WORDS = 170
MAX_WORDS = 230
OVERLAP_WORDS = 35

STOPWORDS = frozenset(
    """a about above after again against all also am an and any are aren't as at be because been before being below between both
    but by can cannot could couldn't did didn't do does doesn't doing don't down during each few for from further had hadn't has
    hasn't have haven't having he her here hers herself him himself his how i if in into is isn't it its itself just let me more
    most my myself no nor not now of off on once only or other our ours ourselves out over own per same she should shouldn't so some
    such than that the their theirs them themselves then there these they this those through to too under until up us very was
    wasn't we were weren't what when where which while who whom why will with won't would wouldn't you your yours yourself
    yourselves""".split()
)
WORD = re.compile(r"[^\W_]+(?:['’][^\W_]+)?")


@dataclass
class Chunk:
    text: str
    kind: str
    heading: str | None
    page: int | None
    line_start: int | None
    line_end: int | None
    member: str | None


def chunk_blocks(blocks: list[Block]) -> list[Chunk]:
    """Merge neighbouring blocks up to a target size.

    A chunk never crosses a page, sheet, archive member or kind of text, so
    every page number shown to the user is exact.
    """
    out: list[Chunk] = []
    cur: list[Block] = []
    words = 0

    def emit(parts: list[Block]) -> None:
        text = "\n".join(p.text for p in parts).strip()
        if not text:
            return
        first, last = parts[0], parts[-1]
        end = None if last.line is None else last.line + last.text.count("\n")
        out.append(Chunk(text, first.kind, first.heading, first.page, first.line, end, first.member))

    def flush() -> None:
        nonlocal cur, words
        if cur:
            emit(cur)
        cur, words = [], 0

    def key(b: Block):
        sheet = b.heading if b.kind in ("table",) else None
        return (b.page, b.member, b.kind, sheet)

    for b in blocks:
        n = len(b.text.split())
        if cur and (key(cur[0]) != key(b) or words + n > MAX_WORDS or (words >= 60 and b.heading != cur[0].heading) or (b.kind == "code" and words >= 40)):
            flush()
        if n > MAX_WORDS:
            flush()
            for piece in _split_long(b):
                emit([piece])
            continue
        cur.append(b)
        words += n
        if words >= TARGET_WORDS:
            flush()
    flush()
    return out


def _split_long(b: Block) -> list[Block]:
    # Prefer sentence ends; fall back to lines for tables, code and OCR.
    units = b.text.split("\n") if b.kind in ("code", "table") else re.split(r"(?<=[.!?。])\s+|\n", b.text)
    fine: list[str] = []
    for u in units:
        w = u.split()
        fine += [u] if len(w) <= MAX_WORDS else [" ".join(w[i : i + MAX_WORDS]) for i in range(0, len(w), MAX_WORDS)]
    sep = "\n" if b.kind in ("code", "table") else " "
    pieces: list[Block] = []
    buf: list[str] = []
    line = b.line
    count = 0
    for u in fine:
        n = len(u.split())
        if buf and count + n > TARGET_WORDS:
            text = sep.join(buf)
            pieces.append(Block(text, b.kind, b.heading, b.page, line, b.member))
            if line is not None and sep == "\n":
                line += len(buf)
            if b.kind == "text":
                tail: list[str] = []
                while buf and sum(len(t.split()) for t in tail) + len(buf[-1].split()) <= OVERLAP_WORDS:
                    tail.insert(0, buf.pop())
                buf, count = tail, sum(len(t.split()) for t in tail)
            else:
                buf, count = [], 0
        buf.append(u)
        count += n
    if buf:
        pieces.append(Block(sep.join(buf), b.kind, b.heading, b.page, line, b.member))
    return pieces


def name_words(name: str) -> str:
    """ "FinalYear_proposal-v2.pdf" -> "Final Year proposal v2 pdf FinalYear_proposal-v2"."""
    spaced = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", name)
    spaced = re.sub(r"([A-Z]+)([A-Z][a-z])", r"\1 \2", spaced)
    spaced = re.sub(r"[^\w]+|_", " ", spaced)
    return re.sub(r"\s+", " ", spaced).strip()


def terms(text: str) -> list[str]:
    """Meaningful words of a query, in order, without duplicates."""
    out = dict.fromkeys(w.lower() for w in WORD.findall(text))
    keep = [w for w in out if w not in STOPWORDS and (len(w) > 1 or w.isdigit() or w in ("c", "r"))]
    return keep


def fts_query(words: list[str], op: str = "OR") -> str:
    return f" {op} ".join('"' + w.replace('"', "") + '"' for w in words)


@lru_cache(maxsize=200_000)
def stem(w: str) -> str:
    """Light stemmer for highlighting; FTS5 does its own Porter stemming."""
    w = w.lower()
    for suf in ("ations", "ation", "ings", "ing", "ies", "ied", "ers", "ed", "es", "er", "ly", "s"):
        if w.endswith(suf) and len(w) - len(suf) >= 3:
            return w[: -len(suf)]
    return w[:-1] if w.endswith(("e", "y")) and len(w) > 3 else w


def highlight_spans(text: str, words: list[str], phrases: list[str] = ()) -> list[tuple[int, int]]:
    stems = {stem(w) for w in words}
    spans = [(m.start(), m.end()) for m in WORD.finditer(text) if stem(m[0]) in stems]
    low = text.lower()
    for p in phrases:
        pat = r"\s+".join(map(re.escape, p.lower().split()))
        spans += [(m.start(), m.end()) for m in re.finditer(pat, low)] if pat else []
    spans.sort()
    merged: list[tuple[int, int]] = []
    for s, e in spans:
        if merged and s <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(e, merged[-1][1]))
        else:
            merged.append((s, e))
    return merged


def snippet(text: str, words: list[str], phrases: list[str] = (), size: int = 260) -> dict:
    """The window of text with the most distinct matches, plus highlight offsets."""
    spans = highlight_spans(text, words, phrases)
    start = 0
    if len(text) > size and spans:
        best = (-1, 0)
        for s, _ in spans:
            inside = {stem(text[a:b]) for a, b in spans if s <= a and b <= s + size - 40}
            if len(inside) > best[0]:
                best = (len(inside), s)
        start = max(0, best[1] - 40)
        if start:
            cut = text.find(" ", start)
            start = cut + 1 if 0 <= cut < start + 30 else start
    end = min(len(text), start + size)
    if end < len(text):
        cut = text.rfind(" ", start, end)
        end = cut if cut > start + size // 2 else end
    body = text[start:end]
    return {
        "text": body, "before": start > 0, "after": end < len(text),
        "highlights": [[max(a - start, 0), min(b, end) - start] for a, b in spans if b > start and a < end],
    }


_SENT = re.compile(r"(?<=[.!?])[\"')\]]*\s+(?=[\"'(\[]?[A-Z0-9])|\n+")
_ABBR = re.compile(r"\b(?:e\.g|i\.e|etc|vs|Dr|Mr|Mrs|Ms|Prof|Fig|No|approx|St)\.$")


def sentences(text: str) -> list[str]:
    parts: list[str] = []
    for s in _SENT.split(text):
        s = s.strip(" \t•-–*")
        if not s:
            continue
        if parts and _ABBR.search(parts[-1]):
            parts[-1] += " " + s
        else:
            parts.append(s)
    return parts
