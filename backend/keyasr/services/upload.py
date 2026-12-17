"""三步上傳：建立 job → 分塊 → 完成（API.md §5）。

分三步是因為影音檔可能數百 MB 到數 GB，單次 `multipart/form-data` 會同時撞上
反向代理的主體大小上限與「網路一斷就要整份重來」。

成本估算是兩段式（API.md §5.5）：
- `POST /jobs` 用 `size_bytes ÷ ESTIMATE_BITRATE_KBPS` 粗估，**寬鬆兩倍**才擋，
  目的只是免得使用者白傳 700 MB 才被拒；
- `POST /jobs/{id}/complete` 用 ffprobe 的真實時長精算，這裡才是真正的守門。
"""

from __future__ import annotations

import logging
import math
import uuid
from datetime import timedelta
from decimal import Decimal
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.orm import Session

from keyasr.api.errors import ApiError
from keyasr.db.models import JobStatus, TranscriptionJob, User
from keyasr.schemas import jobs as job_schemas
from keyasr.schemas.jobs import JobCreateIn
from keyasr.services import dictionary, media, openrouter_keys, pricing
from keyasr.settings import settings
from keyasr.utils.serialization import utcnow

logger = logging.getLogger("keyasr.upload")

# ── 成本估算（DB.md §5.2）─────────────────────────────────────────────


def minutes_ceil(duration_ms: int) -> int:
    return max(1, math.ceil(duration_ms / 60_000))


def cost_for_duration(duration_ms: int) -> Decimal:
    """`ceil(duration_ms / 60000) * 目前單價`（OpenRouter 價，抓不到用環境變數）。"""
    return Decimal(minutes_ceil(duration_ms)) * pricing.current_price().usd_per_minute


def rough_duration_ms(size_bytes: int) -> int:
    """依假設位元率把檔案大小換成毫秒（只用於粗估，可能差數倍）。"""
    bits_per_second = max(1, settings.ESTIMATE_BITRATE_KBPS * 1000)
    seconds = Decimal(size_bytes * 8) / Decimal(bits_per_second)
    return max(1, int(seconds * 1000))


def rough_cost(size_bytes: int) -> Decimal:
    return cost_for_duration(rough_duration_ms(size_bytes))


# ── 分塊幾何 ──────────────────────────────────────────────────────────


def chunk_count(job: TranscriptionJob) -> int:
    return job_schemas.chunk_count(job.size_bytes, job.upload_chunk_size or 0)


def expected_chunk_length(job: TranscriptionJob, index: int) -> int:
    """最後一塊是 `size_bytes % chunk_size`，其餘必須恰好等於 `chunk_size`。"""
    size = job.upload_chunk_size or 0
    if index == chunk_count(job) - 1:
        remainder = job.size_bytes - index * size
        return remainder if remainder > 0 else size
    return size


def missing_chunks(job: TranscriptionJob) -> list[int]:
    received = set(job.upload_received_chunks or [])
    return [i for i in range(chunk_count(job)) if i not in received]


# ── 建立 job（API.md §5.1）────────────────────────────────────────────


def default_title(original_filename: str) -> str:
    stem = Path(original_filename).stem.strip()
    return stem or original_filename


