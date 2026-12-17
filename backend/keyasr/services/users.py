"""使用者管理與初始管理者 bootstrap（API.md §4、DB.md §7、§8.4）。"""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from keyasr.api.errors import ApiError
from keyasr.db.models import TranscriptionJob, User, UserRole
from keyasr.services import openrouter_keys, security
from keyasr.settings import settings

logger = logging.getLogger("keyasr.users")

#: `GET /users` 的 sort 白名單 → SQL 片段
SORT_COLUMNS: dict[str, str] = {
    "created_at": "u.created_at",
    "username": "u.username",
    "job_count": "job_count",
}


# ── 讀取 ──────────────────────────────────────────────────────────────


def get_user_or_404(db: Session, user_id: uuid.UUID) -> User:
    user = db.get(User, user_id)
    if user is None:
        raise ApiError(404, "user_not_found", "找不到指定的使用者。")
    return user


def find_by_username(db: Session, username: str) -> User | None:
    return db.scalar(select(User).where(User.username == username))


def job_count(db: Session, user_id: uuid.UUID) -> int:
    """使用者未刪除的工作數（與 `GET /users` 的 job_count 定義一致）。"""
    return int(
        db.scalar(
            select(func.count())
            .select_from(TranscriptionJob)
            .where(
                TranscriptionJob.owner_id == user_id,
                TranscriptionJob.deleted_at.is_(None),
            )
        )
        or 0
    )


def active_admin_count(db: Session) -> int:
    return int(
        db.scalar(
            select(func.count())
            .select_from(User)
            .where(User.role == UserRole.admin, User.is_active.is_(True))
        )
        or 0
    )


_LIST_SQL_TEMPLATE = f"""
SELECT u.id,
       u.username,
       u.email,
       u.display_name,
       u.role::text        AS role,
       u.is_active,
       u.openrouter_key_ciphertext,
       u.last_login_at,
       u.created_at,
       (SELECT COUNT(*) FROM transcription_jobs j
         WHERE j.owner_id = u.id AND j.deleted_at IS NULL) AS job_count,
       COUNT(*) OVER ()           AS total_count
FROM   users u
WHERE  (CAST(:q AS text) IS NULL
        OR u.username     ILIKE CAST(:like AS text)
        OR u.display_name ILIKE CAST(:like AS text)
        OR u.email        ILIKE CAST(:like AS text))
  AND  (CAST(:role AS text) IS NULL OR u.role::text = CAST(:role AS text))
  AND  (CAST(:is_active AS boolean) IS NULL
        OR u.is_active = CAST(:is_active AS boolean))
ORDER  BY {{order_by}}, u.id ASC
LIMIT  :limit OFFSET :offset
"""


@dataclass(frozen=True)
class UserListRow:
    """`GET /users` 的一列（已含 job_count，不必再查一次）。"""

    id: uuid.UUID
    username: str
    email: str | None
    display_name: str
    role: str
    is_active: bool
    job_count: int
    openrouter_key_configured: bool
    last_login_at: Any
    created_at: Any


def list_users(
    db: Session,
    *,
    q: str | None = None,
    role: UserRole | None = None,
    is_active: bool | None = None,
    sort: str = "created_at",
    order: str = "desc",
    page: int = 1,
    page_size: int = 20,
) -> tuple[list[UserListRow], int]:
    """`sort=job_count` 直接排在子查詢的結果上。"""
    column = SORT_COLUMNS.get(sort)
    if column is None:
        raise ApiError(
            422,
            "validation_error",
            "不支援的排序欄位。",
            details={"sort": sort, "allowed": sorted(SORT_COLUMNS)},
        )
    direction = "DESC" if order.lower() == "desc" else "ASC"
    sql = text(_LIST_SQL_TEMPLATE.format(order_by=f"{column} {direction}"))

    params = {
        "q": q,
        "like": f"%{q}%" if q else None,
        "role": role.value if role else None,
        "is_active": is_active,
        "limit": page_size,
        "offset": (page - 1) * page_size,
    }
    rows = db.execute(sql, params).mappings().all()
    total = int(rows[0]["total_count"]) if rows else 0

    items = [
        UserListRow(
            id=r["id"],
            username=r["username"],
            email=r["email"],
            display_name=r["display_name"],
            role=r["role"],
            is_active=r["is_active"],
            job_count=int(r["job_count"] or 0),
            openrouter_key_configured=openrouter_keys.is_decryptable(r["openrouter_key_ciphertext"]),
            last_login_at=r["last_login_at"],
            created_at=r["created_at"],
        )
        for r in rows
    ]
    return items, total


