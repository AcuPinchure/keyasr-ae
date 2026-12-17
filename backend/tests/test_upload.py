"""三步上傳（API.md §5）。"""

from __future__ import annotations

import hashlib

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from conftest import clear_key_for, make_wav
from jobs_utils import (
    API,
    chunks_of,
    complete,
    create_job,
    create_job_request,
    put_all_chunks,
    put_chunk,
    upload_queued_job,
)
from keyasr.db.session import engine
from keyasr.services import media
from keyasr.settings import settings

SMALL_CHUNK = 16 * 1024


@pytest.fixture()
def small_chunks(monkeypatch: pytest.MonkeyPatch) -> int:
    """把分塊縮到 16 KB，讓 3 秒的 WAV 也能測到多塊 / 亂序 / 重送。"""
    monkeypatch.setattr(settings, "UPLOAD_CHUNK_SIZE", SMALL_CHUNK)
    return SMALL_CHUNK


def storage_path_of(job_id: str) -> str | None:
    with engine.begin() as conn:
        return conn.scalar(
            sa.text("SELECT storage_path FROM transcription_jobs WHERE id = :id"),
            {"id": job_id},
        )


# ── POST /jobs ────────────────────────────────────────────────────────


def test_create_job_stores_clean_style(client: TestClient, alice_headers: dict) -> None:
    job = create_job(client, alice_headers, data=make_wav(), transcribe_style="clean")["job"]
    assert job["transcribe_style"] == "clean"


def test_create_job_rejects_unknown_style(client: TestClient, alice_headers: dict) -> None:
    resp = create_job_request(client, alice_headers, data=make_wav(), transcribe_style="tidy")
    assert resp.status_code == 422


def test_create_job_returns_job_and_upload_block(
    client: TestClient, alice_headers: dict
) -> None:
    data = make_wav()
    body = create_job(client, alice_headers, data=data, language_hint="zh-TW")

    job = body["job"]
    assert job["status"] == "awaiting_upload"
    assert job["title"] == "2026-09-17 部門會議"  # 預設取檔名去副檔名
    assert job["owner"]["username"] == "alice"
    assert job["size_bytes"] == len(data)
    assert job["media_available"] is True
    assert job["can_retry"] is False
    assert job["error"] is None
    assert job["actual_cost_usd"] is None
    assert job["estimated_cost_usd"] == "0.006000"  # 3 秒 → 1 分鐘 × 0.006
    assert job["model"] == settings.TRANSCRIBE_MODEL
    assert job["transcribe_style"] == "verbatim"  # 預設照實逐字

    upload = body["upload"]
    assert upload["chunk_size"] == settings.UPLOAD_CHUNK_SIZE
    assert upload["chunk_count"] == 1
    assert upload["received_chunks"] == []
    assert upload["expires_at"].endswith("Z")
    # job 物件裡也帶同一個區塊（API.md §6.2）
    assert job["upload"] == upload

    # storage_path 是 YYYY/MM/DD/<job_id>.wav
    assert storage_path_of(job["id"]).endswith(f"{job['id']}.wav")


def test_create_job_custom_title(client: TestClient, alice_headers: dict) -> None:
    body = create_job(
        client, alice_headers, data=make_wav(), title="九月部門會議"
    )
    assert body["job"]["title"] == "九月部門會議"


