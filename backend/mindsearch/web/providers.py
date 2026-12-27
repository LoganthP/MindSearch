"""Search services. Each turns its own answer into the same plain results.

A provider says honestly what it can do: which categories it has, and which
filters it applies itself. Nothing here reads the HTML of a search engine."""

from __future__ import annotations

import asyncio
import html
import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlsplit

from .net import Net, WebError

CATEGORIES = {
    "general": "General", "news": "News", "images": "Images", "videos": "Videos", "academic": "Academic", "documentation": "Documentation", "code": "Code", "products": "Products", "technology": "Technology",
}
TIMES = ("day", "week", "month", "year")


@dataclass
class Ask:
    """One request, the same for every provider."""

    query: str
    category: str = "general"
    page: int = 1
    time: str | None = None  # day, week, month, year
    start: str | None = None  # or exact days, YYYY-MM-DD
    end: str | None = None
    language: str = ""  # en, hi, ta ...
    region: str = ""  # IN, US ...
    safe: int = 1  # 0 off, 1 moderate, 2 strict
    sites: list[str] = field(default_factory=list)
    without: list[str] = field(default_factory=list)

    def words(self) -> str:
        """The query with the site filters in the form all engines know."""
        q = self.query
        if self.sites:
            q += " " + " OR ".join(f"site:{s}" for s in self.sites)
        return q + "".join(f" -site:{s}" for s in self.without)


@dataclass
class Hit:
    url: str
    title: str
    snippet: str = ""
    published: str | None = None  # ISO, only if the source states it
    author: str | None = None
    image: str | None = None  # address of a small picture
    full_image: str | None = None
    size: str | None = None
    length: str | None = None
    engines: list[str] = field(default_factory=list)
    places: list[int] = field(default_factory=list)
    facts: list[str] = field(default_factory=list)  # stars, citations, journal ...


@dataclass
class Answer:
    hits: list[Hit]
    more: bool = False
    notes: list[str] = field(default_factory=list)
    related: list[str] = field(default_factory=list)
    failed: list[dict] = field(default_factory=list)  # parts that did not answer


def plain(t: Any) -> str:
    if not isinstance(t, str):
        return ""
    return " ".join(html.unescape(re.sub(r"<[^>]{0,300}>", "", t)).split())


def iso(raw: Any) -> str | None:
    """A date the source states, also in the form "4 hours ago"."""
    if isinstance(raw, (int, float)) and raw > 0:
        return datetime.fromtimestamp(raw, timezone.utc).isoformat(timespec="minutes")
    if not isinstance(raw, str) or not (t := raw.strip()):
        return None
    if m := re.search(r"\b(\d+|an?)\s+(minute|hour|day|week|month|year)s?\s+ago\b", t, re.I):
        n = 1 if m[1].lower() in ("a", "an") else int(m[1])
        unit = {"minute": 1 / 1440, "hour": 1 / 24, "day": 1, "week": 7, "month": 30.4, "year": 365.25}[m[2].lower()]
        when = datetime.now(timezone.utc) - timedelta(days=min(n * unit, 36500))
        return when.isoformat(timespec="minutes") if unit < 1 else when.date().isoformat()
    if m := re.match(r"(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$", t):
        return t if 1500 < int(m[1]) < 2200 else None
    try:
        d = datetime.fromisoformat(t.replace("Z", "+00:00"))
    except ValueError:
        try:
            from email.utils import parsedate_to_datetime

            d = parsedate_to_datetime(t)
        except (ValueError, TypeError):
            return None
    if not 1500 < d.year < 2200:
        return None
    return d.date().isoformat() if (d.hour, d.minute, d.second) == (0, 0, 0) else d.isoformat(timespec="minutes")


def good(url: Any) -> bool:
    try:
        u = urlsplit(url if isinstance(url, str) else "")
        return u.scheme in ("http", "https") and "." in (u.hostname or "")
    except ValueError:
        return False


def number(n: Any, one: str) -> str | None:
    return f"{n:,} {one}{'' if n == 1 else 's'}" if isinstance(n, int) else None


