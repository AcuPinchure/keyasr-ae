"""Job 的查詢與狀態轉換（API.md §6、DB.md §3）。

**只有擁有者看得到自己的 job** —— 管理者也沒有例外。別人的 job 與不存在的 job
無法區分，一律回 404 `job_not_found`。
"""

from __future__ import annotations

import logging
import uuid
from decimal import Decimal

from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session

from keyasr.api.errors import ApiError
from keyasr.db.models import (
    IN_FLIGHT_STATUSES,
    JobStatus,
    TERMINAL_STATUSES,
    TranscriptionJob,
    User,
)
from keyasr.services import media, openrouter_keys
from keyasr.services.upload import cost_for_duration
from keyasr.utils.serialization import utcnow

logger = logging.getLogger("keyasr.jobs")

#: `GET /jobs/status` 的 ids 上限（API.md §6.3）
MAX_STATUS_IDS = 100

#: `GET /jobs` 的 sort 白名單（API.md §6.1）
SORT_COLUMNS = {
    "created_at": TranscriptionJob.created_at,
    "title": TranscriptionJob.title,
    "duration_ms": TranscriptionJob.duration_ms,
    "actual_cost_usd": TranscriptionJob.actual_cost_usd,
}


# ── 讀取 ──────────────────────────────────────────────────────────────


def get_job_or_404(db: Session, job_id: uuid.UUID, user: User) -> TranscriptionJob:
    """軟刪除的 job 與別人的 job 一律視為不存在（API.md §6.7）。"""
    job = db.scalar(
        select(TranscriptionJob).where(
            TranscriptionJob.id == job_id,
            TranscriptionJob.owner_id == user.id,
            TranscriptionJob.deleted_at.is_(None),
        )
    )
    if job is None:
        raise ApiError(404, "job_not_found", "找不到指定的工作。")
    return job


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _list_filters(
    stmt: Select,
    *,
    statuses: list[JobStatus] | None,
    owner_id: uuid.UUID,
    q: str | None,
) -> Select:
    stmt = stmt.where(
        TranscriptionJob.owner_id == owner_id, TranscriptionJob.deleted_at.is_(None)
    )
    if statuses:
        stmt = stmt.where(TranscriptionJob.status.in_(statuses))
    if q:
        stmt = stmt.where(
            TranscriptionJob.title.ilike(f"%{_escape_like(q)}%", escape="\\")
        )
    return stmt


def list_jobs(
    db: Session,
    *,
    owner_id: uuid.UUID,
    statuses: list[JobStatus] | None = None,
    q: str | None = None,
    sort: str = "created_at",
    order: str = "desc",
    page: int = 1,
    page_size: int = 20,
) -> tuple[list[TranscriptionJob], int]:
    column = SORT_COLUMNS.get(sort)
    if column is None:  # pragma: no cover - FastAPI 的 Literal 已先擋掉
        raise ApiError(
            422,
            "validation_error",
            "不支援的排序欄位。",
            details={"sort": sort, "allowed": sorted(SORT_COLUMNS)},
        )

    total = int(
        db.scalar(
            _list_filters(
                select(func.count()).select_from(TranscriptionJob),
                statuses=statuses,
                owner_id=owner_id,
                q=q,
            )
        )
        or 0
    )

    ordering = column.desc() if order.lower() == "desc" else column.asc()
    stmt = (
        _list_filters(
            select(TranscriptionJob), statuses=statuses, owner_id=owner_id, q=q
        )
        # NULLS LAST 讓「還沒有時長 / 成本」的 job 不會霸佔第一頁
        .order_by(ordering.nulls_last(), TranscriptionJob.id.asc())
        .limit(page_size)
        .offset((page - 1) * page_size)
    )
    return list(db.scalars(stmt).all()), total


