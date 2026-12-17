"""打包守關係：不跨長靜音、不超過上限、超過就等分、相鄰共用邊界、不留空 chunk。（移植自 transcribe-poc）"""

from math import isclose

from keyasr.pipeline.mai.audio import SAMPLE_RATE
from keyasr.pipeline.mai.chunking import MAX_GAP_SECONDS, Chunk, hard_split, pack_spans, sample_range
from keyasr.pipeline.mai.vad import MAX_SPEECH_SECONDS

CAP = 2621.0


def test_gap_limit_is_read_from_vad_not_copied():
    assert MAX_GAP_SECONDS == MAX_SPEECH_SECONDS


def test_adjacent_spans_merge_within_gap_and_cap():
    assert pack_spans([(0, 10), (15, 25), (30, 40)], max_seconds=CAP) == [(0, 40)]


def test_long_silence_starts_a_new_request():
    gap = MAX_GAP_SECONDS + 0.5
    assert pack_spans([(0, 10), (10 + gap, 20 + gap)], max_seconds=CAP) == [(0, 10), (10 + gap, 20 + gap)]


def test_merge_never_exceeds_cap():
    spans = [(i * 30.0, i * 30.0 + 29.0) for i in range(100)]
    packed = pack_spans(spans, max_seconds=CAP)
    assert len(packed) == 2
    assert all(end - start <= CAP for start, end in packed)


def test_empty_in_empty_out():
    assert pack_spans([], max_seconds=CAP) == []
    assert hard_split([], max_seconds=CAP) == ([], 0)


def test_span_exactly_at_cap_is_not_split():
    chunks, split = hard_split([(0.0, CAP)], max_seconds=CAP)
    assert split == 0
    assert chunks == [Chunk(0, 0.0, CAP)]


def test_oversized_span_is_split_into_equal_pieces_and_counted():
    chunks, split = hard_split([(100.0, 100.0 + 5000.0)], max_seconds=CAP)
    assert split == 1
    assert len(chunks) == 2
    assert all(isclose(c.duration, 2500.0) for c in chunks)


def test_slightly_over_a_multiple_leaves_no_tiny_tail():
    chunks, _ = hard_split([(0.0, 2 * CAP + 0.001)], max_seconds=CAP)
    assert len(chunks) == 3
    assert min(c.duration for c in chunks) > CAP / 2


def test_neighbours_share_the_exact_same_edge():
    chunks, _ = hard_split([(7.3, 7.3 + 3 * CAP + 1.0)], max_seconds=CAP)
    for a, b in zip(chunks, chunks[1:]):
        assert a.end == b.start
    assert chunks[0].start == 7.3 and chunks[-1].end == 7.3 + 3 * CAP + 1.0


def test_indices_run_across_all_spans():
    chunks, _ = hard_split([(0.0, 10.0), (100.0, 100.0 + 3 * CAP)], max_seconds=CAP)
    assert [c.index for c in chunks] == [0, 1, 2, 3]


def test_sample_range_rounds_to_samples():
    assert sample_range(Chunk(0, 0.0, 1.5)) == (0, int(1.5 * SAMPLE_RATE))
    start, end = sample_range(Chunk(0, 0.00001, 0.00002))
    assert end <= start