class Provider:
    id = ""
    name = ""
    about = ""
    needs_key = False
    categories: tuple[str, ...] = ()
    filters: tuple[str, ...] = ()  # what the service itself applies

    def __init__(self, net: Net):
        self.net = net

    def ready(self) -> bool:
        return True

    def applies(self, category: str) -> tuple[str, ...]:
        """The filters that hold for this kind of search."""
        return self.filters

    async def search(self, a: Ask) -> Answer:
        raise NotImplementedError

    async def check(self) -> None:
        """Raises a WebError if the service cannot be used now."""


class SearXNG(Provider):
    id, name = "searxng", "SearXNG"
    about = "Your configured metasearch endpoint. Coverage depends on its enabled engines."
    categories = tuple(CATEGORIES)
    filters = ("time", "language", "region", "safe", "sites", "page")

    def __init__(self, net: Net, url: str):
        super().__init__(net)
        self.url = url.rstrip("/")

    def ready(self) -> bool:
        return bool(self.url)

    async def _call(self, path: str, params: dict, seconds: float = 14) -> Any:
        import httpx

        # Its address is set by the user, so it may be in the private network.
        try:
            async with httpx.AsyncClient(trust_env=False, timeout=httpx.Timeout(seconds, connect=3)) as c:
                r = await c.get(self.url + path, params=params, headers={"Accept": "application/json"})
        except httpx.TimeoutException as exc:
            raise WebError("timeout", "SearXNG did not answer in time") from exc
        except httpx.HTTPError as exc:
            raise WebError("unreachable", "SearXNG could not be reached. Check its address or use automatic search.") from exc
        if r.status_code == 403:
            raise WebError("unreachable", "SearXNG refuses JSON. Add “json” to search.formats in its settings.")
        if r.status_code == 429:
            after = r.headers.get("retry-after", "")
            raise WebError("rate_limited", "SearXNG asks to slow down. Please wait before trying again.", int(after) if after.isdigit() else 60)
        if r.status_code >= 400:
            raise WebError("unreachable", f"SearXNG answered with an error ({r.status_code})")
        try:
            return r.json()
        except ValueError as exc:
            raise WebError("unreachable", "SearXNG sent an answer that could not be read") from exc

    async def check(self) -> None:
        await self._call("/config", {}, 5)

    HOW: dict[str, dict] = {
        "general": {"categories": "general"}, "news": {"categories": "news"}, "images": {"categories": "images"}, "videos": {"categories": "videos"}, "academic": {"categories": "science"},
        "documentation": {"categories": "general", "engines": "mdn,microsoft learn", "add": "documentation"}, "code": {"engines": "github,stackoverflow,pypi,npm,docker hub,askubuntu,superuser"},
        "products": {"categories": "general,shopping", "add": "price specifications"}, "technology": {"categories": "general,it"},
    }

    def applies(self, category: str) -> tuple[str, ...]:
        # Most news engines take no time, and SearXNG leaves those out as soon
        # as one is given. So all are asked, and MindSearch looks at the dates.
        return tuple(f for f in self.filters if f != "time") if category == "news" else self.filters

    async def search(self, a: Ask) -> Answer:
        if a.category == "news" and (a.time or a.start):
            both = [Ask(**{**a.__dict__, "time": a.time or _span(a), "start": None, "end": None}), Ask(**{**a.__dict__, "time": None, "start": None, "end": None})]
            got = await asyncio.gather(self._one(both[1]), self._one(both[0]) if both[0].time else self._one(both[1]), return_exceptions=True)
            ok = [g for g in got if isinstance(g, Answer)]
            if not ok:
                raise got[0]
            return Answer([h for g in ok for h in g.hits], more=any(g.more for g in ok), related=ok[0].related, failed=ok[0].failed)
        return await self._one(a)

    async def _one(self, a: Ask) -> Answer:
        how = self.HOW[a.category]
        add = how.get("add")
        q = a.words() if not add or add.split()[0] in a.query.lower() else Ask(**{**a.__dict__, "query": f"{a.query} {add}"}).words()
        time = a.time or _span(a)
        d = await self._call("/search", {
            "q": q, "format": "json", "pageno": a.page, "safesearch": a.safe, **{k: how[k] for k in ("categories", "engines") if k in how}, **({"time_range": time} if time else {}),
            "language": f"{a.language or 'en'}-{a.region}" if a.region else a.language or "all",
        })
        hits: list[Hit] = []
        for n, r in enumerate(d.get("results", [])):
            if not good(r.get("url")):
                continue
            facts = [x for x in (plain(r.get("journal")), number(r["popularity"], "star") if isinstance(r.get("popularity"), int) else plain(r.get("popularity")), plain(r.get("comments")) if a.category == "academic" else "") if x][:3]
            meta = plain(r.get("metadata"))
            when = iso(r.get("publishedDate")) or iso(r.get("pubdate")) or iso(meta) or (iso(m[0]) if a.category in ("videos", "news") and (m := re.match(r"\d+ \w+ ago", plain(r.get("content")))) else None)
            names = r.get("authors") if isinstance(r.get("authors"), list) else []
            length = r.get("length")
            if isinstance(length, (int, float)):
                length = f"{int(length) // 60}:{int(length) % 60:02d}"
            hits.append(Hit(
                url=r["url"], title=plain(r.get("title")) or r["url"], snippet=plain(r.get("content")), published=when,
                author=", ".join(map(plain, names[:3])) + (" and others" if len(names) > 3 else "") if names else plain(r.get("author")) or (meta.split("|")[-1].strip() if a.category == "news" and meta and not iso(meta.split("|")[-1]) else None),
                image=next((x for x in (r.get("thumbnail_src"), r.get("thumbnail"), r.get("img_src")) if good(x)), None), full_image=r.get("img_src") if good(r.get("img_src")) else None,
                size=plain(r.get("resolution")).replace("x", " × ").replace("×", " × ").replace("  ", " ") or None, length=length or None, engines=[str(e) for e in r.get("engines", [])], places=[int(p) for p in r.get("positions", [])] or [n + 1], facts=facts,
            ))
        failed = [{"name": str(e[0]), "reason": str(e[1])} for e in d.get("unresponsive_engines", []) if len(e) >= 2]
        if not hits and failed:
            raise WebError("engines_failed", "None of the search engines answered: " + ", ".join(f"{f['name']} ({f['reason']})" for f in failed[:5]) + ". They often limit requests for a while. Try again later, or choose another provider.")
        notes = [f"Searched for “{a.query} {add}”, because the engines have no category of their own for this."] if add and hits else []
        return Answer(hits, more=len(hits) >= 5 and a.page < 10, notes=notes, related=[plain(s) for s in d.get("suggestions", []) if plain(s)][:8], failed=failed)

    async def suggest(self, q: str) -> list[str]:
        d = await self._call("/autocompleter", {"q": q}, 4)
        return [str(x) for x in d[1]][:8] if isinstance(d, list) and len(d) > 1 else []