# ── 寫入 ──────────────────────────────────────────────────────────────


def ensure_username_free(db: Session, username: str) -> None:
    if find_by_username(db, username) is not None:
        raise ApiError(409, "username_taken", "此帳號名稱已被使用。")


def ensure_email_free(
    db: Session, email: str | None, *, exclude_id: uuid.UUID | None = None
) -> None:
    if not email:
        return
    stmt = select(User).where(User.email == email)
    if exclude_id is not None:
        stmt = stmt.where(User.id != exclude_id)
    if db.scalar(stmt) is not None:
        raise ApiError(409, "email_taken", "此電子郵件已被使用。")


def create_user(
    db: Session,
    *,
    username: str,
    display_name: str,
    password: str,
    email: str | None = None,
    role: UserRole = UserRole.user,
    must_change_password: bool = True,
) -> User:
    ensure_username_free(db, username)
    ensure_email_free(db, email)

    user = User(
        username=username,
        display_name=display_name,
        email=email,
        password_hash=security.hash_password(password),
        role=role,
        must_change_password=must_change_password,
        is_active=True,
    )
    db.add(user)
    db.flush()
    return user


def guard_role_change(db: Session, actor: User, target: User, new_role: UserRole) -> None:
    """管理者不能把自己降級；也不能降級最後一位啟用中的管理者（API.md §4.3）。"""
    if target.role == new_role:
        return
    if new_role == UserRole.admin:
        return
    if actor.id == target.id:
        raise ApiError(409, "cannot_demote_self", "無法將自己降級，請改由其他管理者操作。")
    if target.is_active and active_admin_count(db) <= 1:
        raise ApiError(409, "last_admin", "系統必須保留至少一位啟用中的管理者。")


def guard_deactivate(db: Session, actor: User, target: User) -> None:
    """管理者不能停用自己；也不能停用最後一位啟用中的管理者。"""
    if not target.is_active:
        return
    if actor.id == target.id:
        raise ApiError(409, "cannot_disable_self", "無法停用自己的帳號。")
    if target.role == UserRole.admin and active_admin_count(db) <= 1:
        raise ApiError(409, "last_admin", "系統必須保留至少一位啟用中的管理者。")


def set_password(db: Session, user: User, new_password: str, *, must_change: bool) -> None:
    user.password_hash = security.hash_password(new_password)
    user.must_change_password = must_change


# ── Bootstrap（DB.md §7）──────────────────────────────────────────────


def bootstrap_admin(db: Session) -> User | None:
    """只在 `users` 表為空時建立初始管理者。

    條件刻意是「表為空」而不是「找不到這個 username」—— 否則改了環境變數就會多長
    出一個管理者帳號，舊的還留著。
    """
    existing = db.scalar(select(func.count()).select_from(User))
    if existing:
        return None

    username = settings.INIT_ADMIN_USERNAME
    password = settings.INIT_ADMIN_PASSWORD
    if not username or not password:
        logger.warning(
            "users 表為空，但未設定 INIT_ADMIN_USERNAME / INIT_ADMIN_PASSWORD，"
            "略過初始管理者建立。"
        )
        return None

    user = User(
        username=username,
        display_name=username,
        password_hash=security.hash_password(password),
        role=UserRole.admin,
        must_change_password=True,
        is_active=True,
    )
    db.add(user)
    db.flush()
    logger.info("已建立初始管理者 %s（首次登入需修改密碼）", username)
    return user
