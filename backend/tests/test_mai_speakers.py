"""跨片合併的三段：turn 建構、聚類、全域編號。全部用合成資料，不碰模型。（移植自 transcribe-poc）"""

import numpy as np
import pytest

from keyasr.pipeline.mai.chunking import Chunk
from keyasr.pipeline.mai.cloud import Word
from keyasr.pipeline.mai.speakers import Turn, build_turns


def test_build_turns_shifts_to_file_time_and_groups_consecutive_speakers():
    chunk = Chunk(index=1, start=100.0, end=200.0)
    words = [
        Word(0.0, 0.5, "徐議員", 0),
        Word(0.5, 0.6, "，", 0),
        Word(2.0, 2.4, "謝謝", 1),
        Word(2.4, 2.8, "主席", 1),
        Word(5.0, 5.2, "是", 0),
    ]
    turns = build_turns(chunk, words)
    assert [(t.start, t.end, t.chunk, t.local_speaker) for t in turns] == [
        (100.0, 100.6, 1, 0),
        (102.0, 102.8, 1, 1),
        (105.0, 105.2, 1, 0),
    ]
    assert turns[0].words == [Word(100.0, 100.5, "徐議員", 0), Word(100.5, 100.6, "，", 0)]
    assert turns[0].key == (1, 0)
    assert turns[1].duration == pytest.approx(0.8)


def test_build_turns_drops_empty_text_and_keeps_none_speaker_as_its_own_group():
    chunk = Chunk(index=0, start=0.0, end=10.0)
    words = [Word(0.0, 0.1, "", 0), Word(1.0, 1.5, "好", None), Word(1.5, 2.0, "的", None)]
    turns = build_turns(chunk, words)
    assert len(turns) == 1
    assert turns[0].local_speaker is None
    assert turns[0].embedding is None and turns[0].global_speaker is None


from keyasr.pipeline.mai.speakers import cluster

A = np.array([1.0, 0.0, 0.0])
B = np.array([0.0, 1.0, 0.0])
C = np.array([0.0, 0.0, 1.0])


def _around(base: np.ndarray, n: int, seed: int) -> list[np.ndarray]:
    rng = np.random.default_rng(seed)
    return [base + rng.normal(0, 0.05, size=base.shape) for _ in range(n)]


def test_two_clear_groups_get_two_labels():
    labels = cluster(_around(A, 4, 1) + _around(B, 4, 2), threshold=0.5)
    assert len(set(labels[:4])) == 1 and len(set(labels[4:])) == 1
    assert labels[0] != labels[4]


def test_n_speakers_overrides_threshold_in_both_directions():
    vectors = _around(A, 3, 1) + _around(B, 3, 2) + _around(C, 3, 3)
    assert len(set(cluster(vectors, threshold=0.001, n_speakers=3))) == 3  # 門檻太緊也要合到 3
    assert len(set(cluster(vectors, threshold=1.0, n_speakers=3))) == 3  # 門檻太鬆也要停在 3
    assert len(set(cluster(vectors, threshold=0.5, n_speakers=1))) == 1


def test_too_tight_a_threshold_keeps_everything_apart():
    vectors = _around(A, 5, 1)
    assert len(set(cluster(vectors, threshold=1e-6))) == 5


def test_empty_and_singleton():
    assert cluster([], threshold=0.5) == []
    assert cluster([A], threshold=0.5) == [0]


def test_labels_are_dense_from_zero():
    labels = cluster(_around(A, 2, 1) + _around(B, 2, 2) + _around(C, 2, 3), threshold=0.5)
    assert set(labels) == set(range(len(set(labels))))


from keyasr.pipeline.mai.audio import SAMPLE_RATE
from keyasr.pipeline.mai.speakers import MIN_EMBED_SECONDS, MIN_UNIT_TURNS, MergeResult, assign_global_ids, embed_turns


class FakeStream:
    def __init__(self):
        self.samples = np.zeros(0, dtype=np.float32)

    def accept_waveform(self, sample_rate, samples):
        self.samples = np.concatenate([self.samples, samples])

    def input_finished(self):
        pass


class FakeExtractor:
    """向量 = [收到的 sample 平均值, 1]，讓測試能從音訊內容推出向量。"""

    def __init__(self):
        self.calls = 0

    def create_stream(self):
        return FakeStream()

    def compute(self, stream):
        self.calls += 1
        return [float(stream.samples.mean()), 1.0]


def _pcm_with_levels(*segments: tuple[float, float, float]) -> np.ndarray:
    """(start, end, level)：把該區間填成常數，其他是 0。"""
    total = max(end for _, end, _ in segments)
    pcm = np.zeros(int(total * SAMPLE_RATE), dtype=np.float32)
    for start, end, level in segments:
        pcm[int(start * SAMPLE_RATE) : int(end * SAMPLE_RATE)] = level
    return pcm


