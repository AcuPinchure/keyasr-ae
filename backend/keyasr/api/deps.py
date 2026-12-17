"""共用的 FastAPI 依賴。

三個受保護端點都要有的東西被打包成 `PROTECTED_DEPENDENCIES`：

1. `get_current_user` —— 解析 Bearer JWT 後**重新從資料庫讀出使用者**
   （API.md §2：token 裡的 `role` 只是給前端的提示，後端一律重查）。
2. `require_password_changed` —— `must_change_password = true` 時除了
   `GET /auth/me`、`POST /auth/me/password`、`POST /auth/logout` 之外一律
   `403 password_change_required`。
3. `default_rate_limit` —— 300 次 / 分鐘 / 使用者（API.md §11 的「其他」）。

新增 router 時請用 `protected_router()` / `admin_router()` 建立，
就會自動繼承以上行為。細節見 `backend/keyasr/api/README.md`。
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from typing import Annotated

import jwt
from fastapi import APIRouter, Depends, Query, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from keyasr.api.errors import ApiError
from keyasr.db.models import User, UserRole
from keyasr.db.session import get_db
from keyasr.services import ratelimit, security
from keyasr.schemas.common import MIN_SEARCH_LENGTH

_bearer = HTTPBearer(auto_error=False, description="Bearer <access_token>")

_WWW_AUTH = {"WWW-Authenticate": "Bearer"}


def client_ip(request: Request) -> str | None:
    """取來源 IP，只信 `request.client.host`。

    不直接讀 `X-Forwarded-For`（任何客戶端都能偽造，會繞過登入鎖定）。
    反向代理後方的真實 IP 由 uvicorn 的 `--proxy-headers --forwarded-allow-ips`
    改寫進 `request.client`，只有來自受信任代理的請求才會被改寫。
    """
    return request.client.host if request.client else None


def user_agent(request: Request) -> str | None:
    return request.headers.get("user-agent")


# ── 認證 ──────────────────────────────────────────────────────────────


def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
    db: Annotated[Session, Depends(get_db)],
) -> User:
    if credentials is None or not credentials.credentials:
        raise ApiError(401, "unauthenticated", "請先登入。", headers=_WWW_AUTH)

    try:
        payload = security.decode_access_token(credentials.credentials)
    except jwt.ExpiredSignatureError as exc:
        raise ApiError(
            401, "token_expired", "登入憑證已過期，請重新登入。", headers=_WWW_AUTH
        ) from exc
    except jwt.PyJWTError as exc:
        raise ApiError(
            401, "invalid_token", "登入憑證無效，請重新登入。", headers=_WWW_AUTH
        ) from exc

    raw_sub = payload.get("sub")
    try:
        user_id = uuid.UUID(str(raw_sub))
    except (TypeError, ValueError) as exc:
        raise ApiError(
            401, "invalid_token", "登入憑證無效，請重新登入。", headers=_WWW_AUTH
        ) from exc

    # 每次都重查：管理者把人降級 / 停用後，手上那張未過期的 token 不該還能通行
    user = db.get(User, user_id)
    if user is None:
        raise ApiError(
            401, "invalid_token", "登入憑證無效，請重新登入。", headers=_WWW_AUTH
        )
    if not user.is_active:
        raise ApiError(403, "account_disabled", "此帳號已被停用，請聯絡管理者。")
    return user


def require_admin(user: Annotated[User, Depends(get_current_user)]) -> User:
    if user.role != UserRole.admin:
        raise ApiError(403, "forbidden", "需要管理者權限才能執行此操作。")
    return user


def require_password_changed(user: Annotated[User, Depends(get_current_user)]) -> User:
    """`must_change_password` 閘門（API.md §2.6）。

    豁免的三個端點（`GET /auth/me`、`POST /auth/me/password`、
    `POST /auth/logout`）不掛這個依賴。
    """
    if user.must_change_password:
        raise ApiError(
            403, "password_change_required", "請先修改密碼後再使用其他功能。"
        )
    return user


# ── 速率限制（API.md §11）─────────────────────────────────────────────


def rate_limit(
    name: str,
    limit: int,
    window_seconds: float,
    *,
    code: str = "too_many_requests",
    message: str | None = None,
) -> Callable[..., None]:
    """產生一個「每位使用者」的速率限制依賴。

    用法（Agent C 的 `GET /jobs/status`）::

        @router.get("/status", dependencies=[Depends(deps.jobs_status_rate_limit)])
    """

    def dependency(user: Annotated[User, Depends(get_current_user)]) -> None:
        ratelimit.enforce(
            f"{name}:user:{user.id}",
            limit,
            window_seconds,
            code=code,
            message=message,
        )

    dependency.__name__ = f"rate_limit_{name}"
    return dependency


default_rate_limit = rate_limit(
    "default", ratelimit.DEFAULT_LIMIT, ratelimit.DEFAULT_WINDOW_SECONDS
)

#: `GET /jobs/status` 專用：60 次 / 分鐘 / 使用者（3 秒輪詢的兩倍餘裕）
jobs_status_rate_limit = rate_limit(
    "jobs_status",
    ratelimit.JOBS_STATUS_LIMIT,
    ratelimit.JOBS_STATUS_WINDOW_SECONDS,
    message="查詢過於頻繁，請降低輪詢頻率。",
)


# ── Router 工廠 ───────────────────────────────────────────────────────

#: 一般受保護端點的依賴組合
PROTECTED_DEPENDENCIES: list[Depends] = [
    Depends(get_current_user),
    Depends(require_password_changed),
    Depends(default_rate_limit),
]

#: 管理者端點的依賴組合
ADMIN_DEPENDENCIES: list[Depends] = [*PROTECTED_DEPENDENCIES, Depends(require_admin)]


def protected_router(**kwargs) -> APIRouter:
    """需要登入的 router（含 must_change_password 閘門與預設速率限制）。"""
    dependencies = [*PROTECTED_DEPENDENCIES, *(kwargs.pop("dependencies", []) or [])]
    return APIRouter(dependencies=dependencies, **kwargs)


def admin_router(**kwargs) -> APIRouter:
    """只有 `role = admin` 能進入的 router。"""
    dependencies = [*ADMIN_DEPENDENCIES, *(kwargs.pop("dependencies", []) or [])]
    return APIRouter(dependencies=dependencies, **kwargs)


# ── 常用型別別名 ──────────────────────────────────────────────────────

DbSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]
AdminUser = Annotated[User, Depends(require_admin)]
ClientIp = Annotated[str | None, Depends(client_ip)]
UserAgent = Annotated[str | None, Depends(user_agent)]


# ── 分頁與搜尋 ────────────────────────────────────────────────────────

PageParam = Annotated[int, Query(ge=1, description="頁碼，從 1 起算")]
PageSizeParam = Annotated[int, Query(ge=1, le=100, description="每頁筆數，上限 100")]


def normalize_search(q: str | None) -> str | None:
    """`q` 少於 2 個字元回 `422`，而不是靜默忽略（API.md §1.2）。"""
    if q is None:
        return None
    q = q.strip()
    if not q:
        return None
    if len(q) < MIN_SEARCH_LENGTH:
        raise ApiError(
            422,
            "validation_error",
            f"搜尋關鍵字至少需要 {MIN_SEARCH_LENGTH} 個字元。",
            details={"field": "q", "min_length": MIN_SEARCH_LENGTH},
        )
    return q


__all__ = [
    "ADMIN_DEPENDENCIES",
    "AdminUser",
    "ClientIp",
    "CurrentUser",
    "DbSession",
    "PROTECTED_DEPENDENCIES",
    "PageParam",
    "PageSizeParam",
    "UserAgent",
    "admin_router",
    "client_ip",
    "default_rate_limit",
    "get_current_user",
    "get_db",
    "jobs_status_rate_limit",
    "normalize_search",
    "protected_router",
    "rate_limit",
    "require_admin",
    "require_password_changed",
    "user_agent",
]
