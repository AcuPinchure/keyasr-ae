"""同進程 worker：取件 → 跑 pipeline → 寫結果（DB.md §5.4、§6、§8.3）。

取件用 `FOR UPDATE SKIP LOCKED`，即使目前只有一個執行緒也照這樣寫 —— 日後要拆成
多個 worker 或多個後端副本時，這段查詢不必改。

每一步都開自己的短交易：
- 進度回報：一次 `UPDATE`（進度必須讓輪詢中的前端立刻看得到，不能等整個 job 跑完）；
- 取消檢查：重讀 `status`，不是 `processing` 就當作被取消；
- 成功寫入：**單一交易**內插語者 + 句子 + 更新 job + 刪媒體，並以
  `WHERE status = 'processing'` 把關，讓併發的取消一定贏。
"""

from __future__ import annotations

import logging
import threading
import uuid
from decimal import Decimal
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from keyasr.db.models import (
    JobStatus,
    TranscriptionJob,
    TranscriptSegment,
    TranscriptSpeaker,
)
from keyasr.db.session import session_scope
from keyasr.pipeline.base import (
    ERROR_INTERNAL,
    ERROR_KEY_MISSING,
    PipelineCanceled,
    PipelineError,
    PipelineResult,
    TranscribePipeline,
    get_pipeline,
)
from keyasr.schemas.jobs import ERROR_MESSAGES
from keyasr.services import media, openrouter_keys
from keyasr.settings import settings
from keyasr.utils.serialization import utcnow

logger = logging.getLogger("keyasr.worker")

#: DB.md §8.3 —— 取件即標記 `processing`，同時累加 `attempt_count` 與心跳
CLAIM_SQL = text(
    """
    UPDATE transcription_jobs
    SET    status = 'processing',
           started_at = now(),
           attempt_count = attempt_count + 1,
           worker_heartbeat_at = now(),
           progress_pct = 0,
           progress_stage = NULL
    WHERE  id = (
        SELECT id FROM transcription_jobs
        WHERE  status = 'queued'
        ORDER  BY queued_at
        FOR UPDATE SKIP LOCKED
        LIMIT  1
    )
    RETURNING id
    """
)

#: 服務啟動時的復原（DB.md §6）：心跳過期的 `processing` 一律判為 worker 消失
RECOVER_SQL = text(
    """
    UPDATE transcription_jobs
    SET    status = 'failed',
           error_code = 'worker_lost',
           error_message = :message,
           finished_at = now(),
           progress_stage = NULL
    WHERE  status = 'processing'
      AND  (worker_heartbeat_at IS NULL
            OR worker_heartbeat_at < now() - make_interval(secs => :stale_seconds))
    RETURNING id
    """
)

PROGRESS_SQL = text(
    """
    UPDATE transcription_jobs
    SET    progress_pct = :pct,
           progress_stage = :stage,
           worker_heartbeat_at = now()
    WHERE  id = :job_id AND status = 'processing'
    """
)

_stop_event = threading.Event()
_threads: list[threading.Thread] = []
_lock = threading.Lock()


# ── 取件與復原 ────────────────────────────────────────────────────────


def stale_after_seconds() -> int:
    return max(1, settings.WORKER_HEARTBEAT_SECONDS * 3)


def claim_next_job(db: Session) -> uuid.UUID | None:
    row = db.execute(CLAIM_SQL).first()
    return row[0] if row else None


def recover_lost_jobs(db: Session) -> list[uuid.UUID]:
    """把心跳過期的 `processing` 判為 `failed` / `worker_lost`（API.md §6.2）。"""
    rows = db.execute(
        RECOVER_SQL,
        {
            "message": "轉檔程序在處理途中中斷（多半是服務重啟），可以重試。",
            "stale_seconds": stale_after_seconds(),
        },
    ).all()
    ids = [row[0] for row in rows]
    if ids:
        logger.warning("啟動復原：%s 筆 processing 的工作被判為 worker_lost", len(ids))
    return ids


# ── 單筆處理 ──────────────────────────────────────────────────────────


def _report_progress(job_id: uuid.UUID, pct: int, stage: str) -> None:
    bounded = max(0, min(99, int(pct)))
    try:
        with session_scope() as db:
            db.execute(
                PROGRESS_SQL, {"job_id": job_id, "pct": bounded, "stage": stage}
            )
    except Exception:  # pragma: no cover - 進度寫不進去不該中斷轉檔
        logger.exception("job %s 的進度回報失敗", job_id)


