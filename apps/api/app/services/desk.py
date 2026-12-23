"""Read model for the AP and client apps: everything one person may see, in one response.

Main reads run in the caller's row-level-security session. The few system reads below fetch
display labels or receipt times, only for ids the caller has already been shown.
"""
from __future__ import annotations

from bisect import bisect_left
from datetime import datetime, timedelta
from decimal import Decimal
import re
import uuid

from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import models as m
from app.db import RLSContext, session_for
from app.deps import Principal
from app.services import permissions as perm
from app.services.signals import label_of, position_of

PARTS = ("aps", "clients", "channels", "trades", "messages", "convos", "notices", "grievances", "audit")
TRADE_LIMIT, MESSAGE_LIMIT, NOTICE_LIMIT, AUDIT_LIMIT = 400, 1500, 200, 200
MESSAGE_WINDOW = timedelta(days=60)
SEGMENT = {"EQUITY": "EQ", "FUTURES": "FUT", "OPTIONS": "OPT"}
HOLDING = {"INTRADAY": "Intraday", "BTST": "BTST"}
FINAL = {"TARGET_HIT": "TARGET", "SL_HIT": "SL", "CLOSED": "CLOSED", "CANCELLED": "CANCELLED", "EXPIRED": "EXPIRED", "DRAFT": "DRAFT"}


def ms(t: datetime | None) -> int | None:
    return int(t.timestamp() * 1000) if t else None


def num(v: Decimal | None) -> float | None:
    return float(v) if v is not None else None


def ap_dto(t: m.Tenant, checks: dict[str, m.VerificationCheck], r: perm.Rights, private: bool) -> dict:
    out = {"id": str(t.id), "name": t.name, "broker": t.stockbroker or "", "regNo": t.ap_reg_no or "", "kinds": t.kinds or ["AP"],
           "segments": t.segments or [], "verified": r.verified}
    if private:
        out |= {
            "allowed": list(r.allowed), "status": t.status, "mode": t.publishing_mode, "inviteCode": t.join_code, "muted": [],
            "checks": {k: {"id": str(c.id), "status": c.status, "value": c.value_shown, "docName": c.doc_name, "note": c.note or "",
                           "at": ms(c.created_at), "validTill": ms(c.valid_until) or 0} for k, c in checks.items()},
        }
    return out


async def _aps(s: AsyncSession, p: Principal) -> list[dict]:
    if p.is_admin:
        tenants = (await s.execute(select(m.Tenant).where(m.Tenant.kind == "broker").order_by(m.Tenant.created_at.desc()).limit(500))).scalars().all()
        checks = await perm.current_checks(s, [t.id for t in tenants])
        now = m.utcnow()
        return [ap_dto(t, checks[t.id], perm.rights(t, checks[t.id], now, mode="live"), True) for t in tenants]
    async with session_for(RLSContext.system()) as sys:
        t = await sys.get(m.Tenant, p.tenant_id)
        checks = (await perm.current_checks(sys, [t.id]))[t.id]
        return [ap_dto(t, checks, await perm.rights_for(sys, t), p.is_broker)]


async def _clients(s: AsyncSession, p: Principal) -> list[dict]:
    U, TM = m.User, m.TenantMember
    cond = [TM.tenant_id == p.tenant_id, TM.role == "client"]
    if p.is_client:
        cond.append(U.id == p.user_id)
    rows = (await s.execute(select(U, TM).join(TM, TM.user_id == U.id).where(*cond).order_by(TM.created_at.desc()).limit(5000))).all()
    consents: dict[uuid.UUID, list] = {}
    if p.is_client:
        for c in (await s.execute(select(m.Consent).where(m.Consent.user_id == p.user_id).order_by(m.Consent.accepted_at))).scalars():
            names = {"terms": "Terms of service", "risk_disclosure": "Risk disclosure", "privacy": "Privacy policy"}
            consents.setdefault(c.user_id, []).append({"text": f"{names.get(c.kind, c.kind)}, version {c.version}", "at": ms(c.accepted_at)})
    status = {"suspended": "removed"}
    return [{"id": str(u.id), "apId": str(p.tenant_id), "name": u.full_name, "email": u.email, "status": status.get(tm.status, tm.status),
             "joinedAt": ms(tm.created_at), "lastSeen": ms(tm.last_active_at or tm.created_at), "muted": [], "consents": consents.get(u.id, [])}
            for u, tm in rows]


