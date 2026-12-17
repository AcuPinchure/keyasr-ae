"""Markdown 匯出（API.md §8）。

`render_markdown()` 是純函式（只吃 ORM 物件與時間，不碰 DB、不讀設定以外的東西），
所以可以直接對固定樣本做字串比對測試。
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from urllib.parse import quote
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from keyasr.db.models import TranscriptionJob, TranscriptSegment, TranscriptSpeaker
from keyasr.settings import settings
from keyasr.utils.serialization import utcnow

logger = logging.getLogger("keyasr.export")

#: 目前只支援 Markdown；參數保留是為了日後加 srt / vtt 時不必改路徑。
SUPPORTED_FORMATS = ("md",)

_UNSAFE_FILENAME = str.maketrans({c: "_" for c in '\\/:*?"<>|\r\n\t'})


def export_timezone() -> ZoneInfo | timezone:
    try:
        return ZoneInfo(settings.EXPORT_TIMEZONE)
    except (ZoneInfoNotFoundError, ValueError):  # pragma: no cover - 缺 tzdata 的環境
        logger.warning(
            "找不到時區 %s，中繼資料改用 UTC。", settings.EXPORT_TIMEZONE
        )
        return timezone.utc


def timestamp(ms: int) -> str:
    """`[HH:MM:SS]` 用的 `HH:MM:SS`，無條件捨去到秒；超過一小時仍是同一格式。"""
    total_seconds = max(0, ms) // 1000
    hours, remainder = divmod(total_seconds, 3600)
    minutes, seconds = divmod(remainder, 60)
    return f"{hours:02d}:{minutes:02d}:{seconds:02d}"


def offset_label(moment: datetime) -> str:
    """`(UTC+8)` / `(UTC+5:30)` / `(UTC)`。給人看的，不是給機器解析的。"""
    offset = moment.utcoffset() or timedelta(0)
    total_minutes = int(offset.total_seconds() // 60)
    if total_minutes == 0:
        return "UTC"
    sign = "+" if total_minutes > 0 else "-"
    hours, minutes = divmod(abs(total_minutes), 60)
    return f"UTC{sign}{hours}" if minutes == 0 else f"UTC{sign}{hours}:{minutes:02d}"


def local_time(value: datetime, tz: ZoneInfo | timezone) -> str:
    moment = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    moment = moment.astimezone(tz)
    return f"{moment:%Y-%m-%d %H:%M} ({offset_label(moment)})"


def speaker_display(speaker: TranscriptSpeaker | None) -> str | None:
    if speaker is None:
        return None
    return speaker.display_name or speaker.label


def export_filename(job: TranscriptionJob, fmt: str = "md") -> str:
    title = (job.title or "transcript").translate(_UNSAFE_FILENAME).strip()
    return f"{title or 'transcript'}.{fmt}"


def content_disposition(filename: str) -> str:
    """RFC 5987：標題幾乎一定是中文，只用 `filename=` 會在部分瀏覽器變亂碼。"""
    return f"attachment; filename*=UTF-8''{quote(filename, safe='')}"


def render_markdown(
    job: TranscriptionJob,
    speakers: list[TranscriptSpeaker],
    segments: list[TranscriptSegment],
    *,
    exported_at: datetime | None = None,
    tz: ZoneInfo | timezone | None = None,
) -> str:
    """API.md §8.2 的格式。連續同一語者的句子合併成一段，以空格相接。"""
    zone = tz or export_timezone()
    now = exported_at or utcnow()
    by_id = {speaker.id: speaker for speaker in speakers}

    lines: list[str] = [f"# {job.title}", ""]
    lines.append(f"- **來源檔案：** {job.original_filename}")
    lines.append(f"- **時長：** {timestamp(job.duration_ms or 0)}")
    lines.append(
        f"- **語言：** {job.detected_language or job.language_hint or '未知'}"
    )
    lines.append(f"- **模型：** {job.model}")
    lines.append(f"- **建立時間：** {local_time(job.created_at, zone)}")
    lines.append(f"- **匯出時間：** {local_time(now, zone)}")
    lines.append("")
    lines.append("---")

    # 只在語者切換時另起新的標頭，否則一小時的逐字稿會產出上千個標頭
    current_speaker: object = object()
    buffer: list[str] = []

    def flush() -> None:
        if buffer:
            lines.append(" ".join(buffer))
            buffer.clear()

    for segment in segments:
        if segment.speaker_id != current_speaker:
            flush()
            current_speaker = segment.speaker_id
            name = speaker_display(by_id.get(segment.speaker_id))
            stamp = f"[{timestamp(segment.start_ms)}]"
            header = f"**{stamp} {name}**" if name else f"**{stamp}**"
            lines.append("")
            lines.append(header)
            lines.append("")
        buffer.append(segment.text)
    flush()

    return "\n".join(lines) + "\n"
