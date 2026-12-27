"""Turn a natural-language request into search text plus real filters.

Rules only, no model: every interpretation is shown to the user as a chip
that can be removed.
"""

from __future__ import annotations

import calendar
import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

MONTHS = {m.lower(): i for i, m in enumerate(calendar.month_name) if m} | {m.lower(): i for i, m in enumerate(calendar.month_abbr) if m} | {"sept": 9}
COLOUR_NAMES = {"black", "white", "grey", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink", "brown", "beige"}
NUM = {"a": 1, "an": 1, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10, "twelve": 12, "couple of": 2, "few": 3}

# phrase -> (label, categories, extensions)
TYPE_WORDS: list[tuple[str, str, list[str], list[str]]] = [
    (r"pdfs?(?: files?| documents?)?", "PDF", [], [".pdf"]),
    (r"word (?:documents?|docs?|files?)|docx", "Word", [], [".docx", ".doc", ".rtf"]),
    (r"(?:power ?point|pptx?)(?: files?| presentations?)?|presentations?|slide ?decks?|slides?", "Presentations", ["presentation"], []),
    (r"(?:excel|xlsx?)(?: files?| sheets?| spreadsheets?)?|spreadsheets?|workbooks?|csv(?: files?)?", "Spreadsheets", ["spreadsheet"], []),
    (r"markdown(?: files?| notes?)?", "Markdown", [], [".md", ".markdown"]),
    (r"zip(?: files?)?|archives?", "Archives", ["archive"], []),
]
IMAGE_WORDS = r"images?|pictures?|photos?|photographs?|pics?"
SHOT_WORDS = r"screen ?shots?|screen ?captures?"
CODE_LANG = {"python": ".py", "javascript": ".js", "typescript": ".ts", "java": ".java", "rust": ".rs", "go": ".go", "golang": ".go", "c++": ".cpp", "sql": ".sql", "css": ".css"}
LEAD = re.compile(
    r"^\s*(?:(?:please|can you|could you|i want to|i need to|help me)\s+)*(?:(?:find|show|search(?: for)?|look for|locate|get|list|open|give|where(?:'s| is| are)|which|what)\b)?\s*(?:me\s+)?"
    r"(?:all\s+)?(?:of\s+)?(?:(?:the|my|any|some|an|a|every)\b)?\s*(?:(?:files?|documents?|docs?|notes?|ones?)\b)?\s*", re.I)
FILLER = re.compile(
    r"\b(?:where i|that i|which i|i)\s+(?:discuss(?:ed)?|wrote|talk(?:ed)? about|mention(?:ed)?|captured?|made|created|edited|saved|took|worked on|had|used|modified|changed|indexed|opened)\b(?:\s+(?:about|for|on|of))?"
    r"|\b(?:that |which )?(?:contain(?:s|ing)?|show(?:s|ing)?|discuss(?:es|ing)?|mention(?:s|ing)?|about|regarding|related to|with|having|includ(?:es|ing))\b(?=\s)", re.I)


@dataclass
class DateFilter:
    field: str  # modified | created | indexed
    start: float | None
    end: float | None
    label: str


@dataclass
class ParsedQuery:
    original: str
    text: str  # what the models and full-text search see
    phrases: list[str] = field(default_factory=list)
    categories: list[str] = field(default_factory=list)
    extensions: list[str] = field(default_factory=list)
    visual_types: list[str] = field(default_factory=list)
    scene: str = ""  # what the image model sees; keeps "with a red background"
    background: list[str] = field(default_factory=list)
    date: DateFilter | None = None
    wants_image: bool = False
    chips: list[dict] = field(default_factory=list)


def _day(dt: datetime) -> datetime:
    return dt.replace(hour=0, minute=0, second=0, microsecond=0)


def _add_months(dt: datetime, n: int) -> datetime:
    m = dt.month - 1 + n
    y, m = dt.year + m // 12, m % 12 + 1
    return dt.replace(year=y, month=m, day=min(dt.day, calendar.monthrange(y, m)[1]))


def _num(s: str) -> int:
    s = s.lower().strip()
    return int(s) if s.isdigit() else NUM.get(s, 1)


_N = r"(\d{1,3}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve|couple of|few)"
_M = r"(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)"
_WD = r"(monday|tuesday|wednesday|thursday|friday|saturday|sunday)"
_LINK = r"(?:\b(?:from|in|during|within|over|on|since|of)\s+)?(?:\bthe\s+)?"


def parse_date(text: str, now: datetime) -> tuple[datetime | None, datetime | None, str, tuple[int, int]] | None:
    """First date expression in the text: (start, end, label, span)."""
    today = _day(now)
    week = today - timedelta(days=today.weekday())
    month = today.replace(day=1)
    year = today.replace(month=1, day=1)
    day = timedelta(days=1)

    def month_range(name: str, y: str | None) -> tuple[datetime, datetime]:
        m = MONTHS[name.lower()]
        yy = int(y) if y else (now.year if m <= now.month else now.year - 1)
        s = today.replace(year=yy, month=m, day=1)
        return s, _add_months(s, 1)

    rules: list[tuple[str, object]] = [
        (r"\bbetween\s+" + _M + r"(?:\s+(\d{4}))?\s+and\s+" + _M + r"(?:\s+(\d{4}))?", lambda m: (month_range(m[1], m[2] or m[4])[0], month_range(m[3], m[4])[1])),
        (_LINK + r"\b(?:last|past|previous)\s+" + _N + r"\s+days?\b", lambda m: (today - (_num(m[1]) - 1) * day, None)),
        (_LINK + r"\b(?:last|past|previous)\s+" + _N + r"\s+weeks?\b", lambda m: (today - 7 * _num(m[1]) * day, None)),
        (_LINK + r"\b(?:last|past|previous)\s+" + _N + r"\s+months?\b", lambda m: (_add_months(today, -_num(m[1])), None)),
        (_LINK + r"\b(?:last|past|previous)\s+" + _N + r"\s+years?\b", lambda m: (_add_months(today, -12 * _num(m[1])), None)),
        (r"\b" + _N + r"\s+days?\s+ago\b", lambda m: (today - _num(m[1]) * day, today - (_num(m[1]) - 1) * day)),
        (r"\b" + _N + r"\s+weeks?\s+ago\b", lambda m: (week - 7 * _num(m[1]) * day, week - 7 * (_num(m[1]) - 1) * day)),
        (r"\b" + _N + r"\s+months?\s+ago\b", lambda m: (_add_months(month, -_num(m[1])), _add_months(month, -_num(m[1]) + 1))),
        (_LINK + r"\btoday\b", lambda m: (today, None)),
        (_LINK + r"\byesterday\b", lambda m: (today - day, today)),
        (_LINK + r"\bthis\s+week\b", lambda m: (week, None)),
        (_LINK + r"\b(?:last|previous|past)\s+week\b", lambda m: (week - 7 * day, week)),
        (_LINK + r"\bthis\s+month\b", lambda m: (month, None)),
        (_LINK + r"\b(?:last|previous|past)\s+month\b", lambda m: (_add_months(month, -1), month)),
        (_LINK + r"\bthis\s+year\b", lambda m: (year, None)),
        (_LINK + r"\b(?:last|previous|past)\s+year\b", lambda m: (year.replace(year=year.year - 1), year)),
        (_LINK + r"\b(?:last|on)\s+" + _WD + r"\b", lambda m: (lambda d: (d, d + day))(today - (((today.weekday() - list(map(str.lower, calendar.day_name)).index(m[1].lower())) - 1) % 7 + 1) * day)),
        (r"\b(?:since|after)\s+" + _M + r"(?:\s+(\d{4}))?\b", lambda m: (month_range(m[1], m[2])[0], None)),
        (r"\b(?:before|until)\s+" + _M + r"(?:\s+(\d{4}))?\b", lambda m: (None, month_range(m[1], m[2])[0])),
        (r"\b(?:since|after)\s+((?:19|20)\d{2})\b", lambda m: (year.replace(year=int(m[1])), None)),
        (r"\b(?:before|until)\s+((?:19|20)\d{2})\b", lambda m: (None, year.replace(year=int(m[1])))),
        (r"\b(?:on\s+)?((?:19|20)\d{2})-(\d{2})-(\d{2})\b", lambda m: (lambda d: (d, d + day))(today.replace(year=int(m[1]), month=int(m[2]), day=int(m[3])))),
        (r"\b(?:in|from|during)\s+" + _M + r"(?:\s+(\d{4}))?\b", lambda m: month_range(m[1], m[2])),
        (r"\b(?!may\b)" + _M + r"\s+((?:19|20)\d{2})\b", lambda m: month_range(m[1], m[2])),
        (r"\b(?:in|from|during)\s+((?:19|20)\d{2})\b", lambda m: (year.replace(year=int(m[1])), year.replace(year=int(m[1]) + 1))),
    ]
    for pattern, fn in rules:
        if m := re.search(pattern, text, re.I):
            try:
                s, e = fn(m)
            except ValueError:
                continue
            label = re.sub(r"^(?:from|in|during|within|over|on|of)\s+|^the\s+|(?<=\s)the\s+", "", m[0].strip(), flags=re.I)
            return s, e, label, m.span()
    return None


def parse(query: str, timezone: str = "UTC", now: datetime | None = None, ignore: tuple[str, ...] = ()) -> ParsedQuery:
    """``ignore`` holds interpretations the user removed ("date", "type")."""
    tz = ZoneInfo(timezone)
    now = now.astimezone(tz) if now else datetime.now(tz)
    q = re.sub(r"\s+", " ", query).strip()
    p = ParsedQuery(original=q, text=q)

    def grab(m: re.Match) -> str:
        p.phrases.append(m[1].strip())
        return " " + m[1] + " "

    body = re.sub(r"[\"“”]([^\"“”]{2,200})[\"“”]", grab, q)
    if p.phrases:
        p.chips.append({"kind": "phrase", "label": "exact phrase: " + ", ".join(f"“{x}”" for x in p.phrases), "removable": False})

    if "date" not in ignore and (d := parse_date(body, now)):
        start, end, label, (a, b) = d
        before = body[:a]
        verb = re.search(r"(?:\b(?:that\s+|which\s+)?(?:i|were|was|have been)\s+)?\b(modified|edited|changed|updated|created|made|written|taken|captured|indexed|added|worked on)\s*$", before, re.I)
        which = "modified"
        if verb:
            v = verb[1].lower()
            which = "indexed" if v == "indexed" else "created" if v in ("created", "made", "written", "taken", "captured", "added") else "modified"
            before = before[: verb.start()]
        elif m := re.search(r"\bi\s+(?:last\s+)?(indexed|edited|modified|created|made|took|wrote)\b", body, re.I):
            which = {"indexed": "indexed", "created": "created", "made": "created", "took": "created", "wrote": "created"}.get(m[1].lower(), "modified")
        body = f"{before} {body[b:]}"
        p.date = DateFilter(which, start.timestamp() if start else None, end.timestamp() if end else None, label)
        p.chips.append({"kind": "date", "label": f"{which} {label}", "removable": True})

    if "type" not in ignore:
        body = _types(body, p)

    p.scene = re.sub(r"\s+", " ", re.sub(r"^\s*(?:of|with|showing|containing|that show|where i captured?)\b", "", LEAD.sub("", body, count=1))).strip(" ?.!,")
    if m := re.search(r"((?:\w+\s+(?:and|or|&)\s+)?\w+)[\s-]+backgrounds?\b", q, re.I):
        p.background = [w for w in re.split(r"\W+", m[1].lower()) if w in COLOUR_NAMES]
    text = body
    if not p.phrases or len(text.split()) > sum(len(x.split()) for x in p.phrases):
        text = LEAD.sub("", text, count=1)
        text = FILLER.sub(" ", text)
        text = re.sub(r"\b(?:i|me|my)\b(?=\s|$)", " ", text, flags=re.I)
        text = re.sub(r"^\s*(?:the|a|an|of|for|on|in|that|which|and|with|particular)\b\s*", "", text.strip(), flags=re.I)
        text = re.sub(r"\s+(?:that|which|where|from|in|on|and|of|with|for|the|files?|documents?)\s*$", "", text.strip(), flags=re.I)
    text = re.sub(r"\s+([?.!,])", r"\1", re.sub(r"\s+", " ", text)).strip(" ?.!,")
    if not text and not p.chips and not p.phrases:
        # "notes" on its own is not filler: it is all there is to look for.
        text = q.strip(" ?.!,")
    p.text = text
    return p


def _asks_for_pictures(body: str, m: re.Match) -> bool:
    """"photos of dogs" wants pictures; "a report on leaf photographs" does not."""
    before = LEAD.sub("", body[: m.start()] + " ").split()
    return len(before) <= 2 or bool(re.match(r"\s+(?:of|showing|with|containing|taken|from|where|that)\b", body[m.end() :], re.I))


def _types(body: str, p: ParsedQuery) -> str:
    # Pictures. "a diagram of", "a screenshot showing" stay in the text for CLIP.
    m = re.search(rf"\b({SHOT_WORDS})\b", body, re.I)
    if m:
        p.categories = ["image"]
        p.wants_image = True
        p.visual_types = ["code editor", "terminal", "error message", "browser", "app interface", "diagram", "chart", "table", "scanned document"]
        p.chips.append({"kind": "type", "label": "screenshots", "removable": True})
        rest = f"{body[:m.start()]} {body[m.end():]}"
        return rest if len(re.findall(r"\w+", LEAD.sub("", rest))) else body
    # A leading type word ("the PDF about…", "spreadsheets with…") is a filter;
    # the same word later in the sentence is probably subject matter.
    lead = r"^(\s*(?:please\s+)?(?:find|show|list|open|get|search|search for|look for|where is|where are)?\s*(?:me\s+)?(?:all\s+)?(?:the|my|any|a|an|some)?\s*)"
    for pattern, label, cats, exts in TYPE_WORDS:
        if m := re.match(rf"{lead}(?:{pattern})\b(?!\s+(?:design|theme|template|format))", body, re.I):
            p.categories, p.extensions = list(cats), list(exts)
            p.chips.append({"kind": "type", "label": label, "removable": True})
            return m[1] + " " + body[m.end():]
    if m := re.match(rf"{lead}((?:python|javascript|typescript|java|rust|golang|go|c\+\+|sql|css)\s+)?(?:source\s+)?(?:code|script|scripts|function|program|implementation)\b", body, re.I):
        lang = (m[2] or "").strip().lower()
        p.categories = ["code"]
        p.extensions = [CODE_LANG[lang]] if lang in CODE_LANG else []
        p.chips.append({"kind": "type", "label": f"{(m[2] or '').strip().title()} code".strip().capitalize() if not lang else f"{(m[2] or '').strip()} code", "removable": True})
        return m[1] + " " + body[m.end():]
    m = re.search(rf"\b({IMAGE_WORDS})\b", body, re.I)
    if m and _asks_for_pictures(body, m) and not re.search(r"\b(?:image|picture|photo)s?\s+(?:classification|processing|recognition|segmentation|search|embedding|model|dataset|editing|compression)", body, re.I):
        p.categories = ["image"]
        p.wants_image = True
        p.chips.append({"kind": "type", "label": "images", "removable": True})
        return f"{body[:m.start()]} {body[m.end():]}"
    return body