def _span(a: Ask) -> str | None:
    """The shortest range the engines know that covers the wanted days."""
    if not a.start:
        return None
    days = (datetime.now(timezone.utc).date() - datetime.fromisoformat(a.start).date()).days
    return next((t for t, n in (("day", 1), ("week", 7), ("month", 31), ("year", 366)) if days <= n), None)


class Brave(Provider):
    id, name = "brave", "Brave Search"
    about = "An independent index with an official API. Needs a key from api-dashboard.search.brave.com."
    needs_key = True
    categories = ("general", "news", "images", "videos", "documentation", "code", "products", "technology")
    filters = ("time", "dates", "language", "region", "safe", "sites", "page")
    BASE = "https://api.search.brave.com/res/v1"

    def __init__(self, net: Net, key: str, base: str | None = None):
        super().__init__(net)
        self.key, self.base = key, base or self.BASE

    def ready(self) -> bool:
        return bool(self.key)

    async def search(self, a: Ask) -> Answer:
        kind = a.category if a.category in ("news", "images", "videos") else "web"
        add = {"documentation": "documentation", "products": "price specifications"}.get(a.category)
        q = Ask(**{**a.__dict__, "query": f"{a.query} {add}"}).words() if add and add.split()[0] not in a.query.lower() else a.words()
        if a.category == "code" and not a.sites:
            q += " site:github.com OR site:stackoverflow.com OR site:gitlab.com"
        p: dict[str, Any] = {"q": q[:400], "count": 50 if kind == "images" else 20, "safesearch": ("off", "strict" if kind == "images" else "moderate", "strict")[a.safe]}
        if kind != "images":
            p["offset"] = a.page - 1
            if a.start or a.end:
                p["freshness"] = f"{a.start or '2000-01-01'}to{a.end or datetime.now(timezone.utc).date().isoformat()}"
            elif a.time:
                p["freshness"] = {"day": "pd", "week": "pw", "month": "pm", "year": "py"}[a.time]
        elif a.page > 1:
            return Answer([], notes=["Brave gives all its images on one page."])
        if a.region:
            p["country"] = a.region
        if a.language:
            p["search_lang"] = a.language
        d = await self.net.api("GET", f"{self.base}/{kind}/search", name=self.name, headers={"X-Subscription-Token": self.key}, params=p)
        rows = ((d.get("web") or {}).get("results") if kind == "web" else d.get("results")) or [] if isinstance(d, dict) else []
        hits = []
        for n, r in enumerate(rows):
            if not good(r.get("url")):
                continue
            pic, prop, video = r.get("thumbnail") or {}, r.get("properties") or {}, r.get("video") or {}
            hits.append(Hit(
                url=r["url"], title=plain(r.get("title")) or r["url"], snippet=plain(r.get("description")), published=iso(r.get("page_age")) or iso(r.get("age")), author=plain((r.get("profile") or {}).get("name") or video.get("creator") or video.get("publisher") or r.get("source")) or None,
                image=pic.get("src") if good(pic.get("src")) else None, full_image=prop.get("url") if good(prop.get("url")) else None, size=f"{prop['width']} × {prop['height']}" if prop.get("width") and prop.get("height") else None, length=video.get("duration") or None, engines=["brave"], places=[n + 1],
            ))
        more = bool(((d.get("query") or {}) if isinstance(d, dict) else {}).get("more_results_available", len(hits) >= 18)) and kind != "images" and a.page < 10
        return Answer(hits, more=more, notes=[f"Searched for “{a.query} {add}”, because Brave has no category of its own for this."] if add and hits else [])


