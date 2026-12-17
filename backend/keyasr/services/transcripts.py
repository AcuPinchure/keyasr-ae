"""逐字稿的讀取與編輯（API.md §7、DB.md §8.2）。

語者是實體不是字串：改名只動 `transcript_speakers` 一列，不掃 segments
（DB.md §1 第 3 點）。
"""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from keyasr.api.errors import ApiError
from keyasr.db.models import (
    JobStatus,
    TranscriptionJob,
    TranscriptSegment,
    TranscriptSpeaker,
    User,
)
from keyasr.schemas.transcripts import BulkSegmentUpdateIn
from keyasr.utils.serialization import utcnow


def require_succeeded(job: TranscriptionJob) -> None:
    """`§7.2` / `§8.1` 共用同一個 code 與狀態碼。"""
    if job.status != JobStatus.succeeded:
        raise ApiError(409, "job_not_succeeded", "此工作尚未完成，沒有可編輯的逐字稿。")


# ── 讀取 ──────────────────────────────────────────────────────────────


def list_speakers(db: Session, job_id: uuid.UUID) -> list[TranscriptSpeaker]:
    """語者每次都回完整清單（不分頁）—— 一份逐字稿的語者通常個位數。"""
    return list(
        db.scalars(
            select(TranscriptSpeaker)
            .where(TranscriptSpeaker.job_id == job_id)
            .order_by(TranscriptSpeaker.seq)
        ).all()
    )


def count_segments(db: Session, job_id: uuid.UUID) -> int:
    return int(
        db.scalar(
            select(func.count())
            .select_from(TranscriptSegment)
            .where(TranscriptSegment.job_id == job_id)
        )
        or 0
    )


def list_segments(
    db: Session, job_id: uuid.UUID, *, limit: int, offset: int
) -> list[TranscriptSegment]:
    return list(
        db.scalars(
            select(TranscriptSegment)
            .where(TranscriptSegment.job_id == job_id)
            .order_by(TranscriptSegment.seq)
            .limit(limit)
            .offset(offset)
        ).all()
    )


def all_segments(db: Session, job_id: uuid.UUID) -> list[TranscriptSegment]:
    """匯出用：整份依 `seq` 取出。"""
    return list(
        db.scalars(
            select(TranscriptSegment)
            .where(TranscriptSegment.job_id == job_id)
            .order_by(TranscriptSegment.seq)
        ).all()
    )


def get_segment(
    db: Session, job_id: uuid.UUID, segment_id: int
) -> TranscriptSegment | None:
    return db.scalar(
        select(TranscriptSegment).where(
            TranscriptSegment.id == segment_id, TranscriptSegment.job_id == job_id
        )
    )


def get_speaker(
    db: Session, job_id: uuid.UUID, speaker_id: uuid.UUID
) -> TranscriptSpeaker | None:
    return db.scalar(
        select(TranscriptSpeaker).where(
            TranscriptSpeaker.id == speaker_id, TranscriptSpeaker.job_id == job_id
        )
    )


# ── 編輯 segment ──────────────────────────────────────────────────────


class SegmentUpdateFailure(Exception):
    """批次更新裡的單筆失敗，收集後一起回 `details.failures`。"""

    def __init__(self, segment_id: int, code: str, message: str) -> None:
        super().__init__(message)
        self.segment_id = segment_id
        self.code = code
        self.message = message

    def to_dict(self) -> dict[str, Any]:
        return {"id": self.segment_id, "code": self.code, "message": self.message}


