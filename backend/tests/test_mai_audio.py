"""編碼器輸出必須可以用算術預測；解碼要回到同樣的取樣率與長度。需要 ffmpeg（libmp3lame）。（移植自 transcribe-poc）"""

import shutil

import numpy as np
import pytest

from keyasr.pipeline.mai.audio import (
    BYTES_TOLERANCE_FRAMES,
    SAMPLE_RATE,
    DecodeError,
    decode_pcm,
    encode_mp3,
    expected_mp3_bytes,
    frame_bytes,
)

BITRATE = 48_000

pytestmark = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="需要 ffmpeg")


def _sine(seconds: float, freq: float = 440.0) -> np.ndarray:
    t = np.arange(int(seconds * SAMPLE_RATE)) / SAMPLE_RATE
    return (0.3 * np.sin(2 * np.pi * freq * t)).astype(np.float32)


def test_frame_bytes_for_16khz_mpeg2_layer3():
    assert frame_bytes(48_000) == 216


def test_encoded_size_is_predictable_and_has_no_metadata():
    pcm = _sine(10.0)
    out = encode_mp3(pcm, BITRATE)
    assert out[:3] != b"ID3"
    assert out[0] == 0xFF and out[1] & 0xE0 == 0xE0, "開頭必須是 MPEG frame sync"
    expected = expected_mp3_bytes(len(pcm), BITRATE)
    assert abs(len(out) - expected) <= BYTES_TOLERANCE_FRAMES * frame_bytes(BITRATE)


def test_overhead_does_not_grow_with_length():
    short = len(encode_mp3(_sine(1.5), BITRATE)) - expected_mp3_bytes(int(1.5 * SAMPLE_RATE), BITRATE)
    long = len(encode_mp3(_sine(30.0), BITRATE)) - expected_mp3_bytes(30 * SAMPLE_RATE, BITRATE)
    assert abs(long - short) <= 2 * frame_bytes(BITRATE)


def test_non_integer_kbit_bitrate_is_refused_not_rounded():
    with pytest.raises(ValueError):
        encode_mp3(_sine(1.0), 40_500)


def test_empty_pcm_is_refused():
    with pytest.raises(ValueError):
        encode_mp3(np.zeros(0, dtype=np.float32), BITRATE)


def test_decode_roundtrip_length_and_range(tmp_path):
    pcm = _sine(5.0)
    media = tmp_path / "tone.mp3"
    media.write_bytes(encode_mp3(pcm, BITRATE))
    decoded = decode_pcm(media)
    assert decoded.dtype == np.float32
    assert abs(len(decoded) / SAMPLE_RATE - 5.0) < 0.15
    assert np.abs(decoded).max() <= 1.0


def test_decode_of_garbage_raises_decode_error(tmp_path):
    media = tmp_path / "not-audio.mp4"
    media.write_bytes(b"this is not a media file at all")
    with pytest.raises(DecodeError):
        decode_pcm(media)
