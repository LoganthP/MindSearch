"""Local model registry.

Every file is pinned to a repository revision and a SHA-256 checksum. Nothing
is downloaded until the user agrees, and nothing but these files is fetched.
"""

from __future__ import annotations

import hashlib
import logging
import shutil
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Literal

import httpx

log = logging.getLogger("mindsearch.models")
HUB = "https://huggingface.co"


@dataclass(frozen=True)
class ModelFile:
    remote: str
    local: str
    sha256: str
    size: int


@dataclass(frozen=True)
class ModelSpec:
    id: str
    kind: Literal["text", "image", "rerank", "ner"]
    name: str
    purpose: str
    license: str
    source: str
    repo: str
    revision: str
    files: tuple[ModelFile, ...]
    dim: int = 0
    recommended: bool = False
    pooling: Literal["cls", "mean"] = "cls"
    query_prefix: str = ""
    passage_prefix: str = ""
    # Cosine values are only comparable within one model, so each model has its
    # own cut-offs, measured with benchmark/calibrate.py on the sample library.
    min_similarity: float = 0.0  # below this a passage is not a match
    strong_similarity: float = 1.0  # above this the text clearly answers the query
    related_similarity: float = 0.0  # two files are about related things
    topic_similarity: float = 0.0  # a file belongs to a topic
    same_statement: float = 1.0  # two sentences make the same point
    other_statement: float = 0.0  # two sentences have nothing in common

    @property
    def size(self) -> int:
        return sum(f.size for f in self.files)


