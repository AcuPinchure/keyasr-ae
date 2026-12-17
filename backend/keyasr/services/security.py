"""密碼雜湊（Argon2id）與 JWT（HS256）。"""

from __future__ import annotations

import hashlib
import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

from keyasr.settings import settings

_hasher = PasswordHasher()

JWT_ALGORITHM = "HS256"

#: 帳號不存在時拿來做等時比對的假雜湊。目的是讓「查無此帳號」與「密碼錯誤」
#: 的回應時間一致，否則時間差會洩漏帳號是否存在（API.md §2.1）。
_DUMMY_HASH = _hasher.hash("keyasr-constant-time-dummy-password")

MIN_PASSWORD_LENGTH = 12


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        _hasher.verify(password_hash, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False
    return True


def dummy_verify() -> None:
    """帳號不存在時呼叫，消耗與真正驗證相近的時間。"""
    try:
        _hasher.verify(_DUMMY_HASH, "definitely-not-the-password")
    except Exception:  # noqa: BLE001 - 一定會失敗，這裡只是為了耗時
        pass


def needs_rehash(password_hash: str) -> bool:
    try:
        return _hasher.check_needs_rehash(password_hash)
    except InvalidHashError:
        return True


# ── Access token（無狀態 JWT）────────────────────────────────────────


@dataclass(frozen=True)
class AccessToken:
    token: str
    jti: str
    expires_in: int
    expires_at: datetime


def create_access_token(user_id: uuid.UUID, role: str) -> AccessToken:
    """payload 欄位固定為 `sub` / `role` / `jti` / `iat` / `exp`（API.md §2）。"""
    now = datetime.now(tz=timezone.utc)
    ttl = settings.JWT_ACCESS_TTL_SECONDS
    expires_at = now + timedelta(seconds=ttl)
    jti = str(uuid.uuid4())
    payload: dict[str, Any] = {
        "sub": str(user_id),
        "role": role,
        "jti": jti,
        "iat": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
    }
    token = jwt.encode(payload, settings.JWT_SECRET, algorithm=JWT_ALGORITHM)
    return AccessToken(token=token, jti=jti, expires_in=ttl, expires_at=expires_at)


def decode_access_token(token: str) -> dict[str, Any]:
    """解碼並驗證簽章 / 有效期。失敗時丟 `jwt.PyJWTError` 的子類。"""
    return jwt.decode(token, settings.JWT_SECRET, algorithms=[JWT_ALGORITHM])


# ── Refresh token（入庫，只存 SHA-256）──────────────────────────────

REFRESH_TOKEN_PREFIX = "v1."


def generate_refresh_token() -> str:
    return REFRESH_TOKEN_PREFIX + secrets.token_urlsafe(48)


def hash_refresh_token(token: str) -> bytes:
    return hashlib.sha256(token.encode("utf-8")).digest()
