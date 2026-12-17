"""OpenRouter 的公開（免認證）端點。"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Any

import httpx

from keyasr.settings import settings


class OpenRouterUnavailable(Exception):
    """OpenRouter 連不上、回應格式不如預期，或價格欄位無法解析。"""


class OpenRouterUnauthorized(Exception):
    """OpenRouter 回 401：key 無效、已撤銷或已停用。"""


@dataclass(frozen=True)
class KeyInfo:
    """`GET /key` 的結果（金額單位 USD）。`limit` 為 None 代表無上限。"""

    label: str | None
    limit: Decimal | None
    limit_remaining: Decimal | None
    limit_reset: str | None
    usage: Decimal
    usage_daily: Decimal
    usage_weekly: Decimal
    usage_monthly: Decimal
    is_free_tier: bool


def _decimal(value: Any, *, default: Decimal | None) -> Decimal | None:
    if value is None:
        return default
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        raise TypeError("not a number")
    number = Decimal(str(value))
    if not number.is_finite():
        raise ValueError("non-finite number")
    return number


def fetch_model_prompt_price(model: str) -> Decimal:
    """讀模型第一個 endpoint 的 `pricing.prompt`（音訊模型為每音訊小時 USD）。"""
    url = f"{settings.OPENROUTER_BASE_URL.rstrip('/')}/models/{model}/endpoints"
    failure: str | None = None
    try:
        resp = httpx.get(url, timeout=10.0)
        resp.raise_for_status()
        data = resp.json()["data"]
        price = Decimal(str(data["endpoints"][0]["pricing"]["prompt"]))
        if not price.is_finite():
            raise ValueError("non-finite price")
        return price
    except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError, InvalidOperation) as exc:
        failure = type(exc).__name__
    raise OpenRouterUnavailable(f"無法取得 {model} 的單價：{failure}")


def fetch_key_info(api_key: str) -> KeyInfo:
    """以使用者自己的 key 呼叫 `GET /key`。例外訊息與 log 一律不含 key。"""
    url = f"{settings.OPENROUTER_BASE_URL.rstrip('/')}/key"
    failure: str | None = None
    try:
        resp = httpx.get(url, headers={"Authorization": f"Bearer {api_key}"}, timeout=10.0)
    except httpx.HTTPError as exc:
        failure = type(exc).__name__
    # 在 except 區塊外 raise，才不會把帶有 Authorization header 的 httpx 例外留在 __context__
    if failure is not None:
        raise OpenRouterUnavailable(f"無法連線 OpenRouter：{failure}")
    if resp.status_code == 401:
        raise OpenRouterUnauthorized("OpenRouter 拒絕此 key（401）")
    if not resp.is_success:
        raise OpenRouterUnavailable(f"OpenRouter 回應 HTTP {resp.status_code}")
    failure = None
    try:
        data = resp.json()["data"]
        zero = Decimal(0)
        label = data.get("label")
        reset = data.get("limit_reset")
        info = KeyInfo(
            label=label if isinstance(label, str) else None,
            limit=_decimal(data.get("limit"), default=None),
            limit_remaining=_decimal(data.get("limit_remaining"), default=None),
            limit_reset=reset if isinstance(reset, str) else None,
            usage=_decimal(data.get("usage"), default=zero),
            usage_daily=_decimal(data.get("usage_daily"), default=zero),
            usage_weekly=_decimal(data.get("usage_weekly"), default=zero),
            usage_monthly=_decimal(data.get("usage_monthly"), default=zero),
            is_free_tier=bool(data.get("is_free_tier", False)),
        )
    except (ValueError, KeyError, TypeError, AttributeError, InvalidOperation) as exc:
        failure = type(exc).__name__
    if failure is not None:
        raise OpenRouterUnavailable(f"OpenRouter 回應格式不如預期：{failure}")
    return info
