"""認證流程（API.md §2）。"""

from __future__ import annotations

import sqlalchemy as sa
from fastapi.testclient import TestClient

from conftest import (
    INIT_ADMIN_PASSWORD,
    INIT_ADMIN_USERNAME,
    NEW_PASSWORD,
    auth_header,
    login,
)
from keyasr.db.session import engine
from keyasr.services.security import decode_access_token


# ── Bootstrap（DB.md §7）──────────────────────────────────────────────


def test_bootstrap_creates_admin_only_when_users_empty(client: TestClient) -> None:
    with engine.connect() as conn:
        rows = conn.execute(
            sa.text(
                "SELECT username, role::text, must_change_password, "
                "is_active FROM users"
            )
        ).all()
    assert len(rows) == 1
    username, role, must_change, is_active = rows[0]
    assert username == INIT_ADMIN_USERNAME
    assert role == "admin"
    assert must_change is True
    assert is_active is True


def test_bootstrap_is_idempotent(client: TestClient) -> None:
    from keyasr.main import create_app

    with TestClient(create_app()):
        pass
    with engine.connect() as conn:
        assert conn.scalar(sa.text("SELECT count(*) FROM users")) == 1


def test_health(client: TestClient) -> None:
    resp = client.get("/api/v1/health")
    assert resp.status_code == 200
    assert resp.json()["status"] == "ok"


# ── 登入 ──────────────────────────────────────────────────────────────


def test_login_success_sets_last_login_and_jwt_payload(client: TestClient) -> None:
    body = login(client, INIT_ADMIN_USERNAME, INIT_ADMIN_PASSWORD)
    assert body["token_type"] == "bearer"
    assert body["expires_in"] == 900
    assert body["refresh_token"].startswith("v1.")
    assert body["user"]["must_change_password"] is True
    assert body["user"]["role"] == "admin"

    payload = decode_access_token(body["access_token"])
    assert set(payload) == {"sub", "role", "jti", "iat", "exp"}
    assert payload["role"] == "admin"

    with engine.connect() as conn:
        assert conn.scalar(sa.text("SELECT last_login_at FROM users")) is not None


def test_login_is_case_insensitive_on_username(client: TestClient) -> None:
    resp = client.post(
        "/api/v1/auth/login",
        json={"username": "ADMIN", "password": INIT_ADMIN_PASSWORD},
    )
    assert resp.status_code == 200


def test_login_wrong_password(client: TestClient) -> None:
    resp = client.post(
        "/api/v1/auth/login",
        json={"username": INIT_ADMIN_USERNAME, "password": "nope-nope-nope"},
    )
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "invalid_credentials"


def test_login_unknown_user_same_error(client: TestClient) -> None:
    resp = client.post(
        "/api/v1/auth/login",
        json={"username": "ghost", "password": "nope-nope-nope"},
    )
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "invalid_credentials"


def test_login_disabled_account(client: TestClient, admin_headers: dict) -> None:
    created = client.post(
        "/api/v1/users",
        json={
            "username": "disabled",
            "display_name": "Disabled",
            "password": "password-1234567",
        },
        headers=admin_headers,
    ).json()
    resp = client.delete(f"/api/v1/users/{created['id']}", headers=admin_headers)
    assert resp.status_code == 204

    resp = client.post(
        "/api/v1/auth/login",
        json={"username": "disabled", "password": "password-1234567"},
    )
    assert resp.status_code == 403
    assert resp.json()["error"]["code"] == "account_disabled"


def test_login_rate_limited_after_10_failures(client: TestClient) -> None:
    for _ in range(10):
        resp = client.post(
            "/api/v1/auth/login",
            json={"username": INIT_ADMIN_USERNAME, "password": "wrong-password"},
        )
        assert resp.status_code == 401

    resp = client.post(
        "/api/v1/auth/login",
        json={"username": INIT_ADMIN_USERNAME, "password": INIT_ADMIN_PASSWORD},
    )
    assert resp.status_code == 429
    assert resp.json()["error"]["code"] == "too_many_attempts"
    assert int(resp.headers["Retry-After"]) > 0


# ── Refresh 輪替與重放偵測 ────────────────────────────────────────────


def test_refresh_rotates_token(client: TestClient) -> None:
    first = login(client, INIT_ADMIN_USERNAME, INIT_ADMIN_PASSWORD)
    resp = client.post(
        "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
    )
    assert resp.status_code == 200
    second = resp.json()
    assert second["refresh_token"] != first["refresh_token"]

    with engine.connect() as conn:
        rows = conn.execute(
            sa.text(
                "SELECT family_id, revoked_at, replaced_by FROM refresh_tokens "
                "ORDER BY issued_at"
            )
        ).all()
    assert len(rows) == 2
    assert rows[0].family_id == rows[1].family_id  # 同一條輪替鏈
    assert rows[0].revoked_at is not None
    assert rows[0].replaced_by is not None


def test_refresh_reuse_detection_revokes_family(client: TestClient) -> None:
    first = login(client, INIT_ADMIN_USERNAME, INIT_ADMIN_PASSWORD)
    second = client.post(
        "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
    ).json()

    # 重放已被撤銷的第一張
    resp = client.post(
        "/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}
    )
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "token_reuse_detected"

    # 整個 family 都失效，第二張也不能再用
    resp = client.post(
        "/api/v1/auth/refresh", json={"refresh_token": second["refresh_token"]}
    )
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "token_reuse_detected"


