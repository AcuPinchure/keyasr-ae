"""JSON 序列化的兩個全域約定（API.md §1）。

- 金額：字串、固定六位小數（`"12.480000"`），不用 JSON number。
- 時間：ISO-8601、UTC、帶 `Z`、毫秒精度（`"2026-09-17T07:04:12.318Z"`）。
"""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import ROUND_HALF_UP, Decimal

MONEY_QUANT = Decimal("0.000001")


def money(value: Decimal | int | float | str | None) -> str | None:
    """`Decimal` → 六位小數字串。`None` 直接傳回 `None`（代表無上限 / 未知）。"""
    if value is None:
        return None
    if not isinstance(value, Decimal):
        value = Decimal(str(value))
    return str(value.quantize(MONEY_QUANT, rounding=ROUND_HALF_UP))


def iso_z(value: datetime | None) -> str | None:
    """`datetime` → `2026-09-17T07:04:12.318Z`。naive 視為 UTC。"""
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    value = value.astimezone(timezone.utc)
    return f"{value:%Y-%m-%dT%H:%M:%S}.{value.microsecond // 1000:03d}Z"


def utcnow() -> datetime:
    return datetime.now(tz=timezone.utc)