def _is_canceled(job_id: uuid.UUID) -> bool:
    """重讀 `status`：不再是 `processing` 就代表被取消（或被別人接手）。"""
    try:
        with session_scope() as db:
            status = db.execute(
                text("SELECT status::text FROM transcription_jobs WHERE id = :id"),
                {"id": job_id},
            ).scalar()
    except Exception:  # pragma: no cover - 讀不到就當沒取消，交給下一個檢查點
        logger.exception("job %s 的取消狀態檢查失敗", job_id)
        return False
    return status != JobStatus.processing.value


def _lock_job(db: Session, job_id: uuid.UUID) -> str | None:
    """鎖住 job 那一列並回傳當下的狀態字串。"""
    return db.execute(
        text("SELECT status::text FROM transcription_jobs WHERE id = :id FOR UPDATE"),
        {"id": job_id},
    ).scalar()


def _load(db: Session, job_id: uuid.UUID) -> TranscriptionJob | None:
    return db.scalar(select(TranscriptionJob).where(TranscriptionJob.id == job_id))


def _write_success(job_id: uuid.UUID, result: PipelineResult) -> bool:
    """DB.md §5.4：語者 + 句子 + job 欄位 + 刪媒體，全部在同一個交易裡。

    回傳 `False` 代表 job 已不是 `processing`（併發取消贏了），結果整份丟棄。
    """
    with session_scope() as db:
        if _lock_job(db, job_id) != JobStatus.processing.value:
            logger.info("job %s 在寫入結果前已被取消，丟棄結果", job_id)
            job = _load(db, job_id)
            if job is not None:
                media.delete_media(job)
            return False

        job = _load(db, job_id)
        if job is None:  # pragma: no cover - 前面剛鎖到，理論上不會發生
            return False

        speaker_ids: dict[str, uuid.UUID] = {}
        for speaker in sorted(result.speakers, key=lambda s: s.seq):
            row = TranscriptSpeaker(
                job_id=job.id,
                label=speaker.label,
                display_name=None,  # 使用者改過名才填，否則無法區分「還沒改」
                seq=speaker.seq,
            )
            db.add(row)
            db.flush()
            speaker_ids[speaker.label] = row.id

        for segment in result.segments:
            db.add(
                TranscriptSegment(
                    job_id=job.id,
                    seq=segment.seq,
                    start_ms=segment.start_ms,
                    end_ms=segment.end_ms,
                    speaker_id=speaker_ids.get(segment.speaker_label or ""),
                    text=segment.text,
                    confidence=segment.confidence,
                )
            )

        job.status = JobStatus.succeeded
        job.actual_cost_usd = (job.actual_cost_usd or 0) + (result.cost_usd or 0)  # 跨重試累計
        job.openrouter_generation_id = result.generation_id
        job.detected_language = result.detected_language or job.detected_language
        job.speaker_count = len(result.speakers)
        job.segment_count = len(result.segments)
        job.progress_pct = 100
        job.progress_stage = None
        job.error_code = None
        job.error_message = None
        job.finished_at = utcnow()

        # 成功後立即刪除媒體檔（FEATURE.md：原始檔只活到轉檔結束）
        media.delete_media(job)
        db.flush()
        logger.info(
            "job %s 轉檔成功：%s 句 / %s 位語者 / %s USD",
            job_id,
            job.segment_count,
            job.speaker_count,
            job.actual_cost_usd,
        )
        return True


def _write_failure(
    job_id: uuid.UUID, code: str, message: str, cost_usd: Decimal | None = None
) -> None:
    """失敗：保留媒體檔以便重試，直到 `finished_at + RETRY_WINDOW_HOURS`。"""
    with session_scope() as db:
        if _lock_job(db, job_id) != JobStatus.processing.value:
            logger.info("job %s 已非 processing，不覆寫失敗狀態", job_id)
            return
        job = _load(db, job_id)
        if job is None:  # pragma: no cover
            return
        job.status = JobStatus.failed
        job.error_code = code
        job.error_message = message
        if cost_usd is not None:
            job.actual_cost_usd = (job.actual_cost_usd or 0) + cost_usd  # 跨重試累計；中途被拒：前面的片已付費
        job.progress_stage = None
        job.finished_at = utcnow()
    logger.warning("job %s 轉檔失敗：%s（%s）", job_id, code, message)


def _cleanup_canceled(job_id: uuid.UUID) -> None:
    """取消時確保媒體檔被刪掉（API.md §6.6 的 cancel 已先刪過，這裡是保險）。"""
    with session_scope() as db:
        job = _load(db, job_id)
        if job is not None:
            media.delete_media(job)