def create_job(db: Session, owner: User, payload: JobCreateIn) -> TranscriptionJob:
    """檢查順序：OpenRouter key → 媒體型態 → 檔案大小 → 磁碟空間 → 建立。"""
    openrouter_keys.require_key(owner)

    if payload.mime_type.lower() not in settings.allowed_mime_types:
        raise ApiError(
            415,
            "unsupported_media_type",
            "不支援此媒體型態，請改用常見的音訊或影片格式。",
            details={
                "mime_type": payload.mime_type,
                "allowed": sorted(settings.allowed_mime_types),
            },
        )

    if payload.size_bytes > settings.MAX_UPLOAD_BYTES:
        raise ApiError(
            413,
            "file_too_large",
            f"檔案超過單檔上限 {settings.MAX_UPLOAD_BYTES} bytes。",
            details={
                "size_bytes": payload.size_bytes,
                "max_upload_bytes": settings.MAX_UPLOAD_BYTES,
            },
        )

    if not media.has_disk_space(payload.size_bytes):
        raise ApiError(
            503,
            "storage_unavailable",
            "暫存空間不足，暫時無法接受新的上傳，請稍後再試。",
            details={"size_bytes": payload.size_bytes},
        )

    # 建立當下的快照：之後改詞彙表或群組不影響這筆（含重試）
    phrases, dictionary_groups = dictionary.snapshot_for_job(
        db, owner.id, payload.dictionary_group_ids
    )

    estimated = rough_cost(payload.size_bytes)

    now = utcnow()
    job_id = uuid.uuid4()
    job = TranscriptionJob(
        id=job_id,
        owner_id=owner.id,
        title=payload.title or default_title(payload.original_filename),
        language_hint=payload.language_hint,
        phrases=phrases,
        dictionary_groups=dictionary_groups,
        transcribe_style=payload.transcribe_style,
        original_filename=payload.original_filename,
        mime_type=payload.mime_type,
        size_bytes=payload.size_bytes,
        storage_path=media.build_storage_path(
            job_id, payload.original_filename, now=now
        ),
        upload_chunk_size=settings.UPLOAD_CHUNK_SIZE,
        upload_received_bytes=0,
        upload_received_chunks=[],
        upload_expires_at=now + timedelta(hours=settings.UPLOAD_EXPIRY_HOURS),
        status=JobStatus.awaiting_upload,
        model=settings.TRANSCRIBE_MODEL,
        # 建立時先寫粗估成本（API.md §5.1），complete 時再用真實時長覆寫
        estimated_cost_usd=estimated,
    )
    db.add(job)
    db.flush()
    return job


# ── 上傳分塊（API.md §5.2）────────────────────────────────────────────


def guard_upload_open(job: TranscriptionJob) -> None:
    if job.status != JobStatus.awaiting_upload:
        raise ApiError(409, "upload_closed", "此工作的上傳階段已結束。")
    if job.upload_expires_at is not None and job.upload_expires_at < utcnow():
        raise ApiError(410, "upload_expired", "上傳工作階段已逾期，請重新建立工作。")


def lock_and_guard(db: Session, job: TranscriptionJob) -> None:
    """鎖住 job 那一列後再檢查狀態。

    分塊可以併發上傳，所以「讀出 `upload_received_chunks` → 併入 → 寫回」必須在
    行鎖之下做，否則兩個同時到達的分塊會互相蓋掉對方的紀錄（READ COMMITTED 下
    CTE 的快照不會因為等鎖而重取，但**下一個語句**會）。
    """
    current = db.execute(
        text("SELECT status::text FROM transcription_jobs WHERE id = :id FOR UPDATE"),
        {"id": job.id},
    ).scalar()
    if current != JobStatus.awaiting_upload.value:
        raise ApiError(409, "upload_closed", "此工作的上傳階段已結束。")
    guard_upload_open(job)


#: 一次原子地把 index 併入 `upload_received_chunks` 並重算 `upload_received_bytes`。
#: 分塊可併發，用 SQL 併集比「讀出來 → 改 → 寫回去」安全。
_MERGE_CHUNK_SQL = text(
    """
    WITH merged AS (
        SELECT COALESCE(
                   (SELECT array_agg(DISTINCT c ORDER BY c)
                    FROM unnest(upload_received_chunks
                                || ARRAY[CAST(:index AS integer)]) AS c),
                   '{}'::integer[]
               ) AS chunks
        FROM transcription_jobs
        WHERE id = :job_id
    )
    UPDATE transcription_jobs j
    SET    upload_received_chunks = merged.chunks,
           upload_received_bytes = (
               SELECT COALESCE(SUM(
                          CASE WHEN c = CAST(:last_index AS integer)
                               THEN CAST(:last_length AS bigint)
                               ELSE CAST(:chunk_size AS bigint) END
                      ), 0)
               FROM unnest(merged.chunks) AS c
           )
    FROM   merged
    WHERE  j.id = :job_id
    RETURNING j.upload_received_chunks, j.upload_received_bytes
    """
)


