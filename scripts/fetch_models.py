"""把 VAD 與聲紋模型抓到 `MODELS_DIR`（預設 repo 根目錄 models/）。

用法：uv run scripts/fetch_models.py
登記表（URL + sha256）在 keyasr/pipeline/mai/models.py；sha256 不符的檔案不會留下。
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
# settings 需要 DATABASE_URL / JWT_SECRET / OPENROUTER_KEY_SECRET 才能實例化；這支腳本只要 MODELS_DIR，給個佔位值即可。
os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://unused:unused@localhost/unused")
os.environ.setdefault("JWT_SECRET", "unused-by-fetch-models-script-0123456789")
os.environ.setdefault("OPENROUTER_KEY_SECRET", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")

from keyasr.pipeline.mai.models import MODELS, fetch_models, models_dir  # noqa: E402


def main() -> int:
    target = models_dir()
    print(f"模型目錄：{target}")
    report = fetch_models(target)
    for name in report.ok:
        size = (target / name).stat().st_size
        print(f"  ok  {name}（{size:,} B）")
    for name in report.bad:
        print(f"  BAD {name}：sha256 不符，已刪除。URL 內容變了，不要用。（{MODELS[name][0]}）")
    return 1 if report.bad else 0


if __name__ == "__main__":
    sys.exit(main())