def test_refresh_unknown_token(client: TestClient) -> None:
    resp = client.post("/api/v1/auth/refresh", json={"refresh_token": "v1.nope"})
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "invalid_refresh_token"


def test_logout_revokes_refresh_token(client: TestClient) -> None:
    tokens = login(client, INIT_ADMIN_USERNAME, INIT_ADMIN_PASSWORD)
    resp = client.post(
        "/api/v1/auth/logout",
        json={"refresh_token": tokens["refresh_token"]},
        headers=auth_header(tokens["access_token"]),
    )
    assert resp.status_code == 204

    resp = client.post(
        "/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]}
    )
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "token_reuse_detected"


# ── must_change_password 閘門（API.md §2.6）───────────────────────────


def test_must_change_password_gate(client: TestClient) -> None:
    tokens = login(client, INIT_ADMIN_USERNAME, INIT_ADMIN_PASSWORD)
    headers = auth_header(tokens["access_token"])

    # 豁免：GET /auth/me
    assert client.get("/api/v1/auth/me", headers=headers).status_code == 200

    # 其他端點一律 403 password_change_required
    for method, path in (
        ("get", "/api/v1/users"),
        ("patch", "/api/v1/auth/me"),
    ):
        resp = getattr(client, method)(
            path, headers=headers, **({"json": {}} if method == "patch" else {})
        )
        assert resp.status_code == 403, (method, path, resp.text)
        assert resp.json()["error"]["code"] == "password_change_required"

    # 豁免：POST /auth/me/password 可以通
    resp = client.post(
        "/api/v1/auth/me/password",
        json={
            "current_password": INIT_ADMIN_PASSWORD,
            "new_password": NEW_PASSWORD,
        },
        headers=headers,
    )
    assert resp.status_code == 204


def test_logout_is_exempt_from_gate(client: TestClient) -> None:
    tokens = login(client, INIT_ADMIN_USERNAME, INIT_ADMIN_PASSWORD)
    resp = client.post(
        "/api/v1/auth/logout",
        json={"refresh_token": tokens["refresh_token"]},
        headers=auth_header(tokens["access_token"]),
    )
    assert resp.status_code == 204


# ── 改密碼 ────────────────────────────────────────────────────────────


def test_password_change_requires_min_12_chars(client: TestClient) -> None:
    tokens = login(client, INIT_ADMIN_USERNAME, INIT_ADMIN_PASSWORD)
    resp = client.post(
        "/api/v1/auth/me/password",
        json={"current_password": INIT_ADMIN_PASSWORD, "new_password": "short123"},
        headers=auth_header(tokens["access_token"]),
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "validation_error"


def test_password_change_wrong_current(client: TestClient) -> None:
    tokens = login(client, INIT_ADMIN_USERNAME, INIT_ADMIN_PASSWORD)
    resp = client.post(
        "/api/v1/auth/me/password",
        json={"current_password": "not-the-one", "new_password": NEW_PASSWORD},
        headers=auth_header(tokens["access_token"]),
    )
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "invalid_credentials"


def test_password_change_revokes_all_tokens_and_clears_flag(
    client: TestClient,
) -> None:
    first = login(client, INIT_ADMIN_USERNAME, INIT_ADMIN_PASSWORD)
    second = login(client, INIT_ADMIN_USERNAME, INIT_ADMIN_PASSWORD)

    resp = client.post(
        "/api/v1/auth/me/password",
        json={
            "current_password": INIT_ADMIN_PASSWORD,
            "new_password": NEW_PASSWORD,
        },
        headers=auth_header(first["access_token"]),
    )
    assert resp.status_code == 204

    for tokens in (first, second):
        resp = client.post(
            "/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]}
        )
        assert resp.status_code == 401

    body = login(client, INIT_ADMIN_USERNAME, NEW_PASSWORD)
    assert body["user"]["must_change_password"] is False


# ── /auth/me ─────────────────────────────────────────────────────────


def test_me_has_no_quota_block(client: TestClient, alice_headers: dict) -> None:
    assert "quota" not in client.get("/api/v1/auth/me", headers=alice_headers).json()


def test_me_basic_fields(client: TestClient, admin_headers: dict) -> None:
    body = client.get("/api/v1/auth/me", headers=admin_headers).json()
    assert body["username"] == INIT_ADMIN_USERNAME
    assert body["created_at"].endswith("Z")


def test_patch_me(client: TestClient, admin_headers: dict) -> None:
    resp = client.patch(
        "/api/v1/auth/me",
        json={"display_name": "Richard", "email": "richard@example.com"},
        headers=admin_headers,
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["display_name"] == "Richard"
    assert body["email"] == "richard@example.com"


def test_unauthenticated_and_bad_token(client: TestClient) -> None:
    resp = client.get("/api/v1/auth/me")
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "unauthenticated"

    resp = client.get("/api/v1/auth/me", headers=auth_header("garbage"))
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "invalid_token"
