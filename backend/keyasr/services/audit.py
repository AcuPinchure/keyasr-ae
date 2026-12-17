"""管理動作軌跡（DB.md §4.6）。

記錄的 action：`user.create` / `user.update` / `user.set_role` /
`user.set_active` / `user.reset_password` / `job.delete`。
`detail` 存變更前後值，例如 `{"from": "10.000000", "to": "50.000000"}`。
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy.orm import Session

from keyasr.db.models import AdminAuditLog
from keyasr.utils.net import normalize_ip

ACTION_USER_CREATE = "user.create"
ACTION_USER_UPDATE = "user.update"
ACTION_USER_SET_ROLE = "user.set_role"
ACTION_USER_SET_ACTIVE = "user.set_active"
ACTION_USER_RESET_PASSWORD = "user.reset_password"
ACTION_JOB_DELETE = "job.delete"


def record(
    db: Session,
    *,
    actor_id: uuid.UUID | None,
    action: str,
    target_type: str,
    target_id: uuid.UUID | None = None,
    detail: dict[str, Any] | None = None,
    client_ip: str | None = None,
) -> AdminAuditLog:
    """寫一列軌跡。不 commit —— 由呼叫端的交易一起提交。"""
    row = AdminAuditLog(
        actor_id=actor_id,
        action=action,
        target_type=target_type,
        target_id=target_id,
        detail=detail or {},
        client_ip=normalize_ip(client_ip),
    )
    db.add(row)
    return row
