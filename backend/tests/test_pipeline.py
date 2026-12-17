"""假 pipeline 與 pipeline 工廠（CONVENTIONS「Fake pipeline」）。"""

from __future__ import annotations

import uuid
from decimal import Decimal
from pathlib import Path

import pytest

from keyasr.pipeline import get_pipeline
from keyasr.pipeline.base import PipelineCanceled, PipelineError
from keyasr.pipeline.fake import FakePipeline, stage_for
from keyasr.pipeline.openrouter import OpenRouterPipeline
from keyasr.settings import settings


def run(pipeline: FakePipeline, *, canceled: bool = False, progress: list | None = None):
    sink = progress if progress is not None else []
    return pipeline.run(
        job_id=uuid.UUID("11111111-2222-3333-4444-555555555555"),
        media_path=Path("/tmp/does-not-matter.wav"),
        language_hint="zh-TW",
        api_key="sk-ignored",
        on_progress=lambda pct, stage: sink.append((pct, stage)),
        is_canceled=lambda: canceled,
    )


def test_fake_pipeline_returns_fixed_demo_transcript() -> None:
    result = run(FakePipeline(0))

    assert len(result.segments) == 12
    assert len(result.speakers) == 3
    assert [s.label for s in result.speakers] == [
        "SPEAKER_00",
        "SPEAKER_01",
        "SPEAKER_02",
    ]
    assert [s.seq for s in result.speakers] == [0, 1, 2]
    assert [s.seq for s in result.segments] == list(range(12))
    assert result.segments[0].start_ms == 3120
    assert result.segments[0].end_ms == 8940
    assert result.segments[0].speaker_label == "SPEAKER_00"
    assert result.segments[-1].text == "散會。"
    assert result.detected_language == "zh-TW"
    assert result.cost_usd == Decimal("0.500000")
    assert result.generation_id == "fake-11111111-2222-3333-4444-555555555555"
    assert all(0.9 <= (s.confidence or 0) < 1 for s in result.segments)


def test_fake_pipeline_reports_progress_and_stages() -> None:
    progress: list[tuple[int, str]] = []
    run(FakePipeline(0), progress=progress)
    assert progress == []  # 0 秒就不 tick

    assert stage_for(0) == "uploading_to_openrouter"
    assert stage_for(29) == "uploading_to_openrouter"
    assert stage_for(30) == "transcribing"
    assert stage_for(69) == "transcribing"
    assert stage_for(70) == "diarizing"
    assert stage_for(94) == "diarizing"
    assert stage_for(95) == "writing_segments"
    assert stage_for(99) == "writing_segments"


def test_fake_pipeline_ticks_once_per_second() -> None:
    progress: list[tuple[int, str]] = []
    run(FakePipeline(1), progress=progress)
    assert progress == [(0, "uploading_to_openrouter")]


def test_fake_pipeline_raises_when_canceled() -> None:
    with pytest.raises(PipelineCanceled):
        run(FakePipeline(1), canceled=True)
    # 0 秒版本也要在回傳前檢查一次
    with pytest.raises(PipelineCanceled):
        run(FakePipeline(0), canceled=True)


def test_get_pipeline_reads_setting(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "PIPELINE_IMPL", "fake")
    monkeypatch.setattr(settings, "FAKE_PIPELINE_SECONDS", 7)
    pipeline = get_pipeline()
    assert isinstance(pipeline, FakePipeline)
    assert pipeline.total_seconds == 7

    monkeypatch.setattr(settings, "PIPELINE_IMPL", "openrouter")
    assert isinstance(get_pipeline(), OpenRouterPipeline)

    monkeypatch.setattr(settings, "PIPELINE_IMPL", "nope")
    with pytest.raises(ValueError, match="PIPELINE_IMPL"):
        get_pipeline()


def test_pipeline_error_carries_code() -> None:
    error = PipelineError("upstream_error", "OpenRouter 逾時")
    assert error.code == "upstream_error"
    assert error.message == "OpenRouter 逾時"
    assert error.cost_usd is None

    spent = PipelineError("insufficient_credits", "餘額不足", cost_usd=Decimal("0.05"))
    assert spent.cost_usd == Decimal("0.05")


def test_default_pipeline_is_the_real_one() -> None:
    """沒設 PIPELINE_IMPL 就跑真的轉檔；fake 只給測試／展示，要明確指定（conftest 就是這樣做）。"""
    from keyasr.settings import Settings

    assert Settings.model_fields["PIPELINE_IMPL"].default == "openrouter"
