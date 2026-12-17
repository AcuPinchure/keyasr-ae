"""詞彙群組（多對多）、詞彙說明，以及 job 的群組快照

- `dictionary_terms`：移除 `enabled`，新增 `description`（≤ 500 字）
- 新表 `dictionary_groups`（名稱不分大小寫、每人唯一）與 `dictionary_group_terms`
- `transcription_jobs.dictionary_groups`：建立 job 當下所選群組的快照

Revision ID: 0006_dictionary_groups
Revises: 0005_user_openrouter_key
Create Date: 2026-12-17

"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0006_dictionary_groups"
down_revision: str | None = "0005_user_openrouter_key"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


UPGRADE = """
ALTER TABLE dictionary_terms
    DROP COLUMN enabled,
    ADD COLUMN description TEXT,
    ADD CONSTRAINT dictionary_description_len
        CHECK (description IS NULL OR char_length(description) <= 500);

CREATE TABLE dictionary_groups (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name        CITEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT dictionary_groups_owner_name_key UNIQUE (owner_id, name),
    CONSTRAINT dictionary_groups_name_len CHECK (char_length(name) BETWEEN 1 AND 100)
);
CREATE INDEX dictionary_groups_owner_idx ON dictionary_groups (owner_id);
CREATE TRIGGER dictionary_groups_set_updated_at BEFORE UPDATE ON dictionary_groups
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE dictionary_group_terms (
    group_id    UUID NOT NULL REFERENCES dictionary_groups(id) ON DELETE CASCADE,
    term_id     UUID NOT NULL REFERENCES dictionary_terms(id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (group_id, term_id)
);
CREATE INDEX dictionary_group_terms_term_idx ON dictionary_group_terms (term_id);

ALTER TABLE transcription_jobs
    ADD COLUMN dictionary_groups JSONB NOT NULL DEFAULT '[]'::jsonb;
"""

DOWNGRADE = """
ALTER TABLE transcription_jobs DROP COLUMN IF EXISTS dictionary_groups;
DROP TABLE IF EXISTS dictionary_group_terms;
DROP TABLE IF EXISTS dictionary_groups;
ALTER TABLE dictionary_terms
    DROP CONSTRAINT IF EXISTS dictionary_description_len,
    DROP COLUMN description,
    ADD COLUMN enabled BOOLEAN NOT NULL DEFAULT true;
"""


def upgrade() -> None:
    op.execute(UPGRADE)


def downgrade() -> None:
    op.execute(DOWNGRADE)