REGISTRY: dict[str, ModelSpec] = {
    m.id: m
    for m in (
        ModelSpec(
            id="all-minilm-l6-v2", kind="text", name="MiniLM L6 (English)", dim=384, recommended=True, pooling="mean",
            purpose="Understands the meaning of documents. The smallest and fastest, and the best at telling relevant from irrelevant in our tests.",
            license="Apache-2.0", source="https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2",
            repo="Xenova/all-MiniLM-L6-v2", revision="751bff37182d3f1213fa05d7196b954e230abad9",
            files=(
                ModelFile("onnx/model_quantized.onnx", "model.onnx", "afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1", 22972370),
                ModelFile("tokenizer.json", "tokenizer.json", "da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0", 711661),
            ),
            min_similarity=0.25, strong_similarity=0.40, related_similarity=0.42, topic_similarity=0.24, same_statement=0.60, other_statement=0.40,
        ),
        ModelSpec(
            id="bge-small-en-v1.5", kind="text", name="BGE Small (English)", dim=384,
            purpose="An alternative English model. Half the speed of MiniLM; try it if your documents are long and technical.",
            license="MIT", source="https://huggingface.co/BAAI/bge-small-en-v1.5",
            repo="Xenova/bge-small-en-v1.5", revision="ea104dacec62c0de699686887e3f920caeb4f3e3",
            files=(
                ModelFile("onnx/model_quantized.onnx", "model.onnx", "6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4", 34014426),
                ModelFile("tokenizer.json", "tokenizer.json", "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66", 711396),
            ),
            query_prefix="Represent this sentence for searching relevant passages: ",
            min_similarity=0.57, strong_similarity=0.68, related_similarity=0.74, topic_similarity=0.62, same_statement=0.84, other_statement=0.70,
        ),
        ModelSpec(
            id="multilingual-e5-small", kind="text", name="Multilingual E5 Small", dim=384, pooling="mean",
            purpose="Understands documents in about 100 languages, including Hindi, Tamil, Telugu and Kannada. Slower and larger.",
            license="MIT", source="https://huggingface.co/intfloat/multilingual-e5-small",
            repo="Xenova/multilingual-e5-small", revision="761b726dd34fb83930e26aab4e9ac3899aa1fa78",
            files=(
                ModelFile("onnx/model_quantized.onnx", "model.onnx", "f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193", 118308185),
                ModelFile("tokenizer.json", "tokenizer.json", "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39", 17082730),
            ),
            query_prefix="query: ", passage_prefix="passage: ",
            min_similarity=0.81, strong_similarity=0.845, related_similarity=0.89, topic_similarity=0.82, same_statement=0.93, other_statement=0.86,
        ),
        ModelSpec(
            id="clip-vit-b32", kind="image", name="CLIP ViT-B/32", dim=512, recommended=True,
            purpose="Understands what images show, so photos and screenshots can be described in words or matched to each other.",
            license="MIT", source="https://huggingface.co/openai/clip-vit-base-patch32",
            repo="Xenova/clip-vit-base-patch32", revision="6b7c523703ae26e39be4b03774966f8571c7f523",
            files=(
                ModelFile("onnx/text_model_quantized.onnx", "text.onnx", "73baab855d406190da9faa498cfedf65f15cf309f4cc7385b7b032e6d08e5c3a", 64504507),
                ModelFile("onnx/vision_model_quantized.onnx", "vision.onnx", "583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299", 89117001),
                ModelFile("tokenizer.json", "tokenizer.json", "f7f3b7af117d467b58374797691a6438d3e6b9e9cef800dfd5dced7f697a90cd", 2224119),
            ),
            min_similarity=0.235, strong_similarity=0.265, related_similarity=0.75,
        ),
        ModelSpec(
            id="ms-marco-minilm-l6", kind="rerank", name="MiniLM reranker", recommended=True,
            purpose="Re-reads the best passages against your question. Improves ordering and decides when there is not enough evidence to answer.",
            license="Apache-2.0", source="https://huggingface.co/cross-encoder/ms-marco-MiniLM-L-6-v2",
            repo="Xenova/ms-marco-MiniLM-L-6-v2", revision="a09144355adeed5f58c8ed011d209bf8ee5a1fec",
            files=(
                ModelFile("onnx/model_quantized.onnx", "model.onnx", "e9d8ebf845c413e981c175bfe49a3bfa9b3dcce2a3ba54875ee5df5a58639fbe", 23143499),
                ModelFile("tokenizer.json", "tokenizer.json", "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66", 711396),
            ),
        ),
        ModelSpec(
            id="bert-base-ner", kind="ner", name="BERT entity recogniser", recommended=True,
            purpose="Finds people, organisations and places in documents for the knowledge graph.",
            license="MIT", source="https://huggingface.co/dslim/bert-base-NER",
            repo="Xenova/bert-base-NER", revision="8e892123e8b7c2c0c2bd1dcb598b7d244c4e53aa",
            files=(
                ModelFile("onnx/model_quantized.onnx", "model.onnx", "caaee70a5518ec7f9e46e5308fcc9263a8c227703a9ce46cf61c69a552349648", 108952255),
                ModelFile("tokenizer.json", "tokenizer.json", "343989712a36cd8b253efeaf8baf6a08b9d2583f78e395e83832e8ee9f8d8ee1", 668923),
            ),
        ),
    )
}


@dataclass
class Download:
    model_id: str
    total: int
    done: int = 0
    state: str = "queued"  # queued | downloading | verifying | installed | failed | cancelled
    error: str | None = None
    cancel: threading.Event = field(default_factory=threading.Event)


