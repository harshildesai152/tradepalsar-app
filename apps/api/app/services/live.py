"""What happened, sent to the open apps in full.

A trade goes to every client of an AP at the same second. If each app then asked the server what is new,
1,000 clients would mean 1,000 reads, and the last one would see the trade minutes later on a small server.
So the event itself carries what the app shows: the trade, the message, the notice. It is only sent to people
whom the database lists as recipients or members. An app that missed an event reads the state again when it
reconnects.
"""
from __future__ import annotations

from datetime import datetime
from types import SimpleNamespace
import uuid

from sqlalchemy import select

from app import models as m
from app.services import desk, notify
from app.services.chat import member_ids


async def people(s, tenant_id: uuid.UUID) -> tuple[set[uuid.UUID], set[uuid.UUID]]:
    """Who may see things of this AP right now: (clients, team). Whoever was removed or paused is in neither."""
    TM = m.TenantMember
    rows = (await s.execute(select(TM.user_id, TM.role).where(TM.tenant_id == tenant_id, TM.status == "active"))).all()
    return {u for u, r in rows if r == "client"}, {u for u, r in rows if r != "client"}


def _notice(spec: notify.NotificationSpec, ids: dict[uuid.UUID, uuid.UUID], uid: uuid.UUID, team: set[uuid.UUID]) -> list[dict]:
    if uid not in ids:
        return []
    row = SimpleNamespace(id=ids[uid], category=spec.category, event_type=spec.event_type, title=spec.title, body=spec.body, link=spec.link,
                          created_at=spec.at, read_at=None)
    ap = str(spec.tenant_id)
    return [desk.notice_dto(row, ap if uid in team else str(uid), ap)]


async def trade_patches(s, sig: m.Signal, recipients: list[uuid.UUID], cards_at: str | None, spec: notify.NotificationSpec,
                        notices: dict[uuid.UUID, uuid.UUID]) -> tuple[dict[uuid.UUID, dict], set[uuid.UUID]]:
    """The trade as it is now, its new cards in the channels, and the notice; and who is on the team.
    `cards_at`: the time that the cards of this change carry."""
    C, M = m.Conversation, m.Message
    trade = (await desk.trade_dtos(s, [sig]))[0]
    rows = [] if cards_at is None else (await s.execute(select(M, C).join(C, C.id == M.conversation_id).join(m.SignalAudience, m.SignalAudience.group_id == C.group_id).where(
        m.SignalAudience.signal_id == sig.id, M.signal_id == sig.id, M.kind.in_(("signal", "system")), M.created_at == datetime.fromisoformat(cards_at)))).all()
    cards = []
    for msg, conv in rows:
        dto = desk.message_dto(msg, conv, str(sig.tenant_id), None)
        cards.append((set(await member_ids(s, conv.id)), dto))
    clients, team = await people(s, sig.tenant_id)
    out = {}
    for uid in (clients & set(recipients)) | team:
        mine = [{**dto, "readCount": 0} if uid in team else dto for members, dto in cards if uid in members]
        out[uid] = {"trades": [trade], "messages": mine, "notices": _notice(spec, notices, uid, team)}
    return out, team


async def message_patches(s, msg: m.Message, conv: m.Conversation, members: list[uuid.UUID],
                          told: list[tuple[notify.NotificationSpec, dict[uuid.UUID, uuid.UUID]]]) -> dict[uuid.UUID, dict]:
    att = (await s.execute(select(m.MessageAttachment).where(m.MessageAttachment.message_id == msg.id).limit(1))).scalars().first()
    clients, team = await people(s, conv.tenant_id)
    from_team = msg.sender_id in team
    ap = str(conv.tenant_id)
    for_team = {**desk.message_dto(msg, conv, ap if from_team else str(msg.sender_id), att), **({"readCount": 0} if from_team else {})}
    for_clients = desk.message_dto(msg, conv, ap if from_team else "member", att)  # clients never learn who the others are
    out = {}
    for uid in (clients | team) & set(members):
        dto = for_team if uid in team else {**for_clients, "from": str(uid)} if uid == msg.sender_id else for_clients
        notices = [n for spec, ids in told for n in _notice(spec, ids, uid, team)]
        out[uid] = {"messages": [dto], "notices": notices}
    return out