async def _channels(s: AsyncSession, p: Principal) -> list[dict]:
    q = select(m.ClientGroup).where(m.ClientGroup.tenant_id == p.tenant_id)
    if p.is_client:
        q = q.where(m.ClientGroup.archived_at.is_(None),
                    m.ClientGroup.id.in_(select(m.GroupMember.group_id).where(m.GroupMember.user_id == p.user_id)))
    groups = (await s.execute(q.order_by(m.ClientGroup.created_at))).scalars().all()
    members: dict[uuid.UUID, list[str]] = {}
    if p.is_broker:
        for gid, uid in (await s.execute(select(m.GroupMember.group_id, m.GroupMember.user_id).join(
                m.TenantMember, m.TenantMember.user_id == m.GroupMember.user_id).where(
                m.GroupMember.tenant_id == p.tenant_id, m.TenantMember.status == "active"))).all():
            members.setdefault(gid, []).append(str(uid))
    return [{"id": str(g.id), "apId": str(p.tenant_id), "name": g.name, "about": g.description or "", "category": g.category,
             "replies": g.clients_can_post, "archived": g.archived_at is not None, "createdAt": ms(g.created_at),
             "memberIds": members.get(g.id, []) if p.is_broker else [str(p.user_id)],
             **({"byDefault": g.is_default} if p.is_broker else {})} for g in groups]


_EVENT = {
    "PUBLISHED": ("PUBLISHED", "Published"), "MODIFIED": ("MODIFIED", "Changed"), "CANCELLED": ("CANCELLED", "Cancelled"),
    "EXPIRED": ("EXPIRED", "Expired"), "ENTRY_ACTIVE": ("ACTIVE", "Entry active"), "PART_BOOKED": ("PARTIAL", "Half of the open position booked"),
    "TARGET_ACHIEVED": ("PARTIAL", "Target {n} hit"), "TARGET_HIT": ("TARGET", "Target {n} hit"), "SL_HIT": ("SL", "Stop loss hit"),
    "CLOSED": ("CLOSED", "Closed by AP"),
}


def _history(events: list[m.SignalEvent], by: str) -> list[dict]:
    out = []
    names = {"entry_low": "entry", "stop_loss": "sl", "targets": "targets"}
    for e in events:
        if e.event_type not in _EVENT:
            continue
        kind, text = _EVENT[e.event_type]
        data = e.data or {}
        text = text.replace("{n}", str(data.get("target_index") or ""))
        if data.get("price"):
            text += f" at {Decimal(data['price']):,.2f}"
        before = {}
        for k, v in (data.get("changes") or {}).items():
            if k in names:
                conv = (lambda x: [float(i) for i in x]) if k == "targets" else float
                before[names[k]] = {"from": conv(v["from"]), "to": conv(v["to"])}
        reason = data.get("reason")
        if reason and reason != "Changed by AP":
            text += f": {reason}"
        out.append({"at": ms(e.created_at), "by": by if e.actor_id else "System", "type": kind, "text": text, "before": before})
    return out


