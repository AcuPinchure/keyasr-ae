"""ORM 模型 —— 逐欄對應 docs/backend/DB.md §4。

實際的 DDL（擴充套件、trigger、部分索引、DEFERRABLE 約束）由手寫的 Alembic
migration 建立；這裡的 `__table_args__` 只是把同樣的約束描述給 ORM 與型別檢查用。
不要對這些 metadata 跑 `create_all()`，測試也走 migration。
"""

from __future__ import annotations

import enum
import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    REAL,
    SmallInteger,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import (
    ARRAY,
    BYTEA,
    CITEXT,
    ENUM,
    INET,
    JSONB,
    UUID as PGUUID,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


# ── Enum 型別（PG 原生 enum，型別本身由 migration 建立）──────────────────


class UserRole(str, enum.Enum):
    admin = "admin"
    user = "user"


class JobStatus(str, enum.Enum):
    awaiting_upload = "awaiting_upload"
    queued = "queued"
    processing = "processing"
    succeeded = "succeeded"
    failed = "failed"
    canceled = "canceled"
    rejected_quota = "rejected_quota"


#: 終態（DB.md §3）：`status` 為終態 ⟺ `finished_at IS NOT NULL`
TERMINAL_STATUSES: frozenset[JobStatus] = frozenset(
    {
        JobStatus.succeeded,
        JobStatus.failed,
        JobStatus.canceled,
        JobStatus.rejected_quota,
    }
)

#: 在途（pending）狀態
IN_FLIGHT_STATUSES: frozenset[JobStatus] = frozenset(
    {JobStatus.awaiting_upload, JobStatus.queued, JobStatus.processing}
)


def _pg_enum(py_enum: type[enum.Enum], name: str) -> ENUM:
    return ENUM(
        py_enum,
        name=name,
        create_type=False,
        values_callable=lambda obj: [e.value for e in obj],
    )


user_role_enum = _pg_enum(UserRole, "user_role")
job_status_enum = _pg_enum(JobStatus, "job_status")

_TZ = DateTime(timezone=True)
_NOW = text("now()")


# ── users（DB.md §4.1）─────────────────────────────────────────────────


class User(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    username: Mapped[str] = mapped_column(CITEXT, nullable=False)
    email: Mapped[str | None] = mapped_column(CITEXT)
    display_name: Mapped[str] = mapped_column(Text, nullable=False)
    password_hash: Mapped[str] = mapped_column(Text, nullable=False)
    role: Mapped[UserRole] = mapped_column(
        user_role_enum, nullable=False, server_default=text("'user'")
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=text("true")
    )
    must_change_password: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=text("false")
    )
    last_login_at: Mapped[datetime | None] = mapped_column(_TZ)
    openrouter_key_ciphertext: Mapped[bytes | None] = mapped_column(BYTEA)
    openrouter_key_hint: Mapped[str | None] = mapped_column(Text)
    openrouter_key_updated_at: Mapped[datetime | None] = mapped_column(_TZ)
    created_at: Mapped[datetime] = mapped_column(_TZ, nullable=False, server_default=_NOW)
    updated_at: Mapped[datetime] = mapped_column(_TZ, nullable=False, server_default=_NOW)

    refresh_tokens: Mapped[list[RefreshToken]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
        foreign_keys="RefreshToken.user_id",
    )

    __table_args__ = (
        UniqueConstraint("username", name="users_username_key"),
        UniqueConstraint("email", name="users_email_key"),
        CheckConstraint(
            "char_length(username) BETWEEN 3 AND 64", name="users_username_len"
        ),
        CheckConstraint(
            "(openrouter_key_ciphertext IS NULL) = (openrouter_key_hint IS NULL)"
            " AND (openrouter_key_hint IS NULL) = (openrouter_key_updated_at IS NULL)",
            name="users_openrouter_key_all_or_none",
        ),
        Index("users_created_idx", text("created_at DESC")),
        Index(
            "users_name_trgm_idx",
            "display_name",
            postgresql_using="gin",
            postgresql_ops={"display_name": "gin_trgm_ops"},
        ),
    )

    def __repr__(self) -> str:  # pragma: no cover - 除錯用
        return f"<User {self.username} role={self.role}>"


# ── refresh_tokens（DB.md §4.2）────────────────────────────────────────


class RefreshToken(Base):
    __tablename__ = "refresh_tokens"

    id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    token_hash: Mapped[bytes] = mapped_column(BYTEA, nullable=False)
    family_id: Mapped[uuid.UUID] = mapped_column(PGUUID(as_uuid=True), nullable=False)
    issued_at: Mapped[datetime] = mapped_column(_TZ, nullable=False, server_default=_NOW)
    expires_at: Mapped[datetime] = mapped_column(_TZ, nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(_TZ)
    replaced_by: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("refresh_tokens.id", ondelete="SET NULL")
    )
    user_agent: Mapped[str | None] = mapped_column(Text)
    client_ip: Mapped[str | None] = mapped_column(INET)

    user: Mapped[User] = relationship(
        back_populates="refresh_tokens", foreign_keys=[user_id]
    )

    __table_args__ = (
        UniqueConstraint("token_hash", name="refresh_tokens_hash_key"),
        Index(
            "refresh_tokens_user_live_idx",
            "user_id",
            postgresql_where=text("revoked_at IS NULL"),
        ),
        Index("refresh_tokens_expires_idx", "expires_at"),
    )


# ── transcription_jobs（DB.md §4.3）────────────────────────────────────


class TranscriptionJob(Base):
    __tablename__ = "transcription_jobs"

    id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    owner_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )

    # 使用者可見
    title: Mapped[str] = mapped_column(Text, nullable=False)
    language_hint: Mapped[str | None] = mapped_column(Text)
    detected_language: Mapped[str | None] = mapped_column(Text)

    # 媒體中繼資料（媒體檔刪除後仍保留）
    original_filename: Mapped[str] = mapped_column(Text, nullable=False)
    mime_type: Mapped[str] = mapped_column(Text, nullable=False)
    size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    duration_ms: Mapped[int | None] = mapped_column(Integer)
    checksum_sha256: Mapped[bytes | None] = mapped_column(BYTEA)

    # 暫存媒體（生命週期只到 job 結束）
    storage_path: Mapped[str | None] = mapped_column(Text)
    upload_chunk_size: Mapped[int | None] = mapped_column(Integer)
    upload_received_bytes: Mapped[int] = mapped_column(
        BigInteger, nullable=False, server_default=text("0")
    )
    upload_received_chunks: Mapped[list[int]] = mapped_column(
        ARRAY(Integer), nullable=False, server_default=text("'{}'::integer[]")
    )
    upload_expires_at: Mapped[datetime | None] = mapped_column(_TZ)
    media_deleted_at: Mapped[datetime | None] = mapped_column(_TZ)

    # 流程狀態
    status: Mapped[JobStatus] = mapped_column(
        job_status_enum, nullable=False, server_default=text("'awaiting_upload'")
    )
    progress_pct: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, server_default=text("0")
    )
    progress_stage: Mapped[str | None] = mapped_column(Text)
    attempt_count: Mapped[int] = mapped_column(
        SmallInteger, nullable=False, server_default=text("0")
    )
    error_code: Mapped[str | None] = mapped_column(Text)
    error_message: Mapped[str | None] = mapped_column(Text)
    worker_heartbeat_at: Mapped[datetime | None] = mapped_column(_TZ)

    # 建立當下啟用的詞彙快照（DB.md §4.7），送給模型做 keyword biasing
    phrases: Mapped[list[str]] = mapped_column(
        ARRAY(Text), nullable=False, server_default=text("'{}'::text[]")
    )
    # 建立當下所選群組的快照 [{"id", "name"}]，供結果頁顯示
    dictionary_groups: Mapped[list[dict[str, str]]] = mapped_column(
        JSONB, nullable=False, server_default=text("'[]'::jsonb")
    )
    # verbatim = 照實逐字；clean = 移除贅字
    transcribe_style: Mapped[str] = mapped_column(
        Text, nullable=False, server_default=text("'verbatim'")
    )

    # 帳務
    model: Mapped[str] = mapped_column(
        Text, nullable=False, server_default=text("'mai-transcribe-2'")
    )
    openrouter_generation_id: Mapped[str | None] = mapped_column(Text)
    estimated_cost_usd: Mapped[Decimal | None] = mapped_column(Numeric(12, 6))
    actual_cost_usd: Mapped[Decimal | None] = mapped_column(Numeric(12, 6))

    # 結果摘要
    speaker_count: Mapped[int | None] = mapped_column(SmallInteger)
    segment_count: Mapped[int | None] = mapped_column(Integer)

    # 時間軸
    queued_at: Mapped[datetime | None] = mapped_column(_TZ)
    started_at: Mapped[datetime | None] = mapped_column(_TZ)
    finished_at: Mapped[datetime | None] = mapped_column(_TZ)
    created_at: Mapped[datetime] = mapped_column(_TZ, nullable=False, server_default=_NOW)
    updated_at: Mapped[datetime] = mapped_column(_TZ, nullable=False, server_default=_NOW)
    deleted_at: Mapped[datetime | None] = mapped_column(_TZ)

    owner: Mapped[User] = relationship(lazy="joined")
    speakers: Mapped[list[TranscriptSpeaker]] = relationship(
        back_populates="job",
        cascade="all, delete-orphan",
        order_by="TranscriptSpeaker.seq",
    )
    segments: Mapped[list[TranscriptSegment]] = relationship(
        back_populates="job",
        cascade="all, delete-orphan",
        order_by="TranscriptSegment.seq",
    )

    __table_args__ = (
        CheckConstraint("size_bytes > 0", name="jobs_size_pos"),
        CheckConstraint(
            "duration_ms IS NULL OR duration_ms > 0", name="jobs_duration_pos"
        ),
        CheckConstraint("progress_pct BETWEEN 0 AND 100", name="jobs_progress_range"),
        CheckConstraint(
            "transcribe_style IN ('verbatim', 'clean')", name="jobs_transcribe_style_chk"
        ),
        CheckConstraint(
            "upload_received_bytes BETWEEN 0 AND size_bytes", name="jobs_received_range"
        ),
        CheckConstraint(
            "(estimated_cost_usd IS NULL OR estimated_cost_usd >= 0) AND "
            "(actual_cost_usd IS NULL OR actual_cost_usd >= 0)",
            name="jobs_cost_nonneg",
        ),
        CheckConstraint(
            "(status IN ('succeeded', 'failed', 'canceled', 'rejected_quota')) "
            "= (finished_at IS NOT NULL)",
            name="jobs_terminal_finished",
        ),
        Index(
            "jobs_list_idx",
            text("created_at DESC"),
            postgresql_where=text("deleted_at IS NULL"),
        ),
        Index(
            "jobs_owner_idx",
            "owner_id",
            text("created_at DESC"),
            postgresql_where=text("deleted_at IS NULL"),
        ),
        Index("jobs_queue_idx", "queued_at", postgresql_where=text("status = 'queued'")),
        Index(
            "jobs_active_idx",
            "status",
            postgresql_where=text(
                "status IN ('awaiting_upload', 'queued', 'processing')"
            ),
        ),
        Index(
            "jobs_media_gc_idx",
            "finished_at",
            postgresql_where=text("storage_path IS NOT NULL"),
        ),
        Index(
            "jobs_title_trgm_idx",
            "title",
            postgresql_using="gin",
            postgresql_ops={"title": "gin_trgm_ops"},
        ),
    )

    # ── 衍生欄位（API.md §6.2）────────────────────────────────────────
    @property
    def media_available(self) -> bool:
        return self.storage_path is not None

    @property
    def can_retry(self) -> bool:
        return self.status == JobStatus.failed and self.media_available

    @property
    def is_terminal(self) -> bool:
        return self.status in TERMINAL_STATUSES


