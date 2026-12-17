"""把 VAD spans 打包成雲端請求：合併相鄰段但不跨長靜音，超過上限就等分。"""

from __future__ import annotations

from dataclasses import dataclass
from math import ceil

from keyasr.pipeline.mai.audio import SAMPLE_RATE
from keyasr.pipeline.mai.vad import MAX_SPEECH_SECONDS

# 比一整段語音 span 還長的停頓，不是一句話中間的停頓。讀 VAD 的值，兩份定義才不會漂開。
MAX_GAP_SECONDS = MAX_SPEECH_SECONDS


@dataclass(frozen=True)
class Chunk:
    index: int
    start: float  # 全檔秒
    end: float

    @property
    def duration(self) -> float:
        return self.end - self.start


def pack_spans(
    spans: list[tuple[float, float]],
    *,
    max_seconds: float,
    max_gap_seconds: float = MAX_GAP_SECONDS,
) -> list[tuple[float, float]]:
    """相鄰 span 合併進同一個請求，直到會超過上限或中間的靜音太長。"""
    packed: list[tuple[float, float]] = []
    for start, end in spans:
        if packed:
            packed_start, packed_end = packed[-1]
            if start - packed_end <= max_gap_seconds and end - packed_start <= max_seconds:
                packed[-1] = (packed_start, end)
                continue
        packed.append((start, end))
    return packed


def hard_split(spans: list[tuple[float, float]], *, max_seconds: float) -> tuple[list[Chunk], int]:
    """最後的保險：仍超過上限的 span 等分。回傳 (chunks, 切了幾個 span)。"""
    pieces_out: list[tuple[float, float]] = []
    split_spans = 0
    for start, end in spans:
        length = end - start
        if length <= max_seconds:
            pieces_out.append((start, end))
            continue
        split_spans += 1
        # 等分而不是「填滿再留尾巴」，否則會留下不足一個 sample 的碎片。
        pieces = ceil(length / max_seconds)
        width = length / pieces
        # 每個邊界只算一次、相鄰兩塊共用，否則各自算會差一個 ulp、留下奈秒級的縫。
        edges = [start + i * width for i in range(pieces)] + [end]
        pieces_out.extend(zip(edges, edges[1:]))
    return [Chunk(i, s, e) for i, (s, e) in enumerate(pieces_out)], split_spans


def sample_range(chunk: Chunk) -> tuple[int, int]:
    return round(chunk.start * SAMPLE_RATE), round(chunk.end * SAMPLE_RATE)
