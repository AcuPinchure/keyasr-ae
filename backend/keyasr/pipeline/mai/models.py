"""VAD 與聲紋模型檔的登記。URL 會動，sha256 不會；不符就是抓錯東西。

下載：`uv run scripts/fetch_models.py`（Dockerfile 建置時也會跑一次）。
位置：`settings.MODELS_DIR`（預設 repo 根目錄的 `models/`）。
"""

from __future__ import annotations

import hashlib
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

from keyasr.settings import settings

SILERO_VAD_FILENAME = "silero_vad.onnx"
SPEAKER_MODEL_FILENAME = "3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx"

FETCH_HINT = "先跑：uv run scripts/fetch_models.py"

#: 檔名 → (URL, sha256)。sha256 出處：2026-12-17 自上游重新下載後計算（上游已更新兩個檔案）。
#: 換版前以合成的雙語者音檔比對新舊模型：VAD 切段一致（端點差 ≤ 0.03 s）、同一段語音的聲紋
#: cos ≈ 0.99、同／不同語者的相似度結構與 MERGE_THRESHOLD 下的合併判斷皆相同。
MODELS: dict[str, tuple[str, str]] = {
    SILERO_VAD_FILENAME: (
        "https://github.com/snakers4/silero-vad/raw/master/src/silero_vad/data/silero_vad.onnx",
        "f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31",
    ),
    SPEAKER_MODEL_FILENAME: (
        "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/"
        "3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx",
        "e6af4d4c444f3dab01d991bb9b7d5af98eb979e329f6c8880a19d5553561ed25",
    ),
}


def models_dir() -> Path:
    return settings.models_dir


def silero_vad_path() -> Path:
    return models_dir() / SILERO_VAD_FILENAME


def speaker_model_path() -> Path:
    return models_dir() / SPEAKER_MODEL_FILENAME


def require_model(path: Path) -> Path:
    if not path.is_file():
        raise FileNotFoundError(f"找不到模型 {path}；{FETCH_HINT}")
    return path


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def _download(url: str, target: Path) -> None:
    urllib.request.urlretrieve(url, target)  # noqa: S310 - URL 來自本檔的登記表


@dataclass
class FetchReport:
    ok: list[str] = field(default_factory=list)
    bad: list[str] = field(default_factory=list)


def fetch_models(
    target_dir: Path | None = None, *, registry: dict[str, tuple[str, str]] | None = None
) -> FetchReport:
    """把登記表裡的模型抓齊。已存在且校驗相符的跳過；校驗不符的刪掉並記進 `bad`。"""
    directory = target_dir or models_dir()
    directory.mkdir(parents=True, exist_ok=True)
    report = FetchReport()
    for name, (url, expected) in (registry or MODELS).items():
        target = directory / name
        if target.is_file() and sha256(target) == expected:
            report.ok.append(name)
            continue
        partial = target.with_suffix(target.suffix + ".part")
        _download(url, partial)
        actual = sha256(partial)
        if actual != expected:
            partial.unlink()
            report.bad.append(name)
            continue
        partial.replace(target)
        report.ok.append(name)
    return report
