"""ONNX Runtime inference. Everything here runs on this computer's CPU."""

from __future__ import annotations

import threading
from pathlib import Path

import numpy as np

from .models import REGISTRY, ModelManager, ModelSpec


def _session(path: Path, threads: int):
    import onnxruntime as ort

    ort.disable_telemetry_events()  # see mindsearch/__init__.py
    so = ort.SessionOptions()
    so.intra_op_num_threads = threads
    so.inter_op_num_threads = 1
    so.log_severity_level = 3
    # Return memory between runs instead of keeping the peak allocation.
    so.enable_cpu_mem_arena = False
    return ort.InferenceSession(str(path), so, providers=["CPUExecutionProvider"])


def _norm(v: np.ndarray) -> np.ndarray:
    return (v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)).astype(np.float32)


class _Base:
    def __init__(self, spec: ModelSpec, path: Path, threads: int, main: str = "model.onnx", max_len: int = 512):
        from tokenizers import Tokenizer

        self.spec = spec
        self.tok = Tokenizer.from_file(str(path / "tokenizer.json"))
        self.tok.enable_truncation(max_len)
        self.tok.no_padding()
        self.sess = _session(path / main, threads)
        self.inputs = {i.name for i in self.sess.get_inputs()}

    def _feed(self, encs, pad_id: int = 0) -> dict[str, np.ndarray]:
        n = max(len(e.ids) for e in encs)
        ids = np.full((len(encs), n), pad_id, dtype=np.int64)
        mask = np.zeros((len(encs), n), dtype=np.int64)
        types = np.zeros((len(encs), n), dtype=np.int64)
        for i, e in enumerate(encs):
            ids[i, : len(e.ids)] = e.ids
            mask[i, : len(e.ids)] = 1
            types[i, : len(e.ids)] = e.type_ids
        return {k: v for k, v in {"input_ids": ids, "attention_mask": mask, "token_type_ids": types}.items() if k in self.inputs}


class TextEmbedder(_Base):
    def __init__(self, spec, path, threads):
        super().__init__(spec, path, threads)
        self.pad = self.tok.token_to_id("<pad>") or 0

    def _embed(self, texts: list[str], batch: int) -> np.ndarray:
        out = np.zeros((len(texts), self.spec.dim), dtype=np.float32)
        encs = self.tok.encode_batch(texts)
        # Similar lengths together, so little time is spent on padding.
        order = sorted(range(len(texts)), key=lambda i: len(encs[i].ids))
        for s in range(0, len(order), batch):
            idx = order[s : s + batch]
            feed = self._feed([encs[i] for i in idx], self.pad)
            h = self.sess.run(None, feed)[0]
            if self.spec.pooling == "cls":
                v = h[:, 0]
            else:
                m = feed["attention_mask"][..., None]
                v = np.einsum("btd,bt->bd", h, m[..., 0].astype(np.float32)) / np.maximum(m.sum(1), 1)
            out[idx] = _norm(v)
        return out

    def passages(self, texts: list[str], batch: int = 16) -> np.ndarray:
        return self._embed([self.spec.passage_prefix + t for t in texts], batch) if texts else np.zeros((0, self.spec.dim), np.float32)

    def query(self, text: str) -> np.ndarray:
        return self._embed([self.spec.query_prefix + text], 1)[0]


class Reranker(_Base):
    """Cross-encoder. Its raw score is a logit; above 0 means "relevant"."""

    def score(self, query: str, passages: list[str], batch: int = 8) -> np.ndarray:
        out = np.zeros(len(passages), dtype=np.float32)
        if not passages:
            return out
        encs = self.tok.encode_batch([(query, p) for p in passages])
        order = sorted(range(len(passages)), key=lambda i: len(encs[i].ids))
        for s in range(0, len(order), batch):
            idx = order[s : s + batch]
            out[idx] = self.sess.run(None, self._feed([encs[i] for i in idx]))[0][:, 0]
        return out


