"""真正的轉檔 pipeline：mai-transcribe-2（經 OpenRouter）+ silero VAD + CAM++ 跨片講者合併。

流程（零件在 `keyasr/pipeline/mai/`，移植自 transcribe-poc）：

1. ffmpeg 整檔解成 16 kHz PCM（`decoding`）
2. silero VAD 切出語音 spans（`detecting_speech`）
3. 打包成 ≤ 2621 s 的 chunk；超過實測驗證長度的不准送
4. 每片編成 48 kbps mp3 → OpenRouter（`transcribing`，依片數分攤進度）
5. 多片時用聲紋把片內講者號碼對齊成全檔號碼（`diarizing`）；合併失敗不算失敗，
   退回「片號-號碼」的揭露標籤，已付費的逐字稿不能丟
6. 字級結果依標點組句、中文轉台灣繁體（模型一律回簡體）→ `PipelineResult`（`writing_segments`）

契約（`base.py`）：
- 取消檢查點：解碼前、VAD 前、每片送出前、合併前、回傳前
- 錯誤碼：ffmpeg 讀不懂 → `unreadable_media`；OpenRouter 失敗 → `upstream_error`；
  缺金鑰／缺模型檔／打包出錯 → `internal_error`（都在花錢之前擋下）
- 語者標籤：合併成功或單片 → `SPEAKER_00`…（依首次開口排序）；多片未合併 → `SPEAKER_{片}-{號}`
- 成本：回應有 `usage.cost` 就加總；沒有就用實際送出秒數 × 目前單價（pricing.current_price）
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Sequence
from decimal import Decimal
from pathlib import Path
from uuid import UUID

import httpx

from keyasr.pipeline.base import (
    ERROR_INSUFFICIENT_CREDITS,
    ERROR_INTERNAL,
    ERROR_KEY_INVALID,
    ERROR_KEY_LIMIT,
    ERROR_UNREADABLE_MEDIA,
    ERROR_UPSTREAM,
    PipelineCanceled,
    PipelineError,
    PipelineResult,
    PipelineSegment,
    PipelineSpeaker,
    ProgressCallback,
)
from keyasr.pipeline.mai.audio import SAMPLE_RATE, DecodeError, Mp3EncodeError, decode_pcm, encode_mp3
from keyasr.pipeline.mai.chunking import Chunk, hard_split, pack_spans, sample_range
from keyasr.pipeline.mai.hanzi import should_convert_to_traditional, to_traditional
from keyasr.pipeline.mai.cloud import (
    model_for,
    ChunkTranscript,
    CloudModel,
    UpstreamError,
    UpstreamRejected,
    chunk_seconds,
    transcribe_chunk,
)
from keyasr.pipeline.mai.models import require_model, silero_vad_path, speaker_model_path
from keyasr.pipeline.mai.sentences import Segment, Token, group_into_sentences
from keyasr.pipeline.mai.speakers import (
    MAX_SPEAKERS,
    MERGE_THRESHOLD,
    Turn,
    assign_global_ids,
    build_turns,
    embed_turns,
    load_speaker_extractor,
)
from keyasr.pipeline.mai.vad import vad_spans
from keyasr.services import pricing
from keyasr.settings import settings

logger = logging.getLogger("keyasr.pipeline.openrouter")

#: 進度階段（前端 i18n 有對應字串；未知的 stage 前端會原樣顯示）
STAGE_DECODING = "decoding"
STAGE_VAD = "detecting_speech"
STAGE_TRANSCRIBING = "transcribing"
STAGE_DIARIZING = "diarizing"
STAGE_WRITING = "writing_segments"

#: 進度區間：解碼 0–5、VAD 5–10、轉寫 10–80、合併 80–95、組句 95–99
PCT_VAD = 5
PCT_TRANSCRIBE_START = 10
PCT_TRANSCRIBE_END = 80
PCT_DIARIZE = 80
PCT_WRITE = 95

COST_QUANTUM = Decimal("0.000001")

MergeStatus = str  # "merged" | "disclosed_only" | "single_request" | "no_speech"


def require_verified(model: CloudModel, chunks: list[Chunk]) -> None:
    """沒有用出貨編碼參數實際送過的長度，不准送。時間牆是量出來的，不是推出來的。"""
    longest = max((chunk.duration for chunk in chunks), default=0.0)
    # hard_split 等分邊界可能比理論值多出一個 ulp，給一個 sample 的容差。
    if longest > model.verified_seconds + 1 / SAMPLE_RATE:
        raise PipelineError(
            ERROR_INTERNAL,
            f"最長片段 {longest:.0f} s 超過驗證過的 {model.verified_seconds} s，拒絕送出；"
            "請先量測時間牆再更新 cloud.py 的 verified_seconds。",
        )


def primary_language(language_hint: str | None) -> str | None:
    """`zh-TW` → `zh`；None（自動偵測）維持 None，讓模型自己判斷。"""
    if not language_hint:
        return None
    return language_hint.split("-")[0].strip().lower() or None


def speaker_label(turn: Turn, merge_status: MergeStatus) -> str | None:
    if turn.local_speaker is None:
        return None
    if merge_status == "disclosed_only":
        # 多片但沒合併：號碼只在該片內一致，標籤帶片號，不假裝全檔一致
        return f"SPEAKER_{turn.chunk + 1}-{turn.local_speaker + 1}"
    return None  # merged / single_request 走全域重新編號（見 build_result）


def build_result(
    turns: list[Turn],
    merge_status: MergeStatus,
    *,
    cost_usd: Decimal,
    generation_id: str | None,
    detected_language: str | None,
    traditional: bool = False,
) -> PipelineResult:
    """turn 內的字 → 句子 → PipelineSegment；語者依首次開口順序編 seq。`traditional` 為真時句子轉成台灣繁體。"""
    tokens: list[Token] = []
    for turn in turns:
        disclosed = speaker_label(turn, merge_status)
        for word in turn.words:
            # merged：word.speaker 已被 assign_global_ids 改寫成全域號；single_request：API 的片內號
            key: int | str | None = disclosed if disclosed is not None else word.speaker
            tokens.append(Token(word.start, word.end, word.text, key))

    sentences: list[Segment] = group_into_sentences(tokens)

    labels: dict[int | str, str] = {}
    for sentence in sentences:
        if sentence.speaker is None or sentence.speaker in labels:
            continue
        if isinstance(sentence.speaker, str):
            labels[sentence.speaker] = sentence.speaker
        else:
            labels[sentence.speaker] = f"SPEAKER_{len(labels):02d}"

    segments = [
        PipelineSegment(
            seq=seq,
            start_ms=round(sentence.start * 1000),
            end_ms=max(round(sentence.start * 1000), round(sentence.end * 1000)),
            speaker_label=None if sentence.speaker is None else labels[sentence.speaker],
            text=to_traditional(sentence.text) if traditional else sentence.text,
            confidence=None,
        )
        for seq, sentence in enumerate(sentences)
    ]
    speakers = [PipelineSpeaker(label=label, seq=seq) for seq, label in enumerate(labels.values())]
    return PipelineResult(
        segments=segments,
        speakers=speakers,
        detected_language=detected_language,
        cost_usd=cost_usd,
        generation_id=generation_id,
    )


#: 上游不可重試的狀態碼 → 對使用者有意義的錯誤碼（spec §6.5）
REJECTION_CODES = {401: ERROR_KEY_INVALID, 402: ERROR_INSUFFICIENT_CREDITS, 403: ERROR_KEY_LIMIT}


def total_cost(transcripts: list[ChunkTranscript], sent_seconds: float) -> Decimal:
    """OpenRouter 有回報成本就用它；沒有就照送出的秒數乘牌價（跟預估用同一個單價）。"""
    reported = [t.cost_usd for t in transcripts if t.cost_usd is not None]
    if reported:
        return sum(reported, Decimal("0")).quantize(COST_QUANTUM)
    if sent_seconds <= 0:
        return Decimal("0")
    price = pricing.current_price().usd_per_minute
    return (Decimal(str(sent_seconds)) / Decimal(60) * price).quantize(COST_QUANTUM)


class OpenRouterPipeline:
    """mai-transcribe-2（透過 OpenRouter）。"""

    def __init__(self, model: CloudModel | None = None) -> None:
        self._model = model

    @property
    def model(self) -> CloudModel:
        # 牆、位元率、驗證長度屬於這個模型的量測結果，只有 id 跟著設定走
        return self._model or model_for(settings.TRANSCRIBE_MODEL)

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
        def checkpoint() -> None:
            if is_canceled():
                raise PipelineCanceled(f"job {job_id} 已取消")

        model = self.model
        cap = chunk_seconds(model)
        language = primary_language(language_hint)

        try:
            require_model(silero_vad_path())
        except FileNotFoundError as exc:
            raise PipelineError(ERROR_INTERNAL, str(exc)) from exc

        # 1. 解碼
        checkpoint()
        on_progress(0, STAGE_DECODING)
        try:
            pcm = decode_pcm(media_path)
        except DecodeError as exc:
            raise PipelineError(ERROR_UNREADABLE_MEDIA, f"媒體檔無法解碼：{exc}"[:500]) from exc
        total_seconds = len(pcm) / SAMPLE_RATE

        # 2. VAD + 打包
        checkpoint()
        on_progress(PCT_VAD, STAGE_VAD)
        spans = vad_spans(pcm)
        speech_seconds = sum(end - start for start, end in spans)
        chunks, hard_split_spans = hard_split(pack_spans(spans, max_seconds=cap), max_seconds=cap)
        require_verified(model, chunks)
        if len(chunks) > 1:
            try:
                require_model(speaker_model_path())  # 缺模型要在花錢之前發現
            except FileNotFoundError as exc:
                raise PipelineError(ERROR_INTERNAL, str(exc)) from exc
        logger.info(
            "job %s：%.0f s，VAD %s 段語音 %.0f s → %s 個請求（上限 %s s，硬切 %s 段）",
            job_id, total_seconds, len(spans), speech_seconds, len(chunks), cap, hard_split_spans,
        )

        # 3. 逐片轉寫
        turns: list[Turn] = []
        sent: list[Chunk] = []
        transcripts: list[ChunkTranscript] = []
        headers = {"Authorization": f"Bearer {api_key}"}
        timeout = httpx.Timeout(settings.OPENROUTER_TIMEOUT_SECONDS, connect=30.0)
        with httpx.Client(base_url=settings.OPENROUTER_BASE_URL, headers=headers, timeout=timeout) as client:
            for position, chunk in enumerate(chunks):
                first, last = sample_range(chunk)
                if last <= first:
                    continue  # round 完沒有任何 sample：送出去就是買一個必被拒的零幀請求
                checkpoint()
                pct = PCT_TRANSCRIBE_START + (PCT_TRANSCRIBE_END - PCT_TRANSCRIBE_START) * position // len(chunks)
                on_progress(pct, STAGE_TRANSCRIBING)
                try:
                    mp3 = encode_mp3(pcm[first:last], model.mp3_bitrate_bps)
                except (Mp3EncodeError, ValueError) as exc:
                    raise PipelineError(ERROR_INTERNAL, f"mp3 編碼失敗：{exc}"[:500]) from exc
                logger.info(
                    "job %s：轉寫第 %s/%s 段（%.0f s，%s B）",
                    job_id, chunk.index + 1, len(chunks), chunk.duration, f"{len(mp3):,}",
                )
                try:
                    transcript = transcribe_chunk(
                        client, model, mp3, chunk.duration, language=language, phrases=phrases,
                        transcribe_style=transcribe_style,
                    )
                except UpstreamRejected as exc:
                    # 前面已成功的片都付過錢，把花費帶出去讓列表看得到真實數字
                    spent = total_cost(transcripts, sum(c.duration for c in sent))
                    raise PipelineError(
                        REJECTION_CODES[exc.status_code],
                        str(exc)[:500],
                        cost_usd=spent if spent > 0 else None,
                    ) from exc
                except UpstreamError as exc:
                    raise PipelineError(ERROR_UPSTREAM, str(exc)[:500]) from exc
                transcripts.append(transcript)
                turns += build_turns(chunk, transcript.words)
                sent.append(chunk)
        sent_seconds = sum(chunk.duration for chunk in sent)

        # 4. 跨片講者合併
        checkpoint()
        on_progress(PCT_DIARIZE, STAGE_DIARIZING)
        merge_status: MergeStatus
        if not sent:
            merge_status = "no_speech"
            logger.warning("job %s：整檔沒有偵測到語音，回傳空逐字稿", job_id)
        elif len(sent) == 1:
            merge_status = "single_request"  # 單片的標籤本來就一致，不必花聲紋
        else:
            try:
                key_vectors = embed_turns(turns, pcm, load_speaker_extractor())
                merge = assign_global_ids(turns, key_vectors, threshold=MERGE_THRESHOLD)
                merge_status = "merged" if merge.clusters <= MAX_SPEAKERS else "disclosed_only"
                logger.info(
                    "job %s：聲紋合併 %s 個片內講者（%s 個樣本不足）、%s/%s 個 turn 有向量 → %s 位講者（%s）",
                    job_id, merge.units, merge.thin_units, merge.embedded_turns, len(turns),
                    merge.clusters, merge_status,
                )
            except Exception as exc:  # noqa: BLE001 - 合併是本地後處理，不准弄掉已付費的逐字稿
                logger.exception("job %s：聲紋合併失敗，退回片內標籤", job_id)
                merge_status = "disclosed_only"
                logger.warning("job %s：%s：%s", job_id, type(exc).__name__, exc)

        # 5. 組句
        checkpoint()
        on_progress(PCT_WRITE, STAGE_WRITING)
        detected = next((t.language for t in transcripts if t.language), None) or language_hint
        ids = [t.generation_id for t in transcripts if t.generation_id]
        result = build_result(
            turns,
            merge_status,
            cost_usd=total_cost(transcripts, sent_seconds),
            generation_id=",".join(ids) if ids else None,
            detected_language=detected,
            # 模型對中文一律回簡體（見 mai/hanzi.py），台灣使用者要的是繁體
            traditional=should_convert_to_traditional(language_hint, detected),
        )
        logger.info(
            "job %s：完成，%s 句 / %s 位語者 / 送出 %.0f s / %s USD（%s）",
            job_id, len(result.segments), len(result.speakers), sent_seconds, result.cost_usd, merge_status,
        )
        return result