class Tavily(Provider):
    id, name = "tavily", "Tavily"
    about = "Search made for research, with an official API. Needs a key from app.tavily.com."
    needs_key = True
    categories = ("general", "news", "academic", "documentation", "code", "technology")
    filters = ("time", "dates", "sites")
    BASE = "https://api.tavily.com"

    def __init__(self, net: Net, key: str, base: str | None = None):
        super().__init__(net)
        self.key, self.base = key, base or self.BASE

    def ready(self) -> bool:
        return bool(self.key)

    WHERE = {"academic": ["arxiv.org", "pubmed.ncbi.nlm.nih.gov", "semanticscholar.org", "openalex.org", "doi.org", "acm.org", "ieee.org", "springer.com", "nature.com", "sciencedirect.com"], "code": ["github.com", "stackoverflow.com", "gitlab.com"]}

    async def search(self, a: Ask) -> Answer:
        if a.page > 1:
            return Answer([], notes=["Tavily gives its best 20 results at once and has no further pages."])
        body: dict[str, Any] = {"query": a.query[:400], "topic": "news" if a.category == "news" else "general", "search_depth": "basic", "max_results": 20}
        if a.category == "documentation":
            body["query"] += " documentation"
        if sites := a.sites or self.WHERE.get(a.category):
            body["include_domains"] = sites
        if a.without:
            body["exclude_domains"] = a.without
        if a.start or a.end:
            body |= {k: v for k, v in (("start_date", a.start), ("end_date", a.end)) if v}
        elif a.time:
            body["time_range"] = a.time
        d = await self.net.api("POST", f"{self.base}/search", name=self.name, headers={"Authorization": f"Bearer {self.key}"}, body=body, seconds=20)
        rows = d.get("results", []) if isinstance(d, dict) else []
        notes = ["Limited to well-known sites for this category: " + ", ".join(sites[:4]) + " and others." if len(sites) > 4 else "Limited to " + ", ".join(sites) + "."] if (sites := self.WHERE.get(a.category)) and not a.sites else []
        return Answer([Hit(url=r["url"], title=plain(r.get("title")) or r["url"], snippet=plain(r.get("content"))[:500], published=iso(r.get("published_date")), engines=["tavily"], places=[n + 1]) for n, r in enumerate(rows) if good(r.get("url"))], notes=notes)


