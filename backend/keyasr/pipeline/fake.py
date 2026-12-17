"""假 pipeline —— 只給測試與離線展示用（`PIPELINE_IMPL=fake` 才會啟用），不呼叫任何外部服務。

行為刻意固定：跑 `FAKE_PIPELINE_SECONDS` 秒（預設 30，測試設 0 或 1），
期間每秒回報一次進度，最後回傳下面這份固定的 12 句 / 3 位語者示範逐字稿。
真正的實作請寫在 `openrouter.py`（見 `base.py` 的說明）。
"""

from __future__ import annotations

import logging
import time
from collections.abc import Callable, Sequence
from decimal import Decimal
from pathlib import Path
from uuid import UUID

from keyasr.pipeline.base import (
    PipelineCanceled,
    PipelineResult,
    PipelineSegment,
    PipelineSpeaker,
    ProgressCallback,
)

logger = logging.getLogger("keyasr.pipeline.fake")

#: 固定成本，讓帳務路徑在展示時也有真實的數字（API 會序列化成 `"0.500000"`）
FAKE_COST_USD = Decimal("0.500000")
FAKE_LANGUAGE = "zh-TW"

#: (speaker_label, start_ms, end_ms, text, confidence)
DEMO_SEGMENTS: tuple[tuple[str, int, int, str, float], ...] = (
    ("SPEAKER_00", 3120, 8940, "今天想跟大家聊一下第三季的進度與風險，先請各線負責人各給三分鐘。", 0.94),
    ("SPEAKER_01", 12010, 17800, "好的，我先報告目前的完成度，整體大約在七成五。", 0.91),
    ("SPEAKER_00", 27400, 32100, "先從最關鍵的那條線開始講，其他的等一下再補。", 0.93),
    ("SPEAKER_02", 41230, 49900, "客戶端的驗收排在下週三，驗收文件還缺兩份，我這邊會追。", 0.92),
    ("SPEAKER_01", 62050, 68400, "我今天下班前補上，並同步到知識庫的專案資料夾。", 0.95),
    ("SPEAKER_00", 78300, 86900, "那風險就剩人力這一項，這部分我直接跟主管談，你們先照原計畫走。", 0.90),
    ("SPEAKER_02", 92000, 99500, "另外提醒一下，下週的展示環境要提早一天準備，避免像上次臨時出狀況。", 0.93),
    ("SPEAKER_01", 101200, 107800, "沒問題，我會在週一先跑一次完整流程。", 0.96),
    ("SPEAKER_00", 110400, 118900, "好，那今天就先到這裡，有任何阻礙隨時在群組裡說。", 0.94),
    ("SPEAKER_02", 120100, 124600, "收到。", 0.97),
    ("SPEAKER_01", 125300, 129900, "謝謝大家。", 0.98),
    ("SPEAKER_00", 131000, 134200, "散會。", 0.99),
)


def stage_for(pct: int) -> str:
    """進度階段（CONVENTIONS）。前端把它當不透明標籤顯示，不做邏輯判斷。"""
    if pct < 30:
        return "uploading_to_openrouter"
    if pct < 70:
        return "transcribing"
    if pct < 95:
        return "diarizing"
    return "writing_segments"


def demo_result(job_id: UUID) -> PipelineResult:
    """固定的示範逐字稿：3 位語者、12 句。"""
    labels: list[str] = []
    for label, *_ in DEMO_SEGMENTS:
        if label not in labels:
            labels.append(label)

    return PipelineResult(
        segments=[
            PipelineSegment(
                seq=seq,
                start_ms=start_ms,
                end_ms=end_ms,
                speaker_label=label,
                text=text,
                confidence=confidence,
            )
            for seq, (label, start_ms, end_ms, text, confidence) in enumerate(
                DEMO_SEGMENTS
            )
        ],
        speakers=[
            PipelineSpeaker(label=label, seq=seq) for seq, label in enumerate(labels)
        ],
        detected_language=FAKE_LANGUAGE,
        cost_usd=FAKE_COST_USD,
        generation_id=f"fake-{job_id}",
    )


class FakePipeline:
    """跑滿 `total_seconds` 秒（每秒一次 tick）後回傳固定結果。"""

    def __init__(self, total_seconds: int = 30) -> None:
        self.total_seconds = max(0, int(total_seconds))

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
    ) -> PipelineResult:
        logger.info(
            "fake pipeline 開始：job=%s media=%s 秒數=%s",
            job_id,
            media_path,
            self.total_seconds,
        )
        for tick in range(self.total_seconds):
            if is_canceled():
                raise PipelineCanceled(f"job {job_id} 已取消")
            pct = min(99, tick * 100 // self.total_seconds)
            on_progress(pct, stage_for(pct))
            time.sleep(1.0)

        if is_canceled():
            raise PipelineCanceled(f"job {job_id} 已取消")
        return demo_result(job_id)
