"""job transcribe_style: verbatim / clean (DB.md §4.3)

`clean` 讓模型移除贅字（嗯、那個、重複的起頭），`verbatim` 照實逐字。
和詞彙快照一樣存在 job 上：重試要用同一個設定。

Revision ID: 0003_transcribe_style
Revises: 0002_dictionary_terms
Create Date: 2026-11-06

"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0003_transcribe_style"
down_revision: str | None = "0002_dictionary_terms"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


UPGRADE = """
ALTER TABLE transcription_jobs
    ADD COLUMN transcribe_style TEXT NOT NULL DEFAULT 'verbatim',
    ADD CONSTRAINT jobs_transcribe_style_chk
        CHECK (transcribe_style IN ('verbatim', 'clean'));
"""

DOWNGRADE = """
ALTER TABLE transcription_jobs DROP COLUMN IF EXISTS transcribe_style;
"""


def upgrade() -> None:
    op.execute(UPGRADE)


def downgrade() -> None:
    op.execute(DOWNGRADE)