def parse_status_ids(raw: str | None) -> list[uuid.UUID]:
    """`?ids=a,b,c` → UUID 清單。無法解析的 id 靜默略過（API.md §6.3）。"""
    if not raw:
        return []
    parts = [part.strip() for part in raw.split(",") if part.strip()]
    if len(parts) > MAX_STATUS_IDS:
        raise ApiError(
            422,
            "validation_error",
            f"一次最多查詢 {MAX_STATUS_IDS} 筆工作狀態。",
            details={"count": len(parts), "max": MAX_STATUS_IDS},
        )
    ids: list[uuid.UUID] = []
    for part in parts:
        try:
            ids.append(uuid.UUID(part))
        except ValueError:
            continue  # 輪詢期間不該因為一個壞 id 就整批失敗
    return ids


def statuses_for(
    db: Session, ids: list[uuid.UUID], owner_id: uuid.UUID
) -> list[TranscriptionJob]:
    """查無、已軟刪除或不屬於 owner 的 id 靜默略過，不回 404（API.md §6.3）。"""
    if not ids:
        return []
    stmt = select(TranscriptionJob).where(
        TranscriptionJob.id.in_(ids),
        TranscriptionJob.owner_id == owner_id,
        TranscriptionJob.deleted_at.is_(None),
    )
    found = {job.id: job for job in db.scalars(stmt).all()}
    return [found[i] for i in ids if i in found]


# ── 狀態轉換 ──────────────────────────────────────────────────────────


def update_title(db: Session, job: TranscriptionJob, title: str) -> TranscriptionJob:
    job.title = title
    db.commit()
    db.refresh(job)
    return job


def estimate_for_retry(job: TranscriptionJob) -> Decimal:
    if job.duration_ms:
        return cost_for_duration(job.duration_ms)
    return job.estimated_cost_usd or Decimal(0)


def retry_job(db: Session, job: TranscriptionJob) -> TranscriptionJob:
    """`failed` 是唯一可回到 `queued` 的終態，且僅當媒體還在（DB.md §3）。"""
    if job.status != JobStatus.failed:
        raise ApiError(409, "not_retryable", "只有失敗的工作可以重試。")
    if not job.media_available:
        raise ApiError(
            409,
            "media_unavailable",
            "媒體檔已超過保留期限並被清除，無法重跑，請重新上傳。",
        )
    openrouter_keys.require_key(job.owner)

    estimated = estimate_for_retry(job)

    job.status = JobStatus.queued
    job.queued_at = utcnow()
    job.finished_at = None
    job.started_at = None
    job.error_code = None
    job.error_message = None
    job.progress_pct = 0
    job.progress_stage = None
    job.worker_heartbeat_at = None
    job.estimated_cost_usd = estimated
    db.commit()
    db.refresh(job)
    return job


def cancel_job(db: Session, job: TranscriptionJob) -> bool:
    """轉 `canceled` 並刪除暫存媒體。回傳「是否為處理中的非同步取消」。

    `processing` 的 job 也**立刻**改狀態 —— worker 的 `is_canceled()` 是重讀
    `status`，下一個檢查點就會停下來，成功寫入那一段還有
    `WHERE status = 'processing'` 把關，所以先改不會蓋掉結果（API.md §6.6）。
    """
    if job.is_terminal:
        raise ApiError(409, "already_finished", "此工作已結束，無法取消。")

    was_processing = job.status == JobStatus.processing
    job.status = JobStatus.canceled
    job.finished_at = utcnow()
    job.progress_stage = None
    media.delete_media(job)
    db.commit()
    db.refresh(job)
    return was_processing


def soft_delete(db: Session, job: TranscriptionJob) -> None:
    """軟刪除：列表與查詢看不到，資料列仍保留（API.md §6.7）。"""
    if job.deleted_at is None:
        job.deleted_at = utcnow()


def in_flight_count(db: Session) -> int:  # pragma: no cover - 除錯 / 監控用
    return int(
        db.scalar(
            select(func.count())
            .select_from(TranscriptionJob)
            .where(TranscriptionJob.status.in_(IN_FLIGHT_STATUSES))
        )
        or 0
    )


__all__ = [
    "MAX_STATUS_IDS",
    "SORT_COLUMNS",
    "TERMINAL_STATUSES",
    "cancel_job",
    "get_job_or_404",
    "list_jobs",
    "parse_status_ids",
    "retry_job",
    "soft_delete",
    "statuses_for",
    "update_title",
]
