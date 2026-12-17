"""簡易的記憶體滑動視窗速率限制（API.md §11）。

單一進程內夠用；要擴到多副本時把 `_LIMITER` 換成 Redis 版本即可，呼叫端介面不變。

| 端點 | 限制 | 依據 |
| --- | --- | --- |
| `POST /auth/login` | 10 次 / 15 分鐘 | `username` 與來源 IP 分別計算（只計失敗） |
| `POST /auth/refresh` | 60 次 / 小時 | 使用者 |
| `GET /jobs/status` | 60 次 / 分鐘 | 使用者 |
| 其他 | 300 次 / 分鐘 | 使用者 |
"""

from __future__ import annotations

import math
import threading
import time
from collections import defaultdict, deque

from keyasr.api.errors import ApiError

# ── 規則常數（給 api 層引用，避免魔術數字散落）──────────────────────────
LOGIN_LIMIT = 10
LOGIN_WINDOW_SECONDS = 15 * 60

REFRESH_LIMIT = 60
REFRESH_WINDOW_SECONDS = 60 * 60

JOBS_STATUS_LIMIT = 60
JOBS_STATUS_WINDOW_SECONDS = 60

DEFAULT_LIMIT = 300
DEFAULT_WINDOW_SECONDS = 60


class SlidingWindowLimiter:
    """執行緒安全的滑動視窗計數器。"""

    def __init__(self) -> None:
        self._events: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def _prune(self, key: str, window: float, now: float) -> deque[float]:
        bucket = self._events[key]
        cutoff = now - window
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        return bucket

    def retry_after(self, key: str, limit: int, window: float) -> int | None:
        """已達上限時回傳建議的 `Retry-After` 秒數，否則 `None`。"""
        now = time.monotonic()
        with self._lock:
            bucket = self._prune(key, window, now)
            if len(bucket) < limit:
                return None
            return max(1, math.ceil(bucket[0] + window - now))

    def record(self, key: str, window: float) -> None:
        now = time.monotonic()
        with self._lock:
            bucket = self._prune(key, window, now)
            bucket.append(now)

    def hit(self, key: str, limit: int, window: float) -> int | None:
        """計一次數；若這一次之前就已達上限，回傳 `Retry-After`。"""
        retry = self.retry_after(key, limit, window)
        if retry is not None:
            return retry
        self.record(key, window)
        return None

    def reset(self, key: str) -> None:
        with self._lock:
            self._events.pop(key, None)

    def clear(self) -> None:
        """測試用：清掉全部計數。"""
        with self._lock:
            self._events.clear()


_LIMITER = SlidingWindowLimiter()


def get_limiter() -> SlidingWindowLimiter:
    return _LIMITER


def raise_too_many(
    retry_after: int, code: str = "too_many_requests", message: str | None = None
) -> None:
    raise ApiError(
        429,
        code,
        message or f"請求過於頻繁，請於 {retry_after} 秒後再試。",
        details={"retry_after": retry_after},
        headers={"Retry-After": str(retry_after)},
    )


def enforce(
    key: str,
    limit: int,
    window_seconds: float,
    *,
    code: str = "too_many_requests",
    message: str | None = None,
) -> None:
    """計一次數並在超限時丟 `429`（含 `Retry-After` 標頭）。"""
    retry = _LIMITER.hit(key, limit, window_seconds)
    if retry is not None:
        raise_too_many(retry, code=code, message=message)


def check_only(
    key: str,
    limit: int,
    window_seconds: float,
    *,
    code: str = "too_many_requests",
    message: str | None = None,
) -> None:
    """只檢查不計數（登入用：成功的嘗試不該佔用失敗額度）。"""
    retry = _LIMITER.retry_after(key, limit, window_seconds)
    if retry is not None:
        raise_too_many(retry, code=code, message=message)


# ── 登入專用（只計失敗次數）───────────────────────────────────────────


def login_keys(username: str, client_ip: str | None) -> list[str]:
    keys = [f"login:user:{username.strip().lower()}"]
    if client_ip:
        keys.append(f"login:ip:{client_ip}")
    return keys


def check_login_allowed(username: str, client_ip: str | None) -> None:
    for key in login_keys(username, client_ip):
        check_only(
            key,
            LOGIN_LIMIT,
            LOGIN_WINDOW_SECONDS,
            code="too_many_attempts",
            message="登入失敗次數過多，請稍後再試。",
        )


def record_login_failure(username: str, client_ip: str | None) -> None:
    for key in login_keys(username, client_ip):
        _LIMITER.record(key, LOGIN_WINDOW_SECONDS)


def reset_login_failures(username: str, client_ip: str | None) -> None:
    for key in login_keys(username, client_ip):
        _LIMITER.reset(key)
