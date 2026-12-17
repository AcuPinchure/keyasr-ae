"""把 ORM 物件轉成 API 回應用的 dict。

金額一律六位小數字串、時間一律 `...Z`（API.md §1）。
"""

from __future__ import annotations

from typing import Any

from keyasr.db.models import User
from keyasr.services import openrouter_keys
from keyasr.services.users import UserListRow
from keyasr.utils.serialization import iso_z


def session_user(user: User) -> dict[str, Any]:
    """登入 / refresh 回應裡的精簡使用者（API.md §2.1）。"""
    return {
        "id": str(user.id),
        "username": user.username,
        "display_name": user.display_name,
        "role": user.role.value,
        "must_change_password": user.must_change_password,
    }


def me_out(user: User) -> dict[str, Any]:
    """`GET /auth/me`（API.md §2.4）。"""
    configured = openrouter_keys.has_key(user)
    return {
        "id": str(user.id),
        "username": user.username,
        "email": user.email,
        "display_name": user.display_name,
        "role": user.role.value,
        "is_active": user.is_active,
        "must_change_password": user.must_change_password,
        "openrouter_key": {
            "configured": configured,
            "hint": user.openrouter_key_hint if configured else None,
        },
        "last_login_at": iso_z(user.last_login_at),
        "created_at": iso_z(user.created_at),
    }


def user_out(user: User, job_count: int) -> dict[str, Any]:
    """管理端的使用者物件（API.md §4.1）。"""
    return {
        "id": str(user.id),
        "username": user.username,
        "email": user.email,
        "display_name": user.display_name,
        "role": user.role.value,
        "is_active": user.is_active,
        "job_count": job_count,
        "openrouter_key_configured": openrouter_keys.is_decryptable(user.openrouter_key_ciphertext),
        "last_login_at": iso_z(user.last_login_at),
        "created_at": iso_z(user.created_at),
    }


def user_list_row_out(row: UserListRow) -> dict[str, Any]:
    """`GET /users` 的一列（job_count 已由子查詢一起算出來）。"""
    return {
        "id": str(row.id),
        "username": row.username,
        "email": row.email,
        "display_name": row.display_name,
        "role": row.role,
        "is_active": row.is_active,
        "job_count": row.job_count,
        "openrouter_key_configured": row.openrouter_key_configured,
        "last_login_at": iso_z(row.last_login_at),
        "created_at": iso_z(row.created_at),
    }
