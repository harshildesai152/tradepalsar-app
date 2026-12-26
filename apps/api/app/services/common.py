"""Small shared services: rate limiting, audit logging, outbox writes, refs."""
from __future__ import annotations

from collections import deque
from datetime import datetime, timezone
import gzip
import json
import secrets
import threading
import time
from typing import Annotated, Any
import uuid

from fastapi import Request, Response
from pydantic import AfterValidator, StringConstraints
from sqlalchemy import cast, func, literal, select
from sqlalchemy.dialects.postgresql import ARRAY, UUID, insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app import models as m

# A time that an app sends. Without a zone it counts as UTC: compared with the database's times it would be an error.
Moment = Annotated[datetime, AfterValidator(lambda t: t if t.tzinfo else t.replace(tzinfo=timezone.utc))]
# A name or a text that somebody typed. Spaces around it do not count, so spaces alone are no name.
Typed = Annotated[str, StringConstraints(strip_whitespace=True)]


def plain_json(request: Request, data: Any) -> Response:
    """An answer that is made of plain values already. Skips FastAPI's inspection of every value, which costs more than the reading itself."""
    body = json.dumps(data, separators=(",", ":"), ensure_ascii=False).encode()
    if len(body) < 2000 or "gzip" not in request.headers.get("accept-encoding", ""):
        return Response(body, media_type="application/json")
    return Response(gzip.compress(body, 3), media_type="application/json", headers={"Content-Encoding": "gzip", "Vary": "Accept-Encoding"})


def batches(rows: list, size: int = 1000):
    """PostgreSQL takes at most 32,767 values in one statement."""
    for i in range(0, len(rows), size):
        yield rows[i:i + size]


async def insert_each(s: AsyncSession, table, column: str, values, same: dict, unique: str) -> dict[uuid.UUID, uuid.UUID]:
    """One row for each id in `values`, all with the `same` other values. Rows that exist already are left alone.

    Two lists go to the database instead of a value for every cell: 1,000 rows cost about as much as ten.
    Returns {value: id of its new row}.
    """
    T = table.__table__
    values = list(values)
    if not values:
        return {}
    lists = select(func.unnest(cast([uuid.uuid4() for _ in values], ARRAY(UUID(as_uuid=True)))).label("id"),
                   func.unnest(cast(values, ARRAY(UUID(as_uuid=True)))).label("v")).subquery()
    names = ["id", column, *same]
    rows = select(lists.c.id, lists.c.v, *(literal(v, T.c[k].type).label(k) for k, v in same.items()))
    done = await s.execute(pg_insert(T).from_select(names, rows).on_conflict_do_nothing(constraint=unique).returning(T.c[column], T.c.id))
    return {v: i for v, i in done.all()}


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
