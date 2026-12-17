"""initial schema (DB.md §4)

手寫 migration —— 不是 `--autogenerate` 的產出（DB.md §11.4）。
部分索引的 WHERE 子句、`DEFERRABLE` 約束與 trigger 自動偵測不到，
因此整份 DDL 以原始 SQL 逐字對應 DB.md §4。

首次建表時資料表都是空的，所以索引用一般的 `CREATE INDEX`；
日後在已上線的 `transcript_segments` 上補索引才需要
`CREATE INDEX CONCURRENTLY` + `op.get_context().autocommit_block()`（DB.md §11.2）。

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-09-17

"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0001_initial_schema"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


# ── §4.0 擴充套件與 updated_at trigger ─────────────────────────────────

EXTENSIONS = """
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "citext";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";
"""

SET_UPDATED_AT = """
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
"""

# ── §4.1 users ────────────────────────────────────────────────────────

USERS = """
CREATE TYPE user_role AS ENUM ('admin', 'user');

CREATE TABLE users (
    id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    username             CITEXT      NOT NULL,
    email                CITEXT,
    display_name         TEXT        NOT NULL,
    password_hash        TEXT        NOT NULL,
    role                 user_role   NOT NULL DEFAULT 'user',
    is_active            BOOLEAN     NOT NULL DEFAULT TRUE,
    quota_limit_usd      NUMERIC(12, 6),
    must_change_password BOOLEAN     NOT NULL DEFAULT FALSE,
    last_login_at        TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT users_username_key  UNIQUE (username),
    CONSTRAINT users_email_key     UNIQUE (email),
    CONSTRAINT users_username_len  CHECK (char_length(username) BETWEEN 3 AND 64),
    CONSTRAINT users_quota_nonneg  CHECK (quota_limit_usd IS NULL OR quota_limit_usd >= 0)
);

CREATE INDEX users_created_idx ON users (created_at DESC);
CREATE INDEX users_name_trgm_idx ON users USING gin (display_name gin_trgm_ops);

CREATE TRIGGER users_set_updated_at BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
"""

# ── §4.2 refresh_tokens ───────────────────────────────────────────────

REFRESH_TOKENS = """
CREATE TABLE refresh_tokens (
    id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash   BYTEA       NOT NULL,
    family_id    UUID        NOT NULL,
    issued_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at   TIMESTAMPTZ NOT NULL,
    revoked_at   TIMESTAMPTZ,
    replaced_by  UUID        REFERENCES refresh_tokens(id) ON DELETE SET NULL,
    user_agent   TEXT,
    client_ip    INET,

    CONSTRAINT refresh_tokens_hash_key UNIQUE (token_hash)
);

CREATE INDEX refresh_tokens_user_live_idx ON refresh_tokens (user_id)
    WHERE revoked_at IS NULL;
CREATE INDEX refresh_tokens_expires_idx ON refresh_tokens (expires_at);
"""

# ── §4.3 transcription_jobs ───────────────────────────────────────────

JOBS = """
CREATE TYPE job_status AS ENUM (
    'awaiting_upload',
    'queued',
    'processing',
    'succeeded',
    'failed',
    'canceled',
    'rejected_quota'
);

CREATE TABLE transcription_jobs (
    id                       UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id                 UUID        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,

    title                    TEXT        NOT NULL,
    language_hint            TEXT,
    detected_language        TEXT,

    original_filename        TEXT        NOT NULL,
    mime_type                TEXT        NOT NULL,
    size_bytes               BIGINT      NOT NULL,
    duration_ms              INTEGER,
    checksum_sha256          BYTEA,

    storage_path             TEXT,
    upload_chunk_size        INTEGER,
    upload_received_bytes    BIGINT      NOT NULL DEFAULT 0,
    upload_received_chunks   INTEGER[]   NOT NULL DEFAULT '{}',
    upload_expires_at        TIMESTAMPTZ,
    media_deleted_at         TIMESTAMPTZ,

    status                   job_status  NOT NULL DEFAULT 'awaiting_upload',
    progress_pct             SMALLINT    NOT NULL DEFAULT 0,
    progress_stage           TEXT,
    attempt_count            SMALLINT    NOT NULL DEFAULT 0,
    error_code               TEXT,
    error_message            TEXT,
    worker_heartbeat_at      TIMESTAMPTZ,

    model                    TEXT        NOT NULL DEFAULT 'mai-transcribe-2',
    openrouter_generation_id TEXT,
    estimated_cost_usd       NUMERIC(12, 6),
    actual_cost_usd          NUMERIC(12, 6),

    speaker_count            SMALLINT,
    segment_count            INTEGER,

    queued_at                TIMESTAMPTZ,
    started_at               TIMESTAMPTZ,
    finished_at              TIMESTAMPTZ,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at               TIMESTAMPTZ,

    CONSTRAINT jobs_size_pos        CHECK (size_bytes > 0),
    CONSTRAINT jobs_duration_pos    CHECK (duration_ms IS NULL OR duration_ms > 0),
    CONSTRAINT jobs_progress_range  CHECK (progress_pct BETWEEN 0 AND 100),
    CONSTRAINT jobs_received_range  CHECK (upload_received_bytes BETWEEN 0 AND size_bytes),
    CONSTRAINT jobs_cost_nonneg     CHECK (
        (estimated_cost_usd IS NULL OR estimated_cost_usd >= 0) AND
        (actual_cost_usd    IS NULL OR actual_cost_usd    >= 0)
    ),
    CONSTRAINT jobs_terminal_finished CHECK (
        (status IN ('succeeded', 'failed', 'canceled', 'rejected_quota'))
        = (finished_at IS NOT NULL)
    )
);

