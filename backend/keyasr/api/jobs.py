"""Job 與上傳端點（API.md §5、§6）。

**宣告順序很重要**：`GET /jobs/status` 必須寫在 `GET /jobs/{job_id}` 之前，
否則 `status` 會被當成 `job_id` 去解析 UUID，端點回 422 而不是預期的結果
（API.md §6.3 的警告，只在執行期才會出現，所以測試有涵蓋）。
"""

from __future__ import annotations

import uuid
from typing import Annotated, Literal

from fastapi import Depends, Path, Query, Request, Response, status

from keyasr.api.deps import (
    ClientIp,
    CurrentUser,
    DbSession,
    PageParam,
    PageSizeParam,
    jobs_status_rate_limit,
    normalize_search,
    protected_router,
)
from keyasr.db.models import JobStatus
from keyasr.schemas.jobs import (
    ChunkAckOut,
    JobCompleteIn,
    JobCreateIn,
    JobCreateOut,
    JobListOut,
    JobOut,
    JobStatusListOut,
    JobUpdateIn,
    chunk_ack_out,
    job_out,
    job_status_out,
    upload_out,
)
from keyasr.services import audit
from keyasr.services import jobs as jobs_service
from keyasr.services import upload as upload_service

router = protected_router(prefix="/jobs", tags=["jobs"])

JobIdPath = Annotated[uuid.UUID, Path(description="工作 ID")]
ChunkIndexPath = Annotated[int, Path(description="分塊索引，從 0 起算")]
SortField = Literal["created_at", "title", "duration_ms", "actual_cost_usd"]


# ── 建立與列表 ────────────────────────────────────────────────────────


@router.post(
    "",
    response_model=JobCreateOut,
    status_code=status.HTTP_201_CREATED,
    summary="建立工作並取得分塊參數",
)
def create_job(payload: JobCreateIn, user: CurrentUser, db: DbSession) -> dict:
    """建立 `awaiting_upload` 的 job。

    此時就把粗估成本寫進 `estimated_cost_usd`（API.md §5.1）；
    `POST /jobs/{id}/complete` 會用 probe 出的真實時長覆寫。
    """
    job = upload_service.create_job(db, user, payload)
    db.commit()
    db.refresh(job)
    return {"job": job_out(job), "upload": upload_out(job)}


