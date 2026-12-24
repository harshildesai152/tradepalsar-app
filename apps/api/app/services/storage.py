"""Room for files, and clearing out what nobody needs any more.

Files are stored in the database. It is small and may be shared with another application, so
uploads stop well before it is full. Messages and trades never depend on this.
"""
from __future__ import annotations

from datetime import timedelta
import logging
import time
import uuid

from sqlalchemy import and_, delete, func, or_, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from app import models as m
from app.config import get_settings
from app.db import RLSContext, elevated, session_for
from app.deps import api_error

logger = logging.getLogger(__name__)
MB = 1024 * 1024
_measured: tuple[float, int] | None = None  # (when, bytes): the size changes slowly, so ask rarely


async def database_bytes(s: AsyncSession) -> int:
    """Size of the whole database, other applications included. 0 when the host does not tell."""
    global _measured
    if _measured is None or time.monotonic() - _measured[0] > 600:
        try:
            async with s.begin_nested():
                size = int((await s.execute(text("SELECT pg_database_size(current_database())"))).scalar_one())
        except DBAPIError:  # not every host allows it; the limit per workspace still holds
            logger.warning("the size of the database is not available")
            size = 0
        _measured = (time.monotonic(), size)
    return _measured[1]


async def workspace_bytes(s: AsyncSession, tenant_id: uuid.UUID) -> int:
    async with elevated(s):  # a client sees only a part of the workspace's files
        chat = select(func.coalesce(func.sum(m.MessageAttachment.size_bytes), 0)).where(m.MessageAttachment.tenant_id == tenant_id)
        docs = select(func.coalesce(func.sum(func.octet_length(m.VerificationCheck.doc_enc)), 0)).where(
            m.VerificationCheck.tenant_id == tenant_id)
        a, b = (await s.execute(select(chat.scalar_subquery(), docs.scalar_subquery()))).one()
    return int(a) + int(b)


async def make_room(s: AsyncSession, tenant_id: uuid.UUID, size: int) -> None:
    """Refuse a file that does not fit."""
    st = get_settings()
    if await database_bytes(s) + size > st.database_size_limit_mb * MB:
        logger.error("database is over DATABASE_SIZE_LIMIT_MB: file refused")
        raise api_error(413, "STORAGE_FULL", "File storage is full. Messages and trades still work; please tell support.")
    if await workspace_bytes(s, tenant_id) + size > st.workspace_storage_mb * MB:
        raise api_error(413, "WORKSPACE_STORAGE_FULL",
                        f"Your workspace has used its {st.workspace_storage_mb} MB for files. Messages and trades still work.")


async def clean_up() -> None:
    """Working data that has done its job. Trades, messages, consents and the audit log are records: they stay."""
    now = m.utcnow()
    old = lambda **k: now - timedelta(**k)  # noqa: E731
    async with session_for(RLSContext.system()) as s:
        for stmt in (
            delete(m.OutboxEvent).where(m.OutboxEvent.status == "done", m.OutboxEvent.processed_at < old(days=7)),
            delete(m.IdempotencyKey).where(m.IdempotencyKey.created_at < old(days=2)),
            delete(m.RefreshSession).where(or_(m.RefreshSession.expires_at < old(days=1), m.RefreshSession.revoked_at < old(days=30))),
            delete(m.NotificationDelivery).where(m.NotificationDelivery.status.in_(("sent", "dead")),
                                                 m.NotificationDelivery.created_at < old(days=30)),
            delete(m.OneTimeLink).where(m.OneTimeLink.expires_at < now),
            delete(m.EmailLog).where(m.EmailLog.created_at < old(days=90)),
            # Chosen in the message box but never sent.
            delete(m.MessageAttachment).where(m.MessageAttachment.message_id.is_(None), m.MessageAttachment.created_at < old(days=1)),
        ):
            await s.execute(stmt)
        await s.commit()
        size, limit = await database_bytes(s), get_settings().database_size_limit_mb * MB
        N = m.Notification
        # A notice only points to a trade, a message or a decision, which all stay. With many clients notices are
        # the largest table by far: every trade adds one for each client. When room gets short, they go sooner.
        days = 30 if size < 0.6 * limit else 7
        many = N.category.in_(("signal", "signal_update", "signal_cancel", "message"))
        while True:  # in portions, so no statement runs long
            gone = await s.execute(delete(N).where(N.id.in_(select(N.id).where(or_(
                and_(many, N.created_at < old(days=days)), N.created_at < old(days=365))).limit(20000))))
            await s.commit()
            if gone.rowcount < 20000:
                break
