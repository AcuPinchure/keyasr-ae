"""Worker 取件、成功 / 失敗 / 取消寫入、啟動復原與清理排程（DB.md §5.4、§6、§8.3）。"""

from __future__ import annotations

import os
import time
import uuid
from collections.abc import Callable
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from conftest import ALICE_KEY, clear_key_for, give_key, make_wav
from jobs_utils import API, create_job, fail_job, read_job_sql, set_job_sql, upload_queued_job
from keyasr.db.models import JobStatus
from keyasr.pipeline.base import (
    PipelineCanceled,
    PipelineError,
    PipelineResult,
    PipelineSegment,
    PipelineSpeaker,
)
from keyasr.services import media
from keyasr.settings import settings
from keyasr.worker import gc as gc_module
from keyasr.worker import runner


class StubPipeline:
    """可控的 pipeline：想丟什麼就丟什麼，或在 run 中途做一件事。"""

    def __init__(
        self,
        *,
        raises: Exception | None = None,
        result: PipelineResult | None = None,
        during: Callable[[], None] | None = None,
        check_cancel: bool = False,
    ) -> None:
        self.raises = raises
        self.result = result
        self.during = during
        self.check_cancel = check_cancel
        self.calls: list[tuple[int, str]] = []
        self.last_api_key: str | None = None
        self.ran = False

    def run(self, *, job_id, media_path, language_hint, api_key, on_progress, is_canceled, phrases=(), transcribe_style="verbatim"):
        self.ran = True
        self.last_api_key = api_key
        on_progress(10, "transcribing")
        self.calls.append((10, "transcribing"))
        if self.during is not None:
            self.during()
        if self.check_cancel and is_canceled():
            raise PipelineCanceled("canceled")
        if self.raises is not None:
            raise self.raises
        return self.result or PipelineResult(
            segments=[
                PipelineSegment(
                    seq=0,
                    start_ms=0,
                    end_ms=1000,
                    speaker_label="SPEAKER_00",
                    text="哈囉",
                    confidence=0.9,
                )
            ],
            speakers=[PipelineSpeaker(label="SPEAKER_00", seq=0)],
            detected_language="zh-TW",
            cost_usd=Decimal("0.100000"),
            generation_id="stub-1",
        )


def media_file(job_id: str) -> Path | None:
    row = read_job_sql(job_id, "storage_path")
    return media.resolve(row[0]) if row and row[0] else None


# ── 端到端成功 ────────────────────────────────────────────────────────


def test_worker_processes_queued_job_end_to_end(
    client: TestClient, alice_headers: dict
) -> None:
    """FAKE_PIPELINE_SECONDS=0：直接呼叫 run_once()，不起執行緒。"""
    job = upload_queued_job(client, alice_headers)
    path = media_file(job["id"])
    assert path is not None and path.exists()

    assert runner.run_once() is True
    assert runner.run_once() is False  # 佇列已空

    body = client.get(f"{API}/jobs/{job['id']}", headers=alice_headers).json()
    assert body["status"] == "succeeded"
    assert body["progress_pct"] == 100
    assert body["progress_stage"] is None
    assert body["segment_count"] == 12
    assert body["speaker_count"] == 3
    assert body["actual_cost_usd"] == "0.500000"
    assert body["detected_language"] == "zh-TW"
    assert body["finished_at"] is not None
    assert body["error"] is None

    row = read_job_sql(job["id"], "openrouter_generation_id, storage_path, attempt_count")
    assert row.openrouter_generation_id == f"fake-{job['id']}"
    assert row.storage_path is None  # 成功後立即刪媒體
    assert row.attempt_count == 1
    assert body["media_available"] is False
    assert not path.exists()

    transcript = client.get(
        f"{API}/jobs/{job['id']}/transcript", headers=alice_headers
    ).json()
    assert transcript["total_segments"] == 12
    assert len(transcript["speakers"]) == 3
    assert all(speaker["display_name"] is None for speaker in transcript["speakers"])


def test_worker_records_progress(client: TestClient, alice_headers: dict) -> None:
    job = upload_queued_job(client, alice_headers)
    with runner.session_scope() as db:
        job_id = runner.claim_next_job(db)
    assert job_id is not None

    runner._report_progress(job_id, 62, "diarizing")
    body = client.get(f"{API}/jobs/status?ids={job_id}", headers=alice_headers).json()
    assert body["items"][0]["progress_pct"] == 62
    assert body["items"][0]["progress_stage"] == "diarizing"

    row = read_job_sql(job_id, "worker_heartbeat_at, status::text AS status")
    assert row.worker_heartbeat_at is not None
    assert row.status == "processing"