class ModelManager:
    def __init__(self, root: Path, on_change: Callable[[str], None] | None = None):
        self.root = Path(root)
        self.on_change = on_change or (lambda _id: None)
        self.downloads: dict[str, Download] = {}
        self._lock = threading.Lock()
        self._gate = threading.Semaphore(1)

    def spec(self, model_id: str) -> ModelSpec:
        if model_id not in REGISTRY:
            raise KeyError(model_id)
        return REGISTRY[model_id]

    def dir(self, model_id: str) -> Path:
        return self.root / self.spec(model_id).id

    def installed(self, model_id: str) -> bool:
        if model_id not in REGISTRY:
            return False
        d = self.dir(model_id)
        # .verified is written only after every checksum matched.
        return (d / ".verified").exists() and all(
            (d / f.local).exists() and (d / f.local).stat().st_size == f.size for f in self.spec(model_id).files
        )

    def first_installed(self, kind: str) -> str | None:
        return next((m.id for m in REGISTRY.values() if m.kind == kind and self.installed(m.id)), None)

    def status(self) -> list[dict]:
        out = []
        for m in REGISTRY.values():
            dl = self.downloads.get(m.id)
            out.append(
                {
                    "id": m.id, "kind": m.kind, "name": m.name, "purpose": m.purpose, "license": m.license,
                    "source": m.source, "size": m.size, "recommended": m.recommended, "installed": self.installed(m.id),
                    "download": None if dl is None or dl.state == "installed" else
                    {"state": dl.state, "done": dl.done, "total": dl.total, "error": dl.error},
                }
            )
        return out

    # -- downloading -------------------------------------------------------
    def start_download(self, model_id: str) -> Download:
        spec = self.spec(model_id)
        with self._lock:
            cur = self.downloads.get(model_id)
            if cur and cur.state in ("queued", "downloading", "verifying"):
                return cur
            dl = self.downloads[model_id] = Download(model_id, spec.size)
        threading.Thread(target=self._run, args=(spec, dl), daemon=True, name=f"model-{model_id}").start()
        return dl

    def cancel(self, model_id: str) -> None:
        if dl := self.downloads.get(model_id):
            dl.cancel.set()

    def _run(self, spec: ModelSpec, dl: Download) -> None:
        with self._gate:
            try:
                self.download(spec, dl)
                dl.state = "installed"
            except InterruptedError:
                dl.state = "cancelled"
            except Exception as exc:
                dl.state, dl.error = "failed", _explain(exc)
                log.warning("Download of %s failed: %s", spec.id, exc)
            self.on_change(spec.id)

    def download(self, spec: ModelSpec, dl: Download) -> None:
        d = self.root / spec.id
        d.mkdir(parents=True, exist_ok=True)
        dl.state = "downloading"
        base = 0
        with httpx.Client(follow_redirects=True, timeout=httpx.Timeout(30, read=60)) as client:
            for f in spec.files:
                target = d / f.local
                if not (target.exists() and _sha256(target) == f.sha256):
                    self._fetch(client, f"{HUB}/{spec.repo}/resolve/{spec.revision}/{f.remote}", target, f, dl, base)
                base += f.size
                dl.done = base
        (d / ".verified").write_text(str(time.time()))

    def _fetch(self, client: httpx.Client, url: str, target: Path, f: ModelFile, dl: Download, base: int) -> None:
        part = target.with_suffix(target.suffix + ".part")
        for attempt in range(4):
            have = part.stat().st_size if part.exists() else 0
            if have > f.size:
                part.unlink()
                have = 0
            try:
                if have < f.size:
                    headers = {"Range": f"bytes={have}-"} if have else {}
                    with client.stream("GET", url, headers=headers) as r:
                        r.raise_for_status()
                        resumed = r.status_code == 206
                        with open(part, "ab" if resumed else "wb") as out:
                            got = have if resumed else 0
                            for block in r.iter_bytes(1 << 18):
                                if dl.cancel.is_set():
                                    raise InterruptedError
                                got += len(block)
                                if got > f.size:
                                    raise ValueError("The server sent more data than expected")
                                out.write(block)
                                dl.done = base + got
                break
            except httpx.HTTPError:
                if attempt == 3:
                    raise
                time.sleep(2**attempt)
        dl.state = "verifying"
        if _sha256(part) != f.sha256:
            part.unlink(missing_ok=True)
            raise ValueError(f"{f.local} did not match its published checksum and was deleted")
        part.replace(target)
        dl.state = "downloading"

    def remove(self, model_id: str) -> None:
        self.cancel(model_id)
        d = self.dir(model_id)
        if d.exists():
            shutil.rmtree(d)
        self.downloads.pop(model_id, None)
        self.on_change(model_id)


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        while block := fh.read(1 << 20):
            h.update(block)
    return h.hexdigest()


def _explain(exc: Exception) -> str:
    if isinstance(exc, httpx.HTTPStatusError):
        return f"The model server answered {exc.response.status_code}. Try again later."
    if isinstance(exc, httpx.HTTPError):
        return "Could not reach huggingface.co. Check your internet connection and try again."
    return str(exc)
