"""Anyone can press the buttons, so what a visitor can create is limited. Counts live in memory, per API process."""

import threading
from collections import defaultdict, deque


class Limiter:
    """At most `limit` hits per `window` seconds for each key."""

    def __init__(self, limit: int, window: float, now):
        self._limit, self._window, self._now = limit, window, now
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def hit(self, key: str) -> bool:
        """Record one use and say yes, or say no without recording when the key has used up its allowance."""
        with self._lock:
            moment, hits = self._now(), self._hits[key]
            while hits and moment - hits[0] > self._window:
                hits.popleft()
            if len(hits) >= self._limit:
                return False
            hits.append(moment)
            return True

    def forget(self, key: str) -> None:
        with self._lock:
            self._hits.pop(key, None)
