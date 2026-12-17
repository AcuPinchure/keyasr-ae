"""每小時的清理排程（DB.md §6）。

三件事：

1. `awaiting_upload` 且超過 `upload_expires_at` → `canceled` 並刪暫存檔；
2. `failed` 且超過 `finished_at + RETRY_WINDOW_HOURS` → 刪媒體（重試視窗已過）；
3. 孤兒檔案 —— 磁碟上有、資料庫查不到對應 `storage_path` 的檔案（多半來自寫到一半
   就斷電），以 mtime 超過 48 小時為門檻刪除。
"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass, field
from datetime import timedelta
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from keyasr.db.models import JobStatus, TranscriptionJob
from keyasr.db.session import session_scope
from keyasr.services import media
from keyasr.settings import settings
from keyasr.utils.serialization import utcnow

logger = logging.getLogger("keyasr.worker.gc")

#: 清理間隔（秒）
GC_INTERVAL_SECONDS = 3600

#: 孤兒檔案的年齡門檻（小時）
ORPHAN_AGE_HOURS = 48


@dataclass
class GcReport:
    expired_uploads: int = 0
    released_media: int = 0
    orphan_files: int = 0
    errors: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, int]:
        return {
            "expired_uploads": self.expired_uploads,
            "released_media": self.released_media,
            "orphan_files": self.orphan_files,
        }


def expire_uploads(db: Session, report: GcReport) -> None:
    now = utcnow()
    jobs = db.scalars(
        select(TranscriptionJob).where(
            TranscriptionJob.status == JobStatus.awaiting_upload,
            TranscriptionJob.upload_expires_at.is_not(None),
            TranscriptionJob.upload_expires_at < now,
        )
    ).all()
    for job in jobs:
        job.status = JobStatus.canceled
        job.finished_at = now
        media.delete_media(job)
        report.expired_uploads += 1
    if jobs:
        logger.info("清理：%s 筆逾期未完成的上傳轉為 canceled", len(jobs))


def release_failed_media(db: Session, report: GcReport) -> None:
    """失敗的 job 保留媒體供重試，逾期就清掉（之後重試會回 409 media_unavailable）。"""
    cutoff = utcnow() - timedelta(hours=settings.RETRY_WINDOW_HOURS)
    jobs = db.scalars(
        select(TranscriptionJob).where(
            TranscriptionJob.status == JobStatus.failed,
            TranscriptionJob.storage_path.is_not(None),
            TranscriptionJob.finished_at.is_not(None),
            TranscriptionJob.finished_at < cutoff,
        )
    ).all()
    for job in jobs:
        media.delete_media(job)
        report.released_media += 1
    if jobs:
        logger.info("清理：%s 筆逾期失敗工作的媒體已刪除", len(jobs))


def sweep_orphans(db: Session, report: GcReport) -> None:
    root = media.media_root()
    if not root.exists():
        return
    referenced = {
        path
        for path in db.scalars(
            select(TranscriptionJob.storage_path).where(
                TranscriptionJob.storage_path.is_not(None)
            )
        ).all()
        if path
    }
    cutoff = time.time() - ORPHAN_AGE_HOURS * 3600

    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        relative = str(path.relative_to(root))
        if relative in referenced:
            continue
        try:
            if path.stat().st_mtime >= cutoff:
                continue
        except OSError:  # pragma: no cover - 掃描途中被刪
            continue
        if media.unlink_quietly(path):
            report.orphan_files += 1

    _prune_empty_dirs(root)
    if report.orphan_files:
        logger.info("清理：刪除 %s 個孤兒媒體檔", report.orphan_files)


def _prune_empty_dirs(root: Path) -> None:
    for path in sorted(root.rglob("*"), key=lambda p: len(p.parts), reverse=True):
        if not path.is_dir():
            continue
        try:
            next(path.iterdir())
        except StopIteration:
            try:
                path.rmdir()
            except OSError:  # pragma: no cover
                pass
        except OSError:  # pragma: no cover
            continue


def run_gc_once(db: Session) -> GcReport:
    """跑一輪清理並 commit。測試直接呼叫這一個。"""
    report = GcReport()
    expire_uploads(db, report)
    release_failed_media(db, report)
    db.commit()
    sweep_orphans(db, report)
    db.commit()
    return report


def gc_loop(stop_event: threading.Event) -> None:
    """清理執行緒：啟動時先跑一次，之後每小時一次，任何例外都不能讓它死掉。"""
    logger.info("清理排程啟動（每 %s 秒一次）", GC_INTERVAL_SECONDS)
    while not stop_event.is_set():
        try:
            with session_scope() as db:
                report = run_gc_once(db)
            if any(report.to_dict().values()):
                logger.info("清理結果：%s", report.to_dict())
        except Exception:  # noqa: BLE001 - 迴圈永遠不能死
            logger.exception("清理排程發生例外")
        stop_event.wait(GC_INTERVAL_SECONDS)
    logger.info("清理排程已結束")
