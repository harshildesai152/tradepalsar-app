"""ORM models. UUID primary keys, UTC timestamps, tenant_id on every tenant row.

RLS policies for these tables live in the Alembic migrations.
"""
from __future__ import annotations

from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any
import uuid

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base

PLATFORM_TENANT_ID = uuid.UUID("00000000-0000-0000-0000-000000000001")


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _pk() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)


def _ts(nullable: bool = False, default: bool = True) -> Mapped[datetime]:
    return mapped_column(
        DateTime(timezone=True),
        nullable=nullable,
        default=utcnow if default else None,
        server_default=text("now()") if default else None,
    )


def _fk(target: str, nullable: bool = False, ondelete: str | None = None, index: bool = True):
    return mapped_column(
        UUID(as_uuid=True), ForeignKey(target, ondelete=ondelete), nullable=nullable, index=index
    )


Json = JSON().with_variant(JSONB(), "postgresql")

# --- identity -----------------------------------------------------------------


class User(Base):
    __tablename__ = "users"
    id: Mapped[uuid.UUID] = _pk()
    email: Mapped[str] = mapped_column(String(255), unique=True)
    full_name: Mapped[str] = mapped_column(String(120))
    phone: Mapped[str | None] = mapped_column(String(32), nullable=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    # 'admin' = Trade Pulsar platform administrator. NULL for brokers/clients.
    platform_role: Mapped[str | None] = mapped_column(String(16), nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="active")  # active|suspended
    mfa_secret_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    mfa_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    failed_logins: Mapped[int] = mapped_column(Integer, default=0)
    locked_until: Mapped[datetime | None] = _ts(nullable=True, default=False)
    last_login_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    email_verified_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    # Access tokens issued before this moment no longer count (password changed, other devices signed out).
    tokens_after: Mapped[datetime | None] = _ts(nullable=True, default=False)
    mfa_last_step: Mapped[int | None] = mapped_column(BigInteger, nullable=True)  # a code works once
    recovery_codes: Mapped[list] = mapped_column(Json, default=list)  # hashes of the unused ones
    ui: Mapped[dict] = mapped_column(Json, default=dict)  # small display choices that follow the person
    created_at: Mapped[datetime] = _ts()
    __table_args__ = (
        CheckConstraint("platform_role IS NULL OR platform_role IN ('admin')", name="ck_users_platform_role"),
        CheckConstraint("status IN ('active','suspended')", name="ck_users_status"),
    )


class RefreshSession(Base):
    __tablename__ = "refresh_sessions"
    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _fk("users.id", ondelete="CASCADE")
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    family_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), index=True)
    amr: Mapped[str] = mapped_column(String(32), default="pwd")
    expires_at: Mapped[datetime] = _ts(default=False)
    revoked_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    replaced_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(255), nullable=True)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = _ts()


class OneTimeLink(Base):
    """A link sent by email: choose a new password, or confirm the address. Only the hash is stored."""

    __tablename__ = "one_time_links"
    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _fk("users.id", ondelete="CASCADE")
    kind: Mapped[str] = mapped_column(String(16))  # reset|verify
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = _ts(default=False)
    created_at: Mapped[datetime] = _ts()
    __table_args__ = (CheckConstraint("kind IN ('reset','verify')", name="ck_otl_kind"),)


class EmailLog(Base):
    """That an email was sent, never what it said."""

    __tablename__ = "email_log"
    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    kind: Mapped[str] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(16))  # sent|failed|skipped
    error: Mapped[str | None] = mapped_column(String(300), nullable=True)
    created_at: Mapped[datetime] = _ts()
    __table_args__ = (Index("ix_email_log_time", "created_at"),)


class AppSecret(Base):
    """Keys the app made for itself, encrypted with ENCRYPTION_KEY."""

    __tablename__ = "app_secrets"
    name: Mapped[str] = mapped_column(String(40), primary_key=True)
    value_enc: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = _ts()


# --- tenancy ------------------------------------------------------------------


