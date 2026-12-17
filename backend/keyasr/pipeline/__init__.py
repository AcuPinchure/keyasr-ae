"""轉檔 pipeline 的介面與實作。

`base.py` 是唯一的契約，`fake.py` 是開發 / 展示用的假實作，
`openrouter.py` 是真正的 mai-transcribe-2 串接（零件在 `mai/`）。
用 `get_pipeline()` 取得目前設定（`PIPELINE_IMPL`）指定的實作。
"""

from keyasr.pipeline.base import (
    PipelineCanceled,
    PipelineError,
    PipelineResult,
    PipelineSegment,
    PipelineSpeaker,
    ProgressCallback,
    TranscribePipeline,
    get_pipeline,
)

__all__ = [
    "PipelineCanceled",
    "PipelineError",
    "PipelineResult",
    "PipelineSegment",
    "PipelineSpeaker",
    "ProgressCallback",
    "TranscribePipeline",
    "get_pipeline",
]