class EntityTagger(_Base):
    LABELS = ["O", "B-MISC", "I-MISC", "B-PER", "I-PER", "B-ORG", "I-ORG", "B-LOC", "I-LOC"]

    def tag(self, texts: list[str], batch: int = 8, threshold: float = 0.90) -> list[list[tuple[str, str, float, int, int]]]:
        """For each text: (type, surface, probability, start, end)."""
        results: list[list] = [[] for _ in texts]
        encs = self.tok.encode_batch(texts)
        order = sorted((i for i in range(len(texts)) if encs[i].ids), key=lambda i: len(encs[i].ids))
        for s in range(0, len(order), batch):
            idx = order[s : s + batch]
            logits = self.sess.run(None, self._feed([encs[i] for i in idx]))[0]
            e = np.exp(logits - logits.max(-1, keepdims=True))
            probs = e / e.sum(-1, keepdims=True)
            for row, i in enumerate(idx):
                enc, found, cur = encs[i], [], None
                tokens, special = enc.tokens, enc.special_tokens_mask
                classes = probs[row].argmax(axis=1)
                for t, (a, b) in enumerate(enc.offsets):
                    if special[t]:
                        continue
                    k = int(classes[t])
                    label, p = self.LABELS[k], float(probs[row, t, k])
                    sub = tokens[t].startswith("##")
                    if sub and cur:
                        cur[4] = b  # stay with the word this piece belongs to
                    elif label.startswith("B-") or (label.startswith("I-") and (not cur or cur[0] != label[2:])):
                        if cur:
                            found.append(cur)
                        cur = [label[2:], None, [p], a, b]
                    elif label.startswith("I-") and cur:
                        cur[2].append(p)
                        cur[4] = b
                    else:
                        if cur:
                            found.append(cur)
                        cur = None
                if cur:
                    found.append(cur)
                results[i] = [
                    (c[0], texts[i][c[3] : c[4]], float(np.mean(c[2])), c[3], c[4]) for c in found if c[0] != "MISC" and np.mean(c[2]) >= threshold
                ]
        return results


VISUAL_TYPES: dict[str, tuple[str, ...]] = {
    "photo": ("a photograph of a real scene", "a photo of a person", "a photo of an object", "a photo of an animal", "a photo of a landscape", "a photo of a street"),
    "code editor": ("a screenshot of a code editor with source code",),
    "terminal": ("a screenshot of a terminal window with command line output",),
    "error message": ("a screenshot of an error message dialog box",),
    "browser": ("a screenshot of a web page in a browser",),
    "app interface": ("a screenshot of a software dashboard user interface",),
    "diagram": ("a flowchart diagram with boxes and arrows",),
    "chart": ("a bar chart or line graph of data",),
    "table": ("a screenshot of a spreadsheet table with rows and columns",),
    "scanned document": ("a scan of a printed paper document", "a photo of a paper receipt"),
}


