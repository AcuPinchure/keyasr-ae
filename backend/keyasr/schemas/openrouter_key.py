"""`/me/openrouter-key` 的請求 / 回應模型。金鑰明文只出現在 `KeyIn`。"""

from __future__ import annotations

from typing import Annotated

from pydantic import Field, StringConstraints

from keyasr.schemas.common import RequestModel, ResponseModel


class KeyIn(RequestModel):
    key: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=256, pattern=r"^[\x21-\x7e]+$")] = Field(
        repr=False
    )


class KeyOut(ResponseModel):
    configured: bool
    hint: str | None
    updated_at: str | None


class KeyStatusOut(ResponseModel):
    label: str | None
    limit_usd: str | None
    limit_remaining_usd: str | None
    limit_reset: str | None
    usage_usd: str
    usage_daily_usd: str
    usage_weekly_usd: str
    usage_monthly_usd: str
    is_free_tier: bool
    fetched_at: str
