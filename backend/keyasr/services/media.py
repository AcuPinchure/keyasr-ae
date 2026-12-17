"""暫存媒體檔的路徑、寫入、探測與刪除（DB.md §6）。

原始媒體只活到 job 結束：清理動作就是刪檔 + `storage_path = NULL` +
`media_deleted_at = now()`，逐字稿與帳務完全不受影響（DB.md §1 第 2 點）。

`storage_path` 存**相對路徑**（`2026/09/17/<job_id>.mp4`），根目錄由 `MEDIA_ROOT`
決定 —— 換掛載點時不必動資料庫。
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import shutil
import subprocess
import uuid
from datetime import datetime
from pathlib import Path

from keyasr.db.models import TranscriptionJob
from keyasr.settings import settings
from keyasr.utils.serialization import utcnow

logger = logging.getLogger("keyasr.media")

#: 可用空間至少要是檔案大小的兩倍才接受新上傳（API.md §5.1 的 503）
DISK_HEADROOM_FACTOR = 2

#: ffprobe 的逾時（秒）。正常情況下只讀 container header，不會跑太久。
PROBE_TIMEOUT_SECONDS = 60

_SAFE_EXT = re.compile(r"^\.[A-Za-z0-9]{1,12}$")
_HASH_CHUNK = 1024 * 1024


class MediaProbeError(Exception):
    """ffprobe 無法取得時長 —— 對應 API 的 `400 unreadable_media`。"""


# ── 路徑 ──────────────────────────────────────────────────────────────


def media_root() -> Path:
    return settings.media_root


def ensure_media_root() -> Path:
    root = media_root()
    root.mkdir(parents=True, exist_ok=True)
    return root


def build_storage_path(
    job_id: uuid.UUID, original_filename: str, *, now: datetime | None = None
) -> str:
    """`YYYY/MM/DD/<job_id><ext>`。副檔名不合法（含路徑字元等）時直接捨棄。"""
    moment = now or utcnow()
    ext = Path(original_filename).suffix
    if not _SAFE_EXT.match(ext):
        ext = ""
    return f"{moment:%Y/%m/%d}/{job_id}{ext.lower()}"


def resolve(storage_path: str | None) -> Path | None:
    """相對路徑 → 絕對路徑。跳出 `MEDIA_ROOT` 的路徑一律視為不存在。"""
    if not storage_path:
        return None
    root = media_root().resolve()
    candidate = (root / storage_path).resolve()
    if candidate != root and root not in candidate.parents:
        logger.error("storage_path 逸出 MEDIA_ROOT，忽略：%s", storage_path)
        return None
    return candidate


def job_media_path(job: TranscriptionJob) -> Path | None:
    return resolve(job.storage_path)


# ── 空間 ──────────────────────────────────────────────────────────────


def has_disk_space(size_bytes: int) -> bool:
    """`MEDIA_ROOT` 可用空間是否有 `size_bytes` 的兩倍（API.md §5.1）。"""
    try:
        usage = shutil.disk_usage(ensure_media_root())
    except OSError:  # pragma: no cover - 掛載點異常
        logger.exception("無法取得 MEDIA_ROOT 的磁碟用量")
        return False
    return usage.free >= size_bytes * DISK_HEADROOM_FACTOR


# ── 寫入 ──────────────────────────────────────────────────────────────


def write_chunk(path: Path, offset: int, data: bytes) -> None:
    """把一塊寫到指定位移。

    用 `os.pwrite` 而不是 append：分塊可亂序、可併發、可重送（API.md §5.2），
    檔案會先是稀疏檔，最後一塊寫完後大小恰好等於 `size_bytes`。
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT, 0o644)
    try:
        written = 0
        while written < len(data):
            written += os.pwrite(fd, data[written:], offset + written)
    finally:
        os.close(fd)


def sha256_hex(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while chunk := handle.read(_HASH_CHUNK):
            digest.update(chunk)
    return digest.hexdigest()


# ── 刪除 ──────────────────────────────────────────────────────────────


def unlink_quietly(path: Path | None) -> bool:
    if path is None:
        return False
    try:
        path.unlink()
        return True
    except FileNotFoundError:
        return False
    except OSError:  # pragma: no cover - 權限 / IO 問題
        logger.exception("刪除媒體檔失敗：%s", path)
        return False


def delete_media(job: TranscriptionJob) -> bool:
    """刪檔並標記媒體已清除。**不 commit**，由呼叫端的交易一起提交。

    找不到檔案不算錯 —— worker 與清理排程都可能已經先刪過。
    """
    removed = unlink_quietly(job_media_path(job))
    if job.storage_path is not None:
        job.storage_path = None
        job.media_deleted_at = utcnow()
    return removed


def discard_upload_file(job: TranscriptionJob) -> None:
    """checksum 不符時：刪掉半成品但**保留 `storage_path`**，讓使用者重傳。"""
    unlink_quietly(job_media_path(job))
    job.upload_received_chunks = []
    job.upload_received_bytes = 0


# ── 探測 ──────────────────────────────────────────────────────────────


def probe_duration_ms(path: Path) -> int:
    """`ffprobe -v error -show_entries format=duration -of json`（API.md §5.3 第 3 步）。

    沒有真實時長就無法精算成本，所以這一步是硬性需求，失敗直接視為不可轉檔。
    """
    binary = shutil.which("ffprobe") or "ffprobe"
    cmd = [
        binary,
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "json",
        str(path),
    ]
    try:
        proc = subprocess.run(  # noqa: S603 - 參數全由本程式組出
            cmd, capture_output=True, timeout=PROBE_TIMEOUT_SECONDS, check=False
        )
    except FileNotFoundError as exc:
        raise MediaProbeError("找不到 ffprobe 執行檔") from exc
    except subprocess.TimeoutExpired as exc:
        raise MediaProbeError("ffprobe 逾時") from exc

    if proc.returncode != 0:
        raise MediaProbeError(
            f"ffprobe 失敗（returncode={proc.returncode}）："
            f"{proc.stderr.decode('utf-8', 'replace').strip()[:200]}"
        )

    try:
        payload = json.loads(proc.stdout.decode("utf-8", "replace") or "{}")
        raw = payload.get("format", {}).get("duration")
        duration_ms = int(round(float(raw) * 1000))
    except (ValueError, TypeError, AttributeError) as exc:
        raise MediaProbeError("ffprobe 沒有回報可用的時長") from exc

    if duration_ms <= 0:
        raise MediaProbeError("媒體時長為 0")
    return duration_ms