# ── 失敗 ──────────────────────────────────────────────────────────────


def test_worker_marks_failed_and_keeps_media(
    client: TestClient, alice_headers: dict
) -> None:
    job = upload_queued_job(client, alice_headers)
    with runner.session_scope() as db:
        job_id = runner.claim_next_job(db)

    runner.process_job(job_id, StubPipeline(raises=PipelineError("upstream_error", "上游錯誤")))

    body = client.get(f"{API}/jobs/{job['id']}", headers=alice_headers).json()
    assert body["status"] == "failed"
    assert body["error"] == {"code": "upstream_error", "message": "上游錯誤"}
    assert body["media_available"] is True  # 保留供重試
    assert body["can_retry"] is True
    assert media_file(job["id"]).exists()


def test_worker_passes_owner_key(client: TestClient, alice_headers: dict) -> None:
    upload_queued_job(client, alice_headers)
    with runner.session_scope() as db:
        job_id = runner.claim_next_job(db)
    stub = StubPipeline()
    runner.process_job(job_id, stub)
    assert stub.last_api_key == ALICE_KEY


def test_worker_uses_key_current_at_run_time(client: TestClient, alice_headers: dict) -> None:
    upload_queued_job(client, alice_headers)
    give_key("alice", "sk-or-v1-alice-replaced-key-9")
    with runner.session_scope() as db:
        job_id = runner.claim_next_job(db)
    stub = StubPipeline()
    runner.process_job(job_id, stub)
    assert stub.last_api_key == "sk-or-v1-alice-replaced-key-9"


def test_key_removed_while_queued_fails_before_pipeline(
    client: TestClient, alice_headers: dict
) -> None:
    job = upload_queued_job(client, alice_headers)
    clear_key_for("alice")
    with runner.session_scope() as db:
        job_id = runner.claim_next_job(db)
    stub = StubPipeline()

    assert runner.process_job(job_id, stub) == "failed"

    assert stub.ran is False
    body = client.get(f"{API}/jobs/{job['id']}", headers=alice_headers).json()
    assert body["status"] == "failed"
    assert body["error"]["code"] == "openrouter_key_missing"
    assert body["can_retry"] is True


def test_failure_records_partial_cost(client: TestClient, alice_headers: dict) -> None:
    job = upload_queued_job(client, alice_headers)
    with runner.session_scope() as db:
        job_id = runner.claim_next_job(db)
    runner.process_job(
        job_id,
        StubPipeline(
            raises=PipelineError("insufficient_credits", "HTTP 402：no credits", cost_usd=Decimal("0.05"))
        ),
    )
    body = client.get(f"{API}/jobs/{job['id']}", headers=alice_headers).json()
    assert body["status"] == "failed"
    assert body["actual_cost_usd"] == "0.050000"
    assert body["can_retry"] is True


def test_worker_unexpected_exception_becomes_internal_error(
    client: TestClient, alice_headers: dict
) -> None:
    job = upload_queued_job(client, alice_headers)
    with runner.session_scope() as db:
        job_id = runner.claim_next_job(db)

    runner.process_job(job_id, StubPipeline(raises=RuntimeError("boom")))

    body = client.get(f"{API}/jobs/{job['id']}", headers=alice_headers).json()
    assert body["status"] == "failed"
    assert body["error"]["code"] == "internal_error"


def test_worker_fails_when_media_is_gone(
    client: TestClient, alice_headers: dict
) -> None:
    job = upload_queued_job(client, alice_headers)
    with runner.session_scope() as db:
        job_id = runner.claim_next_job(db)
    media_file(job["id"]).unlink()

    runner.process_job(job_id, StubPipeline())

    body = client.get(f"{API}/jobs/{job['id']}", headers=alice_headers).json()
    assert body["status"] == "failed"
    assert body["error"]["code"] == "internal_error"


# ── 取消 ──────────────────────────────────────────────────────────────


