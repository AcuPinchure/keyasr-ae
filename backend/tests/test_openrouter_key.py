"""每位使用者自己的 OpenRouter key：加密存放、驗證、狀態查詢，且金鑰絕不外洩。"""

from __future__ import annotations

import logging
from collections.abc import Callable
from decimal import Decimal

import pytest
from pydantic import ValidationError
from sqlalchemy import select

from conftest import ALICE_KEY, give_key
from keyasr.db.models import User
from keyasr.services import openrouter_client, openrouter_keys
from keyasr.services.openrouter_client import (
    KeyInfo,
    OpenRouterUnauthorized,
    OpenRouterUnavailable,
)
from keyasr.services.openrouter_keys import key_hint
from keyasr.settings import Settings

URL = "/api/v1/me/openrouter-key"
KEY = "sk-or-v1-abcdefghijklmnop1234"


def info(limit=None, remaining=None, **overrides) -> KeyInfo:
    base = dict(
        label="sk-or-v1-abc…123",
        limit=limit,
        limit_remaining=remaining,
        limit_reset=None,
        usage=Decimal(0),
        usage_daily=Decimal(0),
        usage_weekly=Decimal(0),
        usage_monthly=Decimal(0),
        is_free_tier=False,
    )
    return KeyInfo(**{**base, **overrides})


def patch_key_info(monkeypatch, result_or_exc) -> Callable[[], int]:
    n = {"calls": 0}

    def fake(api_key: str) -> KeyInfo:
        n["calls"] += 1
        if isinstance(result_or_exc, Exception):
            raise result_or_exc
        return result_or_exc

    monkeypatch.setattr(openrouter_client, "fetch_key_info", fake)
    return lambda: n["calls"]


def test_put_validates_then_stores_only_ciphertext(client, carol_headers, db, monkeypatch):
    calls = patch_key_info(monkeypatch, info(limit=Decimal("20"), remaining=Decimal("12.4")))
    body = client.put(URL, json={"key": f"  {KEY} "}, headers=carol_headers).json()
    assert body["configured"] is True and body["hint"] == "sk-or-v1-…1234"
    user = db.scalar(select(User).where(User.username == "carol"))
    assert b"abcdefghijklmnop" not in user.openrouter_key_ciphertext
    assert openrouter_keys.get_plaintext(user) == KEY and calls() == 1


def test_put_rejected_key_stores_nothing(client, carol_headers, monkeypatch):
    patch_key_info(monkeypatch, OpenRouterUnauthorized("no"))
    resp = client.put(URL, json={"key": KEY}, headers=carol_headers)
    assert resp.status_code == 422 and resp.json()["error"]["code"] == "invalid_openrouter_key"
    assert client.get(URL, headers=carol_headers).json()["configured"] is False


def test_put_while_openrouter_down_stores_nothing(client, carol_headers, monkeypatch):
    patch_key_info(monkeypatch, OpenRouterUnavailable("down"))
    resp = client.put(URL, json={"key": KEY}, headers=carol_headers)
    assert resp.status_code == 502 and resp.json()["error"]["code"] == "upstream_unavailable"
    assert client.get(URL, headers=carol_headers).json()["configured"] is False


@pytest.mark.parametrize(
    "body",
    [{"key": ""}, {"key": "   "}, {"key": "x" * 257}, {"key": KEY, "extra": 1}, {},
     {"key": KEY + "\u200b"}, {"key": "a\nb"}, {"key": "全形"}],
)
def test_put_rejects_bad_bodies(client, carol_headers, monkeypatch, body):
    calls = patch_key_info(monkeypatch, info())
    resp = client.put(URL, json=body, headers=carol_headers)
    assert resp.status_code == 422
    assert calls() == 0
    if "key" in body:
        assert body["key"].strip() not in resp.text or not body["key"].strip()


