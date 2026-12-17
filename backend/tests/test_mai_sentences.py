"""字級 token 依標點與換人組成句子；句子要帶起訖時間。（移植自 transcribe-poc 的 media 測試，加上 end）"""

from keyasr.pipeline.mai.sentences import MAX_SENTENCE_CHARS, Segment, Token, group_into_sentences


def test_tokens_without_speaker_form_one_sentence_with_span():
    tokens = [Token(0.0, 0.4, "徐議員", None), Token(0.5, 0.6, "，", None), Token(1.0, 1.4, "請發言", None), Token(2.0, 2.6, "謝謝。", None)]
    assert group_into_sentences(tokens) == [Segment(0.0, 2.6, "徐議員，請發言謝謝。", None)]


def test_speaker_change_forces_a_break():
    tokens = [
        Token(0.0, 1.0, "徐議員請發言", 0),
        Token(2.0, 2.5, "謝謝", 1),
        Token(3.0, 3.5, "主席。", 1),
    ]
    assert group_into_sentences(tokens) == [
        Segment(0.0, 1.0, "徐議員請發言", 0),
        Segment(2.0, 3.5, "謝謝主席。", 1),
    ]


def test_sentence_endings_break_within_one_speaker():
    tokens = [Token(0.0, 1.0, "請發言。", 0), Token(62.0, 63.0, "謝謝主席。", 0)]
    assert group_into_sentences(tokens) == [Segment(0.0, 1.0, "請發言。", 0), Segment(62.0, 63.0, "謝謝主席。", 0)]


def test_long_run_of_commas_still_breaks_within_one_speaker():
    tokens = [Token(float(i), float(i) + 0.5, "十個字十個字十個字，", 0) for i in range(10)]
    segments = group_into_sentences(tokens)
    assert len(segments) > 1
    assert all(segment.speaker == 0 for segment in segments)
    assert all(len(segment.text) <= MAX_SENTENCE_CHARS + 10 for segment in segments)


def test_empty_tokens_are_skipped_and_string_labels_pass_through():
    segments = group_into_sentences([Token(0.0, 0.1, "", 0), Token(0.5, 1.0, "好。", "SPEAKER_1-2")])
    assert segments == [Segment(0.5, 1.0, "好。", "SPEAKER_1-2")]


def test_end_never_precedes_start_even_when_tokens_have_no_end():
    segments = group_into_sentences([Token(3.0, 2.0, "好。", None)])
    assert segments[0].end >= segments[0].start
