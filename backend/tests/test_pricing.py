"""單價來自 OpenRouter 的 prompt 價（每音訊小時 USD）；抓不到或不合理就退回環境變數。"""

import logging
from collections.abc import Callable
from decimal import Decimal

import pytest

from keyasr.services import openrouter_client, pricing
from keyasr.settings import settings
from tests.jobs_utils import upload_queued_job
from tests.conftest import make_wav


def patch_price(monkeypatch, value: Decimal) -> Callable[[], int]:
    n = {"calls": 0}

    def fake(model: str) -> Decimal:
        n["calls"] += 1
        return value

    monkeypatch.setattr(openrouter_client, "fetch_model_prompt_price", fake)
    pricing.clear_cache()
    return lambda: n["calls"]


def test_prompt_price_is_read_as_usd_per_audio_hour(monkeypatch):
    patch_price(monkeypatch, Decimal("0.1"))
    p = pricing.current_price()
    assert (p.source, p.usd_per_minute) == ("openrouter", Decimal("0.1") / 60)


@pytest.mark.parametrize("raw", [Decimal("36"), Decimal("0.000025")])
def test_price_outside_0_01_to_10_per_hour_falls_back(monkeypatch, raw):
    patch_price(monkeypatch, raw)
    p = pricing.current_price()
    assert (p.source, p.usd_per_minute) == ("fallback", settings.PRICE_PER_AUDIO_MINUTE_USD)


@pytest.mark.parametrize("raw", ["NaN", "sNaN", "Infinity", "-Infinity"])
def test_non_finite_price_from_openrouter_falls_back(monkeypatch, raw):
    class Resp:
        def raise_for_status(self): ...
        def json(self):
            return {"data": {"endpoints": [{"pricing": {"prompt": raw}}]}}

    monkeypatch.undo()  # 還原 conftest 對 fetch_model_prompt_price 的 patch，改走真函式
    monkeypatch.setattr(openrouter_client.httpx, "get", lambda *a, **k: Resp())
    pricing.clear_cache()
    with pytest.raises(openrouter_client.OpenRouterUnavailable) as exc:
        openrouter_client.fetch_model_prompt_price("m")
    assert exc.value.__cause__ is None and exc.value.__context__ is None
    p = pricing.current_price()
    assert (p.source, p.usd_per_minute) == ("fallback", settings.PRICE_PER_AUDIO_MINUTE_USD)


@pytest.mark.parametrize("raw", [Decimal("0.01"), Decimal("10")])
def test_sanity_range_is_inclusive(monkeypatch, raw):
    patch_price(monkeypatch, raw)
    assert pricing.current_price().source == "openrouter"


def test_fetch_failure_falls_back_and_logs_warning(caplog):
    with caplog.at_level(logging.WARNING, logger="keyasr"):
        p = pricing.current_price()
    assert p.source == "fallback"
    assert any(r.levelno == logging.WARNING for r in caplog.records)


def test_price_is_cached_until_cleared(monkeypatch):
    calls = patch_price(monkeypatch, Decimal("0.1"))
    pricing.current_price()
    pricing.current_price()
    assert calls() == 1
    pricing.clear_cache()
    pricing.current_price()
    assert calls() == 2


def test_pricing_endpoint(client, alice_headers):
    assert client.get("/api/v1/pricing").status_code == 401
    assert client.get("/api/v1/pricing", headers=alice_headers).json() == {
        "model": "microsoft/mai-transcribe-2.5",
        "usd_per_audio_minute": "0.006000",
        "source": "fallback",
    }


def test_complete_estimates_with_openrouter_price(client, alice_headers, monkeypatch):
    patch_price(monkeypatch, Decimal("0.6"))  # 每分鐘 0.01 USD
    job = upload_queued_job(client, alice_headers, data=make_wav(3))
    assert job["estimated_cost_usd"] == "0.010000"
