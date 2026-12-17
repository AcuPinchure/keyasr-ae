"""真 pipeline 的編排層（keyasr/pipeline/openrouter.py）。

ffmpeg / VAD / HTTP / 聲紋全部換成假的，只驗編排：片段對應、跨片合併、標籤、成本、
取消檢查點、錯誤碼對應、進度單調。真正的聚類與組句程式碼不 patch。
"""

from __future__ import annotations

import uuid
from dataclasses import replace
from decimal import Decimal
from pathlib import Path

import numpy as np
import pytest

from keyasr.pipeline import openrouter as module
from keyasr.pipeline.base import (
    ERROR_INTERNAL,
    ERROR_UNREADABLE_MEDIA,
    ERROR_UPSTREAM,
    PipelineCanceled,
    PipelineError,
)
from keyasr.pipeline.mai.audio import SAMPLE_RATE, DecodeError
from keyasr.pipeline.mai.cloud import (
    MAI_TRANSCRIBE_2,
    ChunkTranscript,
    UpstreamError,
    UpstreamRejected,
    Word,
)
from keyasr.pipeline.openrouter import OpenRouterPipeline
from keyasr.services import pricing
from keyasr.settings import settings

JOB_ID = uuid.UUID("11111111-2222-3333-4444-555555555555")


class Recorder:
    """記下 transcribe_chunk 收到的每一次呼叫；依片序回不同的字。"""

    def __init__(self, per_chunk, *, raise_on: int | None = None, meta: dict | None = None):
        self.per_chunk = per_chunk
        self.raise_on = raise_on
        self.reject_with: int | None = None
        self.auth_headers: list[str] = []
        self.meta = meta or {}
        self.calls: list[dict] = []

    def __call__(self, client, model, mp3, duration, *, language, phrases=(), transcribe_style="verbatim"):
        index = len(self.calls)
        self.auth_headers.append(client.headers["Authorization"])
        self.calls.append(
            {"mp3": mp3, "duration": duration, "language": language, "model": model.name, "phrases": list(phrases),
             "transcribe_style": transcribe_style}
        )
        if self.raise_on == index and self.reject_with is not None:
            raise UpstreamRejected(self.reject_with, f"OpenRouter 請求失敗，HTTP {self.reject_with}：refused")
        if self.raise_on == index:
            raise UpstreamError("OpenRouter 請求失敗，HTTP 500：boom")
        return ChunkTranscript(
            words=self.per_chunk[index],
            generation_id=self.meta.get("id", [None] * 9)[index],
            language=self.meta.get("language"),
            cost_usd=self.meta.get("cost", [None] * 9)[index],
        )


def _two_chunk_words(index: int) -> list[Word]:
    """每片各兩個 local speaker；兩片之間刻意互換號碼，讓合併測試能驗證跨片對齊。"""
    if index == 0:
        return [Word(0.0, 1.0, "請發言。", 0), Word(2.0, 3.0, "謝謝。", 1)]
    return [Word(0.0, 1.0, "不客氣。", 1), Word(2.0, 3.0, "報告完畢。", 0)]


_A = np.array([1.0, 0.0, 0.0])
_B = np.array([0.0, 1.0, 0.0])


def _swap_aware_embed_turns(turns, pcm, extractor):
    """(0,0)/(1,1) 同一人、(0,1)/(1,0) 同一人；每 key 3 個向量，不當 thin unit。"""
    return {(0, 0): [_A] * 3, (0, 1): [_B] * 3, (1, 0): [_B] * 3, (1, 1): [_A] * 3}


