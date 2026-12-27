"""Turns a web page into text. Runs in a separate process: pages are written
by strangers, and no script in them is ever run."""

from __future__ import annotations

import json
import re
from urllib.parse import urljoin, urlsplit

MAX_TEXT = 200_000


def _json_ld(tree) -> list[dict]:
    out: list[dict] = []
    for s in tree.xpath("//script[@type='application/ld+json']")[:12]:
        try:
            todo = [json.loads(s.text or "null")]
        except (ValueError, RecursionError):
            continue
        while todo and len(out) < 60:
            x = todo.pop()
            if isinstance(x, list):
                todo += x[:30]
            elif isinstance(x, dict):
                out.append(x)
                todo += [v for v in x.values() if isinstance(v, (list, dict))][:20]
    return out


def _html(body: bytes, url: str) -> dict:
    import trafilatura
    from lxml import html as lx

    text = trafilatura.utils.decode_file(body)
    tree = lx.fromstring(text.encode("utf-8", "replace"), parser=lx.HTMLParser(encoding="utf-8", huge_tree=False))
    meta = lambda *names: next((v.strip() for n in names for v in tree.xpath(f"//meta[@property='{n}' or @name='{n}' or @itemprop='{n}']/@content") if v.strip()), None)
    ld = _json_ld(tree)
    notes: list[str] = []
    if any(str(x.get("isAccessibleForFree", "")).lower() == "false" for x in ld):
        notes.append("paywall")
    scripts = len(tree.xpath("//script"))
    noscript = " ".join(t for t in tree.xpath("//noscript//text()"))[:2000]
    # Dates come from what the page states about itself, not from guesses in its text.
    published = meta("article:published_time", "datePublished", "date", "dc.date", "dcterms.created", "citation_publication_date", "citation_online_date", "parsely-pub-date") or next((x["datePublished"] for x in ld if isinstance(x.get("datePublished"), str)), None) or next(iter(tree.xpath("//article//time/@datetime")[:1]), None)
    canon = next(iter(tree.xpath("//link[@rel='canonical']/@href")), None)
    canon = urljoin(url, canon) if canon else None
    if canon and not canon.startswith(("http://", "https://")):
        canon = None
    author = meta("author", "article:author", "citation_author", "parsely-author")
    if not author:
        a = next((x["author"] for x in ld if x.get("author")), None)
        a = a[0] if isinstance(a, list) and a else a
        author = a.get("name") if isinstance(a, dict) else a if isinstance(a, str) else None
    title = meta("og:title", "citation_title", "twitter:title") or " ".join("".join(tree.xpath("//title[1]//text()")).split()) or None
    doc = trafilatura.bare_extraction(text, url=url, include_comments=False, include_tables=True, include_images=False, include_links=False, favor_precision=False, with_metadata=False)
    blocks: list[dict] = []
    if doc is not None and doc.body is not None:
        for el in doc.body.iter("head", "p", "item", "row", "code", "quote", "ab"):
            if el.tag in ("p", "ab") and any(p.tag in ("item", "quote", "cell") for p in el.iterancestors()):
                continue
            if el.tag == "row":
                t = " | ".join(" ".join("".join(c.itertext()).split()) for c in el)
            elif el.tag == "code":
                t = "".join(el.itertext()).strip("\n")
            else:
                t = " ".join("".join(el.itertext()).split())
            if not t.strip():
                continue
            kind = {"head": "heading", "item": "item", "row": "row", "code": "code", "quote": "quote"}.get(el.tag, "text")
            level = int(el.get("rend", "h2")[-1]) if kind == "heading" and el.get("rend", "h2")[-1].isdigit() else None
            if kind == "code" and "\n" not in t and len(t) < 60:
                continue  # a word in a sentence, already part of it
            blocks.append({"kind": kind, "text": t[:20_000], **({"level": level} if level else {})})
    words = sum(len(b["text"].split()) for b in blocks)
    if words < 60 and (scripts >= 6 or re.search(r"enable javascript|requires? javascript|javascript is (?:disabled|required)", noscript + text[:20_000], re.I)):
        notes.append("javascript")
    elif words < 25:
        notes.append("little_text")
    return {"title": title, "author": author, "published": published, "canonical": canon, "site": meta("og:site_name", "application-name"), "description": meta("og:description", "description", "twitter:description"),
            "language": (tree.xpath("string(/html/@lang)") or meta("og:locale") or "")[:12] or None, "blocks": blocks, "notes": notes}


def _pdf(body: bytes) -> dict:
    import pymupdf

    pymupdf.TOOLS.mupdf_display_errors(False)
    blocks: list[dict] = []
    with pymupdf.open(stream=body, filetype="pdf") as doc:
        info, pages, size = doc.metadata or {}, doc.page_count, 0
        for i, page in enumerate(doc):
            for b in page.get_text("blocks", sort=True):
                t = re.sub(r"-\n(?=[a-z])", "", b[4]) if b[6] == 0 else ""
                t = " ".join(t.split())
                if len(t) > 1:
                    blocks.append({"kind": "text", "text": t, "page": i + 1})
                    size += len(t)
            if size > MAX_TEXT:
                break
    m = re.match(r"D:(\d{4})(\d{2})(\d{2})", info.get("creationDate") or "")
    first = max((b["text"] for b in blocks[:4]), key=len, default=None)
    return {"title": info.get("title") or (first or "")[:140] or None, "author": info.get("author") or None, "published": f"{m[1]}-{m[2]}-{m[3]}" if m else None, "canonical": None, "site": None, "description": None, "language": None, "blocks": blocks, "pages": pages,
            "notes": [] if blocks else ["scan"]}


def extract(body: bytes, url: str, kind: str, clipped: bool) -> dict:
    if kind == "application/pdf" or body[:5] == b"%PDF-":
        out = _pdf(body)
    elif kind == "text/plain":
        from charset_normalizer import from_bytes

        text = str(from_bytes(body[:400_000]).best() or "")
        out = {"title": urlsplit(url).path.rsplit("/", 1)[-1] or None, "author": None, "published": None, "canonical": None, "site": None, "description": None, "language": None, "notes": [],
               "blocks": [{"kind": "text", "text": p.strip()} for p in re.split(r"\n\s*\n", text) if p.strip()]}
    else:
        out = _html(body, url)
    size, kept = 0, []
    for b in out["blocks"]:
        size += len(b["text"])
        if size > MAX_TEXT:
            clipped = True
            break
        kept.append(b)
    out["blocks"] = kept
    if clipped:
        out["notes"].append("clipped")
    out["words"] = sum(len(b["text"].split()) for b in kept)
    return out
