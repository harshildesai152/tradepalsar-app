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
from collections import defaultdict
import json
import logging
from typing import Any
import uuid

from fastapi import WebSocket

logger = logging.getLogger(__name__)
MAX_SOCKETS = 12  # per person: phones, tabs
AT_ONCE = 200


class ConnectionManager:
    def __init__(self) -> None:
        self._sockets: dict[uuid.UUID, dict[WebSocket, None]] = defaultdict(dict)  # in the order they came
        self._lock = asyncio.Lock()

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
        targets: list[tuple[uuid.UUID, WebSocket]] = []
        async with self._lock:
            for uid in set(user_ids):
                for ws in self._sockets.get(uid, ()):  # copy under lock
                    targets.append((uid, ws))
        async def send(uid: uuid.UUID, ws: WebSocket) -> bool:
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
            reached += sum(await asyncio.gather(*(send(uid, ws) for uid, ws in targets[i:i + AT_ONCE])))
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