class Tenant(Base):
    """An AP's independent workspace. One special 'platform' tenant."""

    __tablename__ = "tenants"
    id: Mapped[uuid.UUID] = _pk()
    kind: Mapped[str] = mapped_column(String(16), default="broker")  # broker|platform
    name: Mapped[str] = mapped_column(String(120))
    slug: Mapped[str] = mapped_column(String(64), unique=True)
    status: Mapped[str] = mapped_column(String(16), default="pending")  # pending|active|suspended|rejected
    # Regulatory safeguard: publishing stays off until an admin enables it.
    publishing_mode: Mapped[str] = mapped_column(String(16), default="disabled")  # disabled|pilot|live
    plan: Mapped[str] = mapped_column(String(32), default="trial")
    max_clients: Mapped[int] = mapped_column(Integer, default=50)
    subscription_status: Mapped[str] = mapped_column(String(16), default="trial")  # trial|active|past_due|cancelled
    subscription_renews_on: Mapped[Any | None] = mapped_column(Date, nullable=True)
    default_risk_disclosure: Mapped[str | None] = mapped_column(Text, nullable=True)
    contact_email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    contact_phone: Mapped[str | None] = mapped_column(String(32), nullable=True)
    # Registration facts the workspace declares; each is checked through verification_checks.
    stockbroker: Mapped[str | None] = mapped_column(String(160), nullable=True)
    ap_reg_no: Mapped[str | None] = mapped_column(String(64), nullable=True)
    kinds: Mapped[list] = mapped_column(Json, default=lambda: ["AP"], server_default=text("'[\"AP\"]'::jsonb"))
    segments: Mapped[list] = mapped_column(Json, default=list, server_default=text("'[]'::jsonb"))  # NSE_EQ|BSE_EQ|NSE_FO|BSE_FO
    join_code: Mapped[str | None] = mapped_column(String(16), nullable=True, unique=True)
    approved_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    approved_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    created_at: Mapped[datetime] = _ts()
    __table_args__ = (
        CheckConstraint("kind IN ('broker','platform')", name="ck_tenants_kind"),
        CheckConstraint("status IN ('pending','active','suspended','rejected')", name="ck_tenants_status"),
        CheckConstraint("publishing_mode IN ('disabled','pilot','live')", name="ck_tenants_publishing"),
    )


class TenantMember(Base):
    """A user's single membership: broker owner/staff, or client."""

    __tablename__ = "tenant_members"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id", ondelete="CASCADE", index=False)
    user_id: Mapped[uuid.UUID] = _fk("users.id", ondelete="CASCADE", index=False)
    role: Mapped[str] = mapped_column(String(16))  # owner|staff|client
    status: Mapped[str] = mapped_column(String(16), default="active")  # pending|active|suspended
    can_publish: Mapped[bool] = mapped_column(Boolean, default=False)
    approved_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    last_active_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    created_at: Mapped[datetime] = _ts()
    __table_args__ = (
        UniqueConstraint("user_id", name="uq_tenant_members_user"),  # one membership per user
        CheckConstraint("role IN ('owner','staff','client')", name="ck_tm_role"),
        CheckConstraint("status IN ('pending','active','suspended')", name="ck_tm_status"),
        Index("ix_tm_tenant_role", "tenant_id", "role", "status"),
    )


class ClientProfile(Base):
    __tablename__ = "client_profiles"
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id", ondelete="CASCADE")
    city: Mapped[str | None] = mapped_column(String(80), nullable=True)
    experience: Mapped[str | None] = mapped_column(String(32), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)  # broker-private notes
    created_at: Mapped[datetime] = _ts()