class OpenSources(Provider):
    """Public libraries and archives that offer a search to everyone."""

    id, name = "open", "Open sources"
    about = "Wikipedia, OpenAlex, Crossref, arXiv, GitHub, Stack Overflow, Hacker News, MDN, Microsoft Learn, Openverse and others, asked directly. Needs no account and no extra program, but it is not a search of the whole web."
    categories = ("general", "images", "videos", "academic", "documentation", "code", "technology")
    filters = ("page",)

    def __init__(self, net: Net, github_token: str = ""):
        super().__init__(net)
        self.token = github_token

    SOURCE_NAMES = {
        "wikipedia": "Wikipedia", "mdn": "MDN", "learn": "Microsoft Learn", "crossref": "Crossref",
        "openalex": "OpenAlex", "arxiv": "arXiv", "github": "GitHub", "stack": "Stack Overflow",
        "hackernews": "Hacker News", "openverse": "Openverse", "commons": "Wikimedia Commons",
        "sepia": "PeerTube", "archive": "Internet Archive",
    }

    async def search(self, a: Ask) -> Answer:
        parts = {
            "general": [self.wikipedia, self.mdn, self.learn, self.crossref], "academic": [self.openalex, self.crossref, self.arxiv], "documentation": [self.mdn, self.learn, self.wikipedia], "code": [self.github, self.stack],
            "technology": [self.wikipedia, self.github, self.stack, self.hackernews], "images": [self.openverse, self.commons], "videos": [self.sepia, self.archive],
        }.get(a.category)
        if not parts:
            raise WebError("unsupported", f"The open sources have no {CATEGORIES[a.category].lower()} search. Choose another category.")
        tasks = [asyncio.create_task(p(a)) for p in parts]
        loop = asyncio.get_running_loop()
        deadline = loop.time() + 7
        pending = set(tasks)
        try:
            while pending and loop.time() < deadline:
                done, pending = await asyncio.wait(pending, timeout=max(0, deadline - loop.time()),
                                                   return_when=asyncio.FIRST_COMPLETED)
                if any(t.result() for t in done if not t.cancelled() and not t.exception()):
                    deadline = min(deadline, loop.time() + 1.2)
        finally:
            for task in pending:
                task.cancel()
            got = await asyncio.gather(*tasks, return_exceptions=True)
        hits, failed, errors = [], [], []
        for p, r in zip(parts, got):
            label = p.__name__
            if isinstance(r, WebError):
                failed.append({"name": label, "label": self.SOURCE_NAMES.get(label, label), "reason": r.text})
                errors.append(r)
            elif isinstance(r, asyncio.CancelledError):
                failed.append({"name": label, "label": self.SOURCE_NAMES.get(label, label), "reason": "did not respond in time"})
                errors.append(WebError("timeout", "Public sources did not respond in time"))
            elif isinstance(r, BaseException):
                failed.append({"name": label, "label": self.SOURCE_NAMES.get(label, label), "reason": "sent an unexpected answer"})
            else:
                hits += r
        if len(failed) == len(parts) and not errors:
            raise WebError("engines_failed", "Public sources returned unreadable responses")
        if not hits and errors:
            raise errors[0]
        notes = ["General covers Wikipedia, MDN, Microsoft Learn and Crossref. These specialized public indexes do not cover the entire web."] if a.category == "general" else []
        if a.category == "technology":
            notes = ["Technology covers Wikipedia, GitHub, Stack Overflow and Hacker News public indexes."]
        return Answer(hits, more=len(hits) >= 10 and a.page < 10, notes=notes, failed=failed)

    async def _get(self, name: str, url: str, params: dict, headers: dict | None = None) -> Any:
        return await self.net.api("GET", url, name=name, params=params, headers=headers, seconds=9)

    async def wikipedia(self, a: Ask) -> list[Hit]:
        lang = a.language if re.fullmatch(r"[a-z]{2,3}", a.language or "") else "en"
        d = await self._get("Wikipedia", f"https://{lang}.wikipedia.org/w/api.php", {"action": "query", "format": "json", "list": "search", "srsearch": a.query, "srlimit": 10, "sroffset": (a.page - 1) * 10, "srprop": "snippet|timestamp"})
        rows = (d.get("query") or {}).get("search") or [] if isinstance(d, dict) else []
        return [Hit(f"https://{lang}.wikipedia.org/wiki/{r['title'].replace(' ', '_')}", f"{r['title']} - Wikipedia", plain(r.get("snippet")), engines=["wikipedia"], places=[n + 1], facts=[f"Last edited {r['timestamp'][:10]}"] if r.get("timestamp") else []) for n, r in enumerate(rows) if r.get("title")]

    async def mdn(self, a: Ask) -> list[Hit]:
        d = await self._get("MDN", "https://developer.mozilla.org/api/v1/search", {"q": a.query, "locale": "en-US", "page": a.page, "size": 8})
        return [Hit("https://developer.mozilla.org" + r["mdn_url"], r["title"] + " - MDN", plain(r.get("summary")), engines=["mdn"], places=[n + 1 + (3 if a.category == "general" else 0)]) for n, r in enumerate(d.get("documents", [])) if a.category != "general" or r.get("score", 0) > 60]

    async def learn(self, a: Ask) -> list[Hit]:
        d = await self._get("Microsoft Learn", "https://learn.microsoft.com/api/search", {"search": a.query, "locale": "en-us", "$top": 8, "$skip": (a.page - 1) * 8})
        return [Hit(r["url"], plain(r["title"]), plain(r.get("description") or " ".join(plain(x.get("content")) for x in r.get("descriptions", []))), published=iso(r.get("lastUpdatedDate")), engines=["microsoft learn"], places=[n + 1]) for n, r in enumerate(d.get("results", [])) if good(r.get("url"))]

    async def github(self, a: Ask) -> list[Hit]:
        h = {"Accept": "application/vnd.github+json", **({"Authorization": f"Bearer {self.token}"} if self.token else {})}
        d = await self._get("GitHub", "https://api.github.com/search/repositories", {"q": a.query, "per_page": 10, "page": a.page}, h)
        return [Hit(r["html_url"], r["full_name"], plain(r.get("description")), published=iso(r.get("pushed_at")), author=(r.get("owner") or {}).get("login"), engines=["github"], places=[n + 1], facts=[x for x in (number(r.get("stargazers_count"), "star"), r.get("language"), (r.get("license") or {}).get("spdx_id")) if x and x != "NOASSERTION"]) for n, r in enumerate(d.get("items", []))]

    async def stack(self, a: Ask) -> list[Hit]:
        d = await self._get("Stack Overflow", "https://api.stackexchange.com/2.3/search/advanced", {"q": a.query, "site": "stackoverflow", "pagesize": 10, "page": a.page, "sort": "relevance", "order": "desc", "filter": "withbody"})
        return [Hit(r["link"], plain(r["title"]) + " - Stack Overflow", plain(r.get("body"))[:300], published=iso(r.get("creation_date")), author=plain((r.get("owner") or {}).get("display_name")) or None, engines=["stackoverflow"], places=[n + 1], facts=[f"{r.get('score', 0)} votes", "Answered" if r.get("is_answered") else "No accepted answer"]) for n, r in enumerate(d.get("items", []))]

    async def openalex(self, a: Ask) -> list[Hit]:
        flt = [f"from_publication_date:{a.start}"] if a.start else []
        flt += [f"to_publication_date:{a.end}"] if a.end else []
        d = await self._get("OpenAlex", "https://api.openalex.org/works", {"search": a.query, "per-page": 12, "page": a.page, **({"filter": ",".join(flt)} if flt else {})})
        out = []
        for n, r in enumerate(d.get("results", [])):
            place = r.get("primary_location") or {}
            url = r.get("doi") or place.get("landing_page_url") or r.get("id")
            words = sorted(((i, w) for w, at in (r.get("abstract_inverted_index") or {}).items() for i in at[:20]), key=lambda t: t[0])[:70]
            names = [x["author"]["display_name"] for x in r.get("authorships", []) if (x.get("author") or {}).get("display_name")]
            if good(url):
                out.append(Hit(url, plain(r.get("title")) or url, " ".join(w for _, w in words), published=iso(r.get("publication_date")), author=", ".join(names[:3]) + (" and others" if len(names) > 3 else "") or None, engines=["openalex"], places=[n + 1], facts=[x for x in ((place.get("source") or {}).get("display_name"), number(r.get("cited_by_count"), "citation"), "Free to read" if (r.get("open_access") or {}).get("is_oa") else None) if x]))
        return out

    async def crossref(self, a: Ask) -> list[Hit]:
        d = await self._get("Crossref", "https://api.crossref.org/works", {"query": a.query, "rows": 10, "offset": (a.page - 1) * 10, "select": "DOI,title,author,issued,abstract,container-title,URL,is-referenced-by-count,type"})
        items = (d.get("message") or {}).get("items") or [] if isinstance(d, dict) else []
        out = []
        for n, r in enumerate(items):
            day = [x for x in ((r.get("issued") or {}).get("date-parts") or [[None]])[0] if x]
            names = [f"{x.get('given', '')} {x.get('family', '')}".strip() for x in r.get("author", [])]
            if r.get("title"):
                out.append(Hit(r.get("URL") or f"https://doi.org/{r['DOI']}", plain(r["title"][0]), plain(r.get("abstract"))[:400], published=iso("-".join(f"{x:02d}" for x in day)) if day else None, author=", ".join(names[:3]) + (" and others" if len(names) > 3 else "") or None, engines=["crossref"], places=[n + 1], facts=[x for x in (plain((r.get("container-title") or [""])[0]), number(r.get("is-referenced-by-count"), "citation")) if x]))
        return out

    async def hackernews(self, a: Ask) -> list[Hit]:
        d = await self._get("Hacker News", "https://hn.algolia.com/api/v1/search", {"query": a.query, "tags": "story", "hitsPerPage": 10, "page": max(0, a.page - 1)})
        rows = d.get("hits") or [] if isinstance(d, dict) else []
        out = []
        for n, r in enumerate(rows):
            url = r.get("url") or f"https://news.ycombinator.com/item?id={r.get('objectID')}"
            if good(url) and r.get("title"):
                out.append(Hit(url, plain(r["title"]), plain(r.get("story_text"))[:300], published=iso(r.get("created_at")), author=plain(r.get("author")) or None, engines=["hacker news"], places=[n + 1], facts=[x for x in (number(r.get("points"), "point"), number(r.get("num_comments"), "comment")) if x]))
        return out

    async def arxiv(self, a: Ask) -> list[Hit]:
        import defusedxml.ElementTree as ET

        tokens = re.findall(r"[\w-]{2,}", a.query)[:8]
        if not tokens:
            return []
        q = " AND ".join(f"all:{w}" for w in tokens)
        x = await self._get("arXiv", "https://export.arxiv.org/api/query", {"search_query": q, "start": (a.page - 1) * 10, "max_results": 10, "sortBy": "relevance"})
        ns = {"a": "http://www.w3.org/2005/Atom"}
        out = []
        for n, e in enumerate(ET.fromstring(x).findall("a:entry", ns)):
            g = lambda t: plain(e.findtext(f"a:{t}", "", ns))
            names = [plain(y.findtext("a:name", "", ns)) for y in e.findall("a:author", ns)]
            out.append(Hit(g("id").replace("http://", "https://"), g("title"), g("summary")[:400], published=iso(g("published")), author=", ".join(names[:3]) + (" and others" if len(names) > 3 else ""), engines=["arxiv"], places=[n + 1], facts=["Preprint", "Free to read"]))
        return out

    async def openverse(self, a: Ask) -> list[Hit]:
        d = await self._get("Openverse", "https://api.openverse.org/v1/images/", {"q": a.query, "page_size": 20, "page": a.page, "mature": "true" if a.safe == 0 else "false"})
        return [Hit(r["foreign_landing_url"], plain(r.get("title")) or "Untitled", author=plain(r.get("creator")) or None, image=r.get("thumbnail"), full_image=r.get("url"), size=f"{r['width']} × {r['height']}" if r.get("width") and r.get("height") else None, engines=["openverse"], places=[n + 1], facts=[f"Licence {r['license'].upper()}"] if r.get("license") else []) for n, r in enumerate(d.get("results", [])) if good(r.get("foreign_landing_url"))]

    async def commons(self, a: Ask) -> list[Hit]:
        d = await self._get("Wikimedia Commons", "https://commons.wikimedia.org/w/api.php", {"action": "query", "format": "json", "generator": "search", "gsrsearch": f"filetype:bitmap {a.query}", "gsrnamespace": 6, "gsrlimit": 20, "gsroffset": (a.page - 1) * 20, "prop": "imageinfo", "iiprop": "url|size|extmetadata", "iiurlwidth": 400})
        out = []
        for r in sorted((d.get("query") or {}).get("pages", {}).values(), key=lambda r: r.get("index", 0)):
            i = (r.get("imageinfo") or [{}])[0]
            if good(i.get("descriptionurl")):
                m = i.get("extmetadata") or {}
                out.append(Hit(i["descriptionurl"], re.sub(r"^File:|\.\w+$", "", r["title"]), plain((m.get("ImageDescription") or {}).get("value"))[:300], author=plain((m.get("Artist") or {}).get("value"))[:80] or None, image=i.get("thumburl"), full_image=i.get("url"), size=f"{i.get('width')} × {i.get('height')}", engines=["wikimedia commons"], places=[r.get("index", 1)], facts=[f"Licence {m['LicenseShortName']['value']}"] if m.get("LicenseShortName") else []))
        return out

    async def sepia(self, a: Ask) -> list[Hit]:
        d = await self._get("Sepia Search", "https://sepiasearch.org/api/v1/search/videos", {"search": a.query, "count": 15, "start": (a.page - 1) * 15, "sort": "-match", "nsfw": "both" if a.safe == 0 else "false"})
        return [Hit(r["url"], plain(r.get("name")), plain(r.get("description"))[:300], published=iso(r.get("publishedAt")), author=plain((r.get("channel") or {}).get("displayName")) or None, image=r.get("thumbnailUrl"), length=f"{r['duration'] // 60}:{r['duration'] % 60:02d}" if isinstance(r.get("duration"), int) else None, engines=["peertube"], places=[n + 1]) for n, r in enumerate(d.get("data", [])) if good(r.get("url"))]

    async def archive(self, a: Ask) -> list[Hit]:
        d = await self._get("Internet Archive", "https://archive.org/advancedsearch.php", {"q": f"({a.query}) AND mediatype:movies", "fl[]": ["identifier", "title", "description", "date", "creator"], "rows": 10, "page": a.page, "output": "json"})
        one = lambda v: plain(v[0] if isinstance(v, list) and v else v)
        return [Hit(f"https://archive.org/details/{r['identifier']}", one(r.get("title")), one(r.get("description"))[:300], published=iso(one(r.get("date"))), author=one(r.get("creator")) or None, image=f"https://archive.org/services/img/{r['identifier']}", engines=["internet archive"], places=[n + 1]) for n, r in enumerate((d.get("response") or {}).get("docs", []))]

    async def suggest(self, q: str) -> list[str]:
        d = await self._get("Wikipedia", "https://en.wikipedia.org/w/api.php", {"action": "opensearch", "search": q, "limit": 8, "format": "json"})
        return [str(x) for x in d[1]] if isinstance(d, list) and len(d) > 1 else []
