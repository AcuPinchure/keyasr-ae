"""移除管理者額度系統；轉錄模型預設值改為 mai-transcribe-2.5

額度（users.quota_limit_usd、jobs_quota_idx）不再使用；成本估算仍保留。
`jobs_quota_idx` 的定義與 0001 完全相同，downgrade 時原樣重建。

Revision ID: 0004_drop_quota
Revises: 0003_transcribe_style
Create Date: 2026-12-17

"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0004_drop_quota"
down_revision: str | None = "0003_transcribe_style"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


UPGRADE = """
ALTER TABLE users
    DROP CONSTRAINT IF EXISTS users_quota_nonneg,
    DROP COLUMN quota_limit_usd;

DROP INDEX IF EXISTS jobs_quota_idx;

ALTER TABLE transcription_jobs
    ALTER COLUMN model SET DEFAULT 'microsoft/mai-transcribe-2.5';
"""

DOWNGRADE = """
ALTER TABLE transcription_jobs
    ALTER COLUMN model SET DEFAULT 'mai-transcribe-2';

CREATE INDEX jobs_quota_idx ON transcription_jobs (owner_id)
    WHERE status NOT IN ('failed', 'canceled', 'rejected_quota');

ALTER TABLE users
    ADD COLUMN quota_limit_usd NUMERIC(12, 6),
    ADD CONSTRAINT users_quota_nonneg
        CHECK (quota_limit_usd IS NULL OR quota_limit_usd >= 0);
"""


def upgrade() -> None:
    op.execute(UPGRADE)


def downgrade() -> None:
    op.execute(DOWNGRADE)