@pytest.fixture()
def fake_world(monkeypatch):
    """20 s 的音訊、VAD 給兩段各 10 s、上限 10 s → 兩個請求。呼叫端可再覆寫任一項。"""
    monkeypatch.setattr(
        pricing, "current_price", lambda: pricing.AudioPrice("m", Decimal("0.006"), "fallback")
    )
    patched = replace(MAI_TRANSCRIBE_2, verified_seconds=10_000)
    monkeypatch.setattr(module, "model_for", lambda name: replace(patched, name=name))
    monkeypatch.setattr(module, "chunk_seconds", lambda model: 10)
    monkeypatch.setattr(module, "decode_pcm", lambda media: np.zeros(20 * SAMPLE_RATE, dtype=np.float32))
    monkeypatch.setattr(module, "vad_spans", lambda pcm: [(0.0, 10.0), (10.0, 20.0)])
    monkeypatch.setattr(module, "encode_mp3", lambda samples, bitrate: b"mp3")
    monkeypatch.setattr(module, "require_model", lambda path: path)
    monkeypatch.setattr(module, "load_speaker_extractor", lambda: object())
    monkeypatch.setattr(module, "embed_turns", _swap_aware_embed_turns)
    recorder = Recorder([_two_chunk_words(0), _two_chunk_words(1)])
    monkeypatch.setattr(module, "transcribe_chunk", recorder)
    return recorder


def run(*, language_hint="zh-TW", canceled=lambda: False, progress=None, phrases=(), transcribe_style="verbatim"):
    sink = progress if progress is not None else []
    return OpenRouterPipeline().run(
        job_id=JOB_ID,
        media_path=Path("/tmp/whatever.mp4"),
        language_hint=language_hint,
        api_key="sk-test-alice",
        phrases=phrases,
        transcribe_style=transcribe_style,
        on_progress=lambda pct, stage: sink.append((pct, stage)),
        is_canceled=canceled,
    )


# ── 正常路徑 ──────────────────────────────────────────────────────────


def test_merges_speakers_across_chunks_into_global_labels(fake_world):
    result = run()

    assert [s.label for s in result.speakers] == ["SPEAKER_00", "SPEAKER_01"]
    assert [s.seq for s in result.speakers] == [0, 1]
    # 第 1 片 local0 = 第 2 片 local1 = 第一個開口的人
    assert [(s.text, s.speaker_label) for s in result.segments] == [
        ("請發言。", "SPEAKER_00"),
        ("謝謝。", "SPEAKER_01"),
        ("不客氣。", "SPEAKER_00"),
        ("報告完畢。", "SPEAKER_01"),
    ]
    assert [s.seq for s in result.segments] == [0, 1, 2, 3]
    # 第 2 片的字是片內相對時間，要平移成全檔毫秒
    assert (result.segments[2].start_ms, result.segments[2].end_ms) == (10_000, 11_000)
    assert len(fake_world.calls) == 2
    assert fake_world.calls[0]["model"] == settings.TRANSCRIBE_MODEL


def test_single_request_keeps_api_speakers_without_embedding(fake_world, monkeypatch):
    monkeypatch.setattr(module, "vad_spans", lambda pcm: [(0.0, 8.0)])
    monkeypatch.setattr(module, "embed_turns", lambda *a: pytest.fail("單片不該抽聲紋"))
    result = run()
    assert len(fake_world.calls) == 1
    assert [(s.text, s.speaker_label) for s in result.segments] == [("請發言。", "SPEAKER_00"), ("謝謝。", "SPEAKER_01")]
    assert [s.label for s in result.speakers] == ["SPEAKER_00", "SPEAKER_01"]


def test_failed_merge_falls_back_to_per_chunk_labels_without_losing_words(fake_world, monkeypatch):
    def boom():
        raise RuntimeError("模型缺失（測試模擬）")

    monkeypatch.setattr(module, "load_speaker_extractor", boom)
    result = run()
    assert [s.label for s in result.speakers] == ["SPEAKER_1-1", "SPEAKER_1-2", "SPEAKER_2-2", "SPEAKER_2-1"]
    assert [s.text for s in result.segments] == ["請發言。", "謝謝。", "不客氣。", "報告完畢。"]
    assert result.segments[2].speaker_label == "SPEAKER_2-2"


def test_words_without_speaker_become_segments_without_label(fake_world, monkeypatch):
    monkeypatch.setattr(module, "vad_spans", lambda pcm: [(0.0, 8.0)])
    fake_world.per_chunk = [[Word(0.0, 1.0, "好。", None)]]
    result = run()
    assert result.speakers == []
    assert result.segments[0].speaker_label is None


