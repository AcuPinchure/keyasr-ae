"""認證端點（API.md §2）。

`GET /auth/me`、`POST /auth/me/password`、`POST /auth/logout` 是
`must_change_password` 閘門的三個豁免端點，所以它們**不掛**
`require_password_changed`；其餘端點要掛。
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Response, status

from keyasr.api import presenters
from keyasr.api.deps import (
    ClientIp,
    CurrentUser,
    DbSession,
    UserAgent,
    require_password_changed,
)
from keyasr.api.errors import ApiError
from keyasr.schemas.auth import (
    LoginIn,
    LogoutIn,
    MeOut,
    MeUpdateIn,
    PasswordChangeIn,
    RefreshIn,
    TokenPairOut,
)
from keyasr.services import auth as auth_service
from keyasr.services import security, users as users_service

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/login", response_model=TokenPairOut, summary="登入")
def login(
    payload: LoginIn,
    db: DbSession,
    ip: ClientIp,
    ua: UserAgent,
) -> dict:
    user = auth_service.authenticate(db, payload.username, payload.password, ip)
    tokens = auth_service.issue_tokens(db, user, user_agent=ua, client_ip=ip)
    db.commit()
    return {
        "access_token": tokens.access_token,
        "refresh_token": tokens.refresh_token,
        "token_type": "bearer",
        "expires_in": tokens.expires_in,
        "user": presenters.session_user(user),
    }


@router.post("/refresh", response_model=TokenPairOut, summary="輪替 refresh token")
def refresh(
    payload: RefreshIn,
    db: DbSession,
    ip: ClientIp,
    ua: UserAgent,
) -> dict:
    user, tokens = auth_service.rotate_refresh_token(
        db, payload.refresh_token, user_agent=ua, client_ip=ip
    )
    db.commit()
    return {
        "access_token": tokens.access_token,
        "refresh_token": tokens.refresh_token,
        "token_type": "bearer",
        "expires_in": tokens.expires_in,
        "user": presenters.session_user(user),
    }


@router.post(
    "/logout",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="登出（撤銷 refresh token）",
)
def logout(
    user: CurrentUser,
    db: DbSession,
    payload: LogoutIn | None = None,
) -> Response:
    """帶 `refresh_token` 時只撤銷該筆；不帶時撤銷此使用者全部有效的 token。"""
    if payload is not None and payload.refresh_token:
        auth_service.revoke_token(db, payload.refresh_token, user_id=user.id)
    else:
        auth_service.revoke_all_for_user(db, user.id)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/me", response_model=MeOut, summary="目前登入者")
def read_me(user: CurrentUser, db: DbSession) -> dict:
    return presenters.me_out(user)


@router.patch(
    "/me",
    response_model=MeOut,
    summary="更新自己的顯示名稱 / Email",
    dependencies=[Depends(require_password_changed)],
)
def update_me(payload: MeUpdateIn, user: CurrentUser, db: DbSession) -> dict:
    fields = payload.model_fields_set
    if "display_name" in fields:
        if payload.display_name is None:
            raise ApiError(422, "validation_error", "顯示名稱不可為空。")
        user.display_name = payload.display_name
    if "email" in fields:
        users_service.ensure_email_free(db, payload.email, exclude_id=user.id)
        user.email = payload.email
    db.commit()
    db.refresh(user)
    return presenters.me_out(user)


@router.post(
    "/me/password",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="修改自己的密碼",
)
def change_my_password(
    payload: PasswordChangeIn, user: CurrentUser, db: DbSession
) -> Response:
    if not security.verify_password(user.password_hash, payload.current_password):
        raise ApiError(401, "invalid_credentials", "目前的密碼不正確。")

    users_service.set_password(db, user, payload.new_password, must_change=False)
    # 改密碼後把所有裝置踢掉（含當前這一個），前端導回登入頁
    auth_service.revoke_all_for_user(db, user.id)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