class ImageEmbedder:
    MEAN = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
    STD = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)

    def __init__(self, spec: ModelSpec, path: Path, threads: int):
        from tokenizers import Tokenizer

        self.spec, self.path, self.threads = spec, path, threads
        self.tok = Tokenizer.from_file(str(path / "tokenizer.json"))
        self.tok.enable_truncation(77)
        self.tok.no_padding()
        self._text = self._vision = None
        self._lock = threading.Lock()
        self._types: tuple[list[str], np.ndarray] | None = None

    @property
    def text(self):
        with self._lock:
            self._text = self._text or _session(self.path / "text.onnx", self.threads)
        return self._text

    @property
    def vision(self):
        with self._lock:
            self._vision = self._vision or _session(self.path / "vision.onnx", self.threads)
        return self._vision

    def images(self, pixels: list[bytes], batch: int = 8) -> np.ndarray:
        out = []
        for s in range(0, len(pixels), batch):
            a = np.stack([np.frombuffer(p, np.uint8).reshape(224, 224, 3) for p in pixels[s : s + batch]]).astype(np.float32) / 255
            a = ((a - self.MEAN) / self.STD).transpose(0, 3, 1, 2)
            out.append(_norm(self.vision.run(["image_embeds"], {"pixel_values": a})[0]))
        return np.concatenate(out) if out else np.zeros((0, self.spec.dim), np.float32)

    def texts(self, texts: list[str], batch: int = 16) -> np.ndarray:
        if not texts:
            return np.zeros((0, self.spec.dim), dtype=np.float32)
        encs = self.tok.encode_batch(texts)
        # CLIP selects the EOS token (highest id), so pad with 0 to keep EOS unique.
        pad_id = 0
        out = np.zeros((len(texts), self.spec.dim), dtype=np.float32)
        order = sorted(range(len(texts)), key=lambda i: len(encs[i].ids))
        for s in range(0, len(order), batch):
            idx = order[s : s + batch]
            n = max(1, max(len(encs[i].ids) for i in idx))
            ids = np.full((len(idx), n), pad_id, dtype=np.int64)
            for r, i in enumerate(idx):
                ids[r, : len(encs[i].ids)] = encs[i].ids
            out[idx] = self.text.run(["text_embeds"], {"input_ids": ids})[0]
        return _norm(out)

    def query(self, text: str) -> np.ndarray:
        """Average of a few phrasings, which is steadier than a single prompt."""
        t = text.strip().rstrip(".")
        return _norm(self.texts([t, f"a photo of {t}", f"an image of {t}"]).mean(0))

    def classify(self, vecs: np.ndarray, flat: list[float | None] | None = None) -> list[tuple[str, float]]:
        """Best visual type for each image, with its softmax share.

        ``flat`` is a pixel measurement that settles doubtful cases: a picture
        with almost no flat areas is a photograph, whatever it shows."""
        if self._types is None:
            names, rows = [], []
            for name, prompts in VISUAL_TYPES.items():
                names += [name] * len(prompts)
                rows.append(self.texts(list(prompts)))
            self._types = (names, np.concatenate(rows))
        names, m = self._types
        kinds = list(VISUAL_TYPES)
        sims = 100 * vecs @ m.T
        logits = np.stack([sims[:, [i for i, n in enumerate(names) if n == k]].max(1) for k in kinds], 1)
        e = np.exp(logits - logits.max(-1, keepdims=True))
        p = e / e.sum(-1, keepdims=True)
        out = []
        for i, r in enumerate(p):
            best, share = kinds[int(r.argmax())], float(r.max())
            f = flat[i] if flat else None
            if f is not None and f < 0.45 and best != "photo" and not (best == "scanned document" and share > 0.9):
                best, share = "photo", float(r[0])
            out.append((best, share))
        return out


_CLASSES = {"text": TextEmbedder, "image": ImageEmbedder, "rerank": Reranker, "ner": EntityTagger}


class Inference:
    """Loads models on first use and hands out the active one of each kind."""

    def __init__(self, manager: ModelManager, threads: int = 2):
        self.manager = manager
        self.threads = threads
        self._loaded: dict[str, object] = {}
        self._lock = threading.RLock()

    def get(self, model_id: str):
        with self._lock:
            if model_id not in self._loaded:
                if not self.manager.installed(model_id):
                    return None
                spec = REGISTRY[model_id]
                self._loaded[model_id] = _CLASSES[spec.kind](spec, self.manager.dir(model_id), self.threads)
            return self._loaded[model_id]

    def by_kind(self, kind: str):
        mid = self.manager.first_installed(kind)
        return self.get(mid) if mid else None

    def unload(self, model_id: str | None = None) -> None:
        with self._lock:
            if model_id:
                self._loaded.pop(model_id, None)
            else:
                self._loaded.clear()

    def set_threads(self, n: int) -> None:
        if n != self.threads:
            self.threads = n
            self.unload()

    def loaded(self) -> list[str]:
        return list(self._loaded)
