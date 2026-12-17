"""使用者管理的請求 / 回應模型（API.md §4）。"""

from __future__ import annotations

from typing import Annotated

from pydantic import EmailStr, Field, StringConstraints

from keyasr.db.models import UserRole
from keyasr.schemas.auth import DisplayName, Password
from keyasr.schemas.common import RequestModel, ResponseModel

Username = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=3, max_length=64),
]


class UserOut(ResponseModel):
    """管理端的使用者物件（API.md §4.1）。"""

    id: str
    username: str
    email: str | None
    display_name: str
    role: UserRole
    is_active: bool
    job_count: int
    openrouter_key_configured: bool
    last_login_at: str | None
    created_at: str


class UserListOut(ResponseModel):
    items: list[UserOut]
    total: int
    page: int
    page_size: int


class UserCreateIn(RequestModel):
    username: Username
    display_name: DisplayName
    password: Password
    email: EmailStr | None = None
    role: UserRole = UserRole.user


class UserUpdateIn(RequestModel):
    """所有欄位選填；未出現的欄位不變動（靠 `model_fields_set` 區分）。"""

    display_name: DisplayName | None = None
    email: EmailStr | None = None
    role: UserRole | None = None
    is_active: bool | None = None


class AdminPasswordResetIn(RequestModel):
    new_password: Password