def test_sentences_are_regrouped_by_punctuation(fake_world, monkeypatch):
    monkeypatch.setattr(module, "vad_spans", lambda pcm: [(0.0, 8.0)])
    fake_world.per_chunk = [[Word(0.0, 0.5, "徐議員", 0), Word(0.5, 0.6, "，", 0), Word(1.0, 1.5, "請發言。", 0), Word(2.0, 2.5, "謝謝。", 0)]]
    result = run()
    assert [(s.text, s.start_ms, s.end_ms) for s in result.segments] == [("徐議員，請發言。", 0, 1500), ("謝謝。", 2000, 2500)]


# ── 中繼資料：成本、generation id、語言 ─────────────────────────────────


def test_cost_and_generation_ids_come_from_responses_when_present(fake_world):
    fake_world.meta = {"id": ["gen-a", "gen-b"], "cost": [Decimal("0.010"), Decimal("0.015")], "language": "zh"}
    result = run(language_hint=None)
    assert result.cost_usd == Decimal("0.025000")
    assert result.generation_id == "gen-a,gen-b"
    assert result.detected_language == "zh"


def test_cost_falls_back_to_sent_seconds_times_price(fake_world):
    result = run()
    # 兩片各 10 s = 20 s = 1/3 分鐘 × 0.006
    assert result.cost_usd == (Decimal(20) / Decimal(60) * Decimal("0.006")).quantize(Decimal("0.000001"))
    assert result.generation_id is None
    assert result.detected_language == "zh-TW"  # 回應沒給語言就沿用 hint


def test_language_hint_is_sent_as_primary_subtag(fake_world):
    run(language_hint="zh-TW")
    assert fake_world.calls[0]["language"] == "zh"
    fake_world.calls.clear()
    run(language_hint=None)
    assert fake_world.calls[0]["language"] is None


# ── 進度與取消 ────────────────────────────────────────────────────────


def test_progress_is_monotonic_and_names_the_stages(fake_world):
    progress: list[tuple[int, str]] = []
    run(progress=progress)
    pcts = [p for p, _ in progress]
    assert pcts == sorted(pcts)
    assert all(0 <= p <= 99 for p in pcts)
    stages = [s for _, s in progress]
    for stage in ("decoding", "detecting_speech", "transcribing", "diarizing", "writing_segments"):
        assert stage in stages
    assert stages.count("transcribing") == 2


def test_cancel_between_chunks_stops_before_the_next_request(fake_world):
    flag = {"canceled": False}

    def canceled():
        if fake_world.calls:
            flag["canceled"] = True
        return flag["canceled"]

    with pytest.raises(PipelineCanceled):
        run(canceled=canceled)
    assert len(fake_world.calls) == 1


def test_cancel_before_decoding_makes_no_request(fake_world, monkeypatch):
    monkeypatch.setattr(module, "decode_pcm", lambda media: pytest.fail("取消後不該解碼"))
    with pytest.raises(PipelineCanceled):
        run(canceled=lambda: True)
    assert fake_world.calls == []


# ── 錯誤碼 ────────────────────────────────────────────────────────────


def test_undecodable_media_is_unreadable_media(fake_world, monkeypatch):
    def bad(media):
        raise DecodeError("ffmpeg 解碼失敗")

    monkeypatch.setattr(module, "decode_pcm", bad)
    with pytest.raises(PipelineError) as info:
        run()
    assert info.value.code == ERROR_UNREADABLE_MEDIA
    assert fake_world.calls == []


def test_upstream_failure_is_upstream_error_and_stops_the_run(fake_world):
    fake_world.raise_on = 1
    with pytest.raises(PipelineError) as info:
        run()
    assert info.value.code == ERROR_UPSTREAM
    assert "HTTP 500" in info.value.message
    assert len(fake_world.calls) == 2


