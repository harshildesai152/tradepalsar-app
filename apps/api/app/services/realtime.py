"""WebSocket connection registry and fan-out.

Events are pushed only to sockets of users the server has already decided may
see them; the socket itself never selects what it receives. Delivery over the
socket is best-effort: every event is also persisted, and clients refetch
since their last cursor on reconnect.

Single-instance registry. To run more than one API instance, put a Redis
pub/sub channel behind `publish_to_users` (same call sites).
"""
from __future__ import annotations

import asyncio
from collections import defaultdict, deque
import json
import logging
import time
from typing import Any
import uuid

from fastapi import WebSocket

logger = logging.getLogger(__name__)
MAX_SOCKETS = 12  # per person: phones, tabs
AT_ONCE = 200


def spread(people: int) -> float:
    """Seconds over which this many apps should ask, when an event does not carry the answer itself."""
    return round(min(20.0, people * 0.02), 1) if people > 50 else 0.0


class ConnectionManager:
    def __init__(self) -> None:
        self._sockets: dict[uuid.UUID, dict[WebSocket, None]] = defaultdict(dict)  # in the order they came
        self._lock = asyncio.Lock()
        self._came: deque[float] = deque()

    def rush(self) -> float:
        """Seconds over which the apps that connect now should spread their first question. After a restart everyone
        comes back at the same moment; on a normal day this is almost nothing."""
        now = time.monotonic()
        while self._came and self._came[0] < now - 10:
            self._came.popleft()
        self._came.append(now)
        return round(min(60.0, len(self._came) * 0.06), 1) if len(self._came) > 20 else 0.0

    async def add(self, user_id: uuid.UUID, ws: WebSocket) -> None:
        async with self._lock:
            mine = self._sockets[user_id]
            mine[ws] = None
            extra = list(mine)[:-MAX_SOCKETS]  # the oldest
            for old in extra:
                del mine[old]
        for old in extra:
            await self._close(old, 1000)

    async def remove(self, user_id: uuid.UUID, ws: WebSocket) -> None:
        async with self._lock:
            conns = self._sockets.get(user_id)
            if conns:
                conns.pop(ws, None)
                if not conns:
                    self._sockets.pop(user_id, None)

    def is_online(self, user_id: uuid.UUID) -> bool:
        return bool(self._sockets.get(user_id))

    @property
    def connection_count(self) -> int:
        return sum(len(v) for v in self._sockets.values())

    async def publish_to_users(self, user_ids, event: str, data: dict[str, Any]) -> int:
        """Send to every open socket of each user. Returns sockets reached."""
        message = json.dumps({"event": event, "data": data}, default=str)
        return await self._send({uid: message for uid in user_ids})

    async def publish_each(self, event: str, data: dict[uuid.UUID, dict[str, Any]]) -> int:
        """The same event with something of their own for each person."""
        return await self._send({uid: json.dumps({"event": event, "data": d}, default=str) for uid, d in data.items() if self.is_online(uid)})

    async def _send(self, messages: dict[uuid.UUID, str]) -> int:
        async with self._lock:  # copy under lock
            targets = [(uid, ws, message) for uid, message in messages.items() for ws in self._sockets.get(uid, ())]

        async def send(uid: uuid.UUID, ws: WebSocket, message: str) -> bool:
            try:
                await asyncio.wait_for(ws.send_text(message), timeout=5)
                return True
            except Exception:  # broken socket: drop it, client will reconnect
                logger.debug("dropping dead socket for %s", uid)
                await self.remove(uid, ws)
                await self._close(ws, 1011)
                return False

        # Side by side: a phone with a bad connection must not hold up everyone after it.
        reached = 0
        for i in range(0, len(targets), AT_ONCE):
            reached += sum(await asyncio.gather(*(send(*t) for t in targets[i:i + AT_ONCE])))
        return reached

    @staticmethod
    async def _close(ws: WebSocket, code: int) -> None:
        try:
            await asyncio.wait_for(ws.close(code=code), timeout=5)
        except Exception:  # noqa: BLE001 - it was gone already
            pass

    async def disconnect(self, user_id: uuid.UUID) -> None:
        """Close every socket of this person. Devices that are still signed in connect again by themselves."""
        async with self._lock:
            sockets = list(self._sockets.get(user_id, ()))
        for ws in sockets:
            await self.remove(user_id, ws)
            await self._close(ws, 4000)

    async def publish_to_all(self, event: str, data: dict[str, Any]) -> int:
        async with self._lock:
            everyone = list(self._sockets)
        return await self.publish_to_users(everyone, event, data)


manager = ConnectionManager()