def test_cancel_during_processing_stops_worker(
    client: TestClient, alice_headers: dict
) -> None:
    """`is_canceled()` 重讀狀態：API 先把 job 轉 canceled，worker 下一個檢查點就停。"""
    job = upload_queued_job(client, alice_headers)
    with runner.session_scope() as db:
        job_id = runner.claim_next_job(db)

    def cancel_now() -> None:
        resp = client.post(f"{API}/jobs/{job['id']}/cancel", headers=alice_headers)
        assert resp.status_code == 202

    final = runner.process_job(
        job_id, StubPipeline(during=cancel_now, check_cancel=True)
    )
    assert final == JobStatus.canceled.value

    body = client.get(f"{API}/jobs/{job['id']}", headers=alice_headers).json()
    assert body["status"] == "canceled"
    assert body["media_available"] is False
    assert media_file(job["id"]) is None


def test_concurrent_cancel_beats_success_write(
    client: TestClient, alice_headers: dict
) -> None:
    """成功寫入有 `WHERE status = 'processing'` 把關，取消一定贏。"""
    job = upload_queued_job(client, alice_headers)
    with runner.session_scope() as db:
        job_id = runner.claim_next_job(db)

    def cancel_now() -> None:
        client.post(f"{API}/jobs/{job['id']}/cancel", headers=alice_headers)

    # pipeline 不檢查取消，直接回傳結果 —— 結果必須被丟棄
    final = runner.process_job(job_id, StubPipeline(during=cancel_now))
    assert final == JobStatus.canceled.value

    body = client.get(f"{API}/jobs/{job['id']}", headers=alice_headers).json()
    assert body["status"] == "canceled"
    assert body["segment_count"] is None
    assert body["actual_cost_usd"] is None
    transcript = client.get(
        f"{API}/jobs/{job['id']}/transcript", headers=alice_headers
    ).json()
    assert transcript["segments"] == []
    assert transcript["speakers"] == []


# ── 啟動復原 ──────────────────────────────────────────────────────────


def test_recover_lost_jobs_marks_worker_lost(
    client: TestClient, alice_headers: dict, db: Session
) -> None:
    job = upload_queued_job(client, alice_headers)
    stale = runner.stale_after_seconds() + 60
    set_job_sql(
        job["id"],
        "status = 'processing', started_at = now(), "
        f"worker_heartbeat_at = now() - make_interval(secs => {stale})",
    )
    fresh = upload_queued_job(client, alice_headers)
    set_job_sql(
        fresh["id"], "status = 'processing', worker_heartbeat_at = now()"
    )

    recovered = runner.recover_lost_jobs(db)
    db.commit()
    assert [str(i) for i in recovered] == [job["id"]]

    body = client.get(f"{API}/jobs/{job['id']}", headers=alice_headers).json()
    assert body["status"] == "failed"
    assert body["error"]["code"] == "worker_lost"
    assert body["can_retry"] is True  # 媒體還在

    still = client.get(f"{API}/jobs/{fresh['id']}", headers=alice_headers).json()
    assert still["status"] == "processing"


def test_claim_uses_queued_order(client: TestClient, alice_headers: dict) -> None:
    first = upload_queued_job(client, alice_headers, title="先排的")
    second = upload_queued_job(client, alice_headers, title="後排的")
    set_job_sql(second["id"], "queued_at = now() + interval '1 minute'")

    with runner.session_scope() as db:
        claimed = runner.claim_next_job(db)
    assert str(claimed) == first["id"]


# ── 執行緒生命週期 ────────────────────────────────────────────────────


def test_start_and_stop_worker_threads(
    client: TestClient, alice_headers: dict, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "WORKER_CONCURRENCY", 2)
    monkeypatch.setattr(settings, "WORKER_POLL_SECONDS", 0.05)
    job = upload_queued_job(client, alice_headers)
    try:
        runner.start_worker()
        assert runner.worker_status()["running"] is True
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            row = read_job_sql(job["id"], "status::text AS status")
            if row.status == "succeeded":
                break
            time.sleep(0.1)
    finally:
        runner.stop_worker()
    assert read_job_sql(job["id"], "status::text AS status").status == "succeeded"
    assert runner.worker_status()["running"] is False


# ── 清理排程（DB.md §6）───────────────────────────────────────────────


def test_gc_expires_stale_uploads(
    client: TestClient, alice_headers: dict, db: Session
) -> None:
    data = make_wav()
    created = create_job(client, alice_headers, data=data)
    job_id = created["job"]["id"]
    from jobs_utils import put_all_chunks

    put_all_chunks(
        client, alice_headers, job_id, data, created["upload"]["chunk_size"]
    )
    path = media_file(job_id)
    assert path.exists()

    set_job_sql(job_id, "upload_expires_at = now() - interval '1 hour'")
    report = gc_module.run_gc_once(db)

    assert report.expired_uploads == 1
    body = client.get(f"{API}/jobs/{job_id}", headers=alice_headers).json()
    assert body["status"] == "canceled"
    assert body["media_available"] is False
    assert not path.exists()


