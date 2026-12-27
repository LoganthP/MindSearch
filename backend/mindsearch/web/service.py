"""Web search as the rest of MindSearch uses it.

Only the words of a search, and the address of a page the user opens, leave
this computer. Files never do. Ranking is done here, by the local model."""

from __future__ import annotations

import asyncio
import hashlib
import io
import json
import logging
import re
import threading
import time
from collections import OrderedDict
from concurrent.futures import Future, ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from datetime import date, datetime, timezone
from multiprocessing import get_context
from typing import TYPE_CHECKING, Any, Coroutine
from urllib.parse import parse_qsl, unquote, urlencode, urlsplit

import numpy as np

from ..textutil import WORD, stem, terms
from .extract import extract
from .net import Net, WebError, clean_url
from .providers import CATEGORIES, Answer, Ask, Brave, Hit, OpenSources, Provider, SearXNG, Tavily

if TYPE_CHECKING:
    from ..core import Core

log = logging.getLogger("mindsearch.web")
TRACKING = re.compile(r"^(?:utm_\w+|fbclid|gclid|dclid|msclkid|yclid|igshid|mc_[ce]id|ref|ref_src|ref_url|referrer|source|cmpid|spm|si|feature|_ga|ocid|guccounter)$", re.I)
KEYS = {"brave": "brave_api_key", "tavily": "tavily_api_key", "github": "github_token"}
NAMES = {"en": "English", "hi": "Hindi", "ta": "Tamil", "te": "Telugu", "kn": "Kannada", "ml": "Malayalam", "mr": "Marathi", "bn": "Bengali", "gu": "Gujarati", "pa": "Punjabi", "ur": "Urdu", "de": "German", "fr": "French", "es": "Spanish", "it": "Italian", "pt": "Portuguese", "nl": "Dutch", "pl": "Polish", "ru": "Russian", "uk": "Ukrainian", "tr": "Turkish", "ar": "Arabic", "fa": "Persian", "he": "Hebrew", "id": "Indonesian", "vi": "Vietnamese", "th": "Thai", "zh": "Chinese", "ja": "Japanese", "ko": "Korean", "sv": "Swedish", "da": "Danish", "no": "Norwegian", "fi": "Finnish", "cs": "Czech", "el": "Greek", "ro": "Romanian", "hu": "Hungarian"}


def same(url: str) -> str:
    """One name for all the addresses under which the same page is found."""
    u = urlsplit(url)
    host = re.sub(r"^(?:www\d?|m|mobile|amp)\.", "", (u.hostname or "").lower())
    path = re.sub(r"/(?:amp|index\.(?:html?|php))/?$", "/", unquote(u.path)).rstrip("/")
    if host == "arxiv.org":
        path = re.sub(r"^/(?:pdf|abs|html)/(.+?)(?:\.pdf)?(?:v\d+)?$", r"/abs/\1", path)
    if host == "youtu.be":
        return f"youtube.com/watch?v={path.strip('/')}"
    q = sorted((k, v) for k, v in parse_qsl(u.query) if not TRACKING.match(k))
    if host == "youtube.com" and path == "/watch":
        q = [(k, v) for k, v in q if k == "v"]
    return f"{host}{path}" + (f"?{urlencode(q)}" if q else "")


def site_of(url: str) -> str:
    return re.sub(r"^www\d?\.", "", (urlsplit(url).hostname or "").lower())


def tidy(url: str) -> str:
    """The address without the parts that only follow people around."""
    u = urlsplit(url)
    q = [(k, v) for k, v in parse_qsl(u.query, keep_blank_values=True) if not re.match(r"^(?:utm_\w+|fbclid|gclid|dclid|msclkid|yclid|igshid|mc_[ce]id)$", k, re.I)]
    return u._replace(query=urlencode(q)).geturl() if len(q) != len(parse_qsl(u.query, keep_blank_values=True)) else url