CREATE INDEX jobs_list_idx ON transcription_jobs (created_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX jobs_owner_idx ON transcription_jobs (owner_id, created_at DESC)
    WHERE deleted_at IS NULL;

-- 額度聚合：軟刪除的 job 仍計入額度（DB.md §1 第 4 點），故不加 deleted_at 述詞
CREATE INDEX jobs_quota_idx ON transcription_jobs (owner_id)
    WHERE status NOT IN ('failed', 'canceled', 'rejected_quota');

CREATE INDEX jobs_queue_idx ON transcription_jobs (queued_at)
    WHERE status = 'queued';

CREATE INDEX jobs_active_idx ON transcription_jobs (status)
    WHERE status IN ('awaiting_upload', 'queued', 'processing');

CREATE INDEX jobs_media_gc_idx ON transcription_jobs (finished_at)
    WHERE storage_path IS NOT NULL;

CREATE INDEX jobs_title_trgm_idx ON transcription_jobs USING gin (title gin_trgm_ops);

CREATE TRIGGER jobs_set_updated_at BEFORE UPDATE ON transcription_jobs
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
"""

# ── §4.4 transcript_speakers ──────────────────────────────────────────

SPEAKERS = """
CREATE TABLE transcript_speakers (
    id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id       UUID        NOT NULL REFERENCES transcription_jobs(id) ON DELETE CASCADE,
    label        TEXT        NOT NULL,
    display_name TEXT,
    seq          SMALLINT    NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT speakers_job_label_key UNIQUE (job_id, label),
    CONSTRAINT speakers_job_seq_key   UNIQUE (job_id, seq),
    CONSTRAINT speakers_seq_nonneg    CHECK (seq >= 0)
);

CREATE INDEX speakers_job_idx ON transcript_speakers (job_id, seq);

CREATE TRIGGER speakers_set_updated_at BEFORE UPDATE ON transcript_speakers
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
"""

# ── §4.5 transcript_segments ──────────────────────────────────────────

SEGMENTS = """
CREATE TABLE transcript_segments (
    id          BIGSERIAL   PRIMARY KEY,
    job_id      UUID        NOT NULL REFERENCES transcription_jobs(id) ON DELETE CASCADE,
    seq         INTEGER     NOT NULL,
    start_ms    INTEGER     NOT NULL,
    end_ms      INTEGER     NOT NULL,
    speaker_id  UUID        REFERENCES transcript_speakers(id) ON DELETE SET NULL,
    text        TEXT        NOT NULL,
    confidence  REAL,
    edited_at   TIMESTAMPTZ,
    edited_by   UUID        REFERENCES users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT segments_job_seq_key UNIQUE (job_id, seq) DEFERRABLE INITIALLY IMMEDIATE,
    CONSTRAINT segments_time_order  CHECK (start_ms >= 0 AND end_ms >= start_ms),
    CONSTRAINT segments_edit_pair   CHECK ((edited_at IS NULL) = (edited_by IS NULL))
);

CREATE INDEX segments_job_start_idx ON transcript_segments (job_id, start_ms);
CREATE INDEX segments_speaker_idx   ON transcript_segments (speaker_id);
CREATE INDEX segments_text_trgm_idx ON transcript_segments USING gin (text gin_trgm_ops);
"""

# ── §4.6 admin_audit_log ──────────────────────────────────────────────

AUDIT = """
CREATE TABLE admin_audit_log (
    id          BIGSERIAL   PRIMARY KEY,
    actor_id    UUID        REFERENCES users(id) ON DELETE SET NULL,
    action      TEXT        NOT NULL,
    target_type TEXT        NOT NULL,
    target_id   UUID,
    detail      JSONB       NOT NULL DEFAULT '{}'::jsonb,
    client_ip   INET,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT audit_target_type_chk CHECK (target_type IN ('user', 'job'))
);

CREATE INDEX audit_target_idx ON admin_audit_log (target_type, target_id, created_at DESC);
CREATE INDEX audit_actor_idx  ON admin_audit_log (actor_id, created_at DESC);
"""


DOWNGRADE = """
DROP TABLE IF EXISTS admin_audit_log;
DROP TABLE IF EXISTS transcript_segments;
DROP TABLE IF EXISTS transcript_speakers;
DROP TABLE IF EXISTS transcription_jobs;
DROP TABLE IF EXISTS refresh_tokens;
DROP TABLE IF EXISTS users;

DROP TYPE IF EXISTS job_status;
DROP TYPE IF EXISTS user_role;

DROP FUNCTION IF EXISTS set_updated_at();

DROP EXTENSION IF EXISTS "pg_trgm";
DROP EXTENSION IF EXISTS "citext";
DROP EXTENSION IF EXISTS "pgcrypto";
"""


def upgrade() -> None:
    op.execute(EXTENSIONS)
    op.execute(SET_UPDATED_AT)
    op.execute(USERS)
    op.execute(REFRESH_TOKENS)
    op.execute(JOBS)
    op.execute(SPEAKERS)
    op.execute(SEGMENTS)
    op.execute(AUDIT)


def downgrade() -> None:
    op.execute(DOWNGRADE)