async def _trades(s: AsyncSession, p: Principal) -> list[dict]:
    q = select(m.Signal)
    if p.is_client:
        SR = m.SignalRecipient
        q = q.join(SR, SR.signal_id == m.Signal.id).where(SR.user_id == p.user_id, m.Signal.tenant_id == p.tenant_id)
    else:
        q = q.where(m.Signal.tenant_id == p.tenant_id)
    sigs = (await s.execute(q.order_by(m.Signal.created_at.desc()).limit(TRADE_LIMIT))).scalars().all()
    ids = [x.id for x in sigs]
    if not ids:
        return []
    async with session_for(RLSContext.system()) as sys:  # events and audience of trades already visible to the caller
        outcomes: dict[uuid.UUID, list] = {}
        for o in (await sys.execute(select(m.SignalOutcome).where(m.SignalOutcome.signal_id.in_(ids)))).scalars():
            outcomes.setdefault(o.signal_id, []).append(o)
        events: dict[uuid.UUID, list] = {}
        for e in (await sys.execute(select(m.SignalEvent).where(m.SignalEvent.signal_id.in_(ids), m.SignalEvent.event_type.in_(_EVENT))
                                    .order_by(m.SignalEvent.created_at))).scalars():
            events.setdefault(e.signal_id, []).append(e)
        groups: dict[uuid.UUID, list[str]] = {}
        for sid, gid in (await sys.execute(select(m.SignalAudience.signal_id, m.SignalAudience.group_id).where(
                m.SignalAudience.signal_id.in_(ids), m.SignalAudience.group_id.is_not(None)))).all():
            groups.setdefault(sid, []).append(str(gid))
        name = (await sys.get(m.Tenant, p.tenant_id)).name
    out = []
    for x in sigs:
        pos = position_of(outcomes.get(x.id, []))
        status = FINAL.get(x.status) or ("PUBLISHED" if not x.entry_active_at else "PARTIAL" if pos.bookings else "ACTIVE")
        seg = SEGMENT.get(x.segment, "EQ")
        dto = {
            "id": str(x.id), "apId": str(x.tenant_id), "exchange": x.exchange or "NSE", "segment": seg, "symbol": x.instrument,
            "expiry": x.expiry.isoformat() if x.expiry else None, "strike": num(x.strike), "optionType": x.option_type, "side": x.direction,
            "holding": HOLDING.get(x.validity, "Positional"), "lots": x.lots or 1, "lotSize": x.lot_size or 1, "entry": num(x.entry_low),
            "sl": num(x.stop_loss), "initialSl": num(x.initial_stop_loss or x.stop_loss), "targets": [float(t) for t in x.targets],
            "hits": pos.hits, "bookings": [{"part": float(b["part"]), "price": num(b["price"]), "at": ms(b["at"]), "label": b["label"]}
                                           for b in pos.bookings if b["price"] is not None],
            "rationale": x.analysis or "", "category": x.category or "BROKER", "channelIds": groups.get(x.id, []), "status": status,
            "createdAt": ms(x.created_at), "publishedAt": ms(x.published_at), "activatedAt": ms(x.entry_active_at), "closedAt": ms(x.closed_at),
            "pilot": x.is_pilot, "history": _history(events.get(x.id, []), name),
        }
        if not x.exchange:  # published from the older form, which keeps the contract as text
            dto["label"] = label_of(x)
        if x.status == "DRAFT" and x.audience_draft:
            dto["channelIds"] = x.audience_draft
        out.append(dto)
    return out


async def conversations_for(s: AsyncSession, p: Principal) -> list[tuple[m.Conversation, m.ConversationMember]]:
    C, CM = m.Conversation, m.ConversationMember
    return [tuple(r) for r in (await s.execute(select(C, CM).join(CM, and_(CM.conversation_id == C.id, CM.user_id == p.user_id)).where(
        CM.removed_at.is_(None), C.kind.in_(("group", "direct")), C.tenant_id == p.tenant_id))).all()]


async def _direct_clients(convs: list[m.Conversation]) -> dict[uuid.UUID, str]:
    return {c.id: c.direct_key.rsplit(":", 1)[-1] for c in convs if c.kind == "direct" and c.direct_key}


