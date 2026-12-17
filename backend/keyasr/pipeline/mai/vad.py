"""silero VAD：把整檔切成 ≤ 30 s 的語音 spans。供應商按大小切請求，這些 span 就是請求的原子。"""

from __future__ import annotations

from pathlib import Path

import numpy as np

from keyasr.pipeline.mai.audio import SAMPLE_RATE
from keyasr.pipeline.mai.models import require_model, silero_vad_path

# 單一 span 的上限。也是 chunking 判斷「這不是句中停頓」的尺，那邊要讀這個值，不要複製。
MAX_SPEECH_SECONDS = 30.0
THRESHOLD = 0.5
MIN_SILENCE_SECONDS = 0.5
MIN_SPEECH_SECONDS = 0.25
# 我們每個 window 都把偵測到的 span 取走，buffer 只要裝得下一段最長語音加餘裕。
BUFFER_SECONDS = 120


def vad_spans(pcm: np.ndarray, model_path: Path | None = None) -> list[tuple[float, float]]:
    """回傳 (起, 訖) 秒數清單，有序、不重疊。整檔無語音回空 list，這是合法結果。"""
    import sherpa_onnx  # noqa: PLC0415 - 只有真的跑 VAD 才載入原生函式庫

    config = sherpa_onnx.VadModelConfig()
    config.silero_vad.model = str(require_model(model_path or silero_vad_path()))
    config.silero_vad.threshold = THRESHOLD
    config.silero_vad.min_silence_duration = MIN_SILENCE_SECONDS
    config.silero_vad.min_speech_duration = MIN_SPEECH_SECONDS
    config.silero_vad.max_speech_duration = MAX_SPEECH_SECONDS
    config.sample_rate = SAMPLE_RATE
    detector = sherpa_onnx.VoiceActivityDetector(config, buffer_size_in_seconds=BUFFER_SECONDS)

    spans: list[tuple[float, float]] = []

    def drain() -> None:
        while not detector.empty():
            segment = detector.front
            start = segment.start / SAMPLE_RATE
            spans.append((start, start + len(segment.samples) / SAMPLE_RATE))
            detector.pop()

    window = config.silero_vad.window_size
    for i in range(0, len(pcm), window):
        detector.accept_waveform(pcm[i : i + window])
        drain()
    detector.flush()
    drain()
    return spans
