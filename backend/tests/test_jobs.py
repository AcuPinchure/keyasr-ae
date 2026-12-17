"""Job 列表、明細、輪詢、改標題、重試、取消、軟刪除（API.md §6）。"""

from __future__ import annotations

import uuid

import sqlalchemy as sa
from fastapi.testclient import TestClient

from conftest import clear_key_for, make_wav
from jobs_utils import (
    API,
    create_job,
    fail_job,
    set_job_sql,
    succeeded_job,
    upload_queued_job,
)
from keyasr.db.session import engine


# ── GET /jobs ─────────────────────────────────────────────────────────


def test_list_jobs_shows_only_own(
    client: TestClient, alice_headers: dict, bob_headers: dict
) -> None:
    create_job(client, alice_headers, data=make_wav(), title="Alice 的會議")
    create_job(client, bob_headers, data=make_wav(), title="Bob 的訪談")

    body = client.get(f"{API}/jobs", headers=bob_headers).json()
    assert body["total"] == 1
    assert [item["title"] for item in body["items"]] == ["Bob 的訪談"]


def test_list_filters_and_sort_and_pagination(
    client: TestClient, alice_headers: dict, bob_headers: dict
) -> None:
    a = create_job(client, alice_headers, data=make_wav(), title="季度會議紀錄")["job"]
    create_job(client, alice_headers, data=make_wav(), title="產品訪談")
    create_job(client, alice_headers, data=make_wav(), title="季度檢討")
    create_job(client, bob_headers, data=make_wav(), title="季度他人")  # 不該出現
    set_job_sql(a["id"], "status = 'queued', queued_at = now()")

    # status 可重複出現以表示聯集
    body = client.get(
        f"{API}/jobs?status=queued&status=processing", headers=alice_headers
    ).json()
    assert [item["id"] for item in body["items"]] == [a["id"]]

    # q 子字串比對
    body = client.get(f"{API}/jobs?q=季度", headers=alice_headers).json()
    assert body["total"] == 2

    # q 少於 2 字元回 422，不靜默忽略
    resp = client.get(f"{API}/jobs?q=季", headers=alice_headers)
    assert resp.status_code == 422
    assert resp.json()["error"]["details"]["field"] == "q"

    # 排序白名單以外的值由 FastAPI 的 Literal 擋掉
    assert client.get(f"{API}/jobs?sort=owner_id", headers=alice_headers).status_code == 422

    body = client.get(
        f"{API}/jobs?sort=title&order=asc", headers=alice_headers
    ).json()
    assert [item["title"] for item in body["items"]] == ["季度會議紀錄", "季度檢討", "產品訪談"]

    body = client.get(f"{API}/jobs?page=2&page_size=2", headers=alice_headers).json()
    assert body["page"] == 2
    assert body["page_size"] == 2
    assert len(body["items"]) == 1
    assert body["total"] == 3

    assert client.get(f"{API}/jobs?page_size=101", headers=alice_headers).status_code == 422


# ── GET /jobs/status ──────────────────────────────────────────────────


def test_jobs_status_route_is_declared_before_job_id(
    client: TestClient, alice_headers: dict
) -> None:
    """`/jobs/status` 若被 `/jobs/{id}` 吃掉，會變成 UUID 解析失敗的 422。"""
    resp = client.get(f"{API}/jobs/status?ids=", headers=alice_headers)
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"items": []}

    resp = client.get(f"{API}/jobs/status", headers=alice_headers)
    assert resp.status_code == 200
    assert resp.json() == {"items": []}


def test_jobs_status_batch_skips_unknown_and_deleted(
    client: TestClient, alice_headers: dict
) -> None:
    alive = create_job(client, alice_headers, data=make_wav())["job"]
    gone = create_job(client, alice_headers, data=make_wav())["job"]
    client.delete(f"{API}/jobs/{gone['id']}", headers=alice_headers)

    ids = ",".join([alive["id"], gone["id"], str(uuid.uuid4()), "not-a-uuid"])
    body = client.get(f"{API}/jobs/status?ids={ids}", headers=alice_headers).json()
    assert len(body["items"]) == 1
    item = body["items"][0]
    assert item == {
        "id": alive["id"],
        "status": "awaiting_upload",
        "progress_pct": 0,
        "progress_stage": None,
        "updated_at": item["updated_at"],
    }


def test_jobs_status_limits_to_100_ids(
    client: TestClient, alice_headers: dict
) -> None:
    ids = ",".join(str(uuid.uuid4()) for _ in range(101))
    resp = client.get(f"{API}/jobs/status?ids={ids}", headers=alice_headers)
    assert resp.status_code == 422
    assert resp.json()["error"]["details"]["max"] == 100


# ── GET / PATCH /jobs/{id} ────────────────────────────────────────────


def test_get_job_404_for_unknown(client: TestClient, alice_headers: dict) -> None:
    resp = client.get(f"{API}/jobs/{uuid.uuid4()}", headers=alice_headers)
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "job_not_found"


