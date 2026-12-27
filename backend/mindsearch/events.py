"""Thread-safe fan-out of live events to browser streams."""

from __future__ import annotations

import asyncio
import json
import threading
from typing import Any


class Bus:
    def __init__(self) -> None:
        self._subs: dict[asyncio.Queue, asyncio.AbstractEventLoop] = {}
        self._lock = threading.Lock()

    def subscribe(self) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=200)  # None means the server is stopping
        with self._lock:
            self._subs[q] = asyncio.get_running_loop()
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        with self._lock:
            self._subs.pop(q, None)

    def publish(self, kind: str, data: Any = None) -> None:
        msg = f"event: {kind}\ndata: {json.dumps(data)}\n\n"
        with self._lock:
            subs = list(self._subs.items())
        for q, loop in subs:
            try:
                loop.call_soon_threadsafe(self._put, q, msg)
            except RuntimeError:  # loop already closed
                self.unsubscribe(q)

    def close(self) -> None:
        """End every open stream, so that stopping the server is quick."""
        with self._lock:
            subs = list(self._subs)
        for q in subs:
            self._put(q, None)

    @staticmethod
    def _put(q: asyncio.Queue, msg: str | None) -> None:
        if q.full():  # a slow tab loses old progress updates, never blocks indexing
            q.get_nowait()
        q.put_nowait(msg)
