"""per-user dictionary terms + job phrase snapshot (DB.md §4.7)

每位使用者自己的詞彙表（keyword biasing），以及 job 建立當下啟用詞彙的快照。
快照放在 job 上而不是轉檔時才去查詞彙表：使用者事後改詞彙表不該影響已送出的
job，重試也要用同一份。

Revision ID: 0002_dictionary_terms
Revises: 0001_initial_schema
Create Date: 2026-10-30

"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0002_dictionary_terms"
down_revision: str | None = "0001_initial_schema"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


UPGRADE = """
CREATE TABLE dictionary_terms (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id   UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    term       CITEXT      NOT NULL,
    enabled    BOOLEAN     NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT dictionary_owner_term_key UNIQUE (owner_id, term),
    CONSTRAINT dictionary_term_len CHECK (char_length(term) BETWEEN 1 AND 200)
);

CREATE INDEX dictionary_owner_idx ON dictionary_terms (owner_id, created_at);

CREATE TRIGGER dictionary_set_updated_at BEFORE UPDATE ON dictionary_terms
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE transcription_jobs
    ADD COLUMN phrases TEXT[] NOT NULL DEFAULT '{}'::text[];
"""

DOWNGRADE = """
ALTER TABLE transcription_jobs DROP COLUMN IF EXISTS phrases;
DROP TABLE IF EXISTS dictionary_terms;
"""


def upgrade() -> None:
    op.execute(UPGRADE)


def downgrade() -> None:
    op.execute(DOWNGRADE)