class Web:
    def __init__(self, core: "Core"):
        self.core = core
        self.db = core.db
        self._loop: asyncio.AbstractEventLoop | None = None
        self._net: Net | None = None
        self._lock = threading.Lock()
        self._pool: ProcessPoolExecutor | None = None
        self._cache: OrderedDict[str, tuple[float, dict]] = OrderedDict()
        self._pages: OrderedDict[str, tuple[float, dict]] = OrderedDict()
        self._pictures: OrderedDict[str, str] = OrderedDict()  # only these may be fetched for the page
        self._thumbs: OrderedDict[str, bytes] = OrderedDict()
        self._session_keys = {}
        self._health: dict[str, tuple[float, dict | None]] = {}
        self._recent: list[float] = []
        self._gate: asyncio.Semaphore | None = None

    # -- running ----------------------------------------------------------------
    def _start(self) -> asyncio.AbstractEventLoop:
        with self._lock:
            if self._loop is None:
                loop = asyncio.new_event_loop()
                threading.Thread(target=loop.run_forever, name="web", daemon=True).start()
                self._net = asyncio.run_coroutine_threadsafe(self._open(), loop).result(10)
                self._loop = loop
            return self._loop

    async def _open(self) -> Net:
        self._gate = asyncio.Semaphore(8)
        return Net()

    def submit(self, c: Coroutine) -> Future:
        return asyncio.run_coroutine_threadsafe(c, self._start())

    def run(self, c: Coroutine, timeout: float = 60) -> Any:
        """For threads outside the event loop."""
        f = self.submit(c)
        try:
            return f.result(timeout)
        except TimeoutError:
            f.cancel()
            raise WebError("timeout", "The web did not answer in time") from None

    @property
    def net(self) -> Net:
        self._start()
        return self._net

    def stop(self) -> None:
        with self._lock:
            loop, self._loop = self._loop, None
            if loop:
                try:
                    asyncio.run_coroutine_threadsafe(self._net.close(), loop).result(3)
                except Exception:
                    pass
                loop.call_soon_threadsafe(loop.stop)
            pool, self._pool = self._pool, None
            if pool:
                for p in list((getattr(pool, "_processes", None) or {}).values()):
                    p.kill()
                pool.shutdown(wait=False, cancel_futures=True)

    # -- providers -----------------------------------------------------------------
    def key(self, name: str) -> str:
        """A key from the environment wins over one typed into Settings."""
        configured = getattr(self.core.env, KEYS[name])
        if configured:
            return configured
        legacy = self.db.get_state(f"key_{name}", "")
        if not self.core.env.lifeline:
            return self._session_keys.get(name, legacy or "")
        from .. import vault
        try:
            if legacy:
                vault.put(name, legacy)
                self.db.set_state(f"key_{name}", "")
            return vault.get(name)
        except Exception:
            return ""

    def set_key(self, name: str, value: str) -> None:
        if name not in KEYS:
            raise KeyError(name)
        if value and not re.fullmatch(r"[\w.\-]{8,200}", value):
            raise WebError("bad_key", "This does not look like an API key")
        if self.core.env.lifeline:
            from .. import vault
            try:
                vault.put(name, value)
            except Exception:
                raise WebError("bad_key", "The system credential store is unavailable") from None
            self.db.set_state(f"key_{name}", "")
        else:
            self._session_keys[name] = value
            if self.db.get_state(f"key_{name}", ""):
                self.db.set_state(f"key_{name}", "")
        self._health.clear()
        self._cache.clear()

    def providers(self) -> dict[str, Provider]:
        n = self.net
        s = self.core.settings
        out: list[Provider] = []
        if endpoint := s.web_searxng_url or self.core.env.searxng_url:
            out.append(SearXNG(n, endpoint))
        out.extend([Brave(n, self.key("brave")), Tavily(n, self.key("tavily")), OpenSources(n, self.key("github"))])
        order = list(dict.fromkeys([*s.web_priority, *(p.id for p in out)]))
        return {p.id: p for p in sorted(out, key=lambda p: order.index(p.id))}

    async def status(self, fresh: bool = False) -> dict:
        ps = self.providers()

        async def one(p: Provider) -> dict:
            err = None
            if not self.core.settings.web_enabled:
                err = {"kind":"off", "text":"Web search is off"}
            elif p.id in self.core.settings.web_disabled:
                err = {"kind": "disabled", "text": "Disabled"}
            elif not p.ready():
                err = {"kind": "missing_key", "text": f"{p.name} needs an API key"} if p.needs_key else {"kind": "not_set_up", "text": "Not set up"}
            else:
                at, old = self._health.get(p.id, (0, None))
                if (not fresh and time.time() - at < 60) or (old and old.get("until", 0) > time.time()):
                    err = old
                else:
                    try:
                        await p.check()
                    except WebError as exc:
                        err = {"kind": exc.kind, "text": exc.text}
                    self._health[p.id] = (time.time(), err)
            return {"id": p.id, "name": p.name,
                    "last_success": self.db.get_state("web_success_"+p.id, None),
                    "limits": self.net.limits(p.id), "about": p.about, "needs_key": p.needs_key, "has_key": bool(p.needs_key and p.ready()), "key_from_env": bool(p.needs_key and getattr(self.core.env, KEYS.get(p.id, "searxng_url"))),
                    "ready": err is None, "error": err, "categories": list(p.categories), "filters": list(p.filters)}

        rows = await asyncio.gather(*(one(p) for p in ps.values()))
        s = self.core.settings
        ready = [r["id"] for r in rows if r["ready"]]
        chosen = s.web_provider if s.web_provider in ready else next(iter(ready), "")
        return {"enabled": s.web_enabled, "provider": s.web_provider, "using": chosen, "providers": rows, "categories": [{"id": k, "label": v, "providers": [r["id"] for r in rows if r["ready"] and k in r["categories"]]} for k, v in CATEGORIES.items()], "languages": NAMES, "github_token": bool(self.key("github"))}

    def _allowed(self) -> None:
        if not self.core.settings.web_enabled:
            raise WebError("off", "Searching the web is turned off in Settings")

    async def _order(self, category: str, want: str | None) -> list[Provider]:
        """Which providers to ask, best first."""
        ps = self.providers()
        s = self.core.settings
        if want and want != "auto":
            if want in s.web_disabled:
                raise WebError("unsupported", "This provider is disabled in Settings")
            if want not in ps:
                raise WebError("unsupported", "Unknown search provider")
            p = ps[want]
            if not p.ready():
                raise WebError("missing_key" if p.needs_key else "not_set_up", f"{p.name} needs an API key. Add it in Settings, under Web search." if p.needs_key else f"{p.name} is not set up. See Settings, under Web search.")
            if category not in p.categories:
                raise WebError("unsupported", f"{p.name} has no {CATEGORIES[category].lower()} search. Choose another provider or category.")
            return [p]
        found = [p for p in ps.values() if p.id not in s.web_disabled and p.ready() and category in p.categories]
        # Something that just failed goes to the back of the line for a while.
        bad = {i for i, (at, e) in self._health.items() if e and time.time() - at < 60}
        found.sort(key=lambda p: (p.id in bad, p.id != s.web_provider))
        if not found:
            raise WebError("unsupported", f"No provider that is set up has {CATEGORIES[category].lower()} search. Choose another category or enable a suitable provider under Web search.")
        return found

    # -- searching --------------------------------------------------------------------
    async def search(self, a: Ask, provider: str | None = None, sort: str = "relevance", fresh: bool = False) -> dict:
        self._allowed()
        a.query = " ".join(a.query.split())
        if not a.query:
            raise WebError("invalid", "Type what to search for")
        t0 = time.perf_counter()
        key = json.dumps([a.__dict__, provider, self.core.settings.web_provider, self.core.settings.web_priority, self.core.settings.web_disabled, self.core.settings.web_searxng_url], sort_keys=True)
        at, base = self._cache.get(key, (0, None))
        cached = (not fresh) and base is not None and time.time() - at < (45 if base["failed"] or base["notes"] else 600)
        if not cached:
            now = time.time()
            self._recent = [t for t in self._recent if now - t < 60]
            if len(self._recent) >= 40:
                raise WebError("rate_limited", "That were many searches in a minute. Wait a moment, so that the search engines do not block this computer.", 60)
            self._recent.append(now)
            base = await self._ask(a, provider)
            self._cache[key] = (now, base)
            while len(self._cache) > 60:
                self._cache.popitem(last=False)
        rows = list(base["results"])
        if sort == "date":
            rows.sort(key=lambda r: r["published"] or "", reverse=True)
        return {**base, "cached": cached, "results": rows, "sort": sort, "took_ms": round((time.perf_counter() - t0) * 1000, 1)}

    async def _ask(self, a: Ask, provider: str | None) -> dict:
        tried: list[dict] = []
        order = await self._order(a.category, provider)
        for i, p in enumerate(order):
            try:
                _, health = self._health.get(p.id, (0,None))
                if health and health.get("until", 0) > time.time():
                    raise WebError("rate_limited",health["text"],max(1,round(health["until"]-time.time())))
                try:
                    ans = await asyncio.wait_for(self._pages_of(p, a), 8 if i+1 < len(order) else 16)
                except asyncio.TimeoutError:
                    raise WebError("timeout", f"{p.name} did not respond in time") from None
                self.db.set_state("web_success_"+p.id, time.time())
                self._health[p.id] = (time.time(), None)
                break
            except WebError as exc:
                if exc.kind in ("unreachable", "bad_key", "timeout", "rate_limited", "engines_failed"):
                    self._health[p.id] = (time.time(), {"kind": exc.kind, "text": exc.text,
                        "until": time.time()+(exc.retry_after or 60) if exc.kind == "rate_limited" else 0})
                if i == len(order) - 1 or exc.kind in ("invalid",):
                    if tried:  # name the first, which is the one the user expects
                        exc.text += f" Before that, {tried[0]['name']} failed: {tried[0]['reason']}"
                    raise
                tried.append({"name": p.name, "reason": exc.text})
            except Exception as exc:
                log.warning("Provider %s returned %s", p.id, type(exc).__name__)
                if i == len(order) - 1:
                    raise WebError("unreachable", f"{p.name} sent an answer that could not be read") from exc
                tried.append({"name": p.name, "reason": "sent an answer that could not be read"})
        hits, merged = self._merge(ans.hits)
        hits, dropped = self._filter(hits, a, p)
        notes = [*(f"{t['name']} was not available ({t['reason']}), so {p.name} was asked instead." for t in tried), *ans.notes]
        if dropped.get("undated"):
            notes.append(f"{dropped['undated']} results without a date are left out, because you chose a time.")
        if not hits and ans.hits:
            notes.append(f"The search engines gave {len(ans.hits)} results, but none that is known to be from the time you chose.")
        rows = await asyncio.get_running_loop().run_in_executor(None, self._rank, hits, a)
        return {
            "query": a.query, "category": a.category, "page": a.page, "provider": p.id, "provider_name": p.name, "filters_applied": list(p.applies(a.category)), "results": rows, "more": ans.more and bool(rows), "notes": notes, "related": [r for r in ans.related if r.lower() != a.query.lower()],
            "merged": merged, "failed": ans.failed, "at": time.time(),
        }

    async def _pages_of(self, p: Provider, a: Ask) -> Answer:
        """Services that do not know exact days are asked for more, because
        many of their results fall away afterwards."""
        own = p.applies(a.category)
        if not (a.start or a.end or a.time) or "dates" in own or (a.time and "time" in own):
            return await p.search(a)
        got = await asyncio.gather(*(p.search(Ask(**{**a.__dict__, "page": (a.page - 1) * 3 + n})) for n in (1, 2, 3)), return_exceptions=True)
        ok = [g for g in got if isinstance(g, Answer)]
        if not ok:
            raise got[0]
        return Answer([h for g in ok for h in g.hits], more=ok[-1].more and a.page < 3, notes=ok[0].notes, related=ok[0].related, failed=ok[0].failed)

    @staticmethod
    def _merge(hits: list[Hit]) -> tuple[list[Hit], int]:
        """The same page found by several engines becomes one result."""
        out: OrderedDict[str, Hit] = OrderedDict()
        for h in hits:
            h.url = tidy(h.url)
            k = same(h.url)
            if a := out.get(k):
                a.engines += [e for e in h.engines if e not in a.engines]
                a.places += h.places
                if len(h.snippet) > len(a.snippet):
                    a.snippet = h.snippet
                for f in ("published", "author", "image", "full_image", "size", "length"):
                    setattr(a, f, getattr(a, f) or getattr(h, f))
                if h.url.startswith("https:") and a.url.startswith("http:"):
                    a.url = h.url
            else:
                out[k] = h
        return list(out.values()), len(hits) - len(out)

    @staticmethod
    def _filter(hits: list[Hit], a: Ask, p: Provider) -> tuple[list[Hit], dict]:
        """What the service does not filter itself is filtered here."""
        def on(h: Hit, names: list[str]) -> bool:
            s = site_of(h.url)
            return any(s == n or s.endswith("." + n) for n in names)

        dropped: dict[str, int] = {}
        if a.sites:
            hits = [h for h in hits if on(h, a.sites)]
        if a.without:
            hits = [h for h in hits if not on(h, a.without)]
        if a.start or a.end:
            keep = [h for h in hits if h.published and (not a.start or h.published[:10] >= a.start) and (not a.end or h.published[:10] <= a.end)]
            if "dates" in p.applies(a.category):  # trust the service for results that show no date
                keep = [h for h in hits if not h.published or h in keep]
            dropped["undated"] = sum(not h.published for h in hits) if "dates" not in p.applies(a.category) else 0
            hits = keep
        elif a.time and "time" not in p.applies(a.category):
            days = {"day": 1, "week": 7, "month": 31, "year": 366}[a.time]
            lim = datetime.fromtimestamp(time.time() - days * 86400, timezone.utc).date().isoformat()
            dropped["undated"] = sum(not h.published for h in hits)
            hits = [h for h in hits if h.published and h.published[:10] >= lim]
        return hits, dropped

    def _rank(self, hits: list[Hit], a: Ask) -> list[dict]:
        """Engines' own order, agreement between them, and what the local
        reading model thinks of title and description."""
        if not hits:
            return []
        fused = np.array([sum(1 / (12 + pl) for pl in h.places) for h in hits])
        score = fused / fused.max()
        rr = None
        if a.category not in ("images", "videos") and self.core.settings.web_rerank:
            try:
                rr = self.core.inference.by_kind("rerank")
            except Exception:
                log.exception("Ranking model")
        if rr:
            top = np.argsort(-score)[:60]
            s = np.array(rr.score(a.query, [f"{hits[i].title}. {hits[i].snippet}"[:700] for i in top]))
            fit = 1 / (1 + np.exp(-s / 2))
            score = score * 0.5
            score[top] += 0.5 * fit
        words = {stem(w): w for w in terms(a.query)}
        out = []
        for i in np.argsort(-score, kind="stable"):
            h = hits[i]
            title, text = ({stem(w) for w in WORD.findall(t.lower())} for t in (h.title, h.snippet))
            in_title = [w for s_, w in words.items() if s_ in title]
            in_text = [w for s_, w in words.items() if s_ in text and w not in in_title]
            why = []
            if in_title:
                why.append("In the title: " + ", ".join(in_title))
            if in_text:
                why.append("In the description: " + ", ".join(in_text))
            if len(h.engines) > 1:
                why.append(f"Found by {len(h.engines)} engines: " + ", ".join(h.engines))
            if rr and not in_title and not in_text and score[i] > 0.5:
                why.append("Close in meaning, judged by the model on this computer")
            out.append({
                "id": hashlib.sha1(same(h.url).encode()).hexdigest()[:16], "url": h.url, "title": h.title[:300], "site": site_of(h.url), "snippet": h.snippet[:600], "published": h.published, "author": h.author, "category": a.category, "engines": h.engines, "facts": h.facts, "why": why,
                "image": self.picture(h.image) if h.image else None, "full_image": self.picture(h.full_image) if h.full_image and h.full_image != h.image else None, "size": h.size, "length": h.length,
            })
        return out

    async def suggest(self, q: str) -> list[str]:
        """Asks a provider for completions. Off unless the user turned it on,
        because it sends every few letters."""
        s = self.core.settings
        if not s.web_enabled or not s.web_suggest or len(q.strip()) < 3:
            return []
        for p in self.providers().values():
            if p.ready() and hasattr(p, "suggest"):
                try:
                    return await p.suggest(q.strip()[:120])
                except WebError:
                    continue
        return []

    # -- pages ---------------------------------------------------------------------------
    def _executor(self) -> ProcessPoolExecutor:
        with self._lock:
            if self._pool is None:
                from ..worker import init_worker

                self._pool = ProcessPoolExecutor(max_workers=1, mp_context=get_context("spawn"), initializer=init_worker, max_tasks_per_child=200)
            return self._pool

    async def page(self, url: str) -> dict:
        """The text of one public page. Never signs in, never runs scripts."""
        self._allowed()
        url = clean_url(url)
        k = same(url)
        at, have = self._pages.get(k, (0, None))
        if have and time.time() - at < 1800:
            return have
        async with self._gate:
            got = await self.net.get(url)
            try:
                d = await asyncio.wait_for(asyncio.wrap_future(self._executor().submit(extract, got.body, got.url, got.kind, got.clipped)), 25)
            except (BrokenProcessPool, TimeoutError) as exc:
                with self._lock:
                    pool, self._pool = self._pool, None
                if pool:
                    pool.shutdown(wait=False, cancel_futures=True)
                raise WebError("unreadable", "This page could not be turned into text") from exc
            except Exception as exc:
                log.warning("Reading a page failed: %s", type(exc).__name__)
                raise WebError("unreadable", "This page could not be turned into text") from exc
        from .providers import iso

        if d["canonical"]:
            try:  # a page may only name another address of its own site
                d["canonical"] = clean_url(d["canonical"]) if site_of(d["canonical"]) == site_of(got.url) else None
            except WebError:
                d["canonical"] = None
        d |= {"url": got.url, "asked_url": url, "site": d["site"] or site_of(got.url), "domain": site_of(got.url), "published": iso(d["published"]), "fetched_at": time.time(), "type": got.kind, "title": d["title"] or site_of(got.url)}
        self._pages[k] = (time.time(), d)
        while len(self._pages) > 40:
            self._pages.popitem(last=False)
        return d

    # -- pictures --------------------------------------------------------------------------
    def picture(self, url: str) -> str | None:
        """A token for a picture of a result. The page may only ask for
        pictures by token, so this server cannot be used to fetch anything."""
        t = hashlib.sha256(url.encode()).hexdigest()[:24]
        self._pictures[t] = url
        self._pictures.move_to_end(t)
        while len(self._pictures) > 6000:
            self._pictures.popitem(last=False)
        return t

    async def image(self, token: str) -> bytes:
        self._allowed()
        if token in self._thumbs:
            self._thumbs.move_to_end(token)
            return self._thumbs[token]
        url = self._pictures.get(token)
        if not url:
            raise KeyError(token)
        async with self._gate:
            got = await self.net.get(url, accept="image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8", kinds=("image/", "application/octet-stream", "binary/octet-stream"), limit=12 << 20, seconds=12)
        data = await asyncio.get_running_loop().run_in_executor(None, _small, got.body)
        self._keep(token, data)
        return data

    def _keep(self, token: str, data: bytes) -> None:
        self._thumbs[token] = data
        while len(self._thumbs) > 500:
            self._thumbs.popitem(last=False)

    async def icon(self, site: str) -> bytes:
        """The small sign of a website, from one service instead of from every
        website in the list, which would otherwise all see this computer."""
        self._allowed()
        if not self.core.settings.web_icons or not re.fullmatch(r"[a-z0-9.-]{3,120}", site):
            raise KeyError(site)
        k = f"icon:{site}"
        if k not in self._thumbs:
            async with self._gate:
                got = await self.net.get(f"https://icons.duckduckgo.com/ip3/{site}.ico", accept="image/*", kinds=("image/",), limit=1 << 20, seconds=6)
            self._keep(k, await asyncio.get_running_loop().run_in_executor(None, _small, got.body, 64))
        return self._thumbs[k]