def _turn(start, end, chunk, local, embedding=None):
    return Turn(start, end, chunk, local, [Word(start, end, "字", local)], embedding)


def test_cluster_raises_on_mixed_shape_vectors():
    with pytest.raises(ValueError, match="維度"):
        cluster([np.zeros(3), np.zeros(4)], threshold=0.5)


def test_cluster_raises_on_zero_vector_instead_of_silently_merging_everyone():
    # 192 維零向量除以自己的 norm 會是 nan，nan 距離會讓 average-linkage 把所有人併成一群
    # 而不報錯（review 實測）；改成直接拒絕，不要讓它悄悄發生。
    with pytest.raises(ValueError, match="零向量"):
        cluster([A, np.zeros(3)], threshold=0.5)


def test_camps_forbid_merging_same_chunk_even_when_identical():
    """API 在同一片內分開的兩個號碼就是兩個人，聲紋再像也不准合。"""
    vectors = [A, A + 0.001, B]
    labels = cluster(vectors, threshold=0.9, camps=[0, 0, 1])
    assert labels[0] != labels[1]   # 同片、幾乎相同的向量，仍是兩群
    assert len(set(labels)) == 3    # B 與 A 正交（距離 1.0 > 0.9），本來就不會併


def test_camps_allow_merging_across_chunks():
    vectors = _around(A, 2, 1) + _around(A, 2, 2)
    labels = cluster(vectors, threshold=0.5, camps=[0, 0, 1, 1])
    # 兩片各有兩個 A 的樣本：同片的不能合，跨片的會合 → 剛好 2 群
    assert len(set(labels)) == 2
    assert labels[0] != labels[1] and labels[2] != labels[3]


def test_n_speakers_cannot_override_camps():
    vectors = _around(A, 3, 1)
    labels = cluster(vectors, threshold=0.5, n_speakers=1, camps=[0, 0, 0])
    assert len(set(labels)) == 3


def test_camps_default_none_keeps_old_behaviour():
    vectors = _around(A, 4, 1) + _around(B, 4, 2)
    assert cluster(vectors, threshold=0.5) == cluster(vectors, threshold=0.5, camps=None)


def _key_vectors(**spec):
    """spec: {"0:0": (A, 3), ...} → {(0,0): [A+noise]*3, ...}"""
    out = {}
    for name, (base, n) in spec.items():
        c, l = map(int, name.split(":"))
        out[(c, l)] = [v / np.linalg.norm(v) for v in _around(base, n, seed=c * 10 + l)]
    return out


def test_embed_turns_collects_unit_vectors_per_key_and_skips_short_turns():
    pcm = _pcm_with_levels((0, 4, 0.5), (4, 6, 0.9), (6, 10, 0.9), (10, 12, 0.1))
    turns = [
        _turn(0.0, 4.0, 0, 0),   # 4 s：抽
        _turn(4.0, 6.0, 0, 1),   # 2 s：太短，不抽
        _turn(6.0, 10.0, 0, 1),  # 4 s：抽
        _turn(10.0, 12.0, 0, 2), # 2 s：不抽
        _turn(0.0, 4.0, 0, None),  # 沒有 local：跳過
    ]
    extractor = FakeExtractor()
    key_vectors = embed_turns(turns, pcm, extractor)

    assert set(key_vectors) == {(0, 0), (0, 1)}
    assert len(key_vectors[(0, 1)]) == 1
    assert np.isclose(np.linalg.norm(key_vectors[(0, 0)][0]), 1.0)
    assert turns[0].embedding is not None and turns[1].embedding is None and turns[3].embedding is None
    assert extractor.calls == 2
    assert MIN_EMBED_SECONDS == 3.0 and MIN_UNIT_TURNS == 3


def test_embed_turns_skips_turn_whose_slice_runs_past_end_of_pcm():
    """v1 曾經用 len(piece) 判斷長度，turn 落在 pcm 尾端之後時 _slice 回傳空陣列，長度檢查失敗，
    但如果改用 turn.duration 判斷就會誤判成夠長而去抽一個空陣列的向量。"""
    pcm = _pcm_with_levels((0, 2, 0.5))  # 只有 2 s 的音訊
    turns = [_turn(5.0, 8.0, 0, 0)]  # turn 落在 pcm 尾端之後：_slice 回傳空陣列
    extractor = FakeExtractor()
    assert embed_turns(turns, pcm, extractor) == {}
    assert turns[0].embedding is None
    assert extractor.calls == 0


