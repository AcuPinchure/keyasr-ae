"""模型檔登記：路徑跟著 MODELS_DIR 走，缺檔的錯誤訊息要指名下載腳本，sha256 不符就不要用。"""

import hashlib

import pytest

from keyasr.pipeline.mai import models
from keyasr.settings import settings


def test_model_paths_follow_models_dir(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "MODELS_DIR", str(tmp_path))
    settings.__dict__.pop("models_dir", None)  # cached_property
    assert models.silero_vad_path() == tmp_path / models.SILERO_VAD_FILENAME
    assert models.speaker_model_path() == tmp_path / models.SPEAKER_MODEL_FILENAME


def test_missing_model_names_the_fetch_script(tmp_path):
    with pytest.raises(FileNotFoundError, match="fetch_models"):
        models.require_model(tmp_path / "nope.onnx")


def test_require_model_returns_existing_path(tmp_path):
    path = tmp_path / "x.onnx"
    path.write_bytes(b"model")
    assert models.require_model(path) == path


def test_fetch_models_verifies_sha256_and_skips_good_files(tmp_path, monkeypatch):
    good = b"vad-bytes"
    bad = b"speaker-bytes"
    registry = {
        "a.onnx": ("http://example/a", hashlib.sha256(good).hexdigest()),
        "b.onnx": ("http://example/b", hashlib.sha256(bad).hexdigest()),
    }
    downloads = {"http://example/a": good, "http://example/b": b"tampered"}
    (tmp_path / "a.onnx").write_bytes(good)

    fetched: list[str] = []

    def fake_download(url: str, target):
        fetched.append(url)
        target.write_bytes(downloads[url])

    monkeypatch.setattr(models, "_download", fake_download)
    report = models.fetch_models(tmp_path, registry=registry)

    assert fetched == ["http://example/b"]  # a.onnx 已存在且校驗相符，不重抓
    assert report.ok == ["a.onnx"]
    assert report.bad == ["b.onnx"]
    assert not (tmp_path / "b.onnx").exists()  # 校驗不符的不能留下
    assert not list(tmp_path.glob("*.part"))