def test_create_job_rejects_unknown_field(
    client: TestClient, alice_headers: dict
) -> None:
    resp = create_job_request(
        client, alice_headers, data=make_wav(), unexpected="nope"
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "validation_error"


def test_create_job_unsupported_media_type(
    client: TestClient, alice_headers: dict
) -> None:
    resp = create_job_request(
        client, alice_headers, data=b"x" * 10, mime_type="application/pdf"
    )
    assert resp.status_code == 415
    assert resp.json()["error"]["code"] == "unsupported_media_type"


def test_create_job_file_too_large(client: TestClient, alice_headers: dict) -> None:
    resp = create_job_request(
        client, alice_headers, size_bytes=settings.MAX_UPLOAD_BYTES + 1
    )
    assert resp.status_code == 413
    assert resp.json()["error"]["code"] == "file_too_large"


def test_create_job_storage_unavailable(
    client: TestClient, alice_headers: dict, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(media, "has_disk_space", lambda size: False)
    resp = create_job_request(client, alice_headers, data=make_wav())
    assert resp.status_code == 503
    assert resp.json()["error"]["code"] == "storage_unavailable"


def test_no_budget_blocks_a_big_upload(
    client: TestClient, alice_headers: dict, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(media, "has_disk_space", lambda size: True)
    resp = create_job_request(client, alice_headers, size_bytes=settings.MAX_UPLOAD_BYTES)
    assert resp.status_code == 201
    assert resp.json()["job"]["estimated_cost_usd"] is not None


# ── PUT /jobs/{id}/chunks/{index} ─────────────────────────────────────


def test_chunks_out_of_order_and_idempotent(
    client: TestClient, alice_headers: dict, small_chunks: int
) -> None:
    data = make_wav()
    created = create_job(client, alice_headers, data=data)
    job_id = created["job"]["id"]
    parts = chunks_of(data, small_chunks)
    assert len(parts) == 3

    # 亂序
    resp = put_chunk(client, alice_headers, job_id, 2, parts[2])
    assert resp.json() == {
        "received_chunks": 1,
        "chunk_count": 3,
        "received_bytes": len(parts[2]),
        "size_bytes": len(data),
    }
    put_chunk(client, alice_headers, job_id, 0, parts[0])

    # 重送同一塊不會重複累加
    resp = put_chunk(client, alice_headers, job_id, 0, parts[0])
    assert resp.json()["received_chunks"] == 2
    assert resp.json()["received_bytes"] == len(parts[0]) + len(parts[2])

    resp = put_chunk(client, alice_headers, job_id, 1, parts[1])
    assert resp.json()["received_chunks"] == 3
    assert resp.json()["received_bytes"] == len(data)

    body = client.get(f"{API}/jobs/{job_id}", headers=alice_headers).json()
    assert body["upload"]["received_chunks"] == [0, 1, 2]

    # 亂序寫入的檔案內容必須與原始檔一致
    assert complete(client, alice_headers, job_id).status_code == 200


def test_chunks_uploaded_concurrently_are_all_recorded(
    client: TestClient, alice_headers: dict, small_chunks: int
) -> None:
    """併發上傳不能互相蓋掉 `upload_received_chunks`（store_chunk 有行鎖）。"""
    from concurrent.futures import ThreadPoolExecutor

    data = make_wav()
    created = create_job(client, alice_headers, data=data)
    job_id = created["job"]["id"]
    parts = chunks_of(data, small_chunks)

    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(
            pool.map(
                lambda i: put_chunk(client, alice_headers, job_id, i, parts[i]),
                range(len(parts)),
            )
        )
    assert [r.status_code for r in results] == [200, 200, 200]

    body = client.get(f"{API}/jobs/{job_id}", headers=alice_headers).json()
    assert body["upload"]["received_chunks"] == [0, 1, 2]
    assert complete(client, alice_headers, job_id).status_code == 200


def test_chunk_invalid_index(
    client: TestClient, alice_headers: dict, small_chunks: int
) -> None:
    data = make_wav()
    created = create_job(client, alice_headers, data=data)
    resp = put_chunk(client, alice_headers, created["job"]["id"], 9, b"x" * 10)
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "invalid_chunk_index"


def test_chunk_invalid_size(
    client: TestClient, alice_headers: dict, small_chunks: int
) -> None:
    data = make_wav()
    created = create_job(client, alice_headers, data=data)
    resp = put_chunk(client, alice_headers, created["job"]["id"], 0, b"x" * 10)
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "invalid_chunk_size"
    assert resp.json()["error"]["details"]["expected"] == small_chunks


def test_chunk_hidden_from_other_user(
    client: TestClient, alice_headers: dict, bob_headers: dict
) -> None:
    data = make_wav()
    created = create_job(client, alice_headers, data=data)
    resp = put_chunk(client, bob_headers, created["job"]["id"], 0, data)
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "job_not_found"


def test_chunk_after_complete_is_closed(
    client: TestClient, alice_headers: dict
) -> None:
    data = make_wav()
    job = upload_queued_job(client, alice_headers, data=data)
    resp = put_chunk(client, alice_headers, job["id"], 0, data)
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "upload_closed"


def test_chunk_upload_expired(client: TestClient, alice_headers: dict) -> None:
    data = make_wav()
    created = create_job(client, alice_headers, data=data)
    job_id = created["job"]["id"]
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                "UPDATE transcription_jobs SET upload_expires_at = now() - interval '1 hour'"
                " WHERE id = :id"
            ),
            {"id": job_id},
        )
    resp = put_chunk(client, alice_headers, job_id, 0, data)
    assert resp.status_code == 410
    assert resp.json()["error"]["code"] == "upload_expired"


# ── POST /jobs/{id}/complete ──────────────────────────────────────────


def test_create_job_without_key_is_409(client: TestClient, carol_headers: dict) -> None:
    resp = create_job_request(client, carol_headers, data=make_wav())
    assert (resp.status_code, resp.json()["error"]["code"]) == (409, "openrouter_key_missing")


def test_complete_without_key_is_409_and_stays_awaiting_upload(
    client: TestClient, alice_headers: dict
) -> None:
    data = make_wav()
    job_id = create_job(client, alice_headers, data=data)["job"]["id"]
    put_all_chunks(client, alice_headers, job_id, data, settings.UPLOAD_CHUNK_SIZE)
    clear_key_for("alice")

    resp = complete(client, alice_headers, job_id)
    assert (resp.status_code, resp.json()["error"]["code"]) == (409, "openrouter_key_missing")
    status = client.get(f"{API}/jobs/{job_id}", headers=alice_headers).json()["status"]
    assert status == "awaiting_upload"


def test_complete_requires_all_chunks(
    client: TestClient, alice_headers: dict, small_chunks: int
) -> None:
    data = make_wav()
    created = create_job(client, alice_headers, data=data)
    job_id = created["job"]["id"]
    put_chunk(client, alice_headers, job_id, 0, chunks_of(data, small_chunks)[0])

    resp = complete(client, alice_headers, job_id)
    assert resp.status_code == 400
    error = resp.json()["error"]
    assert error["code"] == "incomplete_upload"
    assert error["details"]["missing_chunks"] == [1, 2]


def test_complete_success_probes_duration_and_queues(
    client: TestClient, alice_headers: dict
) -> None:
    data = make_wav()
    job = upload_queued_job(client, alice_headers, data=data, with_checksum=True)

    assert job["status"] == "queued"
    assert job["queued_at"] is not None
    assert 2900 <= job["duration_ms"] <= 3100
    assert job["estimated_cost_usd"] == "0.006000"  # ceil(3s) = 1 分鐘 × 0.006
    assert job["upload"] is None  # 不再是 awaiting_upload
    assert job["media_available"] is True


def test_complete_checksum_mismatch(client: TestClient, alice_headers: dict) -> None:
    data = make_wav()
    created = create_job(client, alice_headers, data=data)
    job_id = created["job"]["id"]
    put_all_chunks(
        client, alice_headers, job_id, data, created["upload"]["chunk_size"]
    )

    wrong = hashlib.sha256(b"something else").hexdigest()
    resp = complete(client, alice_headers, job_id, wrong)
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "checksum_mismatch"

    # 暫存檔已刪、分塊紀錄歸零，可以重傳
    body = client.get(f"{API}/jobs/{job_id}", headers=alice_headers).json()
    assert body["status"] == "awaiting_upload"
    assert body["upload"]["received_chunks"] == []
    assert not (settings.media_root / storage_path_of(job_id)).exists()


def test_complete_unreadable_media_fails_job(
    client: TestClient, alice_headers: dict
) -> None:
    """ffprobe 解不開的檔案永遠不可能成功：直接判 failed 並清掉媒體。"""
    garbage = b"\x00\x01\x02not-a-media-file" * 64
    created = create_job(client, alice_headers, data=garbage, filename="broken.wav")
    job_id = created["job"]["id"]
    put_all_chunks(
        client, alice_headers, job_id, garbage, created["upload"]["chunk_size"]
    )

    resp = complete(client, alice_headers, job_id)
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "unreadable_media"

    body = client.get(f"{API}/jobs/{job_id}", headers=alice_headers).json()
    assert body["status"] == "failed"
    assert body["error"]["code"] == "unreadable_media"
    assert body["media_available"] is False
    assert body["can_retry"] is False  # 媒體已清，不可重試


def test_complete_twice_is_closed(client: TestClient, alice_headers: dict) -> None:
    job = upload_queued_job(client, alice_headers)
    resp = complete(client, alice_headers, job["id"])
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "upload_closed"


# ── DELETE /jobs/{id}/upload ──────────────────────────────────────────


def test_abort_upload(client: TestClient, alice_headers: dict) -> None:
    data = make_wav()
    created = create_job(client, alice_headers, data=data)
    job_id = created["job"]["id"]
    put_all_chunks(
        client, alice_headers, job_id, data, created["upload"]["chunk_size"]
    )
    path = settings.media_root / storage_path_of(job_id)
    assert path.exists()

    resp = client.delete(f"{API}/jobs/{job_id}/upload", headers=alice_headers)
    assert resp.status_code == 204
    assert not path.exists()

    body = client.get(f"{API}/jobs/{job_id}", headers=alice_headers).json()
    assert body["status"] == "canceled"
    assert body["media_available"] is False

    # 已經結束的上傳再中止一次回 409
    resp = client.delete(f"{API}/jobs/{job_id}/upload", headers=alice_headers)
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "upload_closed"
