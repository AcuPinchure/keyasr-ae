"""逐字稿與匯出端點（API.md §7、§8）。

路徑同樣掛在 `/jobs` 底下，但與 `api/jobs.py` 沒有路徑衝突（都多一層固定字串）。
"""

from __future__ import annotations

import uuid
from typing import Annotated, Literal

from fastapi import Path, Query, Response

from keyasr.api.deps import CurrentUser, DbSession, protected_router
from keyasr.db.models import JobStatus
from keyasr.schemas.transcripts import (
    SegmentBulkIn,
    SegmentBulkOut,
    SegmentOut,
    SegmentUpdateIn,
    SpeakerOut,
    SpeakerUpdateIn,
    TranscriptOut,
    segment_out,
    speaker_out,
    transcript_out,
)
from keyasr.services import export as export_service
from keyasr.services import jobs as jobs_service
from keyasr.services import transcripts as transcripts_service

router = protected_router(prefix="/jobs", tags=["transcripts"])

JobIdPath = Annotated[uuid.UUID, Path(description="工作 ID")]
SegmentIdPath = Annotated[int, Path(description="句子 ID（64 位元整數）")]
SpeakerIdPath = Annotated[uuid.UUID, Path(description="語者 ID")]
LimitQuery = Annotated[int, Query(ge=1, le=2000, description="每次取幾句")]
OffsetQuery = Annotated[int, Query(ge=0)]


@router.get("/{job_id}/transcript", response_model=TranscriptOut, summary="逐字稿")
def get_transcript(
    job_id: JobIdPath,
    user: CurrentUser,
    db: DbSession,
    limit: LimitQuery = 500,
    offset: OffsetQuery = 0,
) -> dict:
    """`status ≠ 'succeeded'` 時 `segments` 為空陣列，不回 404 —— 前端據 `status`
    決定顯示進度視圖還是逐字稿（API.md §7.1）。語者一律回完整清單。"""
    job = jobs_service.get_job_or_404(db, job_id, user)
    speakers = transcripts_service.list_speakers(db, job.id)

    if job.status != JobStatus.succeeded:
        return transcript_out(
            job, speakers, [], total_segments=0, limit=limit, offset=offset
        )

    total = transcripts_service.count_segments(db, job.id)
    segments = transcripts_service.list_segments(
        db, job.id, limit=limit, offset=offset
    )
    return transcript_out(
        job, speakers, segments, total_segments=total, limit=limit, offset=offset
    )


@router.patch(
    "/{job_id}/segments/{segment_id}", response_model=SegmentOut, summary="編輯一句"
)
def update_segment(
    job_id: JobIdPath,
    segment_id: SegmentIdPath,
    payload: SegmentUpdateIn,
    user: CurrentUser,
    db: DbSession,
) -> dict:
    """時間戳不可改：傳入 `start_ms` / `end_ms` 會被 `extra="forbid"` 擋成 422。"""
    job = jobs_service.get_job_or_404(db, job_id, user)
    segment = transcripts_service.update_segment(
        db,
        job,
        segment_id,
        fields=set(payload.model_fields_set),
        text=payload.text,
        speaker_id=payload.speaker_id,
        editor=user,
    )
    return segment_out(segment)


@router.post(
    "/{job_id}/segments/bulk", response_model=SegmentBulkOut, summary="批次編輯句子"
)
def bulk_update_segments(
    job_id: JobIdPath, payload: SegmentBulkIn, user: CurrentUser, db: DbSession
) -> dict:
    """整批在同一個交易內處理，任一筆失敗則全部回滾（API.md §7.3）。"""
    job = jobs_service.get_job_or_404(db, job_id, user)
    segments = transcripts_service.bulk_update_segments(
        db, job, payload.updates, editor=user
    )
    return {
        "updated": len(segments),
        "segments": [segment_out(segment) for segment in segments],
    }


@router.patch(
    "/{job_id}/speakers/{speaker_id}", response_model=SpeakerOut, summary="語者改名"
)
def rename_speaker(
    job_id: JobIdPath,
    speaker_id: SpeakerIdPath,
    payload: SpeakerUpdateIn,
    user: CurrentUser,
    db: DbSession,
) -> dict:
    """一次 `UPDATE`，不會動到任何 segment。傳 `null` 還原成顯示原始 `label`。"""
    job = jobs_service.get_job_or_404(db, job_id, user)
    speaker = transcripts_service.rename_speaker(
        db, job, speaker_id, payload.display_name
    )
    return speaker_out(speaker)


@router.get(
    "/{job_id}/export",
    summary="匯出 Markdown",
    response_class=Response,
    responses={200: {"content": {"text/markdown": {}}}},
)
def export_transcript(
    job_id: JobIdPath,
    user: CurrentUser,
    db: DbSession,
    format: Annotated[Literal["md"], Query(description="目前只接受 md")] = "md",
) -> Response:
    """只有 `succeeded` 的工作可以匯出（API.md §8.1）。"""
    job = jobs_service.get_job_or_404(db, job_id, user)
    transcripts_service.require_succeeded(job)

    body = export_service.render_markdown(
        job,
        transcripts_service.list_speakers(db, job.id),
        transcripts_service.all_segments(db, job.id),
    )
    filename = export_service.export_filename(job, format)
    return Response(
        content=body,
        media_type="text/markdown; charset=utf-8",
        headers={
            "Content-Disposition": export_service.content_disposition(filename),
        },
    )
