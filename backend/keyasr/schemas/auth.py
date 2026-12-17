"""認證相關的請求 / 回應模型（API.md §2）。"""

from __future__ import annotations

from typing import Annotated

from pydantic import EmailStr, Field, StringConstraints

from keyasr.db.models import UserRole
from keyasr.schemas.common import RequestModel, ResponseModel
from keyasr.services.security import MIN_PASSWORD_LENGTH

Password = Annotated[str, Field(min_length=MIN_PASSWORD_LENGTH, max_length=256)]
DisplayName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)
]


class LoginIn(RequestModel):
    username: Annotated[str, Field(min_length=1, max_length=64)]
    password: Annotated[str, Field(min_length=1, max_length=256)]


class RefreshIn(RequestModel):
    refresh_token: Annotated[str, Field(min_length=1, max_length=512)]


class LogoutIn(RequestModel):
    """省略 `refresh_token` 時撤銷該使用者目前全部有效的 refresh token。"""

    refresh_token: Annotated[str, Field(min_length=1, max_length=512)] | None = None


class SessionUserOut(ResponseModel):
    """登入 / 更新 token 時回的精簡使用者資訊。"""

    id: str
    username: str
    display_name: str
    role: UserRole
    must_change_password: bool


class TokenPairOut(ResponseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int
    user: SessionUserOut


class MeKeyOut(ResponseModel):
    configured: bool
    hint: str | None


class MeOut(ResponseModel):
    id: str
    username: str
    email: str | None
    display_name: str
    role: UserRole
    is_active: bool
    must_change_password: bool
    openrouter_key: MeKeyOut
    last_login_at: str | None
    created_at: str


class MeUpdateIn(RequestModel):
    display_name: DisplayName | None = None
    email: EmailStr | None = None


class PasswordChangeIn(RequestModel):
    current_password: Annotated[str, Field(min_length=1, max_length=256)]
    new_password: Password
