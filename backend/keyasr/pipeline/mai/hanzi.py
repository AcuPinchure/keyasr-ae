"""簡體 → 台灣繁體。

mai-transcribe-2 對中文一律回簡體（2026-09-18 實測：`language` 送 `zh` 或 `zh-TW` 都一樣，
transcribe-poc 的正式稿也是簡體）。逐字稿是給台灣使用者看的，所以中文結果統一轉成台灣繁體
（OpenCC `s2tw`：只轉成台灣字形，不做用語轉換，例如「软件」→「軟件」），除非使用者的 `language_hint` 明講要簡體。
"""

from __future__ import annotations

from functools import lru_cache

SIMPLIFIED_TAGS = frozenset({"zh-cn", "zh-hans", "zh-sg", "zh-my"})


@lru_cache(maxsize=1)
def _converter():
    from opencc import OpenCC  # noqa: PLC0415 - 只有中文結果才載入字典

    return OpenCC("s2tw")


def to_traditional(text: str) -> str:
    if not text:
        return text
    return _converter().convert(text)


def should_convert_to_traditional(
    language_hint: str | None, detected_language: str | None
) -> bool:
    """中文就轉，除非 hint 明確是簡體。模型回的 `language` 標籤只用來判斷「是不是中文」。"""
    hint = (language_hint or "").strip().lower()
    if hint:
        if hint in SIMPLIFIED_TAGS or hint.startswith("zh-hans"):
            return False
        return hint == "zh" or hint.startswith("zh-")
    detected = (detected_language or "").strip().lower()
    return detected == "zh" or detected.startswith("zh-")
