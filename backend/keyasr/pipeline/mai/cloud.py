"""雲端 ASR 的登記制與上限導出。每一格都要有出處，秒數不准寫死。"""

from __future__ import annotations

import base64
import logging
import time
from dataclasses import dataclass, replace
from decimal import Decimal, InvalidOperation
from collections.abc import Sequence
from math import floor
from typing import NamedTuple

import httpx

logger = logging.getLogger("keyasr.pipeline.mai.cloud")


@dataclass(frozen=True)
class CloudModel:
    name: str
    # 請求大小牆，作用在 base64 之前的原始位元組；屬於模型，不屬於閘道。
    upload_limit_bytes: int
    # 送出的 mp3 位元率；位元組可預測的前提。
    mp3_bitrate_bps: int
    # 用出貨編碼參數實際送過且 HTTP 200 的最長片段秒數。超過這個長度的 chunk 不准送。
    verified_seconds: int
    # 量到時間牆才填；None 表示沒有（或尚未量到）時間牆。
    max_seconds_time_wall: int | None = None


MAI_TRANSCRIBE_2 = CloudModel(
    name="microsoft/mai-transcribe-2",
    # 出處：transcribe-poc docs/how_to_chunk_audio.md §1.1，2026-09-10 二分後雙側確認 15,710,400 過 / 15,749,760 拒。
    upload_limit_bytes=15 * 1024 * 1024,
    # 出處：同文件 §1.3，48 kbps／16 kHz 單聲道在 60 s 與 3276 s 都實測 6000.0 B/s。
    mp3_bitrate_bps=48_000,
    # 出處：transcribe-poc scripts/probe_time_wall.py，2026-09-16，2621 s 原樣送 HTTP 200，15,726,528 B，15 s
    verified_seconds=2621,
)


# 沿用 mai-transcribe-2 實測值，未對 2.5 重測；2026-12-17 決定先上線，有問題再說
MAI_TRANSCRIBE_2_5 = replace(MAI_TRANSCRIBE_2, name="microsoft/mai-transcribe-2.5")

REGISTERED_MODELS: dict[str, CloudModel] = {
    m.name: m for m in (MAI_TRANSCRIBE_2, MAI_TRANSCRIBE_2_5)
}


def model_for(name: str) -> CloudModel:
    """已登錄的模型回登錄值；未登錄的 id 沿用 2.5 的實測限制，只換名字。"""
    return REGISTERED_MODELS.get(name) or replace(MAI_TRANSCRIBE_2_5, name=name)


def chunk_seconds(model: CloudModel) -> int:
    """秒數上限是牆除以位元率導出來的，不是選出來的。floor 讓它落在牆底下，餘數吸收 frame 取整。"""
    by_bytes = floor(model.upload_limit_bytes / (model.mp3_bitrate_bps / 8))
    if model.max_seconds_time_wall is None:
        return by_bytes
    return min(by_bytes, model.max_seconds_time_wall)


#: 相對於 `OPENROUTER_BASE_URL`（httpx.Client 的 base_url）
TRANSCRIPTIONS_PATH = "/audio/transcriptions"
MAX_ATTEMPTS = 3
#: key 無效 / 餘額不足 / key 額度用完：不重試，由 pipeline 對應成明確錯誤碼
REJECTED_STATUSES = (401, 402, 403)
# 模型拒絕片段大小時的原話；牆屬於模型，這句也是模型說的，不是閘道。
LARGE_AUDIO_MARKER = "large audio inputs"


class Word(NamedTuple):
    """API 回的一個字（或退路下的一段）。時間相對於送出片段的起點。"""

    start: float
    end: float
    text: str
    speaker: int | None


class ChunkTranscript(NamedTuple):
    """一片的轉寫結果加上回應的中繼資料（有就記，沒有就 None）。"""

    words: list[Word]
    generation_id: str | None
    language: str | None
    cost_usd: Decimal | None


class UpstreamError(RuntimeError):
    """OpenRouter 重試到底仍失敗，或回了不該重試的錯誤。"""


class UpstreamRejected(UpstreamError):
    """401 / 402 / 403：key 或餘額的問題，重送也不會好。訊息只含狀態碼與回應文字，不含請求標頭。"""

    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code


class LargeAudioRejected(UpstreamError):
    """片段超過模型的大小牆。這是上游打包的 bug，不是暫時性故障，不該重試。"""


def _describe(exc: httpx.HTTPError) -> str:
    if isinstance(exc, httpx.HTTPStatusError):
        return f"HTTP {exc.response.status_code}：{exc.response.text[:300]}"
    return f"{type(exc).__name__}：{exc}"