def test_embed_turns_drops_empty_vectors_from_extractor():
    class EmptyExtractor(FakeExtractor):
        def compute(self, stream):
            self.calls += 1
            return []
    pcm = _pcm_with_levels((0, 4, 0.5))
    turns = [_turn(0.0, 4.0, 0, 0)]
    assert embed_turns(turns, pcm, EmptyExtractor()) == {}
    assert turns[0].embedding is None


def test_swapped_locals_across_chunks_get_one_global_id_each():
    """第 1 片 local0=A、local1=B；第 2 片反過來。合併後 A 在兩片同一個號碼，且第一個開口的是 0。"""
    turns = [
        _turn(0.0, 5.0, 0, 0), _turn(5.0, 10.0, 0, 1),
        _turn(100.0, 105.0, 1, 0), _turn(105.0, 110.0, 1, 1),
    ]
    kv = _key_vectors(**{"0:0": (A, 3), "0:1": (B, 3), "1:0": (B, 3), "1:1": (A, 3)})
    result = assign_global_ids(turns, kv, threshold=0.5)

    assert result.clusters == 2 and result.units == 4 and result.thin_units == 0
    assert result.local_to_global == {"0:0": 0, "0:1": 1, "1:0": 1, "1:1": 0}
    assert [t.global_speaker for t in turns] == [0, 1, 1, 0]
    assert all(w.speaker == t.global_speaker for t in turns for w in t.words)


def test_same_chunk_keys_never_merge_even_if_identical():
    """API 把一個人切成兩個 local 時，我們接不回（cannot-link）——spec §3.5 已知限制。"""
    turns = [_turn(0.0, 5.0, 0, 0), _turn(5.0, 10.0, 0, 1)]
    kv = _key_vectors(**{"0:0": (A, 3), "0:1": (A, 3)})
    assert assign_global_ids(turns, kv, threshold=0.9).clusters == 2


def test_every_turn_of_a_key_inherits_the_key_id_including_short_ones():
    turns = [_turn(0.0, 5.0, 0, 0), _turn(5.0, 5.5, 0, 0), _turn(100.0, 105.0, 1, 0), _turn(105.0, 105.5, 1, 0)]
    kv = _key_vectors(**{"0:0": (A, 3), "1:0": (A, 3)})
    result = assign_global_ids(turns, kv, threshold=0.5)
    assert result.clusters == 1
    assert {t.global_speaker for t in turns} == {0}


def test_thin_key_joins_nearest_group_unless_same_chunk():
    turns = [_turn(0.0, 5.0, 0, 0), _turn(100.0, 105.0, 1, 0), _turn(200.0, 201.0, 2, 0), _turn(201.0, 202.0, 1, 1)]
    kv = _key_vectors(**{"0:0": (A, 3), "1:0": (A, 3)})
    kv[(2, 0)] = [A / np.linalg.norm(A)]      # 只有 1 個向量：thin，離 A 群很近，chunk 2 沒人在群裡 → 併入
    kv[(1, 1)] = [A / np.linalg.norm(A)]      # thin，離 A 群也近，但 chunk 1 已有 (1,0) 在群裡 → 自成一群
    result = assign_global_ids(turns, kv, threshold=0.5)
    assert result.local_to_global["2:0"] == result.local_to_global["0:0"]
    assert result.local_to_global["1:1"] != result.local_to_global["1:0"]
    assert result.thin_units == 2 and result.clusters == 2


def test_thin_keys_do_not_chain_into_each_other():
    """兩個 thin key 就算向量一模一樣也不合：證據薄弱的點不能互相當錨。"""
    turns = [_turn(0.0, 5.0, 0, 0), _turn(100.0, 101.0, 1, 0), _turn(200.0, 201.0, 2, 0)]
    kv = _key_vectors(**{"0:0": (B, 3)})
    kv[(1, 0)] = [A / np.linalg.norm(A)]
    kv[(2, 0)] = [A / np.linalg.norm(A)]
    result = assign_global_ids(turns, kv, threshold=0.5)
    assert result.local_to_global["1:0"] != result.local_to_global["2:0"]
    assert result.clusters == 3 and result.thin_units == 2


def test_thin_key_far_from_everyone_and_key_with_no_vectors_stand_alone():
    turns = [_turn(0.0, 5.0, 0, 0), _turn(100.0, 105.0, 1, 0), _turn(200.0, 201.0, 2, 0), _turn(300.0, 300.5, 3, 0)]
    kv = _key_vectors(**{"0:0": (A, 3), "1:0": (A, 3)})
    kv[(2, 0)] = [C / np.linalg.norm(C)]  # thin 且很遠 → 自成一群
    result = assign_global_ids(turns, kv, threshold=0.5)  # (3,0) 完全沒向量
    assert result.clusters == 3 and result.units == 4 and result.thin_units == 2
    assert turns[3].global_speaker is not None


