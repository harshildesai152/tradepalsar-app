"""Database engine, sessions and the row-level-security (RLS) context.

Tenant isolation is enforced twice:

1. In application code, every query is scoped from the authenticated
   principal (never from a tenant id sent by the browser).
2. In PostgreSQL, tenant tables have FORCE ROW LEVEL SECURITY policies that
   read transaction-local settings. Before every transaction we set:

     app.user_id     the authenticated user's id ('' when anonymous)
     app.tenant_ids  comma-separated tenants whose rows this principal may see
                     in full (a broker's own tenant; empty for clients)
     app.client_tenant  the tenant a client belongs to (for reading their
                     broker's staff list), '' otherwise
     app.bypass      'on' only for platform admins and trusted system work

   So a bug in a query that forgets a WHERE clause still cannot return another
   tenant's rows.
"""
from __future__ import annotations

from collections.abc import AsyncIterator
from dataclasses import dataclass, field
import uuid

from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, Session

from app.config import get_settings


class Base(DeclarativeBase):
    pass


@dataclass(frozen=True)
class RLSContext:
    user_id: uuid.UUID | None = None
    tenant_ids: tuple[uuid.UUID, ...] = field(default_factory=tuple)
    client_tenant: uuid.UUID | None = None
    bypass: bool = False

    @classmethod
    def system(cls) -> "RLSContext":
        return cls(bypass=True)

    @classmethod
    def anonymous(cls) -> "RLSContext":
        return cls()


_SET_SQL = text(
    "SELECT set_config('app.user_id', :uid, true), "
    "set_config('app.tenant_ids', :tids, true), "
    "set_config('app.client_tenant', :ct, true), "
    "set_config('app.bypass', :bp, true)"
)


def _params(ctx: RLSContext) -> dict[str, str]:
    return {
        "uid": str(ctx.user_id) if ctx.user_id else "",
        "tids": ",".join(str(t) for t in ctx.tenant_ids),
        "ct": str(ctx.client_tenant) if ctx.client_tenant else "",
        "bp": "on" if ctx.bypass else "off",
    }


@event.listens_for(Session, "after_begin")
def _apply_rls_on_begin(session: Session, transaction, connection) -> None:
    ctx: RLSContext = session.info.get("rls") or RLSContext.anonymous()
    connection.execute(_SET_SQL, _params(ctx))


async def set_rls(session: AsyncSession, ctx: RLSContext) -> None:
    """Change the RLS context of a session, including its open transaction."""
    session.info["rls"] = ctx
    if session.in_transaction():
        await session.execute(_SET_SQL, _params(ctx))


_engine: AsyncEngine | None = None
_sessionmaker: async_sessionmaker[AsyncSession] | None = None


def get_engine() -> AsyncEngine:
    global _engine
    if _engine is None:
        s = get_settings()
        _engine = create_async_engine(
            s.database_url,
            pool_pre_ping=True,
            pool_size=s.db_pool_size,
            max_overflow=s.db_max_overflow,
            pool_recycle=300,
        )
    return _engine


def get_sessionmaker() -> async_sessionmaker[AsyncSession]:
    global _sessionmaker
    if _sessionmaker is None:
        _sessionmaker = async_sessionmaker(get_engine(), expire_on_commit=False)
    return _sessionmaker


async def reset_engine() -> None:
    """Dispose the engine (tests and shutdown)."""
    global _engine, _sessionmaker
    if _engine is not None:
        await _engine.dispose()
    _engine = None
    _sessionmaker = None


def session_for(ctx: RLSContext) -> AsyncSession:
    s = get_sessionmaker()()
    s.info["rls"] = ctx
    return s


async def system_session() -> AsyncIterator[AsyncSession]:
    async with session_for(RLSContext.system()) as s:
        yield s
