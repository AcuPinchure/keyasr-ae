"""使用者管理端點（API.md §4）。整個 router 需要 `role = admin`。"""

from __future__ import annotations

import uuid
from typing import Annotated, Literal

from fastapi import Path, Query, Response, status

from keyasr.api import presenters
from keyasr.api.deps import (
    AdminUser,
    ClientIp,
    DbSession,
    PageParam,
    PageSizeParam,
    admin_router,
    normalize_search,
)
from keyasr.api.errors import ApiError
from keyasr.db.models import UserRole
from keyasr.schemas.users import (
    AdminPasswordResetIn,
    UserCreateIn,
    UserListOut,
    UserOut,
    UserUpdateIn,
)
from keyasr.services import audit
from keyasr.services import auth as auth_service
from keyasr.services import users as users_service

router = admin_router(prefix="/users", tags=["users"])

UserIdPath = Annotated[uuid.UUID, Path(description="使用者 ID")]


@router.get("", response_model=UserListOut, summary="使用者列表")
def list_users(
    admin: AdminUser,
    db: DbSession,
    q: Annotated[str | None, Query(description="關鍵字，最少 2 字元")] = None,
    role: Annotated[UserRole | None, Query()] = None,
    is_active: Annotated[bool | None, Query()] = None,
    sort: Annotated[
        Literal["created_at", "username", "job_count"], Query()
    ] = "created_at",
    order: Annotated[Literal["asc", "desc"], Query()] = "desc",
    page: PageParam = 1,
    page_size: PageSizeParam = 20,
) -> dict:
    rows, total = users_service.list_users(
        db,
        q=normalize_search(q),
        role=role,
        is_active=is_active,
        sort=sort,
        order=order,
        page=page,
        page_size=page_size,
    )
    return {
        "items": [presenters.user_list_row_out(row) for row in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.post(
    "", response_model=UserOut, status_code=status.HTTP_201_CREATED, summary="建立使用者"
)
def create_user(
    payload: UserCreateIn, admin: AdminUser, db: DbSession, ip: ClientIp
) -> dict:
    user = users_service.create_user(
        db,
        username=payload.username,
        display_name=payload.display_name,
        password=payload.password,
        email=payload.email,
        role=payload.role,
        must_change_password=True,
    )
    audit.record(
        db,
        actor_id=admin.id,
        action=audit.ACTION_USER_CREATE,
        target_type="user",
        target_id=user.id,
        detail={"username": user.username, "role": user.role.value},
        client_ip=ip,
    )
    db.commit()
    db.refresh(user)
    return presenters.user_out(user, users_service.job_count(db, user.id))


@router.get("/{user_id}", response_model=UserOut, summary="使用者明細")
def get_user(user_id: UserIdPath, admin: AdminUser, db: DbSession) -> dict:
    user = users_service.get_user_or_404(db, user_id)
    return presenters.user_out(user, users_service.job_count(db, user.id))


@router.patch("/{user_id}", response_model=UserOut, summary="更新使用者")
def update_user(
    user_id: UserIdPath,
    payload: UserUpdateIn,
    admin: AdminUser,
    db: DbSession,
    ip: ClientIp,
) -> dict:
    user = users_service.get_user_or_404(db, user_id)
    fields = payload.model_fields_set
    changes: dict[str, dict[str, object]] = {}

    if "display_name" in fields:
        if payload.display_name is None:
            raise ApiError(422, "validation_error", "顯示名稱不可為空。")
        changes["display_name"] = {"from": user.display_name, "to": payload.display_name}
        user.display_name = payload.display_name

    if "email" in fields:
        users_service.ensure_email_free(db, payload.email, exclude_id=user.id)
        changes["email"] = {"from": user.email, "to": payload.email}
        user.email = payload.email

    if "role" in fields and payload.role is not None:
        users_service.guard_role_change(db, admin, user, payload.role)
        if user.role != payload.role:
            changes["role"] = {"from": user.role.value, "to": payload.role.value}
            user.role = payload.role
            audit.record(
                db,
                actor_id=admin.id,
                action=audit.ACTION_USER_SET_ROLE,
                target_type="user",
                target_id=user.id,
                detail=changes["role"],
                client_ip=ip,
            )

    if "is_active" in fields and payload.is_active is not None:
        if payload.is_active is False:
            users_service.guard_deactivate(db, admin, user)
        if user.is_active != payload.is_active:
            changes["is_active"] = {"from": user.is_active, "to": payload.is_active}
            user.is_active = payload.is_active
            if payload.is_active is False:
                auth_service.revoke_all_for_user(db, user.id)
            audit.record(
                db,
                actor_id=admin.id,
                action=audit.ACTION_USER_SET_ACTIVE,
                target_type="user",
                target_id=user.id,
                detail=changes["is_active"],
                client_ip=ip,
            )

    if changes:
        audit.record(
            db,
            actor_id=admin.id,
            action=audit.ACTION_USER_UPDATE,
            target_type="user",
            target_id=user.id,
            detail={"changes": changes},
            client_ip=ip,
        )

    db.commit()
    db.refresh(user)
    return presenters.user_out(user, users_service.job_count(db, user.id))


@router.post(
    "/{user_id}/password",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="管理者重設他人密碼",
)
def reset_password(
    user_id: UserIdPath,
    payload: AdminPasswordResetIn,
    admin: AdminUser,
    db: DbSession,
    ip: ClientIp,
) -> Response:
    user = users_service.get_user_or_404(db, user_id)
    users_service.set_password(db, user, payload.new_password, must_change=True)
    auth_service.revoke_all_for_user(db, user.id)
    audit.record(
        db,
        actor_id=admin.id,
        action=audit.ACTION_USER_RESET_PASSWORD,
        target_type="user",
        target_id=user.id,
        client_ip=ip,
    )
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete(
    "/{user_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="停用使用者（不是實體刪除）",
)
def deactivate_user(
    user_id: UserIdPath, admin: AdminUser, db: DbSession, ip: ClientIp
) -> Response:
    """`transcription_jobs.owner_id` 是 `ON DELETE RESTRICT`，逐字稿必須留著擁有者，
    所以 `DELETE` 實際上是把 `is_active` 設為 `false` 並撤銷其 refresh token。"""
    user = users_service.get_user_or_404(db, user_id)
    users_service.guard_deactivate(db, admin, user)

    if user.is_active:
        user.is_active = False
        auth_service.revoke_all_for_user(db, user.id)
        audit.record(
            db,
            actor_id=admin.id,
            action=audit.ACTION_USER_SET_ACTIVE,
            target_type="user",
            target_id=user.id,
            detail={"from": True, "to": False, "via": "DELETE /users/{id}"},
            client_ip=ip,
        )
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
