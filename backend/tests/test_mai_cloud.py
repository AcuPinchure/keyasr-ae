"""上限是導出的，不是選的；請求 payload、退路解析、重試邊界。（移植自 transcribe-poc，加上 id / usage / language 解析）"""

from dataclasses import replace
from decimal import Decimal
from math import floor

import httpx
import pytest

from keyasr.pipeline.mai import cloud
from keyasr.pipeline.mai.cloud import (
    LARGE_AUDIO_MARKER,
    MAI_TRANSCRIBE_2,
    MAI_TRANSCRIBE_2_5,
    TRANSCRIPTIONS_PATH,
    ChunkTranscript,
    LargeAudioRejected,
    UpstreamError,
    UpstreamRejected,
    Word,
    chunk_seconds,
    model_for,
    transcribe_chunk,
)


def test_cap_is_derived_from_wall_and_bitrate_and_sits_under_the_wall():
    model = MAI_TRANSCRIBE_2
    cap = chunk_seconds(model)
    assert cap == floor(model.upload_limit_bytes / (model.mp3_bitrate_bps / 8))
    assert cap * (model.mp3_bitrate_bps / 8) <= model.upload_limit_bytes


def test_halving_bitrate_at_least_doubles_cap():
    model = MAI_TRANSCRIBE_2
    half = replace(model, mp3_bitrate_bps=model.mp3_bitrate_bps // 2)
    assert chunk_seconds(half) >= 2 * chunk_seconds(model)


def test_time_wall_lowers_cap_only_when_it_is_the_smaller_one():
    assert chunk_seconds(replace(MAI_TRANSCRIBE_2, max_seconds_time_wall=600)) == 600
    assert chunk_seconds(replace(MAI_TRANSCRIBE_2, max_seconds_time_wall=10_000)) == chunk_seconds(MAI_TRANSCRIBE_2)


def test_thirty_minute_recording_is_still_one_request():
    assert chunk_seconds(MAI_TRANSCRIBE_2) >= 1800


class FakeClient:
    """回固定回應，並記下送出去的 payload 與次數。"""

    def __init__(self, *responses: httpx.Response):
        self._responses = list(responses)
        self.payloads: list[dict] = []
        self.urls: list[str] = []

    def post(self, url, json=None):
        self.payloads.append(json)
        self.urls.append(url)
        response = self._responses.pop(0)
        response.request = httpx.Request("POST", url)
        return response


def _ok(body: dict) -> httpx.Response:
    return httpx.Response(200, json=body)


@pytest.fixture(autouse=True)
def _no_sleep(monkeypatch):
    monkeypatch.setattr(cloud.time, "sleep", lambda _s: None)


def test_payload_turns_on_diarization_and_names_the_model():
    client = FakeClient(_ok({"words": [{"word": "好", "start": 0.0, "end": 0.3, "speaker": 0}]}))
    transcribe_chunk(client, MAI_TRANSCRIBE_2, b"mp3", 1.0, language="zh")
    payload = client.payloads[0]
    assert client.urls == [TRANSCRIPTIONS_PATH]
    assert payload["model"] == MAI_TRANSCRIBE_2.name
    assert payload["language"] == "zh"
    assert payload["provider"] == {"options": {"azure": {"diarization": {"enabled": True}}}}
    assert set(payload["timestamp_granularities"]) == {"segment", "word"}
    assert payload["input_audio"]["format"] == "mp3"


def test_phrases_go_to_azure_phrase_list():
    client = FakeClient(_ok({"text": "x"}))
    transcribe_chunk(client, MAI_TRANSCRIBE_2, b"mp3", 1.0, language=None, phrases=("KEYPO", "意藍"))
    assert client.payloads[0]["provider"]["options"]["azure"] == {
        "diarization": {"enabled": True},
        "phraseList": {"phrases": ["KEYPO", "意藍"]},
    }


def test_no_phrases_omits_the_phrase_list():
    client = FakeClient(_ok({"text": "x"}))
    transcribe_chunk(client, MAI_TRANSCRIBE_2, b"mp3", 1.0, language=None, phrases=())
    assert "phraseList" not in client.payloads[0]["provider"]["options"]["azure"]


def test_clean_style_goes_to_enhanced_mode_model_options():
    client = FakeClient(_ok({"text": "x"}))
    transcribe_chunk(client, MAI_TRANSCRIBE_2, b"mp3", 1.0, language=None, transcribe_style="clean")
    assert client.payloads[0]["provider"]["options"]["azure"]["enhancedMode"] == {
        "modelOptions": {"transcribeStyle": "clean"}
    }


def test_verbatim_style_leaves_the_request_unchanged():
    client = FakeClient(_ok({"text": "x"}))
    transcribe_chunk(client, MAI_TRANSCRIBE_2, b"mp3", 1.0, language=None, transcribe_style="verbatim")
    assert client.payloads[0]["provider"] == {"options": {"azure": {"diarization": {"enabled": True}}}}


def test_no_language_hint_omits_the_language_field():
    client = FakeClient(_ok({"text": "x"}))
    transcribe_chunk(client, MAI_TRANSCRIBE_2, b"mp3", 1.0, language=None)
    assert "language" not in client.payloads[0]


def test_words_carry_speaker_and_end():
    client = FakeClient(
        _ok({"words": [
            {"word": "徐議員", "start": 0.0, "end": 0.8, "speaker": 0},
            {"word": "。", "start": 0.8, "end": 0.9, "speaker": 0},
            {"word": "謝謝", "start": 2.0, "end": 2.5, "speaker": 1},
        ]})
    )
    assert transcribe_chunk(client, MAI_TRANSCRIBE_2, b"mp3", 3.0, language="zh").words == [
        Word(0.0, 0.8, "徐議員", 0),
        Word(0.8, 0.9, "。", 0),
        Word(2.0, 2.5, "謝謝", 1),
    ]


def test_missing_speaker_field_means_none_not_zero():
    client = FakeClient(_ok({"words": [{"word": "好", "start": 0.0, "end": 0.3}]}))
    assert transcribe_chunk(client, MAI_TRANSCRIBE_2, b"mp3", 1.0, language="zh").words == [Word(0.0, 0.3, "好", None)]


def test_segment_fallback_keeps_speaker():
    client = FakeClient(_ok({"segments": [{"start": 0.0, "end": 4.0, "text": " 整段。 ", "speaker": 2}]}))
    assert transcribe_chunk(client, MAI_TRANSCRIBE_2, b"mp3", 4.0, language="zh").words == [Word(0.0, 4.0, "整段。", 2)]


def test_text_only_fallback_spans_the_whole_chunk():
    client = FakeClient(_ok({"text": "全文。"}))
    assert transcribe_chunk(client, MAI_TRANSCRIBE_2, b"mp3", 7.5, language="zh").words == [Word(0.0, 7.5, "全文。", None)]


def test_response_metadata_is_captured_when_present():
    client = FakeClient(_ok({
        "id": "gen-123", "language": "zh", "usage": {"cost": 0.0123},
        "words": [{"word": "好", "start": 0.0, "end": 0.3}],
    }))
    result = transcribe_chunk(client, MAI_TRANSCRIBE_2, b"mp3", 1.0, language=None)
    assert isinstance(result, ChunkTranscript)
    assert result.generation_id == "gen-123"
    assert result.language == "zh"
    assert result.cost_usd == Decimal("0.0123")


def test_response_metadata_defaults_to_none_when_absent():
    client = FakeClient(_ok({"text": "x"}))
    result = transcribe_chunk(client, MAI_TRANSCRIBE_2, b"mp3", 1.0, language=None)
    assert (result.generation_id, result.language, result.cost_usd) == (None, None, None)


def test_large_audio_rejection_is_not_retried():
    client = FakeClient(
        httpx.Response(400, text='{"error": "The selected model does not support ' + LARGE_AUDIO_MARKER + '"}')
    )
    with pytest.raises(LargeAudioRejected, match="打包"):
        transcribe_chunk(client, MAI_TRANSCRIBE_2, b"mp3", 1.0, language="zh")
    assert len(client.payloads) == 1


def test_oversized_mp3_is_refused_before_any_request():
    client = FakeClient()
    too_big = b"x" * (MAI_TRANSCRIBE_2.upload_limit_bytes + 1)
    with pytest.raises(LargeAudioRejected):
        transcribe_chunk(client, MAI_TRANSCRIBE_2, too_big, 1.0, language="zh")
    assert client.payloads == []


def test_server_errors_are_retried_then_raised_as_upstream_error():
    client = FakeClient(httpx.Response(503, text="busy"), httpx.Response(502, text="bad"), httpx.Response(500, text="boom"))
    with pytest.raises(UpstreamError, match="HTTP 500"):
        transcribe_chunk(client, MAI_TRANSCRIBE_2, b"mp3", 1.0, language="zh")
    assert len(client.payloads) == cloud.MAX_ATTEMPTS


def test_client_errors_other_than_throttling_are_not_retried():
    client = FakeClient(httpx.Response(400, text="bad request"))
    with pytest.raises(UpstreamError, match="HTTP 400"):
        transcribe_chunk(client, MAI_TRANSCRIBE_2, b"mp3", 1.0, language="zh")
    assert len(client.payloads) == 1


@pytest.mark.parametrize("status", [401, 402, 403])
def test_key_and_credit_refusals_are_not_retried(status):
    client = FakeClient(httpx.Response(status, text="refused: reason"))
    with pytest.raises(UpstreamRejected, match=f"HTTP {status}：refused: reason") as info:
        transcribe_chunk(client, MAI_TRANSCRIBE_2, b"mp3", 1.0, language="zh")
    assert info.value.status_code == status
    assert len(client.payloads) == 1


def test_transient_failure_then_success_returns_the_words():
    client = FakeClient(httpx.Response(429, text="slow down"), _ok({"text": "好。"}))
    assert transcribe_chunk(client, MAI_TRANSCRIBE_2, b"mp3", 2.0, language="zh").words == [Word(0.0, 2.0, "好。", None)]
    assert len(client.payloads) == 2


def test_2_5_inherits_2s_measured_limits():
    assert replace(MAI_TRANSCRIBE_2_5, name=MAI_TRANSCRIBE_2.name) == MAI_TRANSCRIBE_2
    assert model_for("microsoft/mai-transcribe-2.5") is MAI_TRANSCRIBE_2_5
    assert model_for("x/y").name == "x/y" and model_for("x/y").verified_seconds == 2621
