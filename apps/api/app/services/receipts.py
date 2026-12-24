"""Which phones have received what. The apps answer every message and trade over their socket, so a trade for
1,000 clients brings 1,000 answers within a second. They are collected and written together."""
from __future__ import annotations

import asyncio
import logging
import uuid

from sqlalchemy import text

from app import models as m
from app.db import RLSContext, session_for

logger = logging.getLogger(__name__)
WAIT = 1.5
_chats: set[tuple[uuid.UUID, uuid.UUID]] = set()
_trades: set[tuple[uuid.UUID, uuid.UUID]] = set()
_task: asyncio.Task | None = None

# The person comes from the signed-in socket. Rows of conversations and trades that are not theirs do not exist.
_CHATS = text("""UPDATE conversation_members c SET last_delivered_at = :now
  FROM unnest(CAST(:what AS uuid[]), CAST(:who AS uuid[])) AS x(what, who)
  WHERE c.conversation_id = x.what AND c.user_id = x.who AND c.removed_at IS NULL""")
_TRADES = text("""UPDATE signal_recipients r SET delivered_at = :now
  FROM unnest(CAST(:what AS uuid[]), CAST(:who AS uuid[])) AS x(what, who)
  WHERE r.signal_id = x.what AND r.user_id = x.who AND r.delivered_at IS NULL""")


def chat(conversation_id: uuid.UUID, user_id: uuid.UUID) -> None:
    _chats.add((conversation_id, user_id))
    _plan()


def trades(ids: list[uuid.UUID], user_id: uuid.UUID) -> None:
    _trades.update((i, user_id) for i in ids)
    _plan()


def _plan() -> None:
    global _task
    if _task is None or _task.done():
        _task = asyncio.get_running_loop().create_task(_later())


async def _later() -> None:
    await asyncio.sleep(WAIT)
    await flush()


async def flush() -> None:
    now = m.utcnow()
    for waiting, statement in ((_chats, _CHATS), (_trades, _TRADES)):
        if not waiting:
            continue
        pairs = list(waiting)
        waiting.clear()
        try:
            async with session_for(RLSContext.system()) as s:
                await s.execute(statement, {"now": now, "what": [a for a, _ in pairs], "who": [b for _, b in pairs]})
                await s.commit()
        except Exception as exc:  # noqa: BLE001 - only a tick is missing; the next answer or read sets it
            logger.warning("receipts were not saved: %s", type(exc).__name__)
