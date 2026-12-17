"""Job 與上傳的請求模型 / 回應序列化（API.md §5、§6）。

序列化函式（`job_out()` 等）刻意放在 schema 模組裡：它們產出的 dict 就是
`response_model` 宣告的形狀，兩者放在一起才不會各改各的。

金額一律六位小數字串、時間一律 `…Z`、音訊時間軸一律毫秒整數（API.md §1）。
"""

from __future__ import annotations

import math
import uuid
from typing import Annotated, Any, Literal

from pydantic import Field, StringConstraints

from keyasr.db.models import JobStatus, TranscriptionJob, User
from keyasr.schemas.common import RequestModel, ResponseModel
from keyasr.utils.serialization import iso_z, money

# ── 欄位型別 ──────────────────────────────────────────────────────────

Title = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)
]
Filename = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=512)
]
MimeType = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)
]
LanguageTag = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=2, max_length=32)
]
Sha256Hex = Annotated[str, StringConstraints(pattern=r"^[0-9a-fA-F]{64}$")]
#: verbatim = 照實逐字（含贅字）；clean = 移除贅字
TranscribeStyle = Literal["verbatim", "clean"]

#: `error_code` → 預設訊息。Job 上的 `error_message` 為空時的後援（API.md §6.2）。
ERROR_MESSAGES: dict[str, str] = {
    "upstream_error": "轉檔服務回應錯誤或逾時，可以重試。",
    "unreadable_media": "媒體檔無法解碼，請確認檔案是否完整。",
    "worker_lost": "轉檔程序在處理途中中斷（多半是服務重啟），可以重試。",
    "internal_error": "發生未預期的錯誤，可以重試。",
    "openrouter_key_missing": "尚未設定 OpenRouter key，請先到設定頁填入。",
    "openrouter_key_invalid": "OpenRouter key 無效或已被撤銷，請到設定頁更換。",
    "insufficient_credits": "OpenRouter 帳戶餘額不足，儲值後按重試。",
    "key_limit_exceeded": "這把 key 的額度上限已用完，到 OpenRouter 調高上限後按重試。",
}


# ── 請求 ──────────────────────────────────────────────────────────────


class JobCreateIn(RequestModel):
    """`POST /jobs`（API.md §5.1）。"""

    original_filename: Filename
    mime_type: MimeType
    size_bytes: Annotated[int, Field(gt=0)]
    #: 省略時取 `original_filename` 去副檔名
    title: Title | None = None
    #: 省略或 `null` 代表交給模型自動偵測
    language_hint: LanguageTag | None = None
    transcribe_style: TranscribeStyle = "verbatim"
    #: 必填；空陣列代表不使用詞彙表
    dictionary_group_ids: list[uuid.UUID]


class JobCompleteIn(RequestModel):
    """`POST /jobs/{id}/complete`（API.md §5.3）。checksum 選填但強烈建議。"""

    checksum_sha256: Sha256Hex | None = None


class JobUpdateIn(RequestModel):
    """`PATCH /jobs/{id}`（API.md §6.4）。目前只開放 `title`。"""

    title: Title


# ── 回應 ──────────────────────────────────────────────────────────────


class JobOwnerOut(ResponseModel):
    id: str
    username: str
    display_name: str


class JobErrorOut(ResponseModel):
    code: str
    message: str


class JobUploadOut(ResponseModel):
    """僅 `status = 'awaiting_upload'` 時出現（API.md §5.1、§6.2）。"""

    chunk_size: int
    chunk_count: int
    #: 已收到的分塊索引；斷點續傳時前端只補缺的塊
    received_chunks: list[int]
    expires_at: str | None


class JobOut(ResponseModel):
    """完整的 job 物件（API.md §6.2）。"""

    id: str
    title: str
    status: JobStatus
    progress_pct: int
    progress_stage: str | None

    owner: JobOwnerOut

    original_filename: str
    mime_type: str
    size_bytes: int
    duration_ms: int | None
    language_hint: str | None
    detected_language: str | None
    #: 建立當下啟用的詞彙快照（keyword biasing）
    phrases: list[str]
    #: 建立當下所選群組的快照 `[{"id", "name"}]`
    dictionary_groups: list[dict[str, str]]
    transcribe_style: TranscribeStyle

    model: str
    estimated_cost_usd: str | None
    actual_cost_usd: str | None

    speaker_count: int | None
    segment_count: int | None

    media_available: bool
    can_retry: bool
    error: JobErrorOut | None

    upload: JobUploadOut | None

    queued_at: str | None
    started_at: str | None
    finished_at: str | None
    created_at: str
    updated_at: str


