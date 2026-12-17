"""Markdown 匯出（API.md §8）。"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from urllib.parse import quote

import pytest
from fastapi.testclient import TestClient

from jobs_utils import API, succeeded_job, upload_queued_job
from keyasr.db.models import TranscriptionJob, TranscriptSegment, TranscriptSpeaker
from keyasr.services import export as export_service
from keyasr.settings import settings

SPEAKER_A = uuid.UUID("b2c40000-0000-0000-0000-000000000000")
SPEAKER_B = uuid.UUID("d8e10000-0000-0000-0000-000000000000")


@pytest.fixture()
def sample() -> tuple[TranscriptionJob, list[TranscriptSpeaker], list[TranscriptSegment]]:
    job = TranscriptionJob(
        id=uuid.UUID("3f2b0000-0000-0000-0000-000000000000"),
        title="九月部門會議",
        original_filename="2026-09-17 部門會議.mp4",
        mime_type="video/mp4",
        size_bytes=734003200,
        duration_ms=4_521_000,
        detected_language="zh-TW",
        model="mai-transcribe-2",
        created_at=datetime(2026, 9, 17, 7, 4, 12, tzinfo=timezone.utc),
    )
    speakers = [
        TranscriptSpeaker(id=SPEAKER_A, job_id=job.id, label="SPEAKER_00",
                          display_name="王經理", seq=0),
        TranscriptSpeaker(id=SPEAKER_B, job_id=job.id, label="SPEAKER_01",
                          display_name=None, seq=1),
    ]
    segments = [
        TranscriptSegment(id=1, job_id=job.id, seq=0, start_ms=3120, end_ms=8940,
                          speaker_id=SPEAKER_A, text="今天想跟大家聊一下第三季的進度。"),
        TranscriptSegment(id=2, job_id=job.id, seq=1, start_ms=9100, end_ms=11000,
                          speaker_id=SPEAKER_A, text="先請各線負責人各給三分鐘。"),
        TranscriptSegment(id=3, job_id=job.id, seq=2, start_ms=12010, end_ms=17800,
                          speaker_id=SPEAKER_B, text="好的，我先報告目前的完成度。"),
        TranscriptSegment(id=4, job_id=job.id, seq=3, start_ms=4_521_000, end_ms=4_521_500,
                          speaker_id=None, text="（掌聲）"),
    ]
    return job, speakers, segments


EXPECTED = """# 九月部門會議

- **來源檔案：** 2026-09-17 部門會議.mp4
- **時長：** 01:15:21
- **語言：** zh-TW
- **模型：** mai-transcribe-2
- **建立時間：** 2026-09-17 15:04 (UTC+8)
- **匯出時間：** 2026-09-17 16:30 (UTC+8)

---

**[00:00:03] 王經理**

今天想跟大家聊一下第三季的進度。 先請各線負責人各給三分鐘。

**[00:00:12] SPEAKER_01**

好的，我先報告目前的完成度。

**[01:15:21]**

（掌聲）
"""


def test_render_markdown_exact(sample) -> None:
    """連續同語者合併、`display_name ?? label`、無語者只留時間戳、結尾一個換行。"""
    job, speakers, segments = sample
    output = export_service.render_markdown(
        job,
        speakers,
        segments,
        exported_at=datetime(2026, 9, 17, 8, 30, 0, tzinfo=timezone.utc),
    )
    assert output == EXPECTED
    assert output.endswith("\n")
    assert not output.endswith("\n\n")


def test_timestamp_floors_to_second() -> None:
    assert export_service.timestamp(0) == "00:00:00"
    assert export_service.timestamp(3999) == "00:00:03"
    assert export_service.timestamp(4_521_999) == "01:15:21"  # 超過一小時不切成 75:21


def test_export_filename_is_rfc5987(sample) -> None:
    job, _, _ = sample
    filename = export_service.export_filename(job)
    assert filename == "九月部門會議.md"
    header = export_service.content_disposition(filename)
    assert header == f"attachment; filename*=UTF-8''{quote(filename, safe='')}"
    assert "%E4%B9%9D" in header


def test_export_filename_strips_path_separators() -> None:
    job = TranscriptionJob(title="a/b:c", original_filename="x.wav", mime_type="audio/wav", size_bytes=1)
    assert export_service.export_filename(job) == "a_b_c.md"


# ── 端點 ──────────────────────────────────────────────────────────────


def test_export_endpoint(client: TestClient, alice_headers: dict) -> None:
    job = succeeded_job(client, alice_headers, title="九月部門會議")
    resp = client.get(f"{API}/jobs/{job['id']}/export?format=md", headers=alice_headers)

    assert resp.status_code == 200
    assert resp.headers["content-type"] == "text/markdown; charset=utf-8"
    assert resp.headers["content-disposition"] == (
        "attachment; filename*=UTF-8''"
        + quote("九月部門會議.md", safe="")
    )

    body = resp.text
    assert body.startswith("# 九月部門會議\n")
    assert f"- **模型：** {settings.TRANSCRIBE_MODEL}" in body
    assert "**[00:00:03] SPEAKER_00**" in body
    assert "今天想跟大家聊一下第三季的進度與風險，先請各線負責人各給三分鐘。" in body
    assert body.endswith("散會。\n")


def test_export_uses_speaker_display_name(
    client: TestClient, alice_headers: dict
) -> None:
    job = succeeded_job(client, alice_headers)
    speakers = client.get(
        f"{API}/jobs/{job['id']}/transcript", headers=alice_headers
    ).json()["speakers"]
    client.patch(
        f"{API}/jobs/{job['id']}/speakers/{speakers[0]['id']}",
        json={"display_name": "王經理"},
        headers=alice_headers,
    )
    body = client.get(f"{API}/jobs/{job['id']}/export", headers=alice_headers).text
    assert "**[00:00:03] 王經理**" in body
    assert "SPEAKER_00" not in body


def test_export_requires_succeeded(client: TestClient, alice_headers: dict) -> None:
    job = upload_queued_job(client, alice_headers)
    resp = client.get(f"{API}/jobs/{job['id']}/export", headers=alice_headers)
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "job_not_succeeded"


def test_export_rejects_other_formats(client: TestClient, alice_headers: dict) -> None:
    job = succeeded_job(client, alice_headers)
    resp = client.get(f"{API}/jobs/{job['id']}/export?format=srt", headers=alice_headers)
    assert resp.status_code == 422
