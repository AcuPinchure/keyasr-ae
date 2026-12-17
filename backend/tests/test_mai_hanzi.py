"""mai-transcribe-2 對中文一律吐簡體（language=zh 與 zh-TW 都實測如此，2026-09-18）；
逐字稿要給台灣使用者看，所以中文結果統一轉成台灣繁體，除非使用者明講要簡體。"""

import pytest

from keyasr.pipeline.mai.hanzi import should_convert_to_traditional, to_traditional


def test_converts_simplified_to_taiwan_traditional_characters_only():
    # s2tw 只轉字形、不做用語轉換：「软件」→「軟件」，不是「軟體」
    assert to_traditional("软件的进度与风险，我这边会追。") == "軟件的進度與風險，我這邊會追。"


def test_traditional_and_non_chinese_text_pass_through_unchanged():
    assert to_traditional("已經是繁體。") == "已經是繁體。"
    assert to_traditional("Hello, world. 12:30") == "Hello, world. 12:30"
    assert to_traditional("") == ""


@pytest.mark.parametrize(
    ("hint", "detected", "expected"),
    [
        ("zh-TW", "zh", True),
        ("zh-TW", None, True),
        ("zh-Hant", "zh", True),
        (None, "zh", True),  # 自動偵測到中文：這是台灣的產品，預設給繁體
        (None, "zh-cn", True),  # 模型回的 language 標籤不可靠（zh-TW 提示仍回 zh），只看 hint
        ("zh-CN", "zh", False),
        ("zh-Hans", "zh", False),
        ("zh-SG", "zh", False),
        ("en", "en", False),
        ("ja", "ja", False),
        (None, "en", False),
        (None, None, False),
    ],
)
def test_conversion_applies_to_chinese_unless_simplified_was_requested(hint, detected, expected):
    assert should_convert_to_traditional(hint, detected) is expected
