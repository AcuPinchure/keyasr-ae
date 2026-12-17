"""Migration 必須能乾淨地 upgrade / downgrade（DB.md §4、§11）。"""

from __future__ import annotations

import pytest
import sqlalchemy as sa
from alembic import command

from conftest import alembic_config
from keyasr.db.session import engine

EXPECTED_TABLES = {
    "users",
    "refresh_tokens",
    "transcription_jobs",
    "transcript_speakers",
    "transcript_segments",
    "admin_audit_log",
    "dictionary_terms",
    "dictionary_groups",
    "dictionary_group_terms",
}

EXPECTED_PARTIAL_INDEXES = {
    "jobs_list_idx",
    "jobs_owner_idx",
    "jobs_queue_idx",
    "jobs_active_idx",
    "jobs_media_gc_idx",
    "refresh_tokens_user_live_idx",
}

EXPECTED_TRGM_INDEXES = {
    "users_name_trgm_idx",
    "jobs_title_trgm_idx",
    "segments_text_trgm_idx",
}


def _tables(conn: sa.Connection) -> set[str]:
    return set(
        conn.scalars(
            sa.text(
                "SELECT tablename FROM pg_tables WHERE schemaname = 'public'"
            )
        ).all()
    )


def test_schema_objects_exist() -> None:
    with engine.connect() as conn:
        assert EXPECTED_TABLES <= _tables(conn)

        # 三個擴充套件
        exts = set(
            conn.scalars(sa.text("SELECT extname FROM pg_extension")).all()
        )
        assert {"pgcrypto", "citext", "pg_trgm"} <= exts

        # 兩個 enum 型別，值與順序都要對
        for type_name, values in (
            ("user_role", ["admin", "user"]),
            (
                "job_status",
                [
                    "awaiting_upload",
                    "queued",
                    "processing",
                    "succeeded",
                    "failed",
                    "canceled",
                    "rejected_quota",
                ],
            ),
        ):
            got = conn.scalars(
                sa.text(
                    "SELECT e.enumlabel FROM pg_enum e "
                    "JOIN pg_type t ON t.oid = e.enumtypid "
                    "WHERE t.typname = :name ORDER BY e.enumsortorder"
                ),
                {"name": type_name},
            ).all()
            assert list(got) == values

        # set_updated_at() 與三個 trigger
        assert conn.scalar(
            sa.text("SELECT 1 FROM pg_proc WHERE proname = 'set_updated_at'")
        )
        triggers = set(
            conn.scalars(
                sa.text("SELECT tgname FROM pg_trigger WHERE NOT tgisinternal")
            ).all()
        )
        assert {
            "users_set_updated_at",
            "jobs_set_updated_at",
            "speakers_set_updated_at",
        } <= triggers

        # 部分索引（autogenerate 抓不到 WHERE，所以特別驗）
        partial = set(
            conn.scalars(
                sa.text(
                    "SELECT indexname FROM pg_indexes "
                    "WHERE schemaname = 'public' AND indexdef ILIKE '%WHERE%'"
                )
            ).all()
        )
        assert EXPECTED_PARTIAL_INDEXES <= partial

        # trigram GIN 索引
        gin = set(
            conn.scalars(
                sa.text(
                    "SELECT indexname FROM pg_indexes "
                    "WHERE schemaname = 'public' AND indexdef ILIKE '%gin_trgm_ops%'"
                )
            ).all()
        )
        assert EXPECTED_TRGM_INDEXES <= gin

        # DEFERRABLE 唯一約束
        assert conn.scalar(
            sa.text(
                "SELECT condeferrable FROM pg_constraint "
                "WHERE conname = 'segments_job_seq_key'"
            )
        ) is True


def test_updated_at_trigger_fires() -> None:
    """`now()` 是交易時間戳，所以 UPDATE 必須開在另一個交易才看得出差異。"""
    with engine.begin() as conn:
        user_id = conn.scalar(
            sa.text(
                "INSERT INTO users (username, display_name, password_hash) "
                "VALUES ('trigtest', 'Trigger Test', 'x') RETURNING id"
            )
        )
        before = conn.scalar(
            sa.text("SELECT updated_at FROM users WHERE id = :id"), {"id": user_id}
        )

    with engine.begin() as conn:
        conn.execute(
            sa.text("UPDATE users SET display_name = 'Changed' WHERE id = :id"),
            {"id": user_id},
        )
        after = conn.scalar(
            sa.text("SELECT updated_at FROM users WHERE id = :id"), {"id": user_id}
        )
    assert after > before


def test_downgrade_then_upgrade_is_clean() -> None:
    cfg = alembic_config()
    engine.dispose()

    command.downgrade(cfg, "base")
    with engine.connect() as conn:
        assert not (EXPECTED_TABLES & _tables(conn))
        assert not conn.scalar(
            sa.text("SELECT 1 FROM pg_type WHERE typname = 'job_status'")
        )
        assert not conn.scalar(
            sa.text("SELECT 1 FROM pg_proc WHERE proname = 'set_updated_at'")
        )
    engine.dispose()

    command.upgrade(cfg, "head")
    with engine.connect() as conn:
        assert EXPECTED_TABLES <= _tables(conn)


def test_quota_schema_is_gone() -> None:
    with engine.connect() as conn:
        cols = set(conn.scalars(sa.text(
            "SELECT column_name FROM information_schema.columns WHERE table_name = 'users'")).all())
        idx = set(conn.scalars(sa.text("SELECT indexname FROM pg_indexes WHERE schemaname = 'public'")).all())
    assert "quota_limit_usd" not in cols and "jobs_quota_idx" not in idx


def test_openrouter_key_columns_and_all_or_none_check() -> None:
    with engine.connect() as conn:
        cols = set(conn.scalars(sa.text(
            "SELECT column_name FROM information_schema.columns WHERE table_name = 'users'")).all())
        assert {"openrouter_key_ciphertext", "openrouter_key_hint", "openrouter_key_updated_at"} <= cols
        with pytest.raises(sa.exc.IntegrityError):
            conn.execute(sa.text(
                "INSERT INTO users (username, display_name, password_hash, openrouter_key_hint)"
                " VALUES ('half-key', 'H', 'x', 'sk-or-v1-…1234')"))
        conn.rollback()


def test_dictionary_groups_schema() -> None:
    with engine.connect() as conn:
        term_cols = set(conn.scalars(sa.text(
            "SELECT column_name FROM information_schema.columns WHERE table_name = 'dictionary_terms'")).all())
        job_cols = set(conn.scalars(sa.text(
            "SELECT column_name FROM information_schema.columns WHERE table_name = 'transcription_jobs'")).all())
        name_type = conn.scalar(sa.text(
            "SELECT udt_name FROM information_schema.columns "
            "WHERE table_name = 'dictionary_groups' AND column_name = 'name'"))
    assert "description" in term_cols and "enabled" not in term_cols
    assert "dictionary_groups" in job_cols
    assert name_type == "citext"
