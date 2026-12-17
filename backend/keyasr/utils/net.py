"""網路相關小工具。"""

from __future__ import annotations

import ipaddress


def normalize_ip(value: str | None) -> str | None:
    """轉成可以寫進 `INET` 欄位的字串；不是合法 IP 就回 `None`。

    測試用的 `TestClient` 會給 `"testclient"`，某些代理也可能塞進非 IP 的字串，
    直接寫入 `INET` 會炸掉整個請求 —— 記錄來源 IP 不值得讓功能失敗。
    """
    if not value:
        return None
    value = value.strip()
    if value.startswith("[") and value.endswith("]"):  # [::1]:port 形式
        value = value[1:-1]
    try:
        return str(ipaddress.ip_address(value))
    except ValueError:
        return None