@pytest.mark.parametrize(
    "status,code", [(401, "openrouter_key_invalid"), (402, "insufficient_credits"), (403, "key_limit_exceeded")]
)
def test_refusals_map_to_codes(fake_world, status, code):
    fake_world.raise_on = 0
    fake_world.reject_with = status
    with pytest.raises(PipelineError) as info:
        run()
    assert info.value.code == code
    assert f"HTTP {status}：refused" in info.value.message
    assert info.value.cost_usd is None  # 第一片就被拒，還沒花錢
    assert len(fake_world.calls) == 1


def test_partial_cost_is_reported_on_refusal(fake_world):
    fake_world.meta = {"cost": [Decimal("0.05"), None]}
    fake_world.raise_on = 1
    fake_world.reject_with = 402
    with pytest.raises(PipelineError) as info:
        run()
    assert info.value.code == "insufficient_credits"
    assert info.value.cost_usd == Decimal("0.050000")


def test_requests_use_the_given_key(fake_world):
    run()
    assert fake_world.auth_headers == ["Bearer sk-test-alice"] * 2


def test_missing_model_files_fail_before_spending_money(fake_world, monkeypatch):
    def missing(path):
        raise FileNotFoundError(f"找不到模型 {path}；先跑：uv run scripts/fetch_models.py")

    monkeypatch.setattr(module, "require_model", missing)
    with pytest.raises(PipelineError) as info:
        run()
    assert info.value.code == ERROR_INTERNAL
    assert "fetch_models" in info.value.message
    assert fake_world.calls == []


def test_no_speech_returns_an_empty_result_with_zero_cost(fake_world, monkeypatch):
    monkeypatch.setattr(module, "vad_spans", lambda pcm: [])
    result = run()
    assert result.segments == [] and result.speakers == []
    assert result.cost_usd == Decimal("0")
    assert fake_world.calls == []


def test_chunk_longer_than_verified_is_refused_before_any_request(fake_world, monkeypatch):
    monkeypatch.setattr(module, "model_for", lambda name: replace(MAI_TRANSCRIBE_2, name=name, verified_seconds=5))
    with pytest.raises(PipelineError) as info:
        run()
    assert info.value.code == ERROR_INTERNAL
    assert fake_world.calls == []


# ── 繁體化 ────────────────────────────────────────────────────────────


def test_chinese_output_is_converted_to_taiwan_traditional(fake_world, monkeypatch):
    monkeypatch.setattr(module, "vad_spans", lambda pcm: [(0.0, 8.0)])
    fake_world.per_chunk = [[Word(0.0, 1.0, "软件的进度与风险。", 0)]]
    fake_world.meta = {"language": "zh"}
    result = run(language_hint="zh-TW")
    assert result.segments[0].text == "軟件的進度與風險。"  # s2tw：只轉字形


def test_simplified_is_kept_when_the_user_asked_for_it(fake_world, monkeypatch):
    monkeypatch.setattr(module, "vad_spans", lambda pcm: [(0.0, 8.0)])
    fake_world.per_chunk = [[Word(0.0, 1.0, "软件的进度与风险。", 0)]]
    fake_world.meta = {"language": "zh"}
    result = run(language_hint="zh-CN")
    assert result.segments[0].text == "软件的进度与风险。"


def test_non_chinese_output_is_left_alone(fake_world, monkeypatch):
    monkeypatch.setattr(module, "vad_spans", lambda pcm: [(0.0, 8.0)])
    fake_world.per_chunk = [[Word(0.0, 1.0, "Hello 软件.", 0)]]
    fake_world.meta = {"language": "en"}
    result = run(language_hint="en")
    assert result.segments[0].text == "Hello 软件."


def test_every_chunk_gets_the_same_phrases(fake_world):
    run(phrases=["KEYPO", "意藍"])
    assert [c["phrases"] for c in fake_world.calls] == [["KEYPO", "意藍"], ["KEYPO", "意藍"]]


def test_every_chunk_gets_the_transcribe_style(fake_world):
    run(transcribe_style="clean")
    assert [c["transcribe_style"] for c in fake_world.calls] == ["clean", "clean"]