def apply_segment_update(
    db: Session,
    job: TranscriptionJob,
    segment: TranscriptSegment,
    *,
    fields: set[str],
    text: str | None,
    speaker_id: uuid.UUID | None,
    editor: User,
) -> TranscriptSegment:
    """就地套用一筆更新。**不 commit**，由呼叫端決定交易邊界。

    `fields` 是 `model_fields_set`，用來區分「沒傳」與「明確傳 null」。
    """
    if not fields & {"text", "speaker_id"}:
        raise SegmentUpdateFailure(
            segment.id, "empty_update", "至少要提供 text 或 speaker_id 其中一個欄位。"
        )

    if "speaker_id" in fields and speaker_id is not None:
        speaker = get_speaker(db, job.id, speaker_id)
        if speaker is None:
            raise SegmentUpdateFailure(
                segment.id, "invalid_speaker", "指定的語者不屬於這份逐字稿。"
            )

    if "text" in fields:
        if text is None:
            raise SegmentUpdateFailure(
                segment.id, "invalid_text", "text 不可為 null。"
            )
        segment.text = text
    if "speaker_id" in fields:
        segment.speaker_id = speaker_id

    segment.edited_at = utcnow()
    segment.edited_by = editor.id
    return segment


def update_segment(
    db: Session,
    job: TranscriptionJob,
    segment_id: int,
    *,
    fields: set[str],
    text: str | None,
    speaker_id: uuid.UUID | None,
    editor: User,
) -> TranscriptSegment:
    require_succeeded(job)
    segment = get_segment(db, job.id, segment_id)
    if segment is None:
        raise ApiError(404, "segment_not_found", "找不到指定的句子。")
    try:
        apply_segment_update(
            db,
            job,
            segment,
            fields=fields,
            text=text,
            speaker_id=speaker_id,
            editor=editor,
        )
    except SegmentUpdateFailure as failure:
        raise ApiError(
            422, failure.code, failure.message, details={"id": failure.segment_id}
        ) from failure
    db.commit()
    db.refresh(segment)
    return segment


def bulk_update_segments(
    db: Session,
    job: TranscriptionJob,
    updates: list[BulkSegmentUpdateIn],
    *,
    editor: User,
) -> list[TranscriptSegment]:
    """整批在同一個交易內處理 —— 任一筆失敗就全部回滾（API.md §7.3）。"""
    require_succeeded(job)

    failures: list[SegmentUpdateFailure] = []
    touched: list[TranscriptSegment] = []

    for item in updates:
        segment = get_segment(db, job.id, item.id)
        if segment is None:
            failures.append(
                SegmentUpdateFailure(item.id, "segment_not_found", "找不到指定的句子。")
            )
            continue
        try:
            apply_segment_update(
                db,
                job,
                segment,
                fields=item.model_fields_set - {"id"},
                text=item.text,
                speaker_id=item.speaker_id,
                editor=editor,
            )
        except SegmentUpdateFailure as failure:
            failures.append(failure)
            continue
        touched.append(segment)

    if failures:
        db.rollback()
        raise ApiError(
            422,
            "validation_error",
            f"批次更新有 {len(failures)} 筆失敗，整批未套用。",
            details={"failures": [f.to_dict() for f in failures]},
        )

    db.commit()
    for segment in touched:
        db.refresh(segment)
    return touched


# ── 編輯語者 ──────────────────────────────────────────────────────────


def effective_name(speaker: TranscriptSpeaker) -> str:
    return speaker.display_name or speaker.label


def rename_speaker(
    db: Session,
    job: TranscriptionJob,
    speaker_id: uuid.UUID,
    display_name: str | None,
) -> TranscriptSpeaker:
    """傳 `null` 還原成顯示原始 `label`。同名（含與他人 label 同名）回 409。"""
    speaker = get_speaker(db, job.id, speaker_id)
    if speaker is None:
        raise ApiError(404, "speaker_not_found", "找不到指定的語者。")

    target = display_name or speaker.label
    for other in list_speakers(db, job.id):
        if other.id == speaker.id:
            continue
        if effective_name(other) == target:
            raise ApiError(
                409,
                "duplicate_speaker_name",
                f"這份逐字稿裡已經有名為「{target}」的語者。",
                details={"display_name": target, "speaker_id": str(other.id)},
            )

    speaker.display_name = display_name
    db.commit()
    db.refresh(speaker)
    return speaker
