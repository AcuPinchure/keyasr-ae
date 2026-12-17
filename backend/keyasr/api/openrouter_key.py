"""使用者自己的 OpenRouter key（spec §6.2）。回應永遠不含金鑰。"""

from __future__ import annotations

from fastapi import Response, status

from keyasr.api.deps import CurrentUser, DbSession, protected_router
from keyasr.schemas.openrouter_key import KeyIn, KeyOut, KeyStatusOut
from keyasr.services import openrouter_keys
from keyasr.utils.serialization import iso_z, money

router = protected_router(prefix="/me/openrouter-key", tags=["openrouter-key"])


def _key_out(user) -> dict:
    configured = openrouter_keys.has_key(user)
    return {
        "configured": configured,
        "hint": user.openrouter_key_hint if configured else None,
        "updated_at": iso_z(user.openrouter_key_updated_at) if configured else None,
    }


@router.get("", response_model=KeyOut, summary="目前是否已設定 key（不呼叫上游）")
def get_key(user: CurrentUser) -> dict:
    return _key_out(user)


@router.put("", response_model=KeyOut, summary="驗證後儲存 key")
def put_key(body: KeyIn, user: CurrentUser, db: DbSession) -> dict:
    openrouter_keys.validate_and_store(db, user, body.key)
    db.commit()
    db.refresh(user)
    return _key_out(user)


@router.delete("", status_code=status.HTTP_204_NO_CONTENT, summary="移除 key")
def delete_key(user: CurrentUser, db: DbSession) -> Response:
    openrouter_keys.clear_key(db, user)
    db.commit()
    openrouter_keys.invalidate_status(user.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/status", response_model=KeyStatusOut, summary="key 的餘額與用量")
def get_key_status(user: CurrentUser) -> dict:
    info, fetched_at = openrouter_keys.key_status_at(user)
    return {
        "label": info.label,
        "limit_usd": money(info.limit),
        "limit_remaining_usd": money(info.limit_remaining),
        "limit_reset": info.limit_reset,
        "usage_usd": money(info.usage),
        "usage_daily_usd": money(info.usage_daily),
        "usage_weekly_usd": money(info.usage_weekly),
        "usage_monthly_usd": money(info.usage_monthly),
        "is_free_tier": info.is_free_tier,
        "fetched_at": iso_z(fetched_at),
    }
