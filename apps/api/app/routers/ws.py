"""Authenticated WebSocket. The token is sent in the first frame (not the URL),
so it never lands in access logs."""
from __future__ import annotations

import asyncio
import json
import uuid

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.deps import load_principal
from app.security import decode_token
from app.services import receipts
from app.services.realtime import manager

router = APIRouter()


@router.websocket("/ws")
async def websocket(ws: WebSocket):
    await ws.accept()
    try:
        first = await asyncio.wait_for(ws.receive_text(), timeout=10)
        msg = json.loads(first)
        if msg.get("type") != "auth":
            raise ValueError("auth first")
        payload = decode_token(msg.get("token", ""), "access")
        principal = await load_principal(payload)
        if principal.requires_mfa and "mfa" not in principal.amr:
            raise ValueError("mfa")
        if not principal.is_admin and (principal.kind not in ("broker", "client") or principal.member_status != "active"):
            raise ValueError("inactive")
    except Exception:
        await ws.close(code=4401)
        return

    uid = principal.user_id
    await manager.add(uid, ws)
    await ws.send_text(json.dumps({"event": "ready", "data": {"user_id": str(uid), "spread": manager.rush()}}))
    try:
        while True:
            raw = await asyncio.wait_for(ws.receive_text(), timeout=75)  # client pings every 25s
            try:
                msg = json.loads(raw)
            except ValueError:
                continue
            kind = msg.get("type")
            if kind == "ping":
                await ws.send_text('{"event":"pong","data":{}}')
            elif kind == "signal.delivered" and principal.is_client:
                ids = [uuid.UUID(x) for x in msg.get("ids", [])[:50]]
                receipts.trades(ids, uid)
            elif kind == "chat.delivered":
                receipts.chat(uuid.UUID(msg["conversation_id"]), uid)
    except (WebSocketDisconnect, asyncio.TimeoutError):
        pass
    except Exception:
        pass
    finally:
        await manager.remove(uid, ws)
        try:
            await ws.close()
        except Exception:
            pass
