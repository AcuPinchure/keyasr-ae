"""上傳三步流程的測試輔助（API.md §5）。"""

from __future__ import annotations

import hashlib
import uuid
from typing import Any

from fastapi.testclient import TestClient

from conftest import make_wav

API = "/api/v1"

OCTET = {"Content-Type": "application/octet-stream"}


def create_job_request(
    client: TestClient,
    headers: dict[str, str],
    *,
    data: bytes | None = None,
    filename: str = "2026-09-17 部門會議.wav",
    mime_type: str = "audio/wav",
    size_bytes: int | None = None,
    **extra: Any,
):
    payload: dict[str, Any] = {
        "original_filename": filename,
        "mime_type": mime_type,
        "size_bytes": size_bytes if size_bytes is not None else len(data or b""),
    }
    payload.update(extra)
    payload.setdefault("dictionary_group_ids", [])
    return client.post(f"{API}/jobs", json=payload, headers=headers)


def create_job(
    client: TestClient, headers: dict[str, str], *, data: bytes, **extra: Any
) -> dict:
    resp = create_job_request(client, headers, data=data, **extra)
    assert resp.status_code == 201, resp.text
    return resp.json()


def chunks_of(data: bytes, chunk_size: int) -> list[bytes]:
    return [data[i : i + chunk_size] for i in range(0, len(data), chunk_size)]


def put_chunk(
    client: TestClient,
    headers: dict[str, str],
    job_id: str,
    index: int,
    payload: bytes,
):
    return client.put(
        f"{API}/jobs/{job_id}/chunks/{index}",
        content=payload,
        headers={**headers, **OCTET},
    )


def put_all_chunks(
    client: TestClient,
    headers: dict[str, str],
    job_id: str,
    data: bytes,
    chunk_size: int,
    *,
    order: list[int] | None = None,
) -> None:
    parts = chunks_of(data, chunk_size)
    indexes = order if order is not None else list(range(len(parts)))
    for index in indexes:
        resp = put_chunk(client, headers, job_id, index, parts[index])
        assert resp.status_code == 200, resp.text


def complete(
    client: TestClient,
    headers: dict[str, str],
    job_id: str,
    checksum: str | None = None,
):
    body = {"checksum_sha256": checksum} if checksum else {}
    return client.post(f"{API}/jobs/{job_id}/complete", json=body, headers=headers)


def upload_queued_job(
    client: TestClient,
    headers: dict[str, str],
    *,
    data: bytes | None = None,
    with_checksum: bool = False,
    **extra: Any,
) -> dict:
    """走完三步，回傳已經是 `queued` 的 job 物件。"""
    payload = data if data is not None else make_wav()
    created = create_job(client, headers, data=payload, **extra)
    job_id = created["job"]["id"]
    put_all_chunks(
        client, headers, job_id, payload, created["upload"]["chunk_size"]
    )
    checksum = hashlib.sha256(payload).hexdigest() if with_checksum else None
    resp = complete(client, headers, job_id, checksum)
    assert resp.status_code == 200, resp.text
    return resp.json()


def succeeded_job(client: TestClient, headers: dict[str, str], **extra: Any) -> dict:
    """三步上傳 + 直接跑一次 worker（FAKE_PIPELINE_SECONDS=0）→ `succeeded`。"""
    from keyasr.worker import runner

    job = upload_queued_job(client, headers, **extra)
    assert runner.run_once() is True
    resp = client.get(f"{API}/jobs/{job['id']}", headers=headers)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "succeeded", body
    return body


def job_uuid(job: dict) -> uuid.UUID:
    return uuid.UUID(job["id"])


# ── 直接改資料庫（模擬 worker / 時間流逝）──────────────────────────────


def set_job_sql(job_id: str | uuid.UUID, assignments: str, **params: Any) -> None:
    """`assignments` 是 SQL 片段（例如 `"status = 'failed', finished_at = now()"`）。"""
    import sqlalchemy as sa

    from keyasr.db.session import engine

    with engine.begin() as conn:
        conn.execute(
            sa.text(
                f"UPDATE transcription_jobs SET {assignments} WHERE id = :job_id"
            ),
            {"job_id": str(job_id), **params},
        )


def read_job_sql(job_id: str | uuid.UUID, columns: str) -> Any:
    import sqlalchemy as sa

    from keyasr.db.session import engine

    with engine.begin() as conn:
        return conn.execute(
            sa.text(f"SELECT {columns} FROM transcription_jobs WHERE id = :job_id"),
            {"job_id": str(job_id)},
        ).first()


def fail_job(job_id: str | uuid.UUID, *, keep_media: bool = True) -> None:
    """把 job 擺成 `failed`，模擬 worker 寫入的結果。"""
    set_job_sql(
        job_id,
        "status = 'failed', error_code = 'upstream_error', "
        "error_message = :message, finished_at = now(), progress_stage = NULL",
        message="轉檔服務回應錯誤或逾時，可以重試。",
    )
    if not keep_media:
        set_job_sql(job_id, "storage_path = NULL, media_deleted_at = now()")
