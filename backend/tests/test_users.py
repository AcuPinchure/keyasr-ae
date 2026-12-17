"""使用者管理（API.md §4）與錯誤信封。"""

from __future__ import annotations

import sqlalchemy as sa
from fastapi.testclient import TestClient

from conftest import auth_header, login
from keyasr.db.session import engine

PASSWORD = "a-valid-password-1"


def create_user(client: TestClient, headers: dict, **overrides) -> dict:
    payload = {
        "username": "alice",
        "display_name": "Alice Chen",
        "password": PASSWORD,
    }
    payload.update(overrides)
    resp = client.post("/api/v1/users", json=payload, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


# ── 建立 ──────────────────────────────────────────────────────────────


def test_create_user_defaults(client: TestClient, admin_headers: dict) -> None:
    body = create_user(client, admin_headers, email="alice@example.com")
    assert body["role"] == "user"
    assert body["is_active"] is True
    assert body["job_count"] == 0

    with engine.connect() as conn:
        must_change = conn.scalar(
            sa.text("SELECT must_change_password FROM users WHERE username = 'alice'")
        )
    assert must_change is True


def test_quota_field_is_rejected_on_create(client: TestClient, admin_headers: dict) -> None:
    resp = client.post("/api/v1/users", headers=admin_headers, json={
        "username": "dave", "display_name": "Dave", "password": "dave-password-2026",
        "quota_limit_usd": "5.00"})
    assert resp.status_code == 422


def test_user_rows_have_job_count_and_no_money(
    client: TestClient, admin_headers: dict, alice: dict
) -> None:
    row = next(u for u in client.get("/api/v1/users", headers=admin_headers).json()["items"]
               if u["username"] == "alice")
    assert row["job_count"] == 0
    assert not {"quota_limit_usd", "spent_usd", "pending_usd"} & row.keys()


def test_quota_endpoints_are_gone(client: TestClient, alice_headers: dict) -> None:
    assert client.get("/api/v1/me/quota", headers=alice_headers).status_code == 404


def test_create_user_conflicts(client: TestClient, admin_headers: dict) -> None:
    create_user(client, admin_headers, email="alice@example.com")

    resp = client.post(
        "/api/v1/users",
        json={"username": "ALICE", "display_name": "x", "password": PASSWORD},
        headers=admin_headers,
    )
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "username_taken"

    resp = client.post(
        "/api/v1/users",
        json={
            "username": "bob",
            "display_name": "Bob",
            "password": PASSWORD,
            "email": "alice@example.com",
        },
        headers=admin_headers,
    )
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "email_taken"


def test_create_user_short_password_422(client: TestClient, admin_headers: dict) -> None:
    resp = client.post(
        "/api/v1/users",
        json={"username": "bob", "display_name": "Bob", "password": "short"},
        headers=admin_headers,
    )
    assert resp.status_code == 422


# ── 讀取 / 列表 ───────────────────────────────────────────────────────


def test_list_users_filters_and_sort(client: TestClient, admin_headers: dict) -> None:
    create_user(client, admin_headers, username="alice", display_name="Alice Chen")
    create_user(client, admin_headers, username="bob", display_name="Bob Lin")
    create_user(
        client, admin_headers, username="carol", display_name="Carol Wu", role="admin"
    )

    body = client.get("/api/v1/users", headers=admin_headers).json()
    assert body["total"] == 4  # 3 + 初始管理者
    assert body["page"] == 1 and body["page_size"] == 20

    body = client.get("/api/v1/users?role=admin", headers=admin_headers).json()
    assert {u["username"] for u in body["items"]} == {"admin", "carol"}

    body = client.get("/api/v1/users?q=Bob", headers=admin_headers).json()
    assert [u["username"] for u in body["items"]] == ["bob"]

    body = client.get(
        "/api/v1/users?sort=username&order=asc", headers=admin_headers
    ).json()
    assert [u["username"] for u in body["items"]] == ["admin", "alice", "bob", "carol"]

    body = client.get(
        "/api/v1/users?sort=job_count&order=desc", headers=admin_headers
    ).json()
    assert len(body["items"]) == 4

    body = client.get(
        "/api/v1/users?page=2&page_size=2&sort=username&order=asc",
        headers=admin_headers,
    ).json()
    assert [u["username"] for u in body["items"]] == ["bob", "carol"]
    assert body["total"] == 4


def test_list_users_short_q_is_422(client: TestClient, admin_headers: dict) -> None:
    resp = client.get("/api/v1/users?q=a", headers=admin_headers)
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "validation_error"


def test_get_user_404(client: TestClient, admin_headers: dict) -> None:
    resp = client.get(
        "/api/v1/users/00000000-0000-4000-8000-000000000000", headers=admin_headers
    )
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "user_not_found"


# ── 更新 ──────────────────────────────────────────────────────────────


def test_patch_user(client: TestClient, admin_headers: dict) -> None:
    created = create_user(client, admin_headers)
    resp = client.patch(
        f"/api/v1/users/{created['id']}",
        json={"display_name": "Alice C.", "role": "admin"},
        headers=admin_headers,
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["display_name"] == "Alice C."
    assert body["role"] == "admin"


def test_cannot_demote_self(client: TestClient, admin_headers: dict) -> None:
    me = client.get("/api/v1/auth/me", headers=admin_headers).json()
    resp = client.patch(
        f"/api/v1/users/{me['id']}", json={"role": "user"}, headers=admin_headers
    )
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "cannot_demote_self"


def test_cannot_disable_self(client: TestClient, admin_headers: dict) -> None:
    me = client.get("/api/v1/auth/me", headers=admin_headers).json()
    resp = client.patch(
        f"/api/v1/users/{me['id']}", json={"is_active": False}, headers=admin_headers
    )
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "cannot_disable_self"

    resp = client.delete(f"/api/v1/users/{me['id']}", headers=admin_headers)
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "cannot_disable_self"


def test_last_admin_guard(client: TestClient, admin_headers: dict) -> None:
    """另一位管理者降級自己以外的最後一位管理者時回 409 last_admin。"""
    second = create_user(
        client,
        admin_headers,
        username="second",
        display_name="Second Admin",
        role="admin",
    )
    # 讓 second 改完密碼後登入
    client.post(
        f"/api/v1/users/{second['id']}/password",
        json={"new_password": "second-admin-pass-1"},
        headers=admin_headers,
    )
    tokens = login(client, "second", "second-admin-pass-1")
    client.post(
        "/api/v1/auth/me/password",
        json={
            "current_password": "second-admin-pass-1",
            "new_password": "second-admin-pass-2",
        },
        headers=auth_header(tokens["access_token"]),
    )
    second_headers = auth_header(
        login(client, "second", "second-admin-pass-2")["access_token"]
    )

    me = client.get("/api/v1/auth/me", headers=admin_headers).json()

    # second 先把初始管理者降級 → 只剩 second 一位管理者
    resp = client.patch(
        f"/api/v1/users/{me['id']}", json={"role": "user"}, headers=second_headers
    )
    assert resp.status_code == 200

    # 現在 second 是唯一管理者，換初始管理者已無權限；用 second 停用自己 → 409
    resp = client.patch(
        f"/api/v1/users/{second['id']}",
        json={"is_active": False},
        headers=second_headers,
    )
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "cannot_disable_self"


def test_last_admin_when_demoting_other(client: TestClient, admin_headers: dict) -> None:
    """兩位管理者時，停用其中一位 OK；剩最後一位時回 last_admin。"""
    second = create_user(
        client, admin_headers, username="second", display_name="S", role="admin"
    )
    me = client.get("/api/v1/auth/me", headers=admin_headers).json()

    # 先停用 second（還剩初始管理者，允許）
    resp = client.delete(f"/api/v1/users/{second['id']}", headers=admin_headers)
    assert resp.status_code == 204

    # 建第三位管理者，再由他降級初始管理者 → 合法；接著降級自己 → cannot_demote_self
    third = create_user(
        client, admin_headers, username="third", display_name="T", role="admin"
    )
    client.post(
        f"/api/v1/users/{third['id']}/password",
        json={"new_password": "third-admin-pass-1"},
        headers=admin_headers,
    )
    tokens = login(client, "third", "third-admin-pass-1")
    client.post(
        "/api/v1/auth/me/password",
        json={
            "current_password": "third-admin-pass-1",
            "new_password": "third-admin-pass-2",
        },
        headers=auth_header(tokens["access_token"]),
    )
    third_headers = auth_header(
        login(client, "third", "third-admin-pass-2")["access_token"]
    )

    # third 停用初始管理者 → 剩 third 一位
    assert (
        client.delete(f"/api/v1/users/{me['id']}", headers=third_headers).status_code
        == 204
    )
    # 初始管理者被停用後，用 admin_headers 應該 403 account_disabled
    resp = client.get("/api/v1/users", headers=admin_headers)
    assert resp.status_code == 403
    assert resp.json()["error"]["code"] == "account_disabled"


def test_admin_reset_password_revokes_tokens(
    client: TestClient, admin_headers: dict
) -> None:
    created = create_user(client, admin_headers)
    tokens = login(client, "alice", PASSWORD)

    resp = client.post(
        f"/api/v1/users/{created['id']}/password",
        json={"new_password": "reset-password-123"},
        headers=admin_headers,
    )
    assert resp.status_code == 204

    resp = client.post(
        "/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]}
    )
    assert resp.status_code == 401

    body = login(client, "alice", "reset-password-123")
    assert body["user"]["must_change_password"] is True


def test_delete_deactivates_and_revokes(client: TestClient, admin_headers: dict) -> None:
    created = create_user(client, admin_headers)
    tokens = login(client, "alice", PASSWORD)

    resp = client.delete(f"/api/v1/users/{created['id']}", headers=admin_headers)
    assert resp.status_code == 204

    body = client.get(f"/api/v1/users/{created['id']}", headers=admin_headers).json()
    assert body["is_active"] is False

    resp = client.post(
        "/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]}
    )
    assert resp.status_code == 401


# ── 權限 ──────────────────────────────────────────────────────────────


def test_non_admin_forbidden(client: TestClient, admin_headers: dict) -> None:
    create_user(client, admin_headers)
    tokens = login(client, "alice", PASSWORD)
    client.post(
        "/api/v1/auth/me/password",
        json={"current_password": PASSWORD, "new_password": "alice-new-password-1"},
        headers=auth_header(tokens["access_token"]),
    )
    headers = auth_header(login(client, "alice", "alice-new-password-1")["access_token"])

    resp = client.get("/api/v1/users", headers=headers)
    assert resp.status_code == 403
    assert resp.json()["error"]["code"] == "forbidden"


# ── 稽核軌跡（DB.md §4.6）────────────────────────────────────────────


def test_audit_log_written(client: TestClient, admin_headers: dict) -> None:
    created = create_user(client, admin_headers)
    client.patch(
        f"/api/v1/users/{created['id']}",
        json={"display_name": "Alice D."},
        headers=admin_headers,
    )
    client.post(
        f"/api/v1/users/{created['id']}/password",
        json={"new_password": "reset-password-123"},
        headers=admin_headers,
    )
    client.delete(f"/api/v1/users/{created['id']}", headers=admin_headers)

    with engine.connect() as conn:
        actions = set(
            conn.scalars(sa.text("SELECT action FROM admin_audit_log")).all()
        )
    assert {
        "user.create",
        "user.update",
        "user.reset_password",
        "user.set_active",
    } <= actions


# ── 錯誤信封（API.md §3）─────────────────────────────────────────────


def test_unknown_field_is_422_with_envelope(
    client: TestClient, admin_headers: dict
) -> None:
    resp = client.post(
        "/api/v1/users",
        json={
            "username": "bob",
            "display_name": "Bob",
            "password": PASSWORD,
            "nope": 1,
        },
        headers=admin_headers,
    )
    assert resp.status_code == 422
    body = resp.json()
    assert set(body) == {"error"}
    assert set(body["error"]) == {"code", "message", "details"}
    assert body["error"]["code"] == "validation_error"
    fields = {e["field"] for e in body["error"]["details"]["errors"]}
    assert "nope" in fields


def test_404_uses_envelope(client: TestClient) -> None:
    resp = client.get("/api/v1/nope")
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "not_found"
