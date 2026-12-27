"""Finds text that people would not want on the screen by accident: card and
identity numbers, passwords, keys. Used only to cover small previews."""

from __future__ import annotations

import json
import re

VERSION = 1


def _luhn(d: str) -> bool:
    t = 0
    for i, c in enumerate(reversed(d)):
        n = int(c)
        if i % 2:
            n = n * 2 - 9 if n > 4 else n * 2
        t += n
    return t % 10 == 0


_D = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1], [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]]
_P = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1], [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]]


def _verhoeff(d: str) -> bool:
    c = 0
    for i, x in enumerate(reversed(d)):
        c = _D[c][_P[i % 8][int(x)]]
    return c == 0


_digits = lambda m: re.sub(r"\D", "", m)
RULES: list[tuple[str, re.Pattern, object]] = [
    ("card number", re.compile(r"(?<![\d.])\d(?:[ -]?\d){12,18}(?![\d.])"), lambda m: 13 <= len(_digits(m)) <= 19 and _digits(m)[0] in "3456" and len(set(_digits(m))) > 1 and _luhn(_digits(m))),
    ("Aadhaar number", re.compile(r"(?<![\d.])[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}(?![\d.])"), lambda m: _verhoeff(_digits(m))),
    ("PAN", re.compile(r"\b[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z]\b"), None),
    ("social security number", re.compile(r"(?<![\d-])(?!000|666|9)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\d-])"), None),
    ("IBAN", re.compile(r"\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?\b"), lambda m: int("".join(str(int(c, 36)) for c in (lambda s: s[4:] + s[:4])(m.replace(" ", "")))) % 97 == 1),
    ("bank account", re.compile(r"\b(?:a/?c|account)(?: ?(?:no|number|num))?\.?\s*[:#=|]?\s*\d[\d -]{7,18}\d\b", re.I), None),
    ("password", re.compile(r"\b(?:password|passwort|passphrase|passcode|pwd|pin code|pin)\b\s*(?:is\s+|[:=|]\s*)(?!\s*(?:$|\n|\|))[^\s|,;]{4,60}", re.I), lambda m: bool(re.search(r"\d|[^\w\s:=|]\S", re.split(r"[:=|]|\bis\b", m, maxsplit=1)[-1]))),
    ("secret key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk|pk|rk)_(?:live|test)_[0-9A-Za-z]{16,}|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_[0-9A-Za-z]{30,}|\bxox[abprs]-[0-9A-Za-z-]{20,}|\bAIza[0-9A-Za-z_-]{30,}|\b(?:api[_ -]?key|secret|access[_ -]?token)\b\s*[:=]\s*[\"']?[0-9A-Za-z_\-/+]{20,}", re.I), None),
]


def spans(text: str) -> list[tuple[int, int, str]]:
    out = []
    for kind, rx, ok in RULES:
        for m in rx.finditer(text):
            try:
                if ok is None or ok(m[0]):
                    out.append((m.start(), m.end(), kind))
            except ValueError:
                continue
    return sorted(out)


def mask(text: str) -> str:
    out, at = [], 0
    for a, b, _ in spans(text):
        if a >= at:
            out += [text[at:a], re.sub(r"[^\s]", "•", text[a:b])]
            at = b
    return "".join(out) + text[at:]


def note(con, content_id: int, texts: list[str]) -> list[str]:
    kinds = sorted({k for t in texts for _, _, k in spans(t)})
    con.execute("INSERT OR REPLACE INTO content_private VALUES (?,?,?)", (content_id, json.dumps(kinds), VERSION))
    return kinds
