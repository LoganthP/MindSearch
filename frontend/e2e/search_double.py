"""A stand-in for SearXNG, for tests only. It answers in SearXNG's format, so
the tests can check paging, filters, errors and cancelling without the internet
and always get the same thing. The application never uses it. Tests against
real search engines are in web.live.spec.ts and backend/tests/test_web.py."""
import json
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

SITES = ["alpha.example.org", "beta.example.org", "gamma.example.net"]
seen: list[dict] = []


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        u = urlsplit(self.path)
        p = {k: v[0] for k, v in parse_qs(u.query).items()}
        if u.path == "/seen":
            return self.reply(seen)
        if u.path != "/search":
            return self.reply({"ok": True})
        q, page = p["q"], int(p.get("pageno", 1))
        seen.append({**p, "headers": dict(self.headers)})
        if "broken" in q:
            return self.reply({}, 500)
        if "busy" in q:
            return self.reply({}, 429)
        if "slowly" in q:
            time.sleep(6)
        only = [w[5:] for w in q.split() if w.startswith("site:")]
        topic = " ".join(w for w in q.split() if not w.startswith(("site:", "-site:")) and w not in ("OR", "(", ")"))
        out = []
        for i in range(0 if "nothing" in q or "silent" in q or page > 3 else 9):
            n = (page - 1) * 9 + i
            site = SITES[n % 3]
            out.append({"url": f"https://{site}/{'-'.join(topic.split())}/{n}?utm_source=x", "title": f"{topic.capitalize()} explained, part {n + 1}", "content": f"Everything about {topic}, in part {n + 1} of a longer series.", "engine": "one", "engines": ["one", "two"] if n % 2 else ["one"], "publishedDate": f"2026-{12 - n % 9:02d}-10T08:00:00" if n % 3 else None, "category": p.get("categories", "general"), "thumbnail": "", "img_src": ""})
        if out:  # the same page once more, found by another engine
            out.append({**out[0], "url": out[0]["url"].replace("https://", "https://www.").replace("?utm_source=x", ""), "engine": "three", "engines": ["three"]})
        if only:
            out = [r for r in out if any(s in r["url"] for s in only)]
        self.reply({"query": q, "results": out, "suggestions": [f"{topic} for beginners"] if out else [], "unresponsive_engines": [] if "nothing" in q else [["four", "timeout"]]})

    def reply(self, d, code=200):
        b = json.dumps(d).encode()
        try:
            self.send_response(code)
            if code == 429:
                self.send_header("Retry-After", "1")
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(b)))
            self.end_headers()
            self.wfile.write(b)
        except OSError:
            pass  # the search was cancelled


ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), Handler).serve_forever()
