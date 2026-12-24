"""Small shared services: rate limiting, audit logging, outbox writes, refs."""
from __future__ import annotations

from collections import deque
import secrets
import threading
import time
from typing import Any
import uuid

from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app import models as m


class RateLimiter:
    """Sliding-window limiter, in-process.

    Fine for a single API instance. When the API is scaled out, move the store
    to Redis behind the same interface.
    """

    def __init__(self, limit: int, window_seconds: int) -> None:
        self.limit = limit
        self.window = window_seconds
        self._hits: dict[str, deque[float]] = {}
        self.sweep_at = 1000
        self._lock = threading.Lock()

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        with self._lock:
            if len(self._hits) >= self.sweep_at:  # forget whoever has been quiet, so the list cannot grow for ever
                self._hits = {k: q for k, q in self._hits.items() if q and q[-1] > now - self.window}
                self.sweep_at = max(1000, 2 * len(self._hits))
            dq = self._hits.setdefault(key, deque())
            while dq and dq[0] < now - self.window:
                dq.popleft()
            if len(dq) >= self.limit:
                return False
            dq.append(now)
            return True

    def full(self, key: str) -> bool:
        """Would allow() refuse? Counts nothing: for limits on failures only."""
        with self._lock:
            return sum(t > time.monotonic() - self.window for t in self._hits.get(key, ())) >= self.limit

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


async def audit(
    s: AsyncSession,
    action: str,
    *,
    actor: m.User | None = None,
    tenant_id: uuid.UUID | None = None,
    target_type: str | None = None,
    target_id: Any = None,
    data: dict | None = None,
    ip: str | None = None,
) -> None:
    s.add(
        m.AuditLog(
            action=action,
            actor_id=actor.id if actor else None,
            actor_email=actor.email if actor else None,
            tenant_id=tenant_id,
            target_type=target_type,
            target_id=str(target_id) if target_id is not None else None,
            data=data,
            ip=ip,
        )
    )


async def enqueue(
    s: AsyncSession, event_type: str, payload: dict, dedupe_key: str, tenant_id: uuid.UUID | None = None
) -> None:
    """Write an outbox event in the caller's transaction (ignored if the key exists)."""
    stmt = (
        pg_insert(m.OutboxEvent)
        .values(
            id=uuid.uuid4(),
            event_type=event_type,
            payload=payload,
            dedupe_key=dedupe_key,
            tenant_id=tenant_id,
            status="pending",
            attempts=0,
            available_at=m.utcnow(),
            created_at=m.utcnow(),
        )
        .on_conflict_do_nothing(index_elements=["dedupe_key"])
    )
    await s.execute(stmt)
    s.info["queued"] = True  # wakes the worker when this transaction ends (services/outbox.py)


_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"


def new_signal_ref() -> str:
    return "TP-" + "".join(secrets.choice(_ALPHABET) for _ in range(7))


def page_limit(limit: int | None, default: int = 30, maximum: int = 100) -> int:
    if not limit or limit < 1:
        return default
    return min(limit, maximum)