class Invitation(Base):
    __tablename__ = "invitations"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id", ondelete="CASCADE")
    email: Mapped[str] = mapped_column(String(255))
    full_name: Mapped[str] = mapped_column(String(120))
    phone: Mapped[str | None] = mapped_column(String(32), nullable=True)
    role: Mapped[str] = mapped_column(String(16), default="client")  # client|staff
    group_ids: Mapped[list | None] = mapped_column(Json, nullable=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    status: Mapped[str] = mapped_column(String(16), default="pending")  # pending|accepted|revoked|expired
    invited_by: Mapped[uuid.UUID] = _fk("users.id")
    emailed: Mapped[bool] = mapped_column(Boolean, default=False)  # the link went to this address, so using it proves the address
    expires_at: Mapped[datetime] = _ts(default=False)
    accepted_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    accepted_user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    created_at: Mapped[datetime] = _ts()


class ClientGroup(Base):
    __tablename__ = "client_groups"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id", ondelete="CASCADE")
    name: Mapped[str] = mapped_column(String(80))
    description: Mapped[str | None] = mapped_column(String(280), nullable=True)
    clients_can_post: Mapped[bool] = mapped_column(Boolean, default=False)
    # What the channel is for; decides who may post in it. Fixed after creation.
    category: Mapped[str] = mapped_column(String(16), default="BROKER", server_default="BROKER")
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))  # ticked on every new trade
    archived_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    created_by: Mapped[uuid.UUID] = _fk("users.id", index=False)
    created_at: Mapped[datetime] = _ts()
    __table_args__ = (UniqueConstraint("tenant_id", "name", name="uq_group_name"),)


class GroupMember(Base):
    __tablename__ = "group_members"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id", ondelete="CASCADE")
    group_id: Mapped[uuid.UUID] = _fk("client_groups.id", ondelete="CASCADE", index=False)
    user_id: Mapped[uuid.UUID] = _fk("users.id", ondelete="CASCADE")
    added_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    created_at: Mapped[datetime] = _ts()
    __table_args__ = (UniqueConstraint("group_id", "user_id", name="uq_group_member"),)


class VerificationCheck(Base):
    """One submission of one verification step. The newest row per step is the current one.

    The value and the document are encrypted at rest; only `value_shown` (masked) leaves the API.
    """

    __tablename__ = "verification_checks"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id", ondelete="CASCADE")
    step: Mapped[str] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(16), default="review")  # review|approved|rejected
    value_enc: Mapped[str] = mapped_column(Text)
    value_shown: Mapped[str] = mapped_column(String(80))
    doc_name: Mapped[str] = mapped_column(String(200))
    doc_type: Mapped[str] = mapped_column(String(64))
    doc_enc: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    submitted_by: Mapped[uuid.UUID] = _fk("users.id", index=False)
    reviewed_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    reviewed_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    valid_until: Mapped[datetime | None] = _ts(nullable=True, default=False)
    created_at: Mapped[datetime] = _ts()
    __table_args__ = (
        CheckConstraint("status IN ('review','approved','rejected')", name="ck_vc_status"),
        Index("ix_vc_tenant_step", "tenant_id", "step", "created_at"),
    )


class Subscription(Base):
    """Plan history per tenant (current plan is mirrored on the tenant row)."""

    __tablename__ = "subscriptions"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id", ondelete="CASCADE")
    plan: Mapped[str] = mapped_column(String(32))
    max_clients: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(16))
    renews_on: Mapped[Any | None] = mapped_column(Date, nullable=True)
    changed_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    created_at: Mapped[datetime] = _ts()


# --- signals ------------------------------------------------------------------

LIVE_SIGNAL_STATUSES = ("PUBLISHED", "ACTIVE", "MODIFIED")
TERMINAL_SIGNAL_STATUSES = ("TARGET_HIT", "SL_HIT", "CANCELLED", "EXPIRED", "CLOSED")


