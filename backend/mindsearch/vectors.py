"""LanceDB vector store. One table per model, so spaces are never mixed."""

from __future__ import annotations

import logging
import re
import threading
import warnings
from pathlib import Path
from typing import Iterable

import numpy as np
import pyarrow as pa

log = logging.getLogger("mindsearch.vectors")
# Our own readers try again when that happens, see _read.
warnings.filterwarnings("ignore", message=r"optimize\(cleanup_older_than=0\)")
ANN_THRESHOLD = 100_000


class VectorStore:
    def __init__(self, path: Path):
        import lancedb

        self.path = Path(path)
        self.path.mkdir(parents=True, exist_ok=True)
        self.db = lancedb.connect(str(self.path))
        self._tables: dict[str, object] = {}
        self._lock = threading.RLock()
        self._writes = 0

    @staticmethod
    def table_name(space: str, model: str) -> str:
        return f"{space}__{re.sub(r'[^A-Za-z0-9_-]', '_', model)}"

    def _names(self) -> list[str]:
        # Intel macOS wheels for LanceDB 0.25 expose the older API.
        if not hasattr(self.db, "list_tables"):
            return list(self.db.table_names())
        res = self.db.list_tables()
        return list(getattr(res, "tables", res))

    def _table(self, space: str, model: str, dim: int | None = None):
        name = self.table_name(space, model)
        with self._lock:
            if name in self._tables:
                return self._tables[name]
            if name in self._names():
                t = self.db.open_table(name)
            elif dim is None:
                return None
            else:
                t = self.db.create_table(
                    name, schema=pa.schema([("item_id", pa.int64()), ("content_id", pa.int64()), ("vector", pa.list_(pa.float32(), dim))])
                )
            self._tables[name] = t
            return t

    def add(self, space: str, model: str, content_id: int, item_ids: list[int], vecs: np.ndarray) -> None:
        self.add_many(space, model, [content_id] * len(item_ids), item_ids, vecs)

    def add_many(self, space: str, model: str, content_ids: list[int], item_ids: list[int], vecs: np.ndarray) -> None:
        if not item_ids:
            return
        dim = vecs.shape[1]
        t = self._table(space, model, dim)
        want = t.schema.field("vector").type.list_size
        if want != dim:
            raise ValueError(f"{model} produced {dim}-dimensional vectors but its table holds {want}")
        data = pa.table(
            {
                "item_id": pa.array(item_ids, pa.int64()), "content_id": pa.array(content_ids, pa.int64()),
                "vector": pa.FixedSizeListArray.from_arrays(pa.array(vecs.astype(np.float32, copy=False).ravel()), dim),
            }
        )
        with self._lock:
            t.add(data)
            self._writes += 1

    def delete_contents(self, content_ids: Iterable[int]) -> None:
        ids = [int(i) for i in content_ids]
        with self._lock:
            for name in self._names():
                t = self.db.open_table(name)
                for s in range(0, len(ids), 500):
                    t.delete(f"content_id IN ({','.join(map(str, ids[s:s + 500]))})")
                self._tables[name] = t
            self._writes += len(ids)

    def delete_contents_in(self, space: str, model: str, content_ids: Iterable[int]) -> None:
        t = self._table(space, model)
        ids = [int(i) for i in content_ids]
        if t is not None:
            with self._lock:
                for s in range(0, len(ids), 500):
                    t.delete(f"content_id IN ({','.join(map(str, ids[s:s + 500]))})")

    def delete_items(self, space: str, model: str, item_ids: Iterable[int]) -> None:
        t = self._table(space, model)
        ids = [int(i) for i in item_ids]
        if t is not None:
            with self._lock:
                for s in range(0, len(ids), 500):
                    t.delete(f"item_id IN ({','.join(map(str, ids[s:s + 500]))})")
                self._writes += len(ids)

    def ids(self, space: str, model: str) -> tuple[np.ndarray, np.ndarray]:
        """Which items have a vector, without loading the vectors."""
        empty = np.zeros(0, np.int64)
        r = self._read(space, model, lambda t: t.search().select(["item_id", "content_id"]).limit(100_000_000).to_arrow() if t.count_rows() else None)
        return (empty, empty) if r is None else (r["item_id"].to_numpy(), r["content_id"].to_numpy())

    def _read(self, space: str, model: str, run):
        """Read from a table. Tidying up removes old versions, so a reader that
        started on one gets a second try on the latest."""
        t = self._table(space, model)
        if t is None:
            return None
        try:
            return run(t)
        except Exception:
            with self._lock:  # wait for the tidying to end
                self._tables.pop(self.table_name(space, model), None)
            t = self._table(space, model)
            return run(t) if t is not None else None

    def search(self, space: str, model: str, vec: np.ndarray, limit: int, content_ids: list[int] | None = None) -> list[tuple[int, int, float]]:
        """Nearest items as (item_id, content_id, cosine similarity)."""
        if content_ids is not None and not content_ids:
            return []

        def run(t):
            q = t.search(vec.astype(np.float32)).distance_type("cosine").limit(limit)
            if content_ids is not None:
                q = q.where(f"content_id IN ({','.join(map(str, map(int, content_ids)))})", prefilter=True)
            return q.select(["item_id", "content_id", "_distance"]).to_arrow()

        r = self._read(space, model, run)
        if r is None:
            return []
        return [(i, c, 1.0 - d) for i, c, d in zip(r["item_id"].to_pylist(), r["content_id"].to_pylist(), r["_distance"].to_pylist())]

    def fetch(self, space: str, model: str, content_ids: list[int] | None = None) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """(item_ids, content_ids, vectors) for the given contents, or all of them."""
        empty = (np.zeros(0, np.int64), np.zeros(0, np.int64), np.zeros((0, 1), np.float32))
        if content_ids is not None and not content_ids:
            return empty
        where = None if content_ids is None else f"content_id IN ({','.join(map(str, map(int, content_ids)))})"
        r = self._read(space, model, lambda t: t.to_arrow() if where is None else t.search().where(where).limit(10_000_000).to_arrow())
        if r is None or r.num_rows == 0:
            return empty
        r = r.combine_chunks()
        dim = r.schema.field("vector").type.list_size
        v = r["vector"].combine_chunks()
        flat = (v.flatten() if isinstance(v, pa.FixedSizeListArray) else pa.concat_arrays([c.flatten() for c in v.chunks])).to_numpy(zero_copy_only=False)
        return r["item_id"].to_numpy(), r["content_id"].to_numpy(), flat.reshape(-1, dim)

    def content_means(self, space: str, model: str, content_ids: list[int] | None = None) -> tuple[np.ndarray, np.ndarray]:
        """One normalised mean vector per content."""
        _, cids, v = self.fetch(space, model, content_ids)
        if len(cids) == 0:
            return cids, v
        uniq, inv = np.unique(cids, return_inverse=True)
        m = np.zeros((len(uniq), v.shape[1]), np.float32)
        np.add.at(m, inv, v)
        return uniq, m / np.maximum(np.linalg.norm(m, axis=1, keepdims=True), 1e-9)

    def count(self, space: str, model: str) -> int:
        t = self._table(space, model)
        return t.count_rows() if t is not None else 0

    def optimize(self, force: bool = False) -> None:
        """Merge small fragments, drop deleted vectors, index very large tables."""
        from datetime import timedelta

        with self._lock:
            if not force and self._writes < 50:
                return
            for name in self._names():
                t = self.db.open_table(name)
                try:
                    t.optimize(cleanup_older_than=timedelta(0), delete_unverified=True)
                    if t.count_rows() > ANN_THRESHOLD and not t.list_indices():
                        t.create_index(metric="cosine", vector_column_name="vector")
                except Exception as exc:
                    log.warning("Could not optimise %s: %s", name, exc)
                self._tables[name] = t
            self._writes = 0

    def drop_model(self, model: str) -> None:
        with self._lock:
            for name in self._names():
                if name.endswith("__" + re.sub(r"[^A-Za-z0-9_-]", "_", model)):
                    self.db.drop_table(name)
                    self._tables.pop(name, None)

    def drop_all(self) -> None:
        with self._lock:
            for name in self._names():
                self.db.drop_table(name)
            self._tables.clear()