def test_get_and_me_never_contain_the_key(client, alice_headers, admin_headers):
    resp = client.get(URL, headers=alice_headers)
    assert set(resp.json()) == {"configured", "hint", "updated_at"}
    assert ALICE_KEY not in resp.text
    assert ALICE_KEY not in client.get("/api/v1/auth/me", headers=alice_headers).text
    assert ALICE_KEY not in client.get("/api/v1/users", headers=admin_headers).text


def test_delete_clears_key(client, alice_headers):
    assert client.delete(URL, headers=alice_headers).status_code == 204
    me = client.get("/api/v1/auth/me", headers=alice_headers).json()
    assert me["openrouter_key"] == {"configured": False, "hint": None}


def test_me_reports_configured_key(client, alice_headers):
    me = client.get("/api/v1/auth/me", headers=alice_headers).json()
    assert me["openrouter_key"] == {"configured": True, "hint": key_hint(ALICE_KEY)}


def test_status_maps_key_info_and_caches(client, alice_headers, monkeypatch):
    calls = patch_key_info(
        monkeypatch,
        info(limit=Decimal("20"), remaining=Decimal("12.4"), usage=Decimal("7.6"), limit_reset="monthly"),
    )
    body = client.get(f"{URL}/status", headers=alice_headers).json()
    assert body["limit_usd"] == "20.000000" and body["limit_remaining_usd"] == "12.400000"
    assert body["usage_usd"] == "7.600000" and body["usage_daily_usd"] == "0.000000"
    assert body["limit_reset"] == "monthly" and body["is_free_tier"] is False
    assert body["fetched_at"].endswith("Z")
    again = client.get(f"{URL}/status", headers=alice_headers).json()
    assert again["fetched_at"] == body["fetched_at"] and calls() == 1


def test_status_no_limit_is_null(client, alice_headers, monkeypatch):
    patch_key_info(monkeypatch, info(limit=None, remaining=None))
    body = client.get(f"{URL}/status", headers=alice_headers).json()
    assert body["limit_usd"] is None and body["limit_remaining_usd"] is None


def test_status_cache_dropped_on_key_change(client, alice_headers, monkeypatch):
    calls = patch_key_info(monkeypatch, info())
    client.get(f"{URL}/status", headers=alice_headers)
    assert client.put(URL, json={"key": KEY}, headers=alice_headers).status_code == 200
    client.get(f"{URL}/status", headers=alice_headers)
    assert calls() == 3  # status, PUT 驗證, status


def test_status_errors(client, alice_headers, carol_headers, monkeypatch):
    resp = client.get(f"{URL}/status", headers=carol_headers)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "openrouter_key_missing"
    patch_key_info(monkeypatch, OpenRouterUnauthorized("no"))
    resp = client.get(f"{URL}/status", headers=alice_headers)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "openrouter_key_invalid"
    openrouter_keys.clear_status_cache()
    patch_key_info(monkeypatch, OpenRouterUnavailable("down"))
    resp = client.get(f"{URL}/status", headers=alice_headers)
    assert resp.status_code == 502 and resp.json()["error"]["code"] == "upstream_unavailable"


def test_undecryptable_key_counts_as_missing(client, alice_headers, db, caplog):
    user = db.scalar(select(User).where(User.username == "alice"))
    user.openrouter_key_ciphertext = b"garbage"
    db.commit()
    with caplog.at_level(logging.ERROR):
        assert client.get(URL, headers=alice_headers).json()["configured"] is False
    assert str(user.id) in caplog.text
    from keyasr.api.errors import ApiError

    with pytest.raises(ApiError) as exc:
        openrouter_keys.require_key(user)
    assert exc.value.status_code == 409 and exc.value.code == "openrouter_key_missing"


def test_key_hint_masks_short_keys():
    assert key_hint(KEY) == "sk-or-v1-…1234" and key_hint("abc") == "…"


def test_key_never_logged(client, carol_headers, caplog, monkeypatch):
    caplog.set_level(logging.DEBUG)
    patch_key_info(monkeypatch, info())
    client.put(URL, json={"key": KEY}, headers=carol_headers)
    client.get(f"{URL}/status", headers=carol_headers)
    patch_key_info(monkeypatch, OpenRouterUnavailable("down"))
    openrouter_keys.clear_status_cache()
    client.get(f"{URL}/status", headers=carol_headers)
    client.put(URL, json={"key": KEY}, headers=carol_headers)
    assert KEY not in caplog.text


