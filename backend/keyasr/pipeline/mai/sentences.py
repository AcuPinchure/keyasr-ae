"""字級 token → 句子。API 的 segment 粒度不能直接用（MAI 一段可能吃掉 2.5 分鐘），改用字級時間戳配標點斷句。"""

from __future__ import annotations

from typing import NamedTuple

SENTENCE_ENDINGS = {"。", "！", "？", "!", "?"}
PUNCTUATION = SENTENCE_ENDINGS | {"，", "、", "；", "：", ",", ";", ":"}
# 質詢語句常整段只用逗號，超過這個長度就在下一個標點斷開，免得一句拖太長。
MAX_SENTENCE_CHARS = 50

SpeakerLabel = int | str | None


class Token(NamedTuple):
    """ASR 回來的最小單位（全檔秒）。沒開 diarization 的來源 speaker 就是 None。"""

    start: float
    end: float
    text: str
    speaker: SpeakerLabel = None


class Segment(NamedTuple):
    """重組後的一句話，沿用來源 token 的 speaker。"""

    start: float
    end: float
    text: str
    speaker: SpeakerLabel = None


def group_into_sentences(tokens: list[Token]) -> list[Segment]:
    """依標點重組成句子；換人一定要斷，否則一句話會橫跨兩個發言者。"""
    sentences: list[Segment] = []
    buffer: list[str] = []
    start: float | None = None
    end: float = 0.0
    speaker: SpeakerLabel = None

    def flush() -> None:
        nonlocal buffer, start
        if buffer and start is not None:
            sentences.append(Segment(start, max(start, end), "".join(buffer).strip(), speaker))
        buffer, start = [], None

    for token in tokens:
        if not token.text:
            continue
        if start is not None and token.speaker != speaker:
            flush()
        speaker = token.speaker
        if start is None:
            start = token.start
        end = token.end
        buffer.append(token.text)
        tail = token.text[-1]
        too_long = sum(len(part) for part in buffer) >= MAX_SENTENCE_CHARS
        if tail in SENTENCE_ENDINGS or (tail in PUNCTUATION and too_long):
            flush()

    flush()
    return [segment for segment in sentences if segment.text]
