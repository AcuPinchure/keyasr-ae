"""單價回應（金額為六位小數字串）。"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel


class PricingOut(BaseModel):
    model: str
    usd_per_audio_minute: str
    source: Literal["openrouter", "fallback"]
