"""Optional Ollama client. Refuses anything that would leave this network."""

from __future__ import annotations

import ipaddress
import json
import socket
from typing import Iterator
from urllib.parse import urlsplit

import httpx


class LLMError(Exception):
    pass


def check_local(url: str) -> str:
    """Accept only addresses on this machine or a private network."""
    u = urlsplit(url.strip())
    if u.scheme not in ("http", "https") or not u.hostname or u.username or u.password:
        raise LLMError("Enter an address such as http://127.0.0.1:11434")
    try:
        infos = socket.getaddrinfo(u.hostname, u.port or 11434, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise LLMError(f"The address {u.hostname} could not be found") from exc
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%")[0])
        if not (ip.is_loopback or ip.is_private) or ip.is_link_local:
            raise LLMError("That address is on the internet. MindSearch only talks to a language model on your own computer or network.")
    return f"{u.scheme}://{u.netloc}{u.path.rstrip('/')}"


def is_remote_model(m: dict) -> bool:
    """Ollama can list models that really run on its cloud service. Using one
    would send passages from the user's files to the internet."""
    name = m.get("name") or m.get("model") or ""
    return bool(m.get("remote_host") or m.get("remote_model")) or name.endswith("-cloud") or name.endswith(":cloud")


class Ollama:
    def __init__(self, url: str, timeout: int = 120):
        self.url = url
        self.timeout = timeout

    def _client(self, read: float) -> httpx.Client:
        # trust_env=False: a system proxy must never see document text.
        return httpx.Client(timeout=httpx.Timeout(4, read=read), trust_env=False, follow_redirects=False)

    def status(self) -> dict:
        try:
            base = check_local(self.url)
            with self._client(6) as c:
                version = c.get(f"{base}/api/version").raise_for_status().json().get("version")
                models = c.get(f"{base}/api/tags").raise_for_status().json().get("models", [])
        except LLMError as exc:
            return {"connected": False, "error": str(exc), "models": []}
        except (httpx.HTTPError, ValueError):
            return {"connected": False, "error": "Ollama is not running at this address", "models": []}
        chat = [m for m in models if "embed" not in m["name"] and "bert" not in str(m.get("details", {}).get("family", ""))]
        return {
            "connected": True, "error": None, "version": version, "remote_hidden": sum(map(is_remote_model, chat)),
            "models": [{"name": m["name"], "size": m.get("size"), "parameters": m.get("details", {}).get("parameter_size"), "quantisation": m.get("details", {}).get("quantization_level")} for m in chat if not is_remote_model(m)],
        }

    def context_length(self, model: str) -> int | None:
        try:
            with self._client(6) as c:
                info = c.post(f"{check_local(self.url)}/api/show", json={"model": model}).raise_for_status().json()
            if is_remote_model({**info, "name": model}):
                raise LLMError("That model runs on a cloud service, so MindSearch will not use it")
            return next((int(v) for k, v in info.get("model_info", {}).items() if k.endswith(".context_length")), None)
        except (httpx.HTTPError, ValueError):
            return None

    def chat(self, model: str, messages: list[dict], num_ctx: int = 8192, cancelled=lambda: False) -> Iterator[str]:
        base = check_local(self.url)
        if is_remote_model({"name": model}):
            raise LLMError("That model runs on a cloud service, so MindSearch will not use it")
        body = {"model": model, "messages": messages, "stream": True, "think": False, "options": {"temperature": 0.1, "num_ctx": num_ctx}}
        try:
            with self._client(self.timeout) as c:
                for attempt in range(2):
                    with c.stream("POST", f"{base}/api/chat", json=body) as r:
                        if r.status_code == 400 and attempt == 0 and "think" in body:
                            body.pop("think")  # older servers and non-reasoning models reject the flag
                            continue
                        if r.status_code == 404:
                            raise LLMError(f"The model {model} is not installed in Ollama. Run: ollama pull {model}")
                        if r.status_code >= 400:
                            raise LLMError(f"Ollama answered with an error ({r.status_code})")
                        for line in r.iter_lines():
                            if cancelled():
                                return
                            if not line:
                                continue
                            d = json.loads(line)
                            if d.get("error"):
                                raise LLMError(str(d["error"])[:200])
                            if t := d.get("message", {}).get("content"):
                                yield t
                            if d.get("done"):
                                return
                        return
        except httpx.ReadTimeout as exc:
            raise LLMError(f"The model did not answer within {self.timeout} seconds") from exc
        except httpx.HTTPError as exc:
            raise LLMError("The connection to Ollama was lost") from exc


class Hosted:
    """One explicitly approved turn, using a fixed HTTPS endpoint."""
    endpoints = {
        "openai": ("https://api.openai.com/v1/chat/completions", "gpt-4o-mini"),
        "mistral": ("https://api.mistral.ai/v1/chat/completions", "mistral-small-latest"),
    }

    def __init__(self, provider):
        self.provider = provider

    def chat(self, messages, cancelled):
        from .vault import get
        url, model = self.endpoints[self.provider]
        try:
            key = get(self.provider)
            if not key:
                raise LLMError("Set the provider key before using hosted answers")
            if cancelled():
                return
            with httpx.Client(timeout=60, trust_env=False, follow_redirects=False) as client:
                result = client.post(url, headers={"Authorization": "Bearer " + key},
                                     json={"model": model, "messages": messages, "max_tokens": 1500})
                result.raise_for_status()
                text = result.json()["choices"][0]["message"]["content"]
                if not isinstance(text, str):
                    raise ValueError()
                if not cancelled():
                    yield text
        except LLMError:
            raise
        except Exception:
            raise LLMError("Hosted answer unavailable. Check your key and connection.") from None