def test_patch_title(
    client: TestClient, alice_headers: dict, bob_headers: dict, admin_headers: dict
) -> None:
    job = create_job(client, alice_headers, data=make_wav())["job"]

    resp = client.patch(
        f"{API}/jobs/{job['id']}", json={"title": "九月部門會議（定稿）"},
        headers=alice_headers,
    )
    assert resp.status_code == 200
    assert resp.json()["title"] == "九月部門會議（定稿）"

    # 其他人與管理者都看不到這筆 job
    for headers in (bob_headers, admin_headers):
        resp = client.patch(
            f"{API}/jobs/{job['id']}", json={"title": "Bob"}, headers=headers
        )
        assert resp.status_code == 404

    # 目前只開放 title
    resp = client.patch(
        f"{API}/jobs/{job['id']}", json={"status": "queued"}, headers=alice_headers
    )
    assert resp.status_code == 422


# ── POST /jobs/{id}/cancel ────────────────────────────────────────────


def test_cancel_queued_job(client: TestClient, alice_headers: dict) -> None:
    job = upload_queued_job(client, alice_headers)
    resp = client.post(f"{API}/jobs/{job['id']}/cancel", headers=alice_headers)
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "canceled"
    assert body["finished_at"] is not None
    assert body["media_available"] is False


def test_cancel_processing_job_returns_202(
    client: TestClient, alice_headers: dict
) -> None:
    job = upload_queued_job(client, alice_headers)
    set_job_sql(job["id"], "status = 'processing', started_at = now()")

    resp = client.post(f"{API}/jobs/{job['id']}/cancel", headers=alice_headers)
    assert resp.status_code == 202
    assert resp.json()["status"] == "canceled"


def test_cancel_terminal_job_conflicts(
    client: TestClient, alice_headers: dict
) -> None:
    job = succeeded_job(client, alice_headers)
    resp = client.post(f"{API}/jobs/{job['id']}/cancel", headers=alice_headers)
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "already_finished"


# ── POST /jobs/{id}/retry ─────────────────────────────────────────────


def test_retry_not_retryable_when_not_failed(
    client: TestClient, alice_headers: dict
) -> None:
    job = upload_queued_job(client, alice_headers)
    resp = client.post(f"{API}/jobs/{job['id']}/retry", headers=alice_headers)
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "not_retryable"


def test_retry_media_unavailable(client: TestClient, alice_headers: dict) -> None:
    job = upload_queued_job(client, alice_headers)
    fail_job(job["id"], keep_media=False)

    body = client.get(f"{API}/jobs/{job['id']}", headers=alice_headers).json()
    assert body["can_retry"] is False

    resp = client.post(f"{API}/jobs/{job['id']}/retry", headers=alice_headers)
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "media_unavailable"


def test_retry_without_key_is_409(client: TestClient, alice_headers: dict) -> None:
    job = upload_queued_job(client, alice_headers)
    fail_job(job["id"])
    clear_key_for("alice")

    resp = client.post(f"{API}/jobs/{job['id']}/retry", headers=alice_headers)
    assert (resp.status_code, resp.json()["error"]["code"]) == (409, "openrouter_key_missing")


def test_retry_requeues_and_clears_error(
    client: TestClient, alice_headers: dict
) -> None:
    job = upload_queued_job(client, alice_headers)
    fail_job(job["id"])

    body = client.get(f"{API}/jobs/{job['id']}", headers=alice_headers).json()
    assert body["can_retry"] is True
    assert body["error"] == {
        "code": "upstream_error",
        "message": "轉檔服務回應錯誤或逾時，可以重試。",
    }

    resp = client.post(f"{API}/jobs/{job['id']}/retry", headers=alice_headers)
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "queued"
    assert body["error"] is None
    assert body["finished_at"] is None
    assert body["progress_pct"] == 0


# ── DELETE /jobs/{id} ─────────────────────────────────────────────────


def test_soft_delete_hides_job(
    client: TestClient, alice: dict, alice_headers: dict, bob_headers: dict
) -> None:
    job = succeeded_job(client, alice_headers)

    # 非擁有者一律 404
    resp = client.delete(f"{API}/jobs/{job['id']}", headers=bob_headers)
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "job_not_found"

    assert client.delete(f"{API}/jobs/{job['id']}", headers=alice_headers).status_code == 204

    assert client.get(f"{API}/jobs/{job['id']}", headers=alice_headers).status_code == 404
    assert client.get(f"{API}/jobs", headers=alice_headers).json()["total"] == 0


def test_delete_job_is_audited(
    client: TestClient, admin_headers: dict, alice_headers: dict
) -> None:
    job = create_job(client, alice_headers, data=make_wav())["job"]
    client.delete(f"{API}/jobs/{job['id']}", headers=alice_headers)
    with engine.begin() as conn:
        action = conn.scalar(
            sa.text(
                "SELECT action FROM admin_audit_log WHERE target_id = :id"
            ),
            {"id": job["id"]},
        )
    assert action == "job.delete"


def test_admin_cannot_delete_others_job(
    client: TestClient, admin_headers: dict, alice_headers: dict
) -> None:
    job = create_job(client, alice_headers, data=make_wav())["job"]
    assert client.delete(f"{API}/jobs/{job['id']}", headers=admin_headers).status_code == 404
    assert client.get(f"{API}/jobs/{job['id']}", headers=alice_headers).status_code == 200


# ── 需要登入 ──────────────────────────────────────────────────────────


def test_jobs_require_authentication(client: TestClient) -> None:
    assert client.get(f"{API}/jobs").status_code == 401
    assert client.get(f"{API}/jobs/status?ids=").status_code == 401
