"""Pipeline 介面（唯一的契約）。

Worker 只認識這個檔案裡的型別。兩個實作：`fake.py`（展示用）與 `openrouter.py`
（真的 mai-transcribe-2），由環境變數 `PIPELINE_IMPL` 選擇。

`run()` 的實作必須：
- 每個可中斷的檢查點呼叫一次 `is_canceled()`，為真就丟 `PipelineCanceled`；
- 進度用 `on_progress(pct, stage)` 回報（`stage` 是自由字串，前端只當標籤顯示）；
- 失敗時丟 `PipelineError(code, message)`，`code` 用 API.md §6.2 的那幾個值。
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from decimal import Decimal
from pathlib import Path
from typing import Protocol, runtime_checkable
from uuid import UUID

#: 可回報給前端的錯誤碼（API.md §6.2）
ERROR_UPSTREAM = "upstream_error"
ERROR_UNREADABLE_MEDIA = "unreadable_media"
ERROR_INTERNAL = "internal_error"
#: 使用者自備 OpenRouter key 相關（spec §6.5）
ERROR_KEY_MISSING = "openrouter_key_missing"
ERROR_KEY_INVALID = "openrouter_key_invalid"
ERROR_INSUFFICIENT_CREDITS = "insufficient_credits"
ERROR_KEY_LIMIT = "key_limit_exceeded"


@dataclass(frozen=True)
class PipelineSpeaker:
    """`label` 是 pipeline 給的原始標籤（例如 `SPEAKER_00`），**永不修改**。"""

    label: str
    seq: int


@dataclass(frozen=True)
class PipelineSegment:
    seq: int
    start_ms: int
    end_ms: int
    speaker_label: str | None
    text: str
    confidence: float | None = None


@dataclass(frozen=True)
class PipelineResult:
    segments: list[PipelineSegment]
    speakers: list[PipelineSpeaker] = field(default_factory=list)
    detected_language: str | None = None
    cost_usd: Decimal = Decimal("0")
    generation_id: str | None = None


class ProgressCallback(Protocol):
    def __call__(self, pct: int, stage: str) -> None: ...


@runtime_checkable
class TranscribePipeline(Protocol):
    def run(
        self,
        *,
        job_id: UUID,
        media_path: Path,
        language_hint: str | None,
        api_key: str,
        on_progress: ProgressCallback,
        is_canceled: Callable[[], bool],
        phrases: Sequence[str] = (),
        transcribe_style: str = "verbatim",
    ) -> PipelineResult: ...


class PipelineCanceled(Exception):
    """使用者在處理途中取消 —— worker 不把它當失敗。"""


class PipelineError(Exception):
    """可回報給使用者的失敗。`code` 決定前端要不要顯示重試鍵。"""

    def __init__(
        self, code: str, message: str | None = None, *, cost_usd: Decimal | None = None
    ) -> None:
        super().__init__(message or code)
        self.code = code
        self.message = message or code
        #: 失敗前已經花掉的錢（多片音訊在中途被拒時），沒有就是 None
        self.cost_usd = cost_usd


def get_pipeline() -> TranscribePipeline:
    """依 `PIPELINE_IMPL` 取得實作（預設 `openrouter`）。"""
    from keyasr.settings import settings  # noqa: PLC0415 - 避免匯入期綁死設定

    impl = (settings.PIPELINE_IMPL or "openrouter").strip().lower()
    if impl == "fake":
        from keyasr.pipeline.fake import FakePipeline  # noqa: PLC0415

        return FakePipeline(settings.FAKE_PIPELINE_SECONDS)
    if impl == "openrouter":
        from keyasr.pipeline.openrouter import OpenRouterPipeline  # noqa: PLC0415

        return OpenRouterPipeline()
    raise ValueError(f"未知的 PIPELINE_IMPL：{impl}（可用值：fake、openrouter）")