def process_job(
    job_id: uuid.UUID, pipeline: TranscribePipeline | None = None
) -> str | None:
    """跑一筆已經是 `processing` 的 job。回傳最終狀態字串（測試用）。"""
    engine = pipeline or get_pipeline()

    with session_scope() as db:
        job = _load(db, job_id)
        if job is None:  # pragma: no cover - 取件後才刪掉，實務上不會發生
            logger.warning("job %s 不存在，略過", job_id)
            return None
        media_path = media.job_media_path(job)
        language_hint = job.language_hint
        phrases = list(job.phrases or [])
        transcribe_style = job.transcribe_style
        # 每次執行當下才解密，使用者中途換 key 會生效；明文不離開這個函式
        api_key = openrouter_keys.get_plaintext(job.owner)

    if api_key is None:
        _write_failure(
            job_id, ERROR_KEY_MISSING, ERROR_MESSAGES[ERROR_KEY_MISSING]
        )
        return JobStatus.failed.value

    if media_path is None or not media_path.exists():
        _write_failure(
            job_id, ERROR_INTERNAL, "找不到暫存媒體檔，無法轉檔，請重新上傳。"
        )
        return JobStatus.failed.value

    try:
        result = engine.run(
            job_id=job_id,
            media_path=media_path,
            language_hint=language_hint,
            api_key=api_key,
            phrases=phrases,
            transcribe_style=transcribe_style,
            on_progress=lambda pct, stage: _report_progress(job_id, pct, stage),
            is_canceled=lambda: _is_canceled(job_id),
        )
    except PipelineCanceled:
        logger.info("job %s 已取消", job_id)
        _cleanup_canceled(job_id)
        return JobStatus.canceled.value
    except PipelineError as exc:
        _write_failure(job_id, exc.code, exc.message, exc.cost_usd)
        return JobStatus.failed.value
    except Exception as exc:  # noqa: BLE001 - worker 不能因為任何例外而死掉
        logger.exception("job %s 發生未預期的例外", job_id)
        _write_failure(job_id, ERROR_INTERNAL, f"發生未預期的錯誤：{exc}"[:500])
        return JobStatus.failed.value

    if _write_success(job_id, result):
        return JobStatus.succeeded.value
    return JobStatus.canceled.value


def run_once(pipeline: TranscribePipeline | None = None) -> bool:
    """取一筆並處理完。沒有可取的 job 回 `False`（測試直接呼叫這一個）。"""
    with session_scope() as db:
        job_id = claim_next_job(db)
    if job_id is None:
        return False
    process_job(job_id, pipeline)
    return True


# ── 執行緒 ────────────────────────────────────────────────────────────


def _worker_loop(name: str) -> None:
    logger.info("%s 開始輪詢佇列（每 %s 秒）", name, settings.WORKER_POLL_SECONDS)
    while not _stop_event.is_set():
        worked = False
        try:
            worked = run_once()
        except Exception:  # noqa: BLE001 - 迴圈永遠不能死
            logger.exception("%s 取件時發生例外", name)
        if not worked:
            _stop_event.wait(settings.WORKER_POLL_SECONDS)
    logger.info("%s 已結束", name)


def start_worker() -> None:
    """啟動復原 + `WORKER_CONCURRENCY` 個取件執行緒 + 每小時的清理執行緒。"""
    from keyasr.worker import gc as gc_module  # noqa: PLC0415 - 避免循環匯入

    with _lock:
        if _threads:
            logger.info("worker 已在執行中，略過重複啟動。")
            return
        _stop_event.clear()

        try:
            with session_scope() as db:
                recover_lost_jobs(db)
        except Exception:  # noqa: BLE001 - 復原失敗不該擋住服務啟動
            logger.exception("啟動復原失敗")

        concurrency = max(1, settings.WORKER_CONCURRENCY)
        for index in range(concurrency):
            name = f"keyasr-worker-{index}"
            thread = threading.Thread(
                target=_worker_loop, args=(name,), name=name, daemon=True
            )
            thread.start()
            _threads.append(thread)

        gc_thread = threading.Thread(
            target=gc_module.gc_loop,
            args=(_stop_event,),
            name="keyasr-gc",
            daemon=True,
        )
        gc_thread.start()
        _threads.append(gc_thread)

        logger.info(
            "worker 啟動完成：%s 個取件執行緒 + 1 個清理執行緒（pipeline=%s）",
            concurrency,
            settings.PIPELINE_IMPL,
        )


def stop_worker() -> None:
    with _lock:
        if not _threads:
            return
        _stop_event.set()
        for thread in _threads:
            thread.join(timeout=2.0)
        _threads.clear()
    logger.info("worker 已停止。")


def worker_status() -> dict[str, Any]:  # pragma: no cover - 除錯用
    return {
        "running": bool(_threads),
        "threads": [t.name for t in _threads],
        "stopping": _stop_event.is_set(),
    }
