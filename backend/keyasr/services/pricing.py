"""音訊轉錄單價：優先用 OpenRouter 公開的 prompt 價，失敗或不合理時退回環境變數。"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass
from decimal import Decimal
from typing import Literal

from keyasr.services import openrouter_client
from keyasr.settings import settings

logger = logging.getLogger("keyasr.pricing")

#: 合理的每音訊小時單價範圍（含邊界）；超出多半是單位或欄位意義變了
MIN_PER_HOUR = Decimal("0.01")
MAX_PER_HOUR = Decimal("10")


@dataclass(frozen=True)
class AudioPrice:
    model: str
    usd_per_minute: Decimal
    source: Literal["openrouter", "fallback"]


_lock = threading.Lock()
_cached: tuple[float, AudioPrice] | None = None


def _fallback(model: str) -> AudioPrice:
    return AudioPrice(model, settings.PRICE_PER_AUDIO_MINUTE_USD, "fallback")


def _resolve(model: str) -> AudioPrice:
    try:
        per_hour = openrouter_client.fetch_model_prompt_price(model)
    except openrouter_client.OpenRouterUnavailable as exc:
        logger.warning("取不到 OpenRouter 單價，改用環境變數：%s", exc)
        return _fallback(model)
    if not MIN_PER_HOUR <= per_hour <= MAX_PER_HOUR:
        logger.warning("OpenRouter 單價 %s USD/小時 超出合理範圍，改用環境變數", per_hour)
        return _fallback(model)
    return AudioPrice(model, per_hour / 60, "openrouter")


def current_price() -> AudioPrice:
    global _cached
    with _lock:
        now = time.monotonic()
        if _cached is not None and now - _cached[0] < settings.PRICING_CACHE_SECONDS:
            return _cached[1]
        price = _resolve(settings.TRANSCRIBE_MODEL)
        _cached = (now, price)
        return price


def clear_cache() -> None:
    global _cached
    with _lock:
        _cached = None