def test_thin_key_ignores_groups_that_have_no_vectors():
    """先出現的沒向量 key 自成一群；後面的 thin key 找最近的群時不能拿它算質心（會 KeyError）。"""
    turns = [_turn(0.0, 0.5, 0, 0), _turn(100.0, 105.0, 1, 0), _turn(200.0, 205.0, 2, 0), _turn(300.0, 301.0, 3, 0)]
    kv = _key_vectors(**{"1:0": (A, 3), "2:0": (A, 3)})   # (0,0) 沒向量、排最前
    kv[(3, 0)] = [A / np.linalg.norm(A)]                    # thin，應併進 A 群
    result = assign_global_ids(turns, kv, threshold=0.5)
    assert result.local_to_global["3:0"] == result.local_to_global["1:0"]
    assert result.clusters == 2 and result.thin_units == 2


def test_thin_distance_uses_average_linkage_to_full_members():
    """thin key 到候選群的距離要跟 cluster() 一樣是「平均連結」——對每個 full 成員的質心分別算距離再平均，
    不是先把成員向量全部攤平算一個質心再算距離（後者系統性偏小，見 speakers.py 的 why 註解）。
    (0,0) 與 (1,0) 都是 A，形成一個有錨群；(2,0) 是 C，自成一群；thin key (3,0) 只有一個向量
    normalize(A+C)，到兩群的平均連結距離都是 1-1/√2≈0.293。"""
    a_unit = A / np.linalg.norm(A)
    c_unit = C / np.linalg.norm(C)
    mixed = a_unit + c_unit
    mixed_unit = mixed / np.linalg.norm(mixed)
    turns = [
        _turn(0.0, 5.0, 0, 0), _turn(100.0, 105.0, 1, 0),
        _turn(200.0, 205.0, 2, 0), _turn(300.0, 301.0, 3, 0),
    ]
    kv = {
        (0, 0): [a_unit] * 3,
        (1, 0): [a_unit] * 3,
        (2, 0): [c_unit] * 3,
        (3, 0): [mixed_unit],
    }

    joined = assign_global_ids(turns, kv, threshold=0.35)
    assert joined.units == 4 and joined.thin_units == 1
    assert joined.clusters == 2  # 併進某個有錨的群（A 或 C 皆可，tie-break 由 min() 決定），不是自成第三群

    alone = assign_global_ids(turns, kv, threshold=0.25)
    assert alone.clusters == 3  # 到兩群都是 0.293 > 0.25，太遠，自成一群


def test_none_local_turns_stay_none_and_are_counted():
    turns = [_turn(0.0, 5.0, 0, 0), _turn(5.0, 6.0, 0, None)]
    kv = _key_vectors(**{"0:0": (A, 3)})
    result = assign_global_ids(turns, kv, threshold=0.5)
    assert result.unresolved_turns == 1
    assert turns[1].global_speaker is None and turns[1].words[0].speaker is None


def test_n_speakers_hint_is_bounded_by_camps():
    turns = [_turn(0.0, 5.0, 0, 0), _turn(5.0, 10.0, 0, 1), _turn(100.0, 105.0, 1, 0)]
    kv = _key_vectors(**{"0:0": (A, 3), "0:1": (B, 3), "1:0": (A, 3)})
    result = assign_global_ids(turns, kv, threshold=0.5, n_speakers=1)
    assert result.clusters == 2  # chunk 0 有兩個人，N=1 做不到


def test_empty_input_is_a_clean_empty_result():
    assert assign_global_ids([], {}, threshold=0.5) == MergeResult(0, 0, 0, 0, 0, {})


def test_all_thin_regime_degrades_to_one_id_per_key():
    """沒有任何 key 夠 MIN_UNIT_TURNS：full 是空的，cluster([]) 回傳 []，沒有錨，thin 也不會互相吸；
    每個 key 各自一個號碼——這是短片、少樣本時的正確退化，不是壞掉。"""
    turns = [_turn(0.0, 1.0, 0, 0), _turn(100.0, 101.0, 1, 0), _turn(200.0, 201.0, 2, 0)]
    unit = A / np.linalg.norm(A)
    kv = {(0, 0): [unit], (1, 0): [unit], (2, 0): [unit]}  # 三個 key 向量完全相同，仍不合併
    result = assign_global_ids(turns, kv, threshold=0.5)
    assert result.clusters == 3 and result.units == 3 and result.thin_units == 3
    assert all(t.global_speaker is not None for t in turns)
