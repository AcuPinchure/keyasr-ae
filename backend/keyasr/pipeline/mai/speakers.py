"""跨片講者合併：API 給片內的 turn，聲紋把它們接成全檔的人。（移植自 transcribe-poc）"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from itertools import groupby
from pathlib import Path

import numpy as np


from keyasr.pipeline.mai.audio import SAMPLE_RATE
from keyasr.pipeline.mai.chunking import Chunk
from keyasr.pipeline.mai.cloud import Word
from keyasr.pipeline.mai.models import require_model, speaker_model_path


@dataclass
class Turn:
    """同一片內、連續同一個 local speaker 的一串字。"""

    start: float  # 全檔秒
    end: float
    chunk: int
    local_speaker: int | None
    words: list[Word] = field(default_factory=list)
    embedding: np.ndarray | None = None
    global_speaker: int | None = None

    @property
    def duration(self) -> float:
        return self.end - self.start

    @property
    def key(self) -> tuple[int, int | None]:
        return (self.chunk, self.local_speaker)


def build_turns(chunk: Chunk, words: list[Word]) -> list[Turn]:
    """片內相對時間換成全檔時間，連續同 local_speaker 的字合成一個 turn。"""
    shifted = [
        Word(chunk.start + w.start, chunk.start + w.end, w.text, w.speaker) for w in words if w.text
    ]
    turns: list[Turn] = []
    for speaker, group in groupby(shifted, key=lambda w: w.speaker):
        run = list(group)
        turns.append(Turn(run[0].start, run[-1].end, chunk.index, speaker, run))
    return turns


def cluster(
    vectors: list[np.ndarray],
    *,
    threshold: float,
    n_speakers: int | None = None,
    camps: list[int] | None = None,
) -> list[int]:
    """Average-linkage 階層聚類，cosine 距離。n 只有幾十個，O(n³) 用 numpy 寫就好，不引 scipy。

    `camps[i]` 相同的向量屬於同一陣營（同一片的兩個 local 講者），永不合併——API 在片內已經分開的
    兩個人就是兩個人。`n_speakers` 給了就一路合到剩 N 群、忽略門檻，但陣營限制仍在，結果可能多於 N。
    """
    n = len(vectors)
    if n == 0:
        return []
    shapes = {v.shape for v in vectors}
    if len(shapes) > 1:
        raise ValueError(f"向量維度不一致：{sorted(shapes)}；上游應已把空向量收斂成 None")
    matrix = np.stack(vectors).astype(np.float64)
    norms = np.linalg.norm(matrix, axis=1, keepdims=True)
    if np.any(norms == 0.0):
        raise ValueError("有零向量混進聚類；零向量的距離全是 NaN，會把所有人靜靜併成一人")
    matrix /= norms
    distance = 1.0 - matrix @ matrix.T
    camp_of = camps if camps is not None else list(range(n))  # 沒給就每個自成一營，等於不限制

    groups: list[list[int]] = [[i] for i in range(n)]
    while len(groups) > 1:
        best: tuple[float, int, int] | None = None
        for a in range(len(groups)):
            camps_a = {camp_of[i] for i in groups[a]}
            for b in range(a + 1, len(groups)):
                if camps_a & {camp_of[i] for i in groups[b]}:
                    continue  # 同片的兩個人，不比距離
                d = float(distance[np.ix_(groups[a], groups[b])].mean())
                if best is None or d < best[0]:
                    best = (d, a, b)
        if best is None:
            break  # 剩下的群兩兩都同片，合不下去
        d, a, b = best
        if n_speakers is None:
            if d > threshold:
                break
        elif len(groups) <= n_speakers:
            break
        groups[a].extend(groups.pop(b))

    labels = [0] * n
    for label, members in enumerate(groups):
        for i in members:
            labels[i] = label
    return labels



# 短於這個長度的 turn 聲紋不可靠，不抽；它們直接繼承所屬 (片, local) 的全域 id。
# 出處：transcribe-poc docs/superpowers/reviews/2026-09-17-3h-diagnosis/diag_3h.log——τ=0.55 時最短 1.5 s 給 38 群
# （19 個 <60 s），最短 3.0 s 給 26 群（7 個 <60 s），前四大群秒數不變。
MIN_EMBED_SECONDS = 3.0
# 一個 (片, local) 至少要有這麼多個向量，質心才算得上代表這個人；不足的當 thin unit 處理。
# 這是判斷值，沒有掃過；3 個 ≥3 s 的句子約 10 s 語音。
MIN_UNIT_TURNS = 3
# 質心層的 cosine 距離門檻。出處：spec §0「3 小時診斷」（2026-09-17）——同人跨片質心距離 0.07–0.19，
# th 0.50 與 0.55 都給 9 人，0.60 開始把議員併進主持人（0.53–0.54）；取 0.50 留餘裕。
MERGE_THRESHOLD = 0.50
# 一場質詢不會有這麼多人；超過就是聚類壞了，退回不合併的揭露稿。
MAX_SPEAKERS = 20

Key = tuple[int, int]


def load_speaker_extractor(model_path: Path | None = None):
    import sherpa_onnx  # noqa: PLC0415 - 只有真的抽聲紋才載入原生函式庫

    config = sherpa_onnx.SpeakerEmbeddingExtractorConfig(
        model=str(require_model(model_path or speaker_model_path())), num_threads=4, provider="cpu"
    )
    return sherpa_onnx.SpeakerEmbeddingExtractor(config)


def _slice(pcm: np.ndarray, start: float, end: float) -> np.ndarray:
    return pcm[round(start * SAMPLE_RATE) : round(end * SAMPLE_RATE)]


def _embed(extractor, samples: np.ndarray) -> np.ndarray | None:
    stream = extractor.create_stream()
    stream.accept_waveform(SAMPLE_RATE, samples)
    stream.input_finished()
    vector = np.asarray(extractor.compute(stream), dtype=np.float32)
    # sherpa-onnx 對太短／空的片段不丟例外，只回傳形狀 (0,) 的空向量（實測），
    # 這裡把「沒有可用的聲紋」的三種樣子（空、NaN/Inf、零向量）都收斂成 None，
    # 呼叫端只要檢查 is None 就好，不必各自重新判斷一次。
    if vector.size == 0 or not np.all(np.isfinite(vector)) or float(np.linalg.norm(vector)) == 0.0:
        return None
    return vector


def embed_turns(turns: list[Turn], pcm: np.ndarray, extractor) -> dict[Key, list[np.ndarray]]:
    """每個 (片, local) 收集它 ≥ MIN_EMBED_SECONDS 的 turn 向量（單位化），順手就地填 turn.embedding。

    門檻看的是實際切出來的樣本數，不是 turn.duration——turn 可能落在 pcm 尾端之後。
    短 turn 不抽也不 pool：合併的單位是 key 的質心，短句只要跟著 key 走就好。
    """
    min_samples = MIN_EMBED_SECONDS * SAMPLE_RATE
    key_vectors: dict[Key, list[np.ndarray]] = defaultdict(list)
    for turn in turns:
        if turn.local_speaker is None:
            continue
        piece = _slice(pcm, turn.start, turn.end)
        if len(piece) < min_samples:
            continue
        vector = _embed(extractor, piece)
        if vector is None:
            continue
        unit = vector / np.linalg.norm(vector)
        turn.embedding = unit
        key_vectors[turn.key].append(unit)
    return dict(key_vectors)


@dataclass(frozen=True)
class MergeResult:
    clusters: int
    embedded_turns: int
    unresolved_turns: int   # local_speaker 為 None 的 turn（API 沒給講者），稿上不帶標記
    units: int              # 有幾個 (片, local)
    thin_units: int         # 其中向量不足 MIN_UNIT_TURNS 的
    local_to_global: dict[str, int]  # "chunk:local" → 全域號


def _cosine_distance(a: np.ndarray, b: np.ndarray) -> float:
    return 1.0 - float(a @ b / (np.linalg.norm(a) * np.linalg.norm(b)))


def assign_global_ids(
    turns: list[Turn],
    key_vectors: dict[Key, list[np.ndarray]],
    *,
    threshold: float = MERGE_THRESHOLD,
    n_speakers: int | None = None,
) -> MergeResult:
    """單位是 (片, local) 的質心，不是 turn：同一人跨片的質心距離 0.07–0.19、單句卻散到 0.5–0.7（spec §0）。
    同片的兩個 key 永不合併——API 片內已經分開的就是兩個人；一個 key 下所有字拿同一個全域 id。
    """
    keys = sorted({t.key for t in turns if t.local_speaker is not None})
    full = [k for k in keys if len(key_vectors.get(k, [])) >= MIN_UNIT_TURNS]
    thin = [k for k in keys if k not in full]
    centroid = {k: np.mean(key_vectors[k], axis=0) for k in full}

    labels = cluster([centroid[k] for k in full], threshold=threshold, n_speakers=n_speakers, camps=[k[0] for k in full])
    label_of: dict[Key, int] = dict(zip(full, labels))
    members: dict[int, list[Key]] = defaultdict(list)
    for k, lab in label_of.items():
        members[lab].append(k)
    next_label = max(members, default=-1) + 1

    # thin key：有向量就找最近、且不含同片 key 的有錨群；夠近才併，否則自成一群。完全沒向量的自成一群。
    for k in thin:
        vectors = key_vectors.get(k, [])
        chosen: int | None = None
        if vectors:
            mean = np.mean(vectors, axis=0)
            # 只考慮有錨的群（至少一個 full key）：thin 自成的群不會再吸別的 thin，兩個薄弱的點距離為零不代表同一人。
            candidates = [
                lab for lab, ks in members.items()
                if any(m in centroid for m in ks) and all(other[0] != k[0] for other in ks)
            ]
            if candidates:
                # 跟 cluster() 用同一種平均連結距離：對所有成員向量的質心算距離會系統性地偏小 0.05–0.08
                # （最終 review 實測），會把門檻 0.50 對 0.53 的安全邊際吃掉。只對「有質心」的 full 成員取平均，
                # 已經併進來的 thin 成員不計入——跟 cluster() 比較 key 質心時完全不看 thin 成員是同一件事。
                distance_to = {
                    lab: float(np.mean([_cosine_distance(mean, centroid[m]) for m in members[lab] if m in centroid]))
                    for lab in candidates
                }
                nearest = min(candidates, key=distance_to.get)
                if distance_to[nearest] <= threshold:
                    chosen = nearest
        if chosen is None:
            chosen = next_label
            next_label += 1
        label_of[k] = chosen
        members[chosen].append(k)

    # 依首次開口時間重新編號，第一個講話的是 S1。
    first_seen: dict[int, int] = {}
    for turn in sorted(turns, key=lambda t: t.start):
        if turn.local_speaker is None:
            continue
        lab = label_of[turn.key]
        if lab not in first_seen:
            first_seen[lab] = len(first_seen)

    unresolved = 0
    for turn in turns:
        if turn.local_speaker is None:
            unresolved += 1
            turn.global_speaker = None
        else:
            turn.global_speaker = first_seen[label_of[turn.key]]
        turn.words = [w._replace(speaker=turn.global_speaker) for w in turn.words]

    return MergeResult(
        clusters=len(first_seen),
        embedded_turns=sum(1 for t in turns if t.embedding is not None),
        unresolved_turns=unresolved,
        units=len(keys),
        thin_units=len(thin),
        local_to_global={f"{k[0]}:{k[1]}": first_seen[label_of[k]] for k in keys},
    )
