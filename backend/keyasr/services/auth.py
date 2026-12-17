"""登入、refresh 輪替與撤銷（API.md §2、DB.md §4.2）。"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import timedelta

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from keyasr.api.errors import ApiError
from keyasr.db.models import RefreshToken, User
from keyasr.services import ratelimit, security
from keyasr.settings import settings
from keyasr.utils.net import normalize_ip
from keyasr.utils.serialization import utcnow


@dataclass(frozen=True)
class IssuedTokens:
    access_token: str
    refresh_token: str
    expires_in: int
    family_id: uuid.UUID


# ── 登入 ──────────────────────────────────────────────────────────────


def authenticate(
    db: Session, username: str, password: str, client_ip: str | None
) -> User:
    """驗證帳密。帳號不存在與密碼錯誤回同一個 `401`（不洩漏帳號是否存在）。"""
    ratelimit.check_login_allowed(username, client_ip)

    user = db.scalar(select(User).where(User.username == username))

    if user is None:
        # 帳號不存在也跑一次 Argon2，讓回應時間一致（API.md §2.1）
        security.dummy_verify()
        ratelimit.record_login_failure(username, client_ip)
        raise ApiError(401, "invalid_credentials", "帳號或密碼錯誤。")

    if not security.verify_password(user.password_hash, password):
        ratelimit.record_login_failure(username, client_ip)
        raise ApiError(401, "invalid_credentials", "帳號或密碼錯誤。")

    if not user.is_active:
        # 帳密正確但帳號已停用 —— 這時候才可以回不同的錯誤
        raise ApiError(403, "account_disabled", "此帳號已被停用，請聯絡管理者。")

    if security.needs_rehash(user.password_hash):
        user.password_hash = security.hash_password(password)

    user.last_login_at = utcnow()
    ratelimit.reset_login_failures(username, client_ip)
    return user


# ── Token 發放與輪替 ──────────────────────────────────────────────────


def issue_tokens(
    db: Session,
    user: User,
    *,
    family_id: uuid.UUID | None = None,
    user_agent: str | None = None,
    client_ip: str | None = None,
    replaces: RefreshToken | None = None,
) -> IssuedTokens:
    """發一組 access + refresh。`family_id` 沿用代表同一條輪替鏈。"""
    access = security.create_access_token(user.id, user.role.value)
    raw_refresh = security.generate_refresh_token()
    family = family_id or uuid.uuid4()

    row = RefreshToken(
        user_id=user.id,
        token_hash=security.hash_refresh_token(raw_refresh),
        family_id=family,
        expires_at=utcnow() + timedelta(seconds=settings.JWT_REFRESH_TTL_SECONDS),
        user_agent=(user_agent or None),
        client_ip=normalize_ip(client_ip),
    )
    db.add(row)
    db.flush()

    if replaces is not None:
        replaces.revoked_at = utcnow()
        replaces.replaced_by = row.id

    return IssuedTokens(
        access_token=access.token,
        refresh_token=raw_refresh,
        expires_in=access.expires_in,
        family_id=family,
    )


def _lookup_refresh(db: Session, raw_token: str) -> RefreshToken | None:
    token_hash = security.hash_refresh_token(raw_token)
    return db.scalar(select(RefreshToken).where(RefreshToken.token_hash == token_hash))


def rotate_refresh_token(
    db: Session,
    raw_token: str,
    *,
    user_agent: str | None = None,
    client_ip: str | None = None,
) -> tuple[User, IssuedTokens]:
    """輪替 refresh token，並偵測重放（API.md §2.2）。"""
    row = _lookup_refresh(db, raw_token)
    if row is None:
        raise ApiError(401, "invalid_refresh_token", "登入憑證無效，請重新登入。")

    if row.revoked_at is not None:
        # 收到已撤銷的 token = 憑證外洩，整個 family 一起作廢
        revoke_family(db, row.family_id)
        db.commit()
        raise ApiError(
            401,
            "token_reuse_detected",
            "偵測到登入憑證被重複使用，已為安全起見登出所有裝置，請重新登入。",
        )

    if row.expires_at <= utcnow():
        raise ApiError(401, "invalid_refresh_token", "登入憑證已過期，請重新登入。")

    ratelimit.enforce(
        f"refresh:user:{row.user_id}",
        ratelimit.REFRESH_LIMIT,
        ratelimit.REFRESH_WINDOW_SECONDS,
        message="更新憑證過於頻繁，請稍後再試。",
    )

    user = db.get(User, row.user_id)
    if user is None:
        raise ApiError(401, "invalid_refresh_token", "登入憑證無效，請重新登入。")
    if not user.is_active:
        revoke_family(db, row.family_id)
        db.commit()
        raise ApiError(403, "account_disabled", "此帳號已被停用，請聯絡管理者。")

    tokens = issue_tokens(
        db,
        user,
        family_id=row.family_id,
        user_agent=user_agent,
        client_ip=client_ip,
        replaces=row,
    )
    return user, tokens


# ── 撤銷 ──────────────────────────────────────────────────────────────


def revoke_token(db: Session, raw_token: str, *, user_id: uuid.UUID | None = None) -> bool:
    row = _lookup_refresh(db, raw_token)
    if row is None:
        return False
    if user_id is not None and row.user_id != user_id:
        return False
    if row.revoked_at is None:
        row.revoked_at = utcnow()
    return True


def revoke_family(db: Session, family_id: uuid.UUID) -> int:
    result = db.execute(
        update(RefreshToken)
        .where(
            RefreshToken.family_id == family_id,
            RefreshToken.revoked_at.is_(None),
        )
        .values(revoked_at=utcnow())
    )
    return result.rowcount or 0


def revoke_all_for_user(db: Session, user_id: uuid.UUID) -> int:
    """撤銷某使用者全部有效的 refresh token（改密碼、停用、管理者重設時用）。"""
    result = db.execute(
        update(RefreshToken)
        .where(
            RefreshToken.user_id == user_id,
            RefreshToken.revoked_at.is_(None),
        )
        .values(revoked_at=utcnow())
    )
    return result.rowcount or 0