class JobCreateOut(ResponseModel):
    """`POST /jobs` 的 201 回應（API.md §5.1）。"""

    job: JobOut
    upload: JobUploadOut


class JobListOut(ResponseModel):
    items: list[JobOut]
    total: int
    page: int
    page_size: int


class ChunkAckOut(ResponseModel):
    """`PUT /jobs/{id}/chunks/{index}` 的回應（API.md §5.2）。

    注意 `received_chunks` 在這裡是**數量**，在 job 物件的 `upload` 區塊裡是**索引陣列**
    —— 兩者都照 API.md 的範例。
    """

    received_chunks: int
    chunk_count: int
    received_bytes: int
    size_bytes: int


class JobStatusItemOut(ResponseModel):
    """輪詢專用的精簡欄位（API.md §6.3）。"""

    id: str
    status: JobStatus
    progress_pct: int
    progress_stage: str | None
    updated_at: str


class JobStatusListOut(ResponseModel):
    items: list[JobStatusItemOut]


# ── 序列化 ────────────────────────────────────────────────────────────


def chunk_count(size_bytes: int, chunk_size: int) -> int:
    """總分塊數；最後一塊可以比 `chunk_size` 短。"""
    if chunk_size <= 0:
        return 0
    return max(1, math.ceil(size_bytes / chunk_size))


def owner_out(user: User) -> dict[str, Any]:
    return {
        "id": str(user.id),
        "username": user.username,
        "display_name": user.display_name,
    }


def upload_out(job: TranscriptionJob) -> dict[str, Any] | None:
    """只有 `awaiting_upload` 的 job 有上傳區塊，其餘為 `null`（API.md §6.2）。"""
    if job.status != JobStatus.awaiting_upload:
        return None
    size = job.upload_chunk_size or 0
    return {
        "chunk_size": size,
        "chunk_count": chunk_count(job.size_bytes, size),
        "received_chunks": sorted(job.upload_received_chunks or []),
        "expires_at": iso_z(job.upload_expires_at),
    }


def error_out(job: TranscriptionJob) -> dict[str, Any] | None:
    if job.status != JobStatus.failed or not job.error_code:
        return None
    message = job.error_message or ERROR_MESSAGES.get(
        job.error_code, "轉檔失敗，請稍後再試。"
    )
    return {"code": job.error_code, "message": message}


def job_out(job: TranscriptionJob) -> dict[str, Any]:
    """API.md §6.2 的 job 物件。`media_available` / `can_retry` 是衍生欄位。"""
    return {
        "id": str(job.id),
        "title": job.title,
        "status": job.status.value,
        "progress_pct": job.progress_pct,
        "progress_stage": job.progress_stage,
        "owner": owner_out(job.owner),
        "original_filename": job.original_filename,
        "mime_type": job.mime_type,
        "size_bytes": job.size_bytes,
        "duration_ms": job.duration_ms,
        "language_hint": job.language_hint,
        "detected_language": job.detected_language,
        "phrases": list(job.phrases or []),
        "dictionary_groups": list(job.dictionary_groups or []),
        "transcribe_style": job.transcribe_style,
        "model": job.model,
        "estimated_cost_usd": money(job.estimated_cost_usd),
        "actual_cost_usd": money(job.actual_cost_usd),
        "speaker_count": job.speaker_count,
        "segment_count": job.segment_count,
        "media_available": job.media_available,
        "can_retry": job.can_retry,
        "error": error_out(job),
        "upload": upload_out(job),
        "queued_at": iso_z(job.queued_at),
        "started_at": iso_z(job.started_at),
        "finished_at": iso_z(job.finished_at),
        "created_at": iso_z(job.created_at),
        "updated_at": iso_z(job.updated_at),
    }


def job_status_out(job: TranscriptionJob) -> dict[str, Any]:
    """`GET /jobs/status` 的一筆（API.md §6.3）。欄位刻意極少。"""
    return {
        "id": str(job.id),
        "status": job.status.value,
        "progress_pct": job.progress_pct,
        "progress_stage": job.progress_stage,
        "updated_at": iso_z(job.updated_at),
    }


def chunk_ack_out(job: TranscriptionJob) -> dict[str, Any]:
    size = job.upload_chunk_size or 0
    return {
        "received_chunks": len(job.upload_received_chunks or []),
        "chunk_count": chunk_count(job.size_bytes, size),
        "received_bytes": job.upload_received_bytes,
        "size_bytes": job.size_bytes,
    }
