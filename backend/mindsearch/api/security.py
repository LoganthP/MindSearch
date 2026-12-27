"""Request checks. The API has no login because it listens on this computer
only, so it must be certain that requests come from its own page."""

from __future__ import annotations

from urllib.parse import urlsplit

from starlette.responses import JSONResponse

HEADER = "x-mindsearch"
SAFE = {"GET", "HEAD", "OPTIONS"}
CSP = (
    "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; "
    "connect-src 'self' ipc: http://ipc.localhost; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
)
HEADERS = [
    (b"x-content-type-options", b"nosniff"), (b"x-frame-options", b"DENY"), (b"referrer-policy", b"no-referrer"),
    (b"cross-origin-resource-policy", b"same-origin"), (b"cross-origin-opener-policy", b"same-origin"), (b"content-security-policy", CSP.encode()),
    (b"permissions-policy", b"camera=(), microphone=(), geolocation=()"),
]


class LocalOnly:
    """ASGI middleware: host allow-list, same-origin writes, safe headers."""

    def __init__(self, app, hosts: str, origins: str):
        self.app = app
        self.hosts = {h.strip().lower() for h in hosts.split(",") if h.strip()}
        self.origins = {o.strip().lower().rstrip("/") for o in origins.split(",") if o.strip()}

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        h = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
        host = h.get("host", "").lower()
        name = host if host.startswith("[") and host.endswith("]") else host.rsplit(":", 1)[0] if ":" in host else host
        # DNS rebinding: a hostile site can point its own name at 127.0.0.1.
        if name not in self.hosts:
            return await JSONResponse({"detail": "This address is not allowed"}, 421)(scope, receive, send)
        origin = h.get("origin", "").lower().rstrip("/")
        if origin and origin not in self.origins and urlsplit(origin).netloc != host:
            return await JSONResponse({"detail": "Requests from other sites are not allowed"}, 403)(scope, receive, send)
        # A custom header cannot be sent cross-site without a CORS approval we never give.
        if scope["method"] not in SAFE and scope["path"].startswith("/api/") and h.get(HEADER) != "1":
            return await JSONResponse({"detail": "Missing request header"}, 403)(scope, receive, send)

        async def wrapped(message):
            if message["type"] == "http.response.start":
                have = {k.lower() for k, _ in message["headers"]}
                message["headers"] = [*message["headers"], *((k, v) for k, v in HEADERS if k not in have)]
                if scope["path"].startswith("/api/") and b"cache-control" not in have:
                    message["headers"].append((b"cache-control", b"no-store"))
            await send(message)

        await self.app(scope, receive, wrapped)