def test_fetch_key_info_errors_do_not_carry_the_key(monkeypatch):
    import httpx

    def boom(*a, **k):
        raise httpx.ConnectError(f"failed for {KEY}")

    monkeypatch.undo()
    monkeypatch.setattr(httpx, "get", boom)
    with pytest.raises(OpenRouterUnavailable) as exc:
        openrouter_client.fetch_key_info(KEY)
    assert KEY not in str(exc.value)
    assert exc.value.__cause__ is None and exc.value.__context__ is None


@pytest.mark.parametrize(
    "status, payload, expected",
    [(401, {}, OpenRouterUnauthorized), (500, {}, OpenRouterUnavailable), (200, {"nope": 1}, OpenRouterUnavailable)],
)
def test_fetch_key_info_maps_failures(monkeypatch, status, payload, expected):
    import httpx

    monkeypatch.undo()
    monkeypatch.setattr(
        httpx, "get", lambda *a, **k: httpx.Response(status, json=payload, request=httpx.Request("GET", "http://x/key"))
    )
    with pytest.raises(expected) as exc:
        openrouter_client.fetch_key_info(KEY)
    assert exc.value.__cause__ is None and exc.value.__context__ is None


def test_fetch_key_info_parses_data(monkeypatch):
    import httpx

    data = {"label": "l", "limit": 20, "limit_remaining": 12.4, "limit_reset": None, "usage": 7.6, "is_free_tier": True}
    monkeypatch.undo()
    monkeypatch.setattr(
        httpx, "get",
        lambda *a, **k: httpx.Response(200, json={"data": data}, request=httpx.Request("GET", "http://x/key")),
    )
    got = openrouter_client.fetch_key_info(KEY)
    assert got.limit == Decimal("20") and got.limit_remaining == Decimal("12.4")
    assert got.usage == Decimal("7.6") and got.usage_daily == Decimal(0) and got.is_free_tier is True
    assert got.limit_reset is None


def test_admin_list_shows_configured_flag_only(client, admin_headers, alice, carol):
    rows = {r["username"]: r for r in client.get("/api/v1/users", headers=admin_headers).json()["items"]}
    assert rows["alice"]["openrouter_key_configured"] is True
    assert rows["carol"]["openrouter_key_configured"] is False
    assert all("hint" not in r and "openrouter_key" not in r for r in rows.values())


def test_secret_must_be_a_fernet_key():
    with pytest.raises(ValidationError):
        Settings(_env_file=None, DATABASE_URL="x", JWT_SECRET="y" * 32, OPENROUTER_KEY_SECRET="nope")


def test_give_key_helper_roundtrip(db, alice):
    user = db.scalar(select(User).where(User.username == "alice"))
    assert openrouter_keys.get_plaintext(user) == ALICE_KEY


def test_admin_flag_false_when_ciphertext_undecryptable(client, admin_headers, alice, db):
    user = db.scalar(select(User).where(User.username == "alice"))
    user.openrouter_key_ciphertext = b"garbage"
    db.commit()
    rows = {r["username"]: r for r in client.get("/api/v1/users", headers=admin_headers).json()["items"]}
    assert rows["alice"]["openrouter_key_configured"] is False
    one = client.get(f"/api/v1/users/{user.id}", headers=admin_headers).json()
    assert one["openrouter_key_configured"] is False


def test_settings_validation_error_does_not_echo_the_secret():
    from pydantic import ValidationError

    from keyasr.settings import Settings

    leaked = "super-secret-not-a-fernet-key"
    with pytest.raises(ValidationError) as exc:
        Settings(
            _env_file=None,
            DATABASE_URL="postgresql+psycopg://x",
            JWT_SECRET="x",
            OPENROUTER_KEY_SECRET=leaked,
        )
    assert leaked not in str(exc.value)
