"""單價端點。登入後即可讀取。"""

from __future__ import annotations

from keyasr.api.deps import CurrentUser, protected_router
from keyasr.schemas.pricing import PricingOut
from keyasr.services import pricing as pricing_service
from keyasr.utils.serialization import money

router = protected_router(prefix="/pricing", tags=["pricing"])


@router.get("", response_model=PricingOut, summary="目前的音訊轉錄單價")
def get_pricing(user: CurrentUser) -> dict:
    p = pricing_service.current_price()
    return {
        "model": p.model,
        "usd_per_audio_minute": money(p.usd_per_minute),
        "source": p.source,
    }
