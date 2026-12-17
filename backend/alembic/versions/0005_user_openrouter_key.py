"""使用者自備 OpenRouter key：Fernet 密文、遮罩提示與更新時間

三欄必須同為 NULL 或同為非 NULL。

Revision ID: 0005_user_openrouter_key
Revises: 0004_drop_quota
Create Date: 2026-12-17

"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0005_user_openrouter_key"
down_revision: str | None = "0004_drop_quota"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


UPGRADE = """
ALTER TABLE users
    ADD COLUMN openrouter_key_ciphertext BYTEA,
    ADD COLUMN openrouter_key_hint TEXT,
    ADD COLUMN openrouter_key_updated_at TIMESTAMPTZ,
    ADD CONSTRAINT users_openrouter_key_all_or_none CHECK (
        (openrouter_key_ciphertext IS NULL) = (openrouter_key_hint IS NULL)
        AND (openrouter_key_hint IS NULL) = (openrouter_key_updated_at IS NULL)
    );
"""

DOWNGRADE = """
ALTER TABLE users
    DROP CONSTRAINT IF EXISTS users_openrouter_key_all_or_none,
    DROP COLUMN openrouter_key_updated_at,
    DROP COLUMN openrouter_key_hint,
    DROP COLUMN openrouter_key_ciphertext;
"""


def upgrade() -> None:
    op.execute(UPGRADE)


def downgrade() -> None:
    op.execute(DOWNGRADE)