# ── transcript_speakers（DB.md §4.4）───────────────────────────────────


class TranscriptSpeaker(Base):
    __tablename__ = "transcript_speakers"

    id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    job_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("transcription_jobs.id", ondelete="CASCADE"),
        nullable=False,
    )
    label: Mapped[str] = mapped_column(Text, nullable=False)
    display_name: Mapped[str | None] = mapped_column(Text)
    seq: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    created_at: Mapped[datetime] = mapped_column(_TZ, nullable=False, server_default=_NOW)
    updated_at: Mapped[datetime] = mapped_column(_TZ, nullable=False, server_default=_NOW)

    job: Mapped[TranscriptionJob] = relationship(back_populates="speakers")

    __table_args__ = (
        UniqueConstraint("job_id", "label", name="speakers_job_label_key"),
        UniqueConstraint("job_id", "seq", name="speakers_job_seq_key"),
        CheckConstraint("seq >= 0", name="speakers_seq_nonneg"),
        Index("speakers_job_idx", "job_id", "seq"),
    )


# ── transcript_segments（DB.md §4.5）───────────────────────────────────


class TranscriptSegment(Base):
    __tablename__ = "transcript_segments"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    job_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("transcription_jobs.id", ondelete="CASCADE"),
        nullable=False,
    )
    seq: Mapped[int] = mapped_column(Integer, nullable=False)
    start_ms: Mapped[int] = mapped_column(Integer, nullable=False)
    end_ms: Mapped[int] = mapped_column(Integer, nullable=False)
    speaker_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("transcript_speakers.id", ondelete="SET NULL"),
    )
    # 注意：此屬性刻意命名為 `text`，與欄位同名。因為它會遮蔽模組層的
    # `sqlalchemy.text()`，本 class 主體在此之後不可再呼叫 `text(...)`。
    text: Mapped[str] = mapped_column(Text, nullable=False)
    confidence: Mapped[float | None] = mapped_column(REAL)
    edited_at: Mapped[datetime | None] = mapped_column(_TZ)
    edited_by: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(_TZ, nullable=False, server_default=_NOW)

    job: Mapped[TranscriptionJob] = relationship(back_populates="segments")
    speaker: Mapped[TranscriptSpeaker | None] = relationship(lazy="selectin")
    editor: Mapped[User | None] = relationship(foreign_keys=[edited_by], lazy="selectin")

    __table_args__ = (
        UniqueConstraint(
            "job_id",
            "seq",
            name="segments_job_seq_key",
            deferrable=True,
            initially="IMMEDIATE",
        ),
        CheckConstraint("start_ms >= 0 AND end_ms >= start_ms", name="segments_time_order"),
        CheckConstraint(
            "(edited_at IS NULL) = (edited_by IS NULL)", name="segments_edit_pair"
        ),
        Index("segments_job_start_idx", "job_id", "start_ms"),
        Index("segments_speaker_idx", "speaker_id"),
        Index(
            "segments_text_trgm_idx",
            "text",
            postgresql_using="gin",
            postgresql_ops={"text": "gin_trgm_ops"},
        ),
    )


