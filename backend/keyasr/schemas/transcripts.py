"""逐字稿的請求模型 / 回應序列化（API.md §7）。"""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from pydantic import Field, StringConstraints

from keyasr.db.models import (
    JobStatus,
    TranscriptionJob,
    TranscriptSegment,
    TranscriptSpeaker,
)
from keyasr.schemas.common import RequestModel, ResponseModel
from keyasr.utils.serialization import iso_z

#: `POST /jobs/{id}/segments/bulk` 的單次上限（API.md §7.3）
MAX_BULK_UPDATES = 200

SpeakerName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)
]
SegmentText = Annotated[str, StringConstraints(max_length=20_000)]


# ── 請求 ──────────────────────────────────────────────────────────────


class SegmentUpdateIn(RequestModel):
    """`PATCH /jobs/{id}/segments/{segment_id}`（API.md §7.2）。

    兩個欄位皆選填，至少要有一個。`speaker_id` 傳 `null` 代表移除語者標註。
    **不接受 `start_ms` / `end_ms`** —— `extra="forbid"` 會直接回 422（API.md §7.2）。
    """

    text: SegmentText | None = None
    speaker_id: uuid.UUID | None = None


class BulkSegmentUpdateIn(RequestModel):
    """批次項目：`id` 必填，其餘同 `SegmentUpdateIn`。"""

    id: int
    text: SegmentText | None = None
    speaker_id: uuid.UUID | None = None


class SegmentBulkIn(RequestModel):
    """`POST /jobs/{id}/segments/bulk`（API.md §7.3）。整批同一個交易，全有或全無。"""

    updates: Annotated[
        list[BulkSegmentUpdateIn], Field(min_length=1, max_length=MAX_BULK_UPDATES)
    ]


class SpeakerUpdateIn(RequestModel):
    """`PATCH /jobs/{id}/speakers/{speaker_id}`（API.md §7.4）。

    欄位必填，但傳 `null` 代表還原成顯示原始 `label`。
    """

    display_name: SpeakerName | None


# ── 回應 ──────────────────────────────────────────────────────────────


class SegmentEditorOut(ResponseModel):
    id: str
    display_name: str


class SpeakerOut(ResponseModel):
    id: str
    label: str
    display_name: str | None
    seq: int


class SegmentOut(ResponseModel):
    """API.md §7.1 / §7.2。`edited_by` 在未編輯過時為 `null`。"""

    id: int
    seq: int
    start_ms: int
    end_ms: int
    speaker_id: str | None
    text: str
    confidence: float | None
    edited_at: str | None
    edited_by: SegmentEditorOut | None


class TranscriptOut(ResponseModel):
    """`GET /jobs/{id}/transcript`（API.md §7.1）。"""

    job_id: str
    status: JobStatus
    detected_language: str | None
    duration_ms: int | None
    speakers: list[SpeakerOut]
    segments: list[SegmentOut]
    total_segments: int
    limit: int
    offset: int


class SegmentBulkOut(ResponseModel):
    updated: int
    segments: list[SegmentOut]


# ── 序列化 ────────────────────────────────────────────────────────────


def speaker_out(speaker: TranscriptSpeaker) -> dict[str, Any]:
    """`display_name` 為 `null` 時前端顯示 `label`（不在建立時複製）。"""
    return {
        "id": str(speaker.id),
        "label": speaker.label,
        "display_name": speaker.display_name,
        "seq": speaker.seq,
    }


def segment_out(segment: TranscriptSegment) -> dict[str, Any]:
    editor = segment.editor
    return {
        "id": segment.id,
        "seq": segment.seq,
        "start_ms": segment.start_ms,
        "end_ms": segment.end_ms,
        "speaker_id": str(segment.speaker_id) if segment.speaker_id else None,
        "text": segment.text,
        "confidence": segment.confidence,
        "edited_at": iso_z(segment.edited_at),
        "edited_by": (
            {"id": str(editor.id), "display_name": editor.display_name}
            if editor is not None
            else None
        ),
    }


def transcript_out(
    job: TranscriptionJob,
    speakers: list[TranscriptSpeaker],
    segments: list[TranscriptSegment],
    *,
    total_segments: int,
    limit: int,
    offset: int,
) -> dict[str, Any]:
    return {
        "job_id": str(job.id),
        "status": job.status.value,
        "detected_language": job.detected_language,
        "duration_ms": job.duration_ms,
        "speakers": [speaker_out(s) for s in speakers],
        "segments": [segment_out(s) for s in segments],
        "total_segments": total_segments,
        "limit": limit,
        "offset": offset,
    }