class Signal(Base):
    """Canonical master signal. Published content lives in signal_versions."""

    __tablename__ = "signals"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id")
    ref: Mapped[str] = mapped_column(String(24), unique=True)  # human id, e.g. TP-8K2M4Q
    publisher_id: Mapped[uuid.UUID] = _fk("users.id")
    status: Mapped[str] = mapped_column(String(16), default="DRAFT")
    current_version: Mapped[int] = mapped_column(Integer, default=0)
    # Draft / current values (copied into an immutable version on publish/modify)
    instrument: Mapped[str] = mapped_column(String(64))
    segment: Mapped[str] = mapped_column(String(16))
    contract: Mapped[str | None] = mapped_column(String(64), nullable=True)
    expiry: Mapped[Any | None] = mapped_column(Date, nullable=True)
    direction: Mapped[str] = mapped_column(String(4))
    entry_low: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    entry_high: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    stop_loss: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    targets: Mapped[list] = mapped_column(Json)
    validity: Mapped[str] = mapped_column(String(16))
    valid_until: Mapped[datetime | None] = _ts(nullable=True, default=False)
    analysis: Mapped[str | None] = mapped_column(Text, nullable=True)
    risk_disclosure: Mapped[str] = mapped_column(Text)
    audience_kind: Mapped[str] = mapped_column(String(16), default="ALL_CLIENTS")
    recipient_count: Mapped[int] = mapped_column(Integer, default=0)
    published_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    closed_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    is_pilot: Mapped[bool] = mapped_column(Boolean, default=False)
    category: Mapped[str | None] = mapped_column(String(16), nullable=True)  # BROKER|RESEARCH
    exchange: Mapped[str | None] = mapped_column(String(8), nullable=True)
    strike: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    option_type: Mapped[str | None] = mapped_column(String(2), nullable=True)
    lots: Mapped[int | None] = mapped_column(Integer, nullable=True)
    lot_size: Mapped[int | None] = mapped_column(Integer, nullable=True)
    initial_stop_loss: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    entry_active_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    audience_draft: Mapped[list | None] = mapped_column(Json, nullable=True)  # channels ticked while still a draft
    created_at: Mapped[datetime] = _ts()
    updated_at: Mapped[datetime] = _ts()
    __table_args__ = (
        CheckConstraint("direction IN ('BUY','SELL')", name="ck_signal_direction"),
        CheckConstraint(
            "status IN ('DRAFT','PUBLISHED','ACTIVE','MODIFIED','TARGET_HIT','SL_HIT','CANCELLED','EXPIRED','CLOSED')",
            name="ck_signal_status",
        ),
        CheckConstraint("entry_low <= entry_high", name="ck_signal_entry_range"),
        Index("ix_signals_tenant_status", "tenant_id", "status", "published_at"),
    )


class SignalVersion(Base):
    """Immutable snapshot of every published version (DB trigger blocks UPDATE/DELETE)."""

    __tablename__ = "signal_versions"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id")
    signal_id: Mapped[uuid.UUID] = _fk("signals.id", index=False)
    version: Mapped[int] = mapped_column(Integer)
    entry_low: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    entry_high: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    stop_loss: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    targets: Mapped[list] = mapped_column(Json)
    valid_until: Mapped[datetime | None] = _ts(nullable=True, default=False)
    analysis: Mapped[str | None] = mapped_column(Text, nullable=True)
    snapshot: Mapped[dict] = mapped_column(Json)  # full content at that version
    change_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    changed_by: Mapped[uuid.UUID] = _fk("users.id", index=False)
    created_at: Mapped[datetime] = _ts()
    __table_args__ = (UniqueConstraint("signal_id", "version", name="uq_signal_version"),)


class SignalAudience(Base):
    __tablename__ = "signal_audiences"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id")
    signal_id: Mapped[uuid.UUID] = _fk("signals.id", ondelete="CASCADE")
    kind: Mapped[str] = mapped_column(String(16))  # ALL_CLIENTS|GROUP|CLIENT|TENANT
    group_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    user_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    target_tenant_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)


class SignalRecipient(Base):
    """One row per client per signal. Tracks the five delivery stages separately."""

    __tablename__ = "signal_recipients"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id", index=False)  # the recipient's tenant
    signal_id: Mapped[uuid.UUID] = _fk("signals.id", index=False)
    user_id: Mapped[uuid.UUID] = _fk("users.id", index=False)
    published_at: Mapped[datetime] = _ts()
    dispatched_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    delivered_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    opened_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    acknowledged_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    acknowledged_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    last_seen_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    __table_args__ = (
        UniqueConstraint("signal_id", "user_id", name="uq_signal_recipient"),
        Index("ix_sr_user_published", "user_id", "published_at"),
    )


