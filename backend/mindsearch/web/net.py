"""Fetching from the public internet, and from nowhere else.

A page or a search result can name any address, also one inside the user's own
network. So every address is resolved here, every result of that is checked,
and the connection goes to exactly the address that was checked. Redirects go
through the same gate one by one."""

from __future__ import annotations

import asyncio
import ipaddress
import os
import re
import socket
import time
from dataclasses import dataclass, field
from urllib.parse import urljoin, urlsplit, urlunsplit

import httpx

from .. import __version__

AGENT = f"Mozilla/5.0 (compatible; MindSearch/{__version__}; personal search on the user's own computer)"
MAX_BYTES = 6 << 20
MAX_REDIRECTS = 5
PORTS = {80, 443, 8080, 8443}
PRIVATE_NAMES = re.compile(r"(?:^|\.)(?:localhost|local|localdomain|internal|intranet|lan|home|corp|private|home\.arpa|test|invalid|onion)$", re.I)


class WebError(Exception):
    """Something the user should read. `kind` is for the interface."""

    def __init__(self, kind: str, text: str, retry_after: int | None = None):
        super().__init__(text)
        self.kind, self.text, self.retry_after = kind, text, retry_after


def public_ip(raw: str) -> bool:
    ip = ipaddress.ip_address(raw.split("%")[0])
    if isinstance(ip, ipaddress.IPv6Address):
        # IPv4 addresses can be wrapped in several ways. Judge what is inside.
        if ip.ipv4_mapped or ip.sixtofour:
            return public_ip(str(ip.ipv4_mapped or ip.sixtofour))
        if ip in ipaddress.ip_network("64:ff9b::/96"):
            return public_ip(str(ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF)))
        if ip.teredo or ip in ipaddress.ip_network("64:ff9b:1::/48"):
            return False
    return ip.is_global and not (ip.is_multicast or ip.is_reserved or ip.is_unspecified or ip.is_loopback or ip.is_link_local)


def clean_url(url: str) -> str:
    """A well-formed public http(s) address, or an error."""
    url = (url or "").strip()
    if len(url) > 4000 or re.search(r"[\x00-\x20\x7f\\]", url):
        raise WebError("invalid", "This is not a valid web address")
    try:
        u = urlsplit(url)
        host, port = u.hostname, u.port
    except ValueError as exc:
        raise WebError("invalid", "This is not a valid web address") from exc
    if u.scheme not in ("http", "https"):
        raise WebError("invalid", "Only http and https addresses can be opened")
    if not host or u.username or u.password:
        raise WebError("invalid", "This is not a valid web address")
    if port and port not in PORTS:
        raise WebError("blocked", "This address uses an unusual port and was not opened")
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        # Browsers read 2130706433, 0x7f.1 and 127.1 as addresses too.
        if re.fullmatch(r"(?:0x[0-9a-f]*|\d+)(?:\.(?:0x[0-9a-f]*|\d+))*\.?", host, re.I) or "." not in host or PRIVATE_NAMES.search(host.rstrip(".")):
            raise WebError("blocked", "This address points into a private network, so it was not opened") from None
        try:
            host = host.encode("idna").decode("ascii")
        except UnicodeError as exc:
            raise WebError("invalid", "This is not a valid web address") from exc
    else:
        if not public_ip(str(ip)):
            raise WebError("blocked", "This address points into a private network, so it was not opened")
        host = f"[{ip}]" if ip.version == 6 else str(ip)
    return urlunsplit((u.scheme, host + (f":{port}" if port else ""), u.path or "/", u.query, ""))


async def resolve(host: str, port: int) -> str:
    """One checked address. If any answer is private, none is used."""
    try:
        infos = await asyncio.wait_for(asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM), 6)
    except (OSError, TimeoutError) as exc:
        raise WebError("not_found", f"The website {host} could not be found. It may not exist, or this computer is offline.") from exc
    found = list(dict.fromkeys(i[4][0] for i in infos))
    if not found:
        raise WebError("not_found", f"The website {host} could not be found")
    if not all(public_ip(a) for a in found):
        raise WebError("blocked", "This website's name points into a private network, so it was not opened")
    v4 = [a for a in found if ":" not in a]
    return (v4 or found)[0]


@dataclass
class Page:
    url: str
    status: int
    kind: str
    body: bytes
    charset: str | None = None
    clipped: bool = False
    hops: list[str] = field(default_factory=list)


STATUS = {
    401: ("login", "This page needs a login. MindSearch does not sign in anywhere, so open it in your browser."),
    402: ("paywall", "This page is only for subscribers. Open the website to read it."),
    403: ("denied", "The website does not let programs read this page. Open it in your browser."),
    404: ("not_found", "This page no longer exists"), 410: ("not_found", "This page no longer exists"),
    429: ("rate_limited", "The website asks to slow down. Try again in a few minutes."),
    451: ("denied", "This page is not available for legal reasons"),
}