def test_gc_releases_media_of_old_failed_jobs(
    client: TestClient, alice_headers: dict, db: Session
) -> None:
    job = upload_queued_job(client, alice_headers)
    fail_job(job["id"])
    path = media_file(job["id"])
    assert path.exists()

    # 還在重試視窗內 → 不動
    report = gc_module.run_gc_once(db)
    assert report.released_media == 0
    assert path.exists()

    hours = settings.RETRY_WINDOW_HOURS + 1
    set_job_sql(
        job["id"], f"finished_at = now() - make_interval(hours => {hours})"
    )
    report = gc_module.run_gc_once(db)
    assert report.released_media == 1
    assert not path.exists()

    body = client.get(f"{API}/jobs/{job['id']}", headers=alice_headers).json()
    assert body["media_available"] is False
    assert body["can_retry"] is False


def test_gc_removes_orphan_files(db: Session) -> None:
    root = media.ensure_media_root()
    orphan = root / "2020" / "01" / "01" / f"{uuid.uuid4()}.wav"
    orphan.parent.mkdir(parents=True, exist_ok=True)
    orphan.write_bytes(b"leftover")
    young = root / "2020" / "01" / "01" / f"{uuid.uuid4()}.wav"
    young.write_bytes(b"still writing")

    old = time.time() - (gc_module.ORPHAN_AGE_HOURS + 1) * 3600
    os.utime(orphan, (old, old))

    report = gc_module.run_gc_once(db)
    assert report.orphan_files == 1
    assert not orphan.exists()
    assert young.exists()  # mtime 太新，可能還在上傳中


def test_gc_keeps_referenced_files(
    client: TestClient, alice_headers: dict, db: Session
) -> None:
    job = upload_queued_job(client, alice_headers)
    path = media_file(job["id"])
    old = time.time() - (gc_module.ORPHAN_AGE_HOURS + 1) * 3600
    os.utime(path, (old, old))

    report = gc_module.run_gc_once(db)
    assert report.orphan_files == 0
    assert path.exists()


def _claim_and_run(pipeline) -> None:
    with runner.session_scope() as db:
        job_id = runner.claim_next_job(db)
    runner.process_job(job_id, pipeline)


def _retry(client: TestClient, headers: dict, job_id: str) -> None:
    r = client.post(f"{API}/jobs/{job_id}/retry", headers=headers)
    assert r.status_code == 200, r.text


def _cost(client: TestClient, headers: dict, job_id: str) -> str:
    return client.get(f"{API}/jobs/{job_id}", headers=headers).json()["actual_cost_usd"]


def _refusal(cost: Decimal | None) -> StubPipeline:
    return StubPipeline(
        raises=PipelineError("insufficient_credits", "HTTP 402", cost_usd=cost)
    )


def test_actual_cost_accumulates_partial_refusal_then_success(
    client: TestClient, alice_headers: dict
) -> None:
    job = upload_queued_job(client, alice_headers)
    _claim_and_run(_refusal(Decimal("0.05")))
    assert _cost(client, alice_headers, job["id"]) == "0.050000"
    _retry(client, alice_headers, job["id"])
    _claim_and_run(StubPipeline())  # 成功，cost 0.1
    body = client.get(f"{API}/jobs/{job['id']}", headers=alice_headers).json()
    assert body["status"] == "succeeded"
    assert body["actual_cost_usd"] == "0.150000"


def test_actual_cost_accumulates_across_two_partial_refusals(
    client: TestClient, alice_headers: dict
) -> None:
    job = upload_queued_job(client, alice_headers)
    _claim_and_run(_refusal(Decimal("0.05")))
    _retry(client, alice_headers, job["id"])
    _claim_and_run(_refusal(Decimal("0.03")))
    assert _cost(client, alice_headers, job["id"]) == "0.080000"


def test_first_chunk_refusal_on_retry_keeps_prior_cost(
    client: TestClient, alice_headers: dict
) -> None:
    job = upload_queued_job(client, alice_headers)
    _claim_and_run(_refusal(Decimal("0.05")))
    _retry(client, alice_headers, job["id"])
    _claim_and_run(_refusal(None))
    assert _cost(client, alice_headers, job["id"]) == "0.050000"