def _small(raw: bytes, side: int = 1000) -> bytes:
    """Drawn anew, so only pixels reach the browser."""
    from PIL import Image, ImageOps

    from ..extract.images import flatten

    try:
        with Image.open(io.BytesIO(raw)) as im:
            if im.width * im.height > 60_000_000:
                raise ValueError("too large")
            im = ImageOps.exif_transpose(im)
            im = im.convert("RGBA") if side <= 64 else flatten(im)
            im.thumbnail((side, side))
            out = io.BytesIO()
            im.save(out, "WEBP", quality=82)
            return out.getvalue()
    except Exception as exc:
        raise WebError("unsupported", "This picture could not be read") from exc


def day(raw: str | None) -> str | None:
    if not raw:
        return None
    try:
        return date.fromisoformat(raw).isoformat()
    except ValueError as exc:
        raise WebError("invalid", "Dates must look like 2026-01-31") from exc


def sites(raw: list[str]) -> list[str]:
    """Domains as the user typed them, also with https:// and paths."""
    out = []
    for r in raw:
        r = r.strip().lower()
        h = urlsplit(r if "//" in r else f"//{r}").hostname or ""
        h = re.sub(r"^www\.", "", h)
        if not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]{2,}", h):
            raise WebError("invalid", f"“{r[:60]}” is not a website name")
        out.append(h)
    return list(dict.fromkeys(out))[:12]