class SignalEvent(Base):
    """Immutable audit stream of publication and lifecycle events."""

    __tablename__ = "signal_events"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id")
    signal_id: Mapped[uuid.UUID] = _fk("signals.id")
    event_type: Mapped[str] = mapped_column(String(32))
    version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    data: Mapped[dict | None] = mapped_column(Json, nullable=True)
    created_at: Mapped[datetime] = _ts()


class SignalOutcome(Base):
    """Publisher-recorded outcomes (target N hit, SL hit). Never computed or invented."""

    __tablename__ = "signal_outcomes"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id")
    signal_id: Mapped[uuid.UUID] = _fk("signals.id")
    kind: Mapped[str] = mapped_column(String(16))  # ENTRY|TARGET|BOOK|STOP_LOSS|EXIT
    # Share of the position this outcome closed (0 to 1). NULL on rows recorded before 0.2.
    part: Mapped[Decimal | None] = mapped_column(Numeric(7, 6), nullable=True)
    target_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    price: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    recorded_by: Mapped[uuid.UUID] = _fk("users.id", index=False)
    created_at: Mapped[datetime] = _ts()


# --- chat ---------------------------------------------------------------------


class Conversation(Base):
    __tablename__ = "conversations"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id")
    kind: Mapped[str] = mapped_column(String(16))  # direct|group|signal|admin
    title: Mapped[str | None] = mapped_column(String(120), nullable=True)
    group_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True, unique=True)
    signal_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True, unique=True)
    direct_key: Mapped[str | None] = mapped_column(String(80), nullable=True, unique=True)
    clients_can_post: Mapped[bool] = mapped_column(Boolean, default=True)
    important: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))  # AP inbox flags
    resolved_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    last_message_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    created_at: Mapped[datetime] = _ts()


class ConversationMember(Base):
    __tablename__ = "conversation_members"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id")
    conversation_id: Mapped[uuid.UUID] = _fk("conversations.id", ondelete="CASCADE")
    user_id: Mapped[uuid.UUID] = _fk("users.id")
    role: Mapped[str] = mapped_column(String(16), default="member")  # member|moderator
    last_read_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    last_delivered_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    muted: Mapped[bool] = mapped_column(Boolean, default=False)
    removed_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    created_at: Mapped[datetime] = _ts()
    __table_args__ = (UniqueConstraint("conversation_id", "user_id", name="uq_conv_member"),)


class Message(Base):
    __tablename__ = "messages"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id", index=False)
    conversation_id: Mapped[uuid.UUID] = _fk("conversations.id", index=False)
    sender_id: Mapped[uuid.UUID] = _fk("users.id", index=False)
    client_msg_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    body: Mapped[str] = mapped_column(Text, default="")
    reply_to_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    kind: Mapped[str] = mapped_column(String(16), default="text")  # text|announcement|signal (trade card)|system (trade update)
    signal_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    pinned_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    pinned_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    created_at: Mapped[datetime] = _ts()
    __table_args__ = (
        Index("ix_messages_time", "created_at", postgresql_using="brin"),
        Index("ix_messages_conv_time", "conversation_id", "created_at", "id"),
        UniqueConstraint("conversation_id", "sender_id", "client_msg_id", name="uq_message_client_id"),
    )


class MessageAttachment(Base):
    __tablename__ = "message_attachments"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id")
    conversation_id: Mapped[uuid.UUID] = _fk("conversations.id")
    message_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("messages.id"), nullable=True, index=True)
    uploader_id: Mapped[uuid.UUID] = _fk("users.id", index=False)
    filename: Mapped[str] = mapped_column(String(255))
    content_type: Mapped[str] = mapped_column(String(64))
    size_bytes: Mapped[int] = mapped_column(BigInteger)
    sha256: Mapped[str] = mapped_column(String(64))
    storage: Mapped[str] = mapped_column(String(16), default="db")
    created_at: Mapped[datetime] = _ts()


class AttachmentBlob(Base):
    """Bytes for the 'db' storage backend. Served only through an authorised route."""

    __tablename__ = "attachment_blobs"
    attachment_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("message_attachments.id", ondelete="CASCADE"), primary_key=True
    )
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id")
    data: Mapped[bytes] = mapped_column(LargeBinary)