async def messages(s: AsyncSession, p: Principal, conv_id: uuid.UUID | None = None, before: datetime | None = None,
                   limit: int = MESSAGE_LIMIT) -> list[dict]:
    pairs = [(c, cm) for c, cm in await conversations_for(s, p) if conv_id is None or c.id == conv_id]
    if not pairs:
        return []
    convs = {c.id: c for c, _ in pairs}
    mine = {c.id: cm for c, cm in pairs}
    M = m.Message
    q = select(M).where(M.conversation_id.in_(convs))
    q = q.where(M.created_at < before) if before else q.where(M.created_at >= m.utcnow() - MESSAGE_WINDOW)
    rows = list(reversed((await s.execute(q.order_by(M.created_at.desc(), M.id.desc()).limit(limit))).scalars().all()))
    if not rows:
        return []
    atts: dict[uuid.UUID, m.MessageAttachment] = {}
    for a in (await s.execute(select(m.MessageAttachment).where(m.MessageAttachment.message_id.in_([x.id for x in rows])))).scalars():
        atts.setdefault(a.message_id, a)
    async with session_for(RLSContext.system()) as sys:  # receipt times only; names of members are never returned to clients
        receipts = (await sys.execute(select(m.ConversationMember, m.TenantMember.role).join(
            m.TenantMember, m.TenantMember.user_id == m.ConversationMember.user_id).where(
            m.ConversationMember.conversation_id.in_({x.conversation_id for x in rows}), m.ConversationMember.removed_at.is_(None)))).all()
    team: dict[uuid.UUID, set] = {}
    client_read: dict[uuid.UUID, list] = {}
    client_got: dict[uuid.UUID, list] = {}
    team_read: dict[uuid.UUID, datetime] = {}
    for cm, role in receipts:
        cid = cm.conversation_id
        if role == "client":
            if cm.last_read_at:
                client_read.setdefault(cid, []).append(cm.last_read_at)
            if cm.last_delivered_at:
                client_got.setdefault(cid, []).append(cm.last_delivered_at)
        else:
            team.setdefault(cid, set()).add(cm.user_id)
            if cm.last_read_at:
                team_read[cid] = max(cm.last_read_at, team_read.get(cid, cm.last_read_at))
    for d in (client_read, client_got):
        for v in d.values():
            v.sort()
    ap, me = str(p.tenant_id), str(p.user_id)
    viewer = ap if p.is_broker else me
    direct = await _direct_clients(list(convs.values()))
    out = []
    for x in rows:
        cid, conv = x.conversation_id, convs[x.conversation_id]
        from_team = x.sender_id in team.get(cid, ()) or x.kind in ("signal", "system", "announcement")
        sender = ap if from_team else str(x.sender_id) if p.is_broker or x.sender_id == p.user_id else "member"
        last = mine[cid].last_read_at
        seen = last is not None and last >= x.created_at
        dto = {"id": str(x.id), "apId": ap, "from": sender, "at": ms(x.created_at), "text": x.body, "pinned": x.pinned_at is not None,
               "kind": {"signal": "trade", "system": "update"}.get(x.kind, x.kind), "tradeId": str(x.signal_id) if x.signal_id else None,
               "replyTo": str(x.reply_to_id) if x.reply_to_id else None, "image": None, "read": [], "delivered": []}
        dto |= {"channelId": str(conv.group_id)} if conv.kind == "group" else {"clientId": direct.get(cid, me)}
        if (a := atts.get(x.id)) is not None:
            dto["file"] = {"id": str(a.id), "name": a.filename, "image": a.content_type.startswith("image/")}
        if sender != viewer:
            if seen:
                dto["read"] = dto["delivered"] = [viewer]
            elif mine[cid].last_delivered_at and mine[cid].last_delivered_at >= x.created_at:
                dto["delivered"] = [viewer]
        elif p.is_broker:  # how many clients have it
            r, g = client_read.get(cid, []), client_got.get(cid, [])
            dto["readCount"] = len(r) - bisect_left(r, x.created_at)
            if conv.kind == "direct":
                dto["read"] = [direct[cid]] if dto["readCount"] else []
                dto["delivered"] = [direct[cid]] if len(g) - bisect_left(g, x.created_at) else []
        elif (t := team_read.get(cid)) and t >= x.created_at:
            dto["read"] = [ap]
        out.append(dto)
    return out


async def _convos(s: AsyncSession, p: Principal) -> list[dict]:
    if not p.is_broker:
        return []
    pairs = await conversations_for(s, p)
    direct = await _direct_clients([c for c, _ in pairs])
    return [{"id": direct[c.id], "apId": str(p.tenant_id), "important": c.important, "resolved": c.resolved_at is not None}
            for c, _ in pairs if c.id in direct]


async def _notices(s: AsyncSession, p: Principal) -> list[dict]:
    N = m.Notification
    rows = (await s.execute(select(N).where(N.user_id == p.user_id).order_by(N.created_at.desc()).limit(NOTICE_LIMIT))).scalars().all()
    pairs = {c.id: c for c, _ in await conversations_for(s, p)}
    direct = await _direct_clients(list(pairs.values()))
    to = str(p.tenant_id) if p.is_broker else str(p.user_id)
    out = []
    for n in rows:
        ref: dict = {}
        found = re.search(r"/(signals|chat)/([0-9a-f-]{36})", n.link or "")
        kind = "trade" if n.category.startswith("signal") else "channel" if n.category in ("message", "announcement") else "verify"
        if found and found[1] == "signals":
            ref["tradeId"] = found[2]
        elif found and (c := pairs.get(uuid.UUID(found[2]))):
            if c.kind == "direct":
                kind, ref["clientId"] = "reply", direct.get(c.id)
            else:
                ref["channelId"] = str(c.group_id)
        if n.event_type == "CLIENT_JOINED":
            kind = "client"
        elif n.event_type == "CHANNEL_ACCESS":
            kind = "channel"
        text = f"{n.title}. {n.body}" if kind in ("trade", "verify", "client") and n.body else n.title
        out.append({"id": str(n.id), "to": to, "apId": str(p.tenant_id), "type": kind, "text": text, "at": ms(n.created_at),
                    "read": n.read_at is not None, **ref})
    return out