class Net:
    """One client for the public web. Closed with its event loop."""

    def __init__(self) -> None:
        # Only for networks that cannot reach the web otherwise. The proxy then
        # looks names up, but the rules for names and addresses still hold.
        self._until: dict[str,float] = {}
        self._locks: dict[str,asyncio.Lock] = {}
        self.proxy = os.environ.get("MINDSEARCH_WEB_PROXY") or None
        self.http = httpx.AsyncClient(
            timeout=httpx.Timeout(10, connect=6), follow_redirects=False, trust_env=False, proxy=self.proxy, verify=os.environ.get("MINDSEARCH_WEB_CA") or True,
            limits=httpx.Limits(max_connections=24, max_keepalive_connections=8), headers={"User-Agent": AGENT}, cookies=None,
        )

    async def close(self) -> None:
        await self.http.aclose()

    async def _request(self, url: str, accept: str) -> httpx.Request:
        u = urlsplit(url)
        host = u.hostname or ""
        port = u.port or (443 if u.scheme == "https" else 80)
        headers = {"Accept": accept, "Accept-Language": "en;q=0.9, *;q=0.5", "Host": u.netloc}
        if self.proxy:
            return self.http.build_request("GET", url, headers=headers)
        ip = await resolve(host, port)
        at = f"[{ip}]" if ":" in ip else ip
        # Connect to the checked address, but speak to, and verify, the name.
        return self.http.build_request("GET", urlunsplit((u.scheme, f"{at}:{port}", u.path, u.query, "")), headers=headers, extensions={"sni_hostname": host.strip("[]")})

    async def get(self, url: str, accept: str = "text/html,application/xhtml+xml,text/plain;q=0.8,application/pdf;q=0.7", kinds: tuple[str, ...] = ("text/html", "application/xhtml+xml", "text/plain", "application/pdf"), limit: int = MAX_BYTES, seconds: float = 18) -> Page:
        try:
            return await asyncio.wait_for(self._get(clean_url(url), accept, kinds, limit), seconds)
        except TimeoutError as exc:
            raise WebError("timeout", "The website did not answer in time") from exc
        except httpx.TimeoutException as exc:
            raise WebError("timeout", "The website did not answer in time") from exc
        except httpx.HTTPError as exc:
            raise WebError("unreachable", "The website could not be reached") from exc

    async def _get(self, url: str, accept: str, kinds: tuple[str, ...], limit: int) -> Page:
        hops: list[str] = []
        for _ in range(MAX_REDIRECTS + 1):
            res = await self.http.send(await self._request(url, accept), stream=True)
            try:
                if res.status_code in (301, 302, 303, 307, 308) and res.headers.get("location"):
                    hops.append(url)
                    url = clean_url(urljoin(url, res.headers["location"]))
                    continue
                if res.status_code in STATUS:
                    raise WebError(*STATUS[res.status_code])
                if res.status_code >= 400:
                    raise WebError("unreachable", f"The website answered with an error ({res.status_code})")
                kind, _, rest = res.headers.get("content-type", "text/html").partition(";")
                kind = kind.strip().lower()
                if not any(kind == k or (k.endswith("/") and kind.startswith(k)) for k in kinds):
                    raise WebError("unsupported", f"This address is a file of type {kind or 'unknown'}, not a page that can be read here")
                body, clipped = bytearray(), False
                async for part in res.aiter_bytes():
                    body += part
                    if len(body) > limit:
                        clipped = True
                        del body[limit:]
                        break
                m = re.search(r"charset=[\"']?([\w-]+)", rest)
                return Page(url, res.status_code, kind, bytes(body), m[1] if m else None, clipped, hops)
            finally:
                await res.aclose()
        raise WebError("unreachable", "The website kept redirecting and was given up on")

    def limits(self, provider):
        names = {"Brave Search": "brave", "Tavily": "tavily"}
        return {name: until for name,until in self._until.items()
                if until > time.time() and names.get(name,"open")==provider}

    async def api(self, method, url, *, name, **kwargs):
        # Serialize calls per service, including paginated and concurrent searches.
        async with self._locks.setdefault(name, asyncio.Lock()):
            remaining = self._until.get(name,0)-time.time()
            if remaining > 0:
                raise WebError("rate_limited", f"{name} requested a pause", int(remaining)+1)
            if name == "arXiv":
                self._until[name] = time.time()+3.1
            try:
                data = await self._api(method,url,name=name,**kwargs)
            except WebError as exc:
                if exc.kind=="rate_limited":
                    self._until[name] = time.time()+(exc.retry_after or 60)
                raise
            if isinstance(data,dict) and isinstance(data.get("backoff"),int):
                self._until[name] = time.time()+data["backoff"]
            return data

    async def _api(self, method: str, url: str, *, name: str, headers: dict | None = None, params: dict | None = None, body: dict | None = None, seconds: float = 12) -> dict | list | str:
        """Call a search service whose address is written in this program."""
        try:
            res = await self.http.request(method, url, params=params, json=body, headers={"Accept": "application/json", **(headers or {})}, timeout=seconds)
        except httpx.TimeoutException as exc:
            raise WebError("timeout", f"{name} did not answer in time") from exc
        except httpx.HTTPError as exc:
            raise WebError("unreachable", f"{name} could not be reached. Check the internet connection.") from exc
        if res.status_code in (401, 403) or (res.status_code == 422 and "TOKEN" in res.text.upper()):
            raise WebError("bad_key", f"{name} did not accept the API key" if headers else f"{name} refused the request")
        if res.status_code in (429, 432, 433):
            after = res.headers.get("retry-after", "")
            raise WebError("rate_limited", f"{name} allows no more searches for now. Try again later, or choose another provider.", int(after) if after.isdigit() else None)
        if res.status_code >= 400:
            raise WebError("unreachable", f"{name} answered with an error ({res.status_code})")
        if "json" not in res.headers.get("content-type", ""):
            return res.text
        try:
            return res.json()
        except ValueError as exc:
            raise WebError("unreachable", f"{name} sent an answer that could not be read") from exc


def now() -> float:
    return time.time()