@router.get("", response_model=JobListOut, summary="工作列表")
def list_jobs(
    user: CurrentUser,
    db: DbSession,
    status_filter: Annotated[
        list[JobStatus] | None, Query(alias="status", description="可重複以表示聯集")
    ] = None,
    q: Annotated[str | None, Query(description="標題關鍵字，最少 2 字元")] = None,
    sort: Annotated[SortField, Query()] = "created_at",
    order: Annotated[Literal["asc", "desc"], Query()] = "desc",
    page: PageParam = 1,
    page_size: PageSizeParam = 20,
) -> dict:
    """只列出自己的工作（管理者也一樣）；`?owner_id=` 之類的參數一律忽略。"""
    items, total = jobs_service.list_jobs(
        db,
        statuses=status_filter,
        owner_id=user.id,
        q=normalize_search(q),
        sort=sort,
        order=order,
        page=page,
        page_size=page_size,
    )
    return {
        "items": [job_out(job) for job in items],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


# ⚠️ 必須宣告在 `GET /{job_id}` 之前（API.md §6.3）
@router.get(
    "/status",
    response_model=JobStatusListOut,
    dependencies=[Depends(jobs_status_rate_limit)],
    summary="輪詢用的精簡狀態（批次）",
)
def jobs_status(
    user: CurrentUser,
    db: DbSession,
    ids: Annotated[
        str | None, Query(description="逗號分隔的工作 ID，上限 100 個")
    ] = None,
) -> dict:
    """查無或已軟刪除的 id 靜默略過 —— 輪詢期間有人刪了某筆不該讓整批失敗。"""
    job_ids = jobs_service.parse_status_ids(ids)
    return {"items": [job_status_out(job) for job in jobs_service.statuses_for(db, job_ids, user.id)]}


# ── 分塊上傳 ──────────────────────────────────────────────────────────


@router.put(
    "/{job_id}/chunks/{index}",
    response_model=ChunkAckOut,
    summary="上傳一個分塊（可亂序、可重送）",
)
async def upload_chunk(
    job_id: JobIdPath,
    index: ChunkIndexPath,
    request: Request,
    user: CurrentUser,
    db: DbSession,
) -> dict:
    """`application/octet-stream`；冪等，重送同一塊會覆寫並回相同結果。"""
    job = jobs_service.get_job_or_404(db, job_id, user)
    data = await request.body()
    upload_service.store_chunk(db, job, index, data)
    db.commit()
    return chunk_ack_out(job)


@router.post(
    "/{job_id}/complete", response_model=JobOut, summary="完成上傳並入佇列"
)
def complete_upload(
    job_id: JobIdPath, payload: JobCompleteIn, user: CurrentUser, db: DbSession
) -> dict:
    """校驗分塊 → checksum → ffprobe → 精算成本 → `queued`（API.md §5.3）。"""
    job = jobs_service.get_job_or_404(db, job_id, user)
    upload_service.complete_upload(db, job, payload.checksum_sha256)
    return job_out(job)


@router.delete(
    "/{job_id}/upload",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="中止上傳",
)
def abort_upload(job_id: JobIdPath, user: CurrentUser, db: DbSession) -> Response:
    job = jobs_service.get_job_or_404(db, job_id, user)
    upload_service.abort_upload(db, job)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ── 單筆 job ──────────────────────────────────────────────────────────


@router.get("/{job_id}", response_model=JobOut, summary="工作明細")
def get_job(job_id: JobIdPath, user: CurrentUser, db: DbSession) -> dict:
    return job_out(jobs_service.get_job_or_404(db, job_id, user))


@router.patch("/{job_id}", response_model=JobOut, summary="更新工作（目前只有標題）")
def update_job(
    job_id: JobIdPath, payload: JobUpdateIn, user: CurrentUser, db: DbSession
) -> dict:
    job = jobs_service.get_job_or_404(db, job_id, user)
    return job_out(jobs_service.update_title(db, job, payload.title))


@router.post("/{job_id}/retry", response_model=JobOut, summary="重試失敗的工作")
def retry_job(job_id: JobIdPath, user: CurrentUser, db: DbSession) -> dict:
    """只有 `failed` 且媒體還在的工作可以重跑。"""
    job = jobs_service.get_job_or_404(db, job_id, user)
    return job_out(jobs_service.retry_job(db, job))


@router.post("/{job_id}/cancel", response_model=JobOut, summary="取消工作")
def cancel_job(
    job_id: JobIdPath, user: CurrentUser, db: DbSession, response: Response
) -> dict:
    """`processing` 的工作回 `202`，不等 worker；worker 在下一個檢查點停止。"""
    job = jobs_service.get_job_or_404(db, job_id, user)
    if jobs_service.cancel_job(db, job):
        response.status_code = status.HTTP_202_ACCEPTED
    return job_out(job)


@router.delete(
    "/{job_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="軟刪除工作",
)
def delete_job(
    job_id: JobIdPath, user: CurrentUser, db: DbSession, ip: ClientIp
) -> Response:
    """只有擁有者本人。軟刪除後列表與查詢都看不到（API.md §6.7）。"""
    job = jobs_service.get_job_or_404(db, job_id, user)
    jobs_service.soft_delete(db, job)
    audit.record(
        db,
        actor_id=user.id,
        action=audit.ACTION_JOB_DELETE,
        target_type="job",
        target_id=job.id,
        detail={"title": job.title, "status": job.status.value},
        client_ip=ip,
    )
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