async def _grievances(s: AsyncSession, p: Principal) -> list[dict]:
    T = m.SupportTicket
    q = select(T, m.User.full_name).join(m.User, m.User.id == T.user_id).where(T.kind == "complaint", T.tenant_id == p.tenant_id)
    if p.is_client:
        q = q.where(T.user_id == p.user_id)
    rows = (await s.execute(q.order_by(T.created_at.desc()).limit(200))).all()
    ids = [t.id for t, _ in rows]
    replies: dict[uuid.UUID, list] = {}
    if ids:
        for r in (await s.execute(select(m.TicketReply).where(m.TicketReply.ticket_id.in_(ids)).order_by(m.TicketReply.created_at))).scalars():
            replies.setdefault(r.ticket_id, []).append({"by": "AP", "at": ms(r.created_at), "text": r.body})
    out = []
    for t, name in rows:
        thread = [{"by": name, "at": ms(t.created_at), "text": t.body}, *replies.get(t.id, [])]
        if t.resolution and not any(x["text"] == t.resolution for x in thread[1:]):
            thread.append({"by": "AP", "at": ms(t.resolved_at or t.created_at), "text": t.resolution})
        out.append({"id": str(t.id), "apId": str(t.tenant_id), "clientId": str(t.user_id), "subject": t.subject, "at": ms(t.created_at),
                    "status": "resolved" if t.status == "resolved" else "open", "thread": thread})
    return out


_AUDIT = {
    "signal.publish": "Trade published", "signal.modify": "Trade levels changed", "signal.cancel": "Trade cancelled", "signal.outcome": "Trade update recorded",
    "signal.draft": "Draft saved", "client.update": "Client changed", "client.joined": "Client asked to join", "group.create": "Channel created",
    "group.update": "Channel changed", "group.archive": "Channel archived", "group.restore": "Channel restored", "group.members": "Channel members changed",
    "invitation.create": "Invitation sent", "invitation.accepted": "Invitation accepted", "invite.new_code": "New invitation code. The old code stopped working",
    "verification.submit": "Sent for review", "verification.decide": "Check", "verification.registration": "Registration details changed",
    "support.complaint": "Complaint raised", "support.update": "Complaint updated", "support.reply": "Complaint answered", "auth.login": "Signed in",
    "broker.applied": "Workspace created", "admin.tenant_update": "Changed by Trade Pulsar", "tenant.settings": "Settings changed",
}


async def _audit(s: AsyncSession, p: Principal) -> list[dict]:
    if not p.is_broker:
        return []
    A = m.AuditLog
    rows = (await s.execute(select(A).where(A.tenant_id == p.tenant_id, or_(A.action.in_(_AUDIT), A.action.like("announcement.%")))
                            .order_by(A.created_at.desc()).limit(AUDIT_LIMIT))).scalars().all()
    out = []
    for a in rows:
        d = a.data if isinstance(a.data, dict) else {}
        text = _AUDIT.get(a.action, "Announcement sent")
        if d.get("step") in perm.STEPS:
            text = f"{perm.STEPS[d['step']].label}: {d['status'] if d.get('status') else 'sent for review'}"
        elif a.action == "admin.tenant_update":
            text += ": " + ", ".join(f"{k.replace('_', ' ')} {d[k]}" for k in ("status", "publishing_mode") if d.get(k))
        extra = d.get("name") or d.get("label") or d.get("ref")
        out.append({"id": str(a.id), "apId": str(p.tenant_id), "at": ms(a.created_at), "by": a.actor_email or "System",
                    "text": f"{text}: {extra}" if extra else text})
    return out


_BUILD = {"aps": _aps, "clients": _clients, "channels": _channels, "trades": _trades, "messages": messages, "convos": _convos,
          "notices": _notices, "grievances": _grievances, "audit": _audit}


async def state(s: AsyncSession, p: Principal, parts) -> dict:
    """`full` lists the collections that are complete, so the app can drop records that are gone."""
    wanted = [x for x in PARTS if x in parts]
    out: dict = {k: await _BUILD[k](s, p) for k in (["aps"] if p.is_admin else wanted)}
    out["full"] = [k for k in out if k != "messages"]
    return out