# --- notifications --------------------------------------------------------------


class Notification(Base):
    __tablename__ = "notifications"
    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _fk("users.id", index=False)
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    category: Mapped[str] = mapped_column(String(24))  # signal|signal_update|signal_cancel|announcement|message|account
    event_type: Mapped[str] = mapped_column(String(32))
    title: Mapped[str] = mapped_column(String(160))
    body: Mapped[str] = mapped_column(Text, default="")
    link: Mapped[str | None] = mapped_column(String(255), nullable=True)
    dedupe_key: Mapped[str] = mapped_column(String(160))
    read_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    created_at: Mapped[datetime] = _ts()
    __table_args__ = (
        UniqueConstraint("user_id", "dedupe_key", name="uq_notification_dedupe"),
        Index("ix_notifications_user_time", "user_id", "created_at"),
    )


class NotificationPreference(Base):
    __tablename__ = "notification_preferences"
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    push_signals: Mapped[bool] = mapped_column(Boolean, default=True)
    push_signal_updates: Mapped[bool] = mapped_column(Boolean, default=True)
    push_messages: Mapped[bool] = mapped_column(Boolean, default=True)
    push_announcements: Mapped[bool] = mapped_column(Boolean, default=True)
    show_details_in_push: Mapped[bool] = mapped_column(Boolean, default=False)
    email_updates: Mapped[bool] = mapped_column(Boolean, default=True)
    updated_at: Mapped[datetime] = _ts()


class PushDevice(Base):
    __tablename__ = "push_devices"
    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _fk("users.id", ondelete="CASCADE")
    endpoint: Mapped[str] = mapped_column(Text, unique=True)
    p256dh: Mapped[str] = mapped_column(String(255))
    auth: Mapped[str] = mapped_column(String(255))
    user_agent: Mapped[str | None] = mapped_column(String(255), nullable=True)
    disabled_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    last_success_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    created_at: Mapped[datetime] = _ts()


class NotificationDelivery(Base):
    __tablename__ = "notification_deliveries"
    id: Mapped[uuid.UUID] = _pk()
    notification_id: Mapped[uuid.UUID] = _fk("notifications.id", ondelete="CASCADE")
    device_id: Mapped[uuid.UUID] = _fk("push_devices.id", ondelete="CASCADE")
    user_id: Mapped[uuid.UUID] = _fk("users.id", index=False)
    channel: Mapped[str] = mapped_column(String(16), default="webpush")
    status: Mapped[str] = mapped_column(String(16), default="pending")  # pending|sent|failed|dead
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    next_attempt_at: Mapped[datetime] = _ts()
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    sent_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    created_at: Mapped[datetime] = _ts()
    __table_args__ = (
        UniqueConstraint("notification_id", "device_id", name="uq_delivery"),
        Index("ix_delivery_due", "status", "next_attempt_at"),
    )


# --- announcements ----------------------------------------------------------------


class Announcement(Base):
    __tablename__ = "announcements"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id")
    author_id: Mapped[uuid.UUID] = _fk("users.id", index=False)
    title: Mapped[str] = mapped_column(String(160))
    body: Mapped[str] = mapped_column(Text)
    priority: Mapped[str] = mapped_column(String(16), default="normal")  # normal|important
    audience_kind: Mapped[str] = mapped_column(String(24))  # ALL_CLIENTS|GROUPS|ALL_BROKERS|ALL_USERS|TENANTS
    audience: Mapped[dict | None] = mapped_column(Json, nullable=True)
    recipient_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = _ts()


class AnnouncementRecipient(Base):
    __tablename__ = "announcement_recipients"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id")  # recipient's tenant (platform for brokers' admin notes)
    announcement_id: Mapped[uuid.UUID] = _fk("announcements.id", ondelete="CASCADE")
    user_id: Mapped[uuid.UUID] = _fk("users.id")
    read_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    created_at: Mapped[datetime] = _ts()
    __table_args__ = (UniqueConstraint("announcement_id", "user_id", name="uq_announcement_recipient"),)


