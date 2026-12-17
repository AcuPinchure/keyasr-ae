"""使用者自備的 OpenRouter key：加密存放、驗證、餘額快取。

安全規則：明文只存在於 PUT 請求本身與送往 OpenRouter 的 Authorization header；
不得進 log、例外訊息、回應或稽核紀錄。log 一律只帶 user id。
"""

from __future__ import annotations

import logging
import threading
import time
import uuid
from datetime import datetime, timezone

from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy.orm import Session

from keyasr.api.errors import ApiError
from keyasr.db.models import User
from keyasr.services import openrouter_client
from keyasr.services.openrouter_client import (
    KeyInfo,
    OpenRouterUnauthorized,
    OpenRouterUnavailable,
)
from keyasr.settings import settings

logger = logging.getLogger("keyasr.openrouter_keys")

_fernet = Fernet(settings.OPENROUTER_KEY_SECRET)

#: user_id -> (抓取時的 monotonic 時間, 抓取時的 wall clock, KeyInfo)
_status_cache: dict[uuid.UUID, tuple[float, datetime, KeyInfo]] = {}
_lock = threading.Lock()


def key_hint(key: str) -> str:
    """遮罩顯示字串：前 9 字元 + `…` + 末 4 字元；太短的 key 只回 `…`。"""
    if len(key) >= 16:
        return key[:9] + "…" + key[-4:]
    return "…"


def store_key(db: Session, user: User, key: str) -> None:
    """加密並寫入（不呼叫上游）。"""
    user.openrouter_key_ciphertext = _fernet.encrypt(key.encode("utf-8"))
    user.openrouter_key_hint = key_hint(key)
    user.openrouter_key_updated_at = datetime.now(timezone.utc)
    db.flush()


def clear_key(db: Session, user: User) -> None:
    user.openrouter_key_ciphertext = None
    user.openrouter_key_hint = None
    user.openrouter_key_updated_at = None
    db.flush()


def get_plaintext(user: User) -> str | None:
    """解密；未設定或解密失敗（多半換過 OPENROUTER_KEY_SECRET）回 None。"""
    if user.openrouter_key_ciphertext is None:
        return None
    try:
        return _fernet.decrypt(bytes(user.openrouter_key_ciphertext)).decode("utf-8")
    except InvalidToken:
        logger.error("使用者 %s 的 OpenRouter key 無法解密，視同未設定。", user.id)
        return None


def is_decryptable(ciphertext: bytes | None) -> bool:
    """不記 log 的版本，給管理端列表逐列判斷用。"""
    if ciphertext is None:
        return False
    try:
        _fernet.decrypt(bytes(ciphertext))
    except InvalidToken:
        return False
    return True


def has_key(user: User) -> bool:
    return get_plaintext(user) is not None


def require_key(user: User) -> str:
    key = get_plaintext(user)
    if key is None:
        raise ApiError(409, "openrouter_key_missing", "尚未設定 OpenRouter key，請先到設定頁設定。")
    return key


def validate_and_store(db: Session, user: User, key: str) -> None:
    """先用這把 key 問上游，通過才存。"""
    try:
        openrouter_client.fetch_key_info(key)
    except OpenRouterUnauthorized:
        raise ApiError(422, "invalid_openrouter_key", "OpenRouter 不接受這把 key，請確認後重新輸入。") from None
    except OpenRouterUnavailable:
        logger.warning("驗證使用者 %s 的 OpenRouter key 時上游不可用。", user.id)
        raise ApiError(502, "upstream_unavailable", "目前無法連線 OpenRouter，請稍後再試。") from None
    store_key(db, user, key)
    invalidate_status(user.id)


def key_status(user: User) -> KeyInfo:
    """上游 `GET /key` 的結果，每位使用者快取 KEY_STATUS_CACHE_SECONDS。"""
    return key_status_at(user)[0]


def key_status_at(user: User) -> tuple[KeyInfo, datetime]:
    """同 `key_status`，另回傳快取內容的抓取時間。"""
    now = time.monotonic()
    with _lock:
        hit = _status_cache.get(user.id)
        if hit and now - hit[0] < settings.KEY_STATUS_CACHE_SECONDS:
            return hit[2], hit[1]
    key = require_key(user)
    try:
        info = openrouter_client.fetch_key_info(key)
    except OpenRouterUnauthorized:
        raise ApiError(409, "openrouter_key_invalid", "OpenRouter 已不接受這把 key，請重新設定。") from None
    except OpenRouterUnavailable:
        logger.warning("查詢使用者 %s 的 OpenRouter 餘額時上游不可用。", user.id)
        raise ApiError(502, "upstream_unavailable", "目前無法連線 OpenRouter，請稍後再試。") from None
    fetched_at = datetime.now(timezone.utc)
    with _lock:
        _status_cache[user.id] = (now, fetched_at, info)
    return info, fetched_at


def invalidate_status(user_id: uuid.UUID) -> None:
    with _lock:
        _status_cache.pop(user_id, None)


def clear_status_cache() -> None:
    with _lock:
        _status_cache.clear()
