"""解碼與編碼：整檔進 PCM，片段出 mp3。mp3 的位元組數必須能用算術預測，因為牆是用位元組計的。"""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import numpy as np

SAMPLE_RATE = 16_000

# lame 會多出 encoder delay + padding，實測固定 +480～+576 B（2–3 個 frame），與長度無關
# （2026-09-16，0.3～300 s 正弦波）。放寬到 6 個 frame；再多就不是取整，是有東西混進來了。
BYTES_TOLERANCE_FRAMES = 6


class DecodeError(RuntimeError):
    """ffmpeg 讀不懂媒體檔 —— 對應 API 的 `unreadable_media`。"""


class Mp3EncodeError(RuntimeError):
    """編碼失敗或輸出不符預期。不准悄悄退回 WAV：容器換了大小就換了，而大小正是上限導出的依據。"""


def _ffmpeg() -> str:
    return shutil.which("ffmpeg") or "ffmpeg"


def _run(cmd: list[str], *, stdin: bytes | None = None, what: str) -> bytes:
    try:
        result = subprocess.run(cmd, input=stdin, capture_output=True)  # noqa: S603 - 參數全由本程式組出
    except FileNotFoundError as exc:
        raise RuntimeError("找不到 ffmpeg 執行檔") from exc
    if result.returncode != 0:
        tail = "\n".join(result.stderr.decode(errors="replace").strip().splitlines()[-10:])
        raise RuntimeError(f"ffmpeg {what}失敗（exit {result.returncode}）：\n{tail}")
    return result.stdout


def decode_pcm(media: Path, seconds: int | None = None) -> np.ndarray:
    """整檔解成 16 kHz 單聲道 float32。2 小時約 460 MB，放記憶體可接受。"""
    cmd = [_ffmpeg(), "-nostdin", "-loglevel", "error", "-i", str(media)]
    if seconds is not None:
        cmd += ["-t", str(seconds)]
    cmd += ["-vn", "-f", "s16le", "-ac", "1", "-ar", str(SAMPLE_RATE), "pipe:1"]
    try:
        raw = _run(cmd, what="解碼")
    except RuntimeError as exc:
        raise DecodeError(str(exc)) from exc
    return np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0


def frame_bytes(bitrate_bps: int) -> int:
    """16 kHz 落在 MPEG-2 LSF：每 frame 576 個 sample，位元組 = 72 × 位元率 ÷ 取樣率。"""
    return 72 * bitrate_bps // SAMPLE_RATE


def expected_mp3_bytes(n_samples: int, bitrate_bps: int) -> float:
    return n_samples / SAMPLE_RATE * bitrate_bps / 8


def encode_mp3(pcm: np.ndarray, bitrate_bps: int) -> bytes:
    """PCM 片段 → 沒有任何非音訊位元組的 CBR mp3。每個旗標都在保護「位元組可預測」。"""
    if bitrate_bps % 1000:
        # -b:a 只吃整數 kbit；一個悄悄往上取整的 lame build 會讓每個滿長度的請求越過牆。
        raise ValueError(f"位元率 {bitrate_bps} bps 不是整數 kbit，拒絕而不是取整")
    if len(pcm) == 0:
        raise ValueError("空 PCM 不該送去編碼；呼叫端要先過濾 empty chunk")

    s16 = np.clip(np.round(pcm * 32768.0), -32768, 32767).astype("<i2")
    cmd = [
        _ffmpeg(), "-nostdin", "-loglevel", "error", "-y",
        "-f", "s16le", "-ar", str(SAMPLE_RATE), "-ac", "1", "-i", "pipe:0",
        "-c:a", "libmp3lame", "-b:a", f"{bitrate_bps // 1000}k",
        # 三個都在砍不是音訊的位元組：Xing/Info frame、ID3v2、容器 metadata。
        "-write_xing", "0", "-id3v2_version", "0", "-map_metadata", "-1",
        "-f", "mp3", "pipe:1",
    ]
    try:
        out = _run(cmd, stdin=s16.tobytes(), what="編碼")
    except RuntimeError as exc:
        raise Mp3EncodeError(str(exc)) from exc

    if len(out) < 4 or out[:3] == b"ID3" or not (out[0] == 0xFF and out[1] & 0xE0 == 0xE0):
        raise Mp3EncodeError("mp3 開頭不是 MPEG frame sync，有非音訊位元組混進來")
    expected = expected_mp3_bytes(len(pcm), bitrate_bps)
    if abs(len(out) - expected) > BYTES_TOLERANCE_FRAMES * frame_bytes(bitrate_bps):
        raise Mp3EncodeError(
            f"mp3 {len(out):,} B 與預期 {expected:,.0f} B 差超過 {BYTES_TOLERANCE_FRAMES} 個 frame；位元率或容器不對"
        )
    return out