# --- compliance, audit, support ----------------------------------------------------


class AuditLog(Base):
    """Append-only (DB trigger blocks UPDATE/DELETE)."""

    __tablename__ = "audit_logs"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    actor_email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    action: Mapped[str] = mapped_column(String(64))
    target_type: Mapped[str | None] = mapped_column(String(32), nullable=True)
    target_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    data: Mapped[dict | None] = mapped_column(Json, nullable=True)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = _ts()
    __table_args__ = (Index("ix_audit_time", "created_at"), Index("ix_audit_tenant_time", "tenant_id", "created_at"))


class Consent(Base):
    __tablename__ = "consents"
    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = _fk("users.id")
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    kind: Mapped[str] = mapped_column(String(32))  # terms|risk_disclosure|privacy
    version: Mapped[str] = mapped_column(String(16))
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(255), nullable=True)
    accepted_at: Mapped[datetime] = _ts()


class SupportTicket(Base):
    __tablename__ = "support_tickets"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id")
    user_id: Mapped[uuid.UUID] = _fk("users.id")
    kind: Mapped[str] = mapped_column(String(16), default="support")  # support|complaint
    subject: Mapped[str] = mapped_column(String(160))
    body: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), default="open")  # open|in_progress|resolved
    resolution: Mapped[str | None] = mapped_column(Text, nullable=True)
    resolved_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    resolved_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    created_at: Mapped[datetime] = _ts()


class TicketReply(Base):
    """Append-only conversation on a complaint or support request."""

    __tablename__ = "ticket_replies"
    id: Mapped[uuid.UUID] = _pk()
    tenant_id: Mapped[uuid.UUID] = _fk("tenants.id")
    ticket_id: Mapped[uuid.UUID] = _fk("support_tickets.id", ondelete="CASCADE")
    author_id: Mapped[uuid.UUID] = _fk("users.id", index=False)
    body: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = _ts()


# --- reliability ----------------------------------------------------------------------


class OutboxEvent(Base):
    """Transactional outbox: written in the same transaction as the change."""

    __tablename__ = "outbox_events"
    id: Mapped[uuid.UUID] = _pk()
    event_type: Mapped[str] = mapped_column(String(48))
    tenant_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    payload: Mapped[dict] = mapped_column(Json)
    dedupe_key: Mapped[str] = mapped_column(String(160), unique=True)
    status: Mapped[str] = mapped_column(String(16), default="pending")  # pending|done|dead
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    available_at: Mapped[datetime] = _ts()
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    processed_at: Mapped[datetime | None] = _ts(nullable=True, default=False)
    created_at: Mapped[datetime] = _ts()
    __table_args__ = (Index("ix_outbox_due", "status", "available_at"),)


class IdempotencyKey(Base):
    __tablename__ = "idempotency_keys"
    key: Mapped[str] = mapped_column(String(100), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    scope: Mapped[str] = mapped_column(String(48))
    response: Mapped[dict] = mapped_column(Json)
    created_at: Mapped[datetime] = _ts()


# --- market reference (the same for everyone, so without row-level security) ------------


class MarketFile(Base):
    """The daily list of instruments, compressed, as services/reference.py builds and serves it."""

    __tablename__ = "market_files"
    kind: Mapped[str] = mapped_column(String(16), primary_key=True)
    version: Mapped[str] = mapped_column(String(16))
    source: Mapped[str] = mapped_column(String(16))
    loaded_at: Mapped[datetime] = _ts()
    data: Mapped[bytes] = mapped_column(LargeBinary)


class MarketDay(Base):
    """A day that differs from the normal week: a holiday, or a weekend day on which the market is open."""

    __tablename__ = "market_days"
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    is_open: Mapped[bool] = mapped_column(Boolean, default=False)
    name: Mapped[str] = mapped_column(String(120))
    source: Mapped[str] = mapped_column(String(16))  # circular | broker | admin (an admin's entry always wins)
    updated_at: Mapped[datetime] = _ts()