def store_chunk(
    db: Session, job: TranscriptionJob, index: int, data: bytes
) -> TranscriptionJob:
    """寫入第 `index` 塊。冪等：重送同一塊會覆寫並回相同結果。"""
    lock_and_guard(db, job)

    total = chunk_count(job)
    if index < 0 or index >= total:
        raise ApiError(
            400,
            "invalid_chunk_index",
            f"分塊索引超出範圍（0 ～ {total - 1}）。",
            details={"index": index, "chunk_count": total},
        )

    expected = expected_chunk_length(job, index)
    if len(data) != expected:
        raise ApiError(
            400,
            "invalid_chunk_size",
            "分塊長度與預期不符，請重新上傳這一塊。",
            details={"index": index, "expected": expected, "received": len(data)},
        )

    path = media.job_media_path(job)
    if path is None:
        raise ApiError(409, "upload_closed", "此工作的暫存檔已不存在，無法續傳。")
    media.write_chunk(path, index * (job.upload_chunk_size or 0), data)

    row = db.execute(
        _MERGE_CHUNK_SQL,
        {
            "job_id": job.id,
            "index": index,
            "last_index": total - 1,
            "last_length": expected_chunk_length(job, total - 1),
            "chunk_size": job.upload_chunk_size or 0,
        },
    ).one()
    job.upload_received_chunks = list(row.upload_received_chunks or [])
    job.upload_received_bytes = int(row.upload_received_bytes or 0)
    return job


# ── 完成上傳（API.md §5.3）────────────────────────────────────────────


def complete_upload(
    db: Session, job: TranscriptionJob, checksum_sha256: str | None
) -> TranscriptionJob:
    """依序：分塊齊全 → checksum → probe → 精算 → `queued`。

    任一步失敗都會 commit 當下的狀態後再丟錯，因為 `unreadable_media`
    是必須落地的終態。
    """
    # 先鎖住這一列，兩個同時送出的 complete 只有一個會通過
    lock_and_guard(db, job)
    db.refresh(job)

    # 先於任何檔案讀取；失敗時 job 維持 awaiting_upload，設好 key 後可再按完成
    openrouter_keys.require_key(job.owner)

    missing = missing_chunks(job)
    if missing:
        raise ApiError(
            400,
            "incomplete_upload",
            f"還有 {len(missing)} 個分塊尚未上傳完成。",
            details={"missing_chunks": missing[:100], "missing_count": len(missing)},
        )

    path = media.job_media_path(job)
    if path is None or not path.exists():
        raise ApiError(409, "upload_closed", "此工作的暫存檔已不存在，無法完成上傳。")

    if checksum_sha256:
        actual = media.sha256_hex(path)
        if actual.lower() != checksum_sha256.lower():
            media.discard_upload_file(job)
            db.commit()
            raise ApiError(
                400,
                "checksum_mismatch",
                "檔案校驗碼不符，暫存檔已刪除，請重新上傳。",
                details={"expected": checksum_sha256.lower(), "actual": actual},
            )
        job.checksum_sha256 = bytes.fromhex(checksum_sha256)

    try:
        duration_ms = media.probe_duration_ms(path)
    except media.MediaProbeError as exc:
        # 無法解碼的檔案永遠不可能成功，直接判失敗並清掉媒體（API.md §6.2 的
        # `unreadable_media` 標示為不可重試）。
        logger.warning("job %s 無法解析媒體：%s", job.id, exc)
        job.status = JobStatus.failed
        job.error_code = "unreadable_media"
        job.error_message = "媒體檔無法解碼，請確認檔案是否完整。"
        job.finished_at = utcnow()
        media.delete_media(job)
        db.commit()
        raise ApiError(
            400, "unreadable_media", "無法解析這個媒體檔，請確認檔案是否完整。"
        ) from exc

    estimated = cost_for_duration(duration_ms)
    job.duration_ms = duration_ms
    job.estimated_cost_usd = estimated
    job.status = JobStatus.queued
    job.queued_at = utcnow()
    job.progress_pct = 0
    job.progress_stage = None
    db.commit()
    db.refresh(job)
    return job


def abort_upload(db: Session, job: TranscriptionJob) -> TranscriptionJob:
    """`DELETE /jobs/{id}/upload`：刪暫存檔、轉 `canceled`（API.md §5.4）。"""
    if job.status != JobStatus.awaiting_upload:
        raise ApiError(409, "upload_closed", "此工作的上傳階段已結束。")
    job.status = JobStatus.canceled
    job.finished_at = utcnow()
    media.delete_media(job)
    db.commit()
    return job