def _should_retry(exc: httpx.HTTPError) -> bool:
    if isinstance(exc, httpx.HTTPStatusError):
        code = exc.response.status_code
        return code in (408, 409, 429) or code >= 500
    return True  # 連線中斷或 timeout，值得再試


def _speaker(item: dict) -> int | None:
    """diarization 沒生效時回應裡根本不會有 speaker 欄位，維持 None 即可。"""
    speaker = item.get("speaker")
    return None if speaker is None else int(speaker)


def _parse_words(body: dict, duration: float) -> list[Word]:
    words = body.get("words")
    if words:
        return [
            Word(float(w["start"]), float(w.get("end", w["start"])), w["word"], _speaker(w))
            for w in words
        ]
    # 沒有字級資料就退回 segment，再不行整段文字掛在整個片段上。
    segments = body.get("segments") or []
    if segments:
        return [
            Word(float(s["start"]), float(s.get("end", s["start"])), s.get("text", "").strip(), _speaker(s))
            for s in segments
        ]
    return [Word(0.0, duration, body.get("text", "").strip(), None)]


def _cost(body: dict) -> Decimal | None:
    usage = body.get("usage")
    if not isinstance(usage, dict) or usage.get("cost") is None:
        return None
    try:
        return Decimal(str(usage["cost"]))
    except InvalidOperation:
        return None


def _parse(body: dict, duration: float) -> ChunkTranscript:
    generation_id = body.get("id")
    language = body.get("language")
    return ChunkTranscript(
        words=_parse_words(body, duration),
        generation_id=str(generation_id) if generation_id else None,
        language=str(language) if language else None,
        cost_usd=_cost(body),
    )


def transcribe_chunk(
    client: httpx.Client,
    model: CloudModel,
    mp3: bytes,
    duration: float,
    *,
    language: str | None,
    phrases: Sequence[str] = (),
    transcribe_style: str = "verbatim",
) -> ChunkTranscript:
    """送一個 mp3 片段，回傳字級結果。`duration` 只給 text-only 退路用；`language` 為 None 表示讓模型自行偵測。

    `phrases` 是 keyword biasing 的詞彙（Azure `phraseList.phrases`），每一片都帶同一份。
    `transcribe_style` 為 `"clean"` 時請模型移除贅字；預設 verbatim 就不送，維持原本的請求。
    """
    if len(mp3) > model.upload_limit_bytes:
        raise LargeAudioRejected(
            f"片段 {len(mp3):,} B 超過牆 {model.upload_limit_bytes:,} B——這是打包的 bug，送出去只會被拒"
        )
    payload: dict = {
        "model": model.name,
        "input_audio": {"data": base64.b64encode(mp3).decode(), "format": "mp3"},
        "response_format": "verbose_json",
        "timestamp_granularities": ["segment", "word"],
        # 真正做 diarization 的是上游 Azure，開關要透過 provider options 傳下去。
        "provider": {"options": {"azure": {"diarization": {"enabled": True}}}},
    }
    if language:
        payload["language"] = language
    if phrases:
        # OpenRouter 把 azure 底下的欄位原樣轉給 Azure，欄位名與 Azure 的 definition 相同
        payload["provider"]["options"]["azure"]["phraseList"] = {"phrases": list(phrases)}
    if transcribe_style != "verbatim":
        payload["provider"]["options"]["azure"]["enhancedMode"] = {
            "modelOptions": {"transcribeStyle": transcribe_style}
        }
    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            response = client.post(TRANSCRIPTIONS_PATH, json=payload)
            response.raise_for_status()
            return _parse(response.json(), duration)
        except httpx.HTTPError as exc:
            if isinstance(exc, httpx.HTTPStatusError) and LARGE_AUDIO_MARKER in exc.response.text:
                raise LargeAudioRejected(
                    f"模型拒絕片段大小（{len(mp3):,} B）：這是上游打包的 bug，不是暫時性故障。{_describe(exc)}"
                ) from exc
            if isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code in REJECTED_STATUSES:
                raise UpstreamRejected(
                    exc.response.status_code, f"OpenRouter 請求失敗，{_describe(exc)}"
                ) from exc
            if attempt == MAX_ATTEMPTS or not _should_retry(exc):
                raise UpstreamError(f"OpenRouter 請求失敗，{_describe(exc)}") from exc
            wait = 2**attempt
            logger.warning("OpenRouter 第 %s 次失敗（%s），%s 秒後重試", attempt, _describe(exc), wait)
            time.sleep(wait)
    raise AssertionError("unreachable")