# ── dictionary_terms（DB.md §4.7）──────────────────────────────────────


class DictionaryTerm(Base):
    __tablename__ = "dictionary_terms"

    id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    owner_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    term: Mapped[str] = mapped_column(CITEXT, nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(_TZ, nullable=False, server_default=_NOW)
    updated_at: Mapped[datetime] = mapped_column(_TZ, nullable=False, server_default=_NOW)

    __table_args__ = (
        UniqueConstraint("owner_id", "term", name="dictionary_owner_term_key"),
        CheckConstraint(
            "char_length(term) BETWEEN 1 AND 200", name="dictionary_term_len"
        ),
        CheckConstraint(
            "description IS NULL OR char_length(description) <= 500",
            name="dictionary_description_len",
        ),
        Index("dictionary_owner_idx", "owner_id", "created_at"),
    )


class DictionaryGroup(Base):
    __tablename__ = "dictionary_groups"

    id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    owner_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(CITEXT, nullable=False)
    created_at: Mapped[datetime] = mapped_column(_TZ, nullable=False, server_default=_NOW)
    updated_at: Mapped[datetime] = mapped_column(_TZ, nullable=False, server_default=_NOW)

    __table_args__ = (
        UniqueConstraint("owner_id", "name", name="dictionary_groups_owner_name_key"),
        CheckConstraint(
            "char_length(name) BETWEEN 1 AND 100", name="dictionary_groups_name_len"
        ),
        Index("dictionary_groups_owner_idx", "owner_id"),
    )


class DictionaryGroupTerm(Base):
    __tablename__ = "dictionary_group_terms"

    group_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("dictionary_groups.id", ondelete="CASCADE"),
        primary_key=True,
    )
    term_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("dictionary_terms.id", ondelete="CASCADE"),
        primary_key=True,
    )
    created_at: Mapped[datetime] = mapped_column(_TZ, nullable=False, server_default=_NOW)

    __table_args__ = (Index("dictionary_group_terms_term_idx", "term_id"),)


# ── admin_audit_log（DB.md §4.6）───────────────────────────────────────


class AdminAuditLog(Base):
    __tablename__ = "admin_audit_log"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    action: Mapped[str] = mapped_column(Text, nullable=False)
    target_type: Mapped[str] = mapped_column(Text, nullable=False)
    target_id: Mapped[uuid.UUID | None] = mapped_column(PGUUID(as_uuid=True))
    detail: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, server_default=text("'{}'::jsonb")
    )
    client_ip: Mapped[str | None] = mapped_column(INET)
    created_at: Mapped[datetime] = mapped_column(_TZ, nullable=False, server_default=_NOW)

    __table_args__ = (
        CheckConstraint(
            "target_type IN ('user', 'job')", name="audit_target_type_chk"
        ),
        Index(
            "audit_target_idx", "target_type", "target_id", text("created_at DESC")
        ),
        Index("audit_actor_idx", "actor_id", text("created_at DESC")),
    )
