"""Sub-broker workspace: dashboard, clients, invitations, groups, team, settings.

Every query is filtered by the caller's own tenant id (from their membership),
and the session's RLS context limits the database to that tenant as well.
"""
from __future__ import annotations

from datetime import timedelta
import uuid

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import and_, delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import models as m
from app.config import get_settings
from app.deps import Principal, api_error, client_ip, db_for, require_broker, require_broker_owner
from app.security import new_token, token_hash
from app.services.chat import ensure_group_conversation, sync_group_members
from app.services.common import audit, enqueue, page_limit
from app.services.permissions import TRADE_CATEGORIES, require_category

router = APIRouter(prefix="/api/broker", tags=["broker"])
broker_db = db_for(require_broker)


def _today_start():
    now = m.utcnow()
    return now.replace(hour=0, minute=0, second=0, microsecond=0)


@router.get("/dashboard")
async def dashboard(p: Principal = Depends(require_broker), s: AsyncSession = Depends(broker_db)):
    TM = m.TenantMember
    tid = p.tenant_id
    counts = dict((await s.execute(
        select(TM.status, func.count()).where(TM.tenant_id == tid, TM.role == "client").group_by(TM.status)
    )).all())
    week_ago = m.utcnow() - timedelta(days=7)
    new_clients = (await s.execute(select(func.count()).select_from(TM).where(
        TM.tenant_id == tid, TM.role == "client", TM.created_at >= week_ago))).scalar_one()
    signals_today = (await s.execute(select(func.count()).select_from(m.Signal).where(
        m.Signal.tenant_id == tid, m.Signal.published_at >= _today_start()))).scalar_one()
    active_signals = (await s.execute(select(func.count()).select_from(m.Signal).where(
        m.Signal.tenant_id == tid, m.Signal.status.in_(m.LIVE_SIGNAL_STATUSES)))).scalar_one()
    # Distribution funnel over the last 7 days of this tenant's signals.
    SR = m.SignalRecipient
    funnel = (await s.execute(
        select(func.count(SR.id), func.count(SR.dispatched_at), func.count(SR.delivered_at),
               func.count(SR.opened_at), func.count(SR.acknowledged_at))
        .join(m.Signal, m.Signal.id == SR.signal_id)
        .where(m.Signal.tenant_id == tid, SR.published_at >= week_ago)
    )).one()
    unread = await _unread_count(s, p.user_id)
    recent = (await s.execute(
        select(m.AuditLog).where(m.AuditLog.tenant_id == tid).order_by(m.AuditLog.created_at.desc()).limit(8)
    )).scalars().all()
    return {
        "clients": {"total": sum(counts.values()), "active": counts.get("active", 0),
                    "pending": counts.get("pending", 0), "suspended": counts.get("suspended", 0),
                    "new_this_week": new_clients},
        "signals": {"published_today": signals_today, "active": active_signals},
        "distribution_7d": dict(zip(("published", "dispatched", "delivered", "opened", "acknowledged"), funnel)),
        "unread_messages": unread,
        "recent_activity": [{"action": a.action, "actor": a.actor_email, "at": a.created_at, "target_type": a.target_type}
                            for a in recent],
    }


async def _unread_count(s: AsyncSession, user_id: uuid.UUID) -> int:
    CM, Msg = m.ConversationMember, m.Message
    return (await s.execute(
        select(func.count(Msg.id)).join(CM, and_(CM.conversation_id == Msg.conversation_id, CM.user_id == user_id))
        .where(CM.removed_at.is_(None), Msg.sender_id != user_id,
               or_(CM.last_read_at.is_(None), Msg.created_at > CM.last_read_at))
    )).scalar_one()


# --- clients ------------------------------------------------------------------------


def _client_dto(u: m.User, tm: m.TenantMember, groups: list[dict] | None = None) -> dict:
    return {"id": str(u.id), "full_name": u.full_name, "email": u.email, "phone": u.phone, "status": tm.status,
            "joined_at": tm.created_at, "approved_at": tm.approved_at, "last_active_at": tm.last_active_at,
            "groups": groups or []}


@router.get("/clients")
async def list_clients(q: str | None = None, status: str | None = None, group_id: uuid.UUID | None = None,
                       limit: int = 50, offset: int = 0,
                       p: Principal = Depends(require_broker), s: AsyncSession = Depends(broker_db)):
    TM, U = m.TenantMember, m.User
    stmt = select(U, TM).join(TM, TM.user_id == U.id).where(TM.tenant_id == p.tenant_id, TM.role == "client")
    if status:
        stmt = stmt.where(TM.status == status)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(U.full_name.ilike(like), U.email.ilike(like), U.phone.ilike(like)))
    if group_id:
        stmt = stmt.where(U.id.in_(select(m.GroupMember.user_id).where(m.GroupMember.group_id == group_id,
                                                                      m.GroupMember.tenant_id == p.tenant_id)))
    total = (await s.execute(select(func.count()).select_from(stmt.subquery()))).scalar_one()
    rows = (await s.execute(stmt.order_by(TM.created_at.desc()).limit(page_limit(limit, 50, 200)).offset(max(offset, 0)))).all()
    ids = [u.id for u, _ in rows]
    gmap: dict[uuid.UUID, list[dict]] = {}
    if ids:
        for uid, gid, gname in (await s.execute(
            select(m.GroupMember.user_id, m.ClientGroup.id, m.ClientGroup.name)
            .join(m.ClientGroup, m.ClientGroup.id == m.GroupMember.group_id)
            .where(m.GroupMember.user_id.in_(ids), m.ClientGroup.tenant_id == p.tenant_id)
        )).all():
            gmap.setdefault(uid, []).append({"id": str(gid), "name": gname})
    return {"total": total, "items": [_client_dto(u, tm, gmap.get(u.id)) for u, tm in rows]}


async def _tell_member(s: AsyncSession, p: Principal, user_id: uuid.UUID, g: m.ClientGroup) -> None:
    key = f"group:{g.id}:{user_id}:{m.utcnow().timestamp()}"
    await enqueue(s, "ACCOUNT_UPDATE", {"user_id": str(user_id), "title": f"You were added to {g.name}", "link": "/chat",
                                        "event_type": "CHANNEL_ACCESS", "dedupe_key": key}, key, p.tenant_id)


async def _get_client(s: AsyncSession, p: Principal, client_id: uuid.UUID) -> tuple[m.User, m.TenantMember]:
    row = (await s.execute(
        select(m.User, m.TenantMember).join(m.TenantMember, m.TenantMember.user_id == m.User.id)
        .where(m.User.id == client_id, m.TenantMember.tenant_id == p.tenant_id, m.TenantMember.role == "client")
    )).first()
    if row is None:
        raise api_error(404, "NOT_FOUND", "Client not found.")
    return row


@router.get("/clients/{client_id}")
async def client_detail(client_id: uuid.UUID, p: Principal = Depends(require_broker), s: AsyncSession = Depends(broker_db)):
    u, tm = await _get_client(s, p, client_id)
    profile = await s.get(m.ClientProfile, u.id)
    groups = [{"id": str(g.id), "name": g.name} for g in (await s.execute(
        select(m.ClientGroup).join(m.GroupMember, m.GroupMember.group_id == m.ClientGroup.id)
        .where(m.GroupMember.user_id == u.id, m.ClientGroup.tenant_id == p.tenant_id))).scalars()]
    SR = m.SignalRecipient
    stats = (await s.execute(select(func.count(SR.id), func.count(SR.opened_at), func.count(SR.acknowledged_at))
                             .where(SR.user_id == u.id, SR.tenant_id == p.tenant_id))).one()
    recent = (await s.execute(
        select(m.Signal.ref, m.Signal.instrument, m.Signal.direction, SR.published_at, SR.opened_at, SR.acknowledged_at)
        .join(m.Signal, m.Signal.id == SR.signal_id).where(SR.user_id == u.id, SR.tenant_id == p.tenant_id)
        .order_by(SR.published_at.desc()).limit(15)
    )).all()
    consents = (await s.execute(select(m.Consent).where(m.Consent.user_id == u.id))).scalars().all()
    return {
        **_client_dto(u, tm, groups),
        "notes": profile.notes if profile else None, "city": profile.city if profile else None,
        "activity": {"signals_received": stats[0], "opened": stats[1], "acknowledged": stats[2]},
        "recent_signals": [dict(ref=r[0], instrument=r[1], direction=r[2], published_at=r[3], opened_at=r[4],
                                acknowledged_at=r[5]) for r in recent],
        "consents": [{"kind": c.kind, "version": c.version, "accepted_at": c.accepted_at} for c in consents],
    }


class ClientUpdateIn(BaseModel):
    status: str | None = Field(default=None, pattern="^(active|suspended)$")
    notes: str | None = Field(default=None, max_length=4000)
    group_ids: list[uuid.UUID] | None = None


@router.patch("/clients/{client_id}")
async def update_client(client_id: uuid.UUID, body: ClientUpdateIn, request: Request,
                        p: Principal = Depends(require_broker), s: AsyncSession = Depends(broker_db)):
    u, tm = await _get_client(s, p, client_id)
    changes: dict = {}
    if body.status and body.status != tm.status:
        was_pending = tm.status == "pending"
        tm.status = body.status
        if body.status == "active" and tm.approved_at is None:
            tm.approved_at = m.utcnow()
        changes["status"] = body.status
        title = ("Your account is approved" if was_pending else "Your account is active again") if body.status == "active" \
            else "Your account was paused by your sub-broker"
        await enqueue(s, "ACCOUNT_UPDATE", {"user_id": str(u.id), "title": title, "link": "/app",
                                            "dedupe_key": f"member:{tm.id}:{body.status}:{m.utcnow().isoformat()}"},
                      f"member:{tm.id}:{body.status}:{m.utcnow().timestamp()}", p.tenant_id)
    if body.notes is not None:
        profile = await s.get(m.ClientProfile, u.id) or m.ClientProfile(user_id=u.id, tenant_id=p.tenant_id)
        profile.notes = body.notes
        s.add(profile)
        changes["notes"] = True
    if body.group_ids is not None:
        valid = set((await s.execute(select(m.ClientGroup.id).where(
            m.ClientGroup.id.in_(body.group_ids), m.ClientGroup.tenant_id == p.tenant_id))).scalars())
        if valid != set(body.group_ids):
            raise api_error(422, "INVALID_GROUP", "One or more groups are not in your workspace.")
        current = set((await s.execute(select(m.GroupMember.group_id).where(
            m.GroupMember.user_id == u.id, m.GroupMember.tenant_id == p.tenant_id))).scalars())
        for gid in valid - current:
            s.add(m.GroupMember(tenant_id=p.tenant_id, group_id=gid, user_id=u.id, added_by=p.user_id))
        if current - valid:
            await s.execute(delete(m.GroupMember).where(m.GroupMember.user_id == u.id,
                                                       m.GroupMember.group_id.in_(current - valid)))
        await s.flush()
        for gid in valid ^ current:
            g = await s.get(m.ClientGroup, gid)
            await sync_group_members(s, g)
            if gid in valid:
                await _tell_member(s, p, u.id, g)
        changes["groups"] = [str(g) for g in valid]
    await audit(s, "client.update", actor=p.user, tenant_id=p.tenant_id, target_type="user", target_id=u.id,
                data={"name": u.full_name, **changes}, ip=client_ip(request))
    await s.commit()
    return {"ok": True}


# --- invitations ---------------------------------------------------------------------


class InviteIn(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=2, max_length=120)
    phone: str | None = Field(default=None, max_length=32)
    role: str = Field(default="client", pattern="^(client|staff)$")
    group_ids: list[uuid.UUID] = []


@router.post("/invitations", status_code=201)
async def create_invitation(body: InviteIn, request: Request,
                            p: Principal = Depends(require_broker), s: AsyncSession = Depends(broker_db)):
    if body.role == "staff" and p.member_role != "owner":
        raise api_error(403, "FORBIDDEN", "Only the workspace owner can invite team members.")
    email = body.email.lower()
    from app.db import RLSContext, session_for  # global email check needs a system read
    async with session_for(RLSContext.system()) as sys:
        if (await sys.execute(select(m.User.id).where(m.User.email == email))).first():
            raise api_error(409, "EMAIL_TAKEN", "This email already has a Trade Pulsar account.")
    tenant = await s.get(m.Tenant, p.tenant_id)
    if body.role == "client":
        used = (await s.execute(select(func.count()).select_from(m.TenantMember).where(
            m.TenantMember.tenant_id == p.tenant_id, m.TenantMember.role == "client"))).scalar_one()
        pending = (await s.execute(select(func.count()).select_from(m.Invitation).where(
            m.Invitation.tenant_id == p.tenant_id, m.Invitation.status == "pending", m.Invitation.role == "client",
            m.Invitation.expires_at > m.utcnow()))).scalar_one()
        if used + pending >= tenant.max_clients:
            raise api_error(409, "CLIENT_LIMIT", f"Your plan allows {tenant.max_clients} clients. Contact Trade Pulsar to add seats.")
    if body.group_ids:
        valid = set((await s.execute(select(m.ClientGroup.id).where(
            m.ClientGroup.id.in_(body.group_ids), m.ClientGroup.tenant_id == p.tenant_id))).scalars())
        if valid != set(body.group_ids):
            raise api_error(422, "INVALID_GROUP", "One or more groups are not in your workspace.")
    # Revoke an older pending invite for the same email so only one link works.
    for old in (await s.execute(select(m.Invitation).where(m.Invitation.tenant_id == p.tenant_id,
                                                          m.Invitation.email == email, m.Invitation.status == "pending"))).scalars():
        old.status = "revoked"
    token = new_token()
    inv = m.Invitation(tenant_id=p.tenant_id, email=email, full_name=body.full_name.strip(), phone=body.phone,
                       role=body.role, group_ids=[str(g) for g in body.group_ids], token_hash=token_hash(token),
                       invited_by=p.user_id, expires_at=m.utcnow() + timedelta(days=7))
    s.add(inv)
    await s.flush()
    await audit(s, "invitation.create", actor=p.user, tenant_id=p.tenant_id, target_type="invitation", target_id=inv.id,
                data={"email": email, "role": body.role}, ip=client_ip(request))
    await s.commit()
    link = f"{get_settings().public_app_url.rstrip('/')}/invite/{token}"
    from app.services.email import send_invite_email
    emailed = await send_invite_email(email, body.full_name, tenant.name, link)
    return {"id": str(inv.id), "invite_link": link, "emailed": emailed, "expires_at": inv.expires_at}


@router.get("/invitations")
async def list_invitations(p: Principal = Depends(require_broker), s: AsyncSession = Depends(broker_db)):
    rows = (await s.execute(select(m.Invitation).where(m.Invitation.tenant_id == p.tenant_id)
                            .order_by(m.Invitation.created_at.desc()).limit(200))).scalars().all()
    now = m.utcnow()
    return [{"id": str(i.id), "email": i.email, "full_name": i.full_name, "role": i.role,
             "status": "expired" if i.status == "pending" and i.expires_at <= now else i.status,
             "created_at": i.created_at, "expires_at": i.expires_at} for i in rows]


@router.post("/invitations/{inv_id}/revoke")
async def revoke_invitation(inv_id: uuid.UUID, request: Request,
                            p: Principal = Depends(require_broker), s: AsyncSession = Depends(broker_db)):
    inv = await s.get(m.Invitation, inv_id)
    if inv is None or inv.tenant_id != p.tenant_id:
        raise api_error(404, "NOT_FOUND", "Invitation not found.")
    if inv.status != "pending":
        raise api_error(409, "NOT_PENDING", "Only pending invitations can be revoked.")
    inv.status = "revoked"
    await audit(s, "invitation.revoke", actor=p.user, tenant_id=p.tenant_id, target_type="invitation",
                target_id=inv.id, ip=client_ip(request))
    await s.commit()
    return {"ok": True}


# --- groups -----------------------------------------------------------------------------


class GroupIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    description: str | None = Field(default=None, max_length=280)
    clients_can_post: bool = False
    category: str | None = Field(default=None, pattern="^(OPERATIONAL|BROKER|RESEARCH|EDUCATION|MARKET)$")


@router.get("/groups")
async def list_groups(p: Principal = Depends(require_broker), s: AsyncSession = Depends(broker_db)):
    counts = dict((await s.execute(select(m.GroupMember.group_id, func.count()).where(
        m.GroupMember.tenant_id == p.tenant_id).group_by(m.GroupMember.group_id))).all())
    rows = (await s.execute(select(m.ClientGroup).where(m.ClientGroup.tenant_id == p.tenant_id,
                                                        m.ClientGroup.archived_at.is_(None)).order_by(m.ClientGroup.name))).scalars()
    out = []
    for g in rows:
        conv = (await s.execute(select(m.Conversation.id).where(m.Conversation.group_id == g.id))).scalar_one_or_none()
        out.append({"id": str(g.id), "name": g.name, "description": g.description, "clients_can_post": g.clients_can_post,
                    "member_count": counts.get(g.id, 0), "conversation_id": str(conv) if conv else None,
                    "created_at": g.created_at})
    return out


@router.post("/groups", status_code=201)
async def create_group(body: GroupIn, request: Request, p: Principal = Depends(require_broker),
                       s: AsyncSession = Depends(broker_db)):
    exists = (await s.execute(select(m.ClientGroup.id).where(m.ClientGroup.tenant_id == p.tenant_id,
                                                             func.lower(m.ClientGroup.name) == body.name.strip().lower()))).first()
    if exists:
        raise api_error(409, "GROUP_EXISTS", "A group with this name already exists.")
    if body.category:
        await require_category(s, await s.get(m.Tenant, p.tenant_id), body.category)
    g = m.ClientGroup(category=body.category or "BROKER",
                      tenant_id=p.tenant_id, name=body.name.strip(), description=body.description,
                      clients_can_post=body.clients_can_post, created_by=p.user_id)
    s.add(g)
    await s.flush()
    await ensure_group_conversation(s, g)
    await audit(s, "group.create", actor=p.user, tenant_id=p.tenant_id, target_type="group", target_id=g.id,
                data={"name": g.name}, ip=client_ip(request))
    await s.commit()
    return {"id": str(g.id)}


async def _get_group(s, p, group_id) -> m.ClientGroup:
    g = await s.get(m.ClientGroup, group_id)
    if g is None or g.tenant_id != p.tenant_id or g.archived_at is not None:
        raise api_error(404, "NOT_FOUND", "Group not found.")
    return g


@router.patch("/groups/{group_id}")
async def update_group(group_id: uuid.UUID, body: GroupIn, request: Request, p: Principal = Depends(require_broker),
                       s: AsyncSession = Depends(broker_db)):
    g = await _get_group(s, p, group_id)
    if body.category and body.category != g.category:
        raise api_error(409, "CATEGORY_FIXED", "The channel type cannot change after it is created.")
    if (await s.execute(select(m.ClientGroup.id).where(m.ClientGroup.tenant_id == p.tenant_id, m.ClientGroup.id != g.id,
                                                       func.lower(m.ClientGroup.name) == body.name.strip().lower()))).first():
        raise api_error(409, "GROUP_EXISTS", "A group with this name already exists.")
    g.name, g.description, g.clients_can_post = body.name.strip(), body.description, body.clients_can_post
    await ensure_group_conversation(s, g)
    await audit(s, "group.update", actor=p.user, tenant_id=p.tenant_id, target_type="group", target_id=g.id, ip=client_ip(request))
    await s.commit()
    return {"ok": True}


@router.delete("/groups/{group_id}")
async def archive_group(group_id: uuid.UUID, request: Request, p: Principal = Depends(require_broker),
                        s: AsyncSession = Depends(broker_db)):
    g = await _get_group(s, p, group_id)
    g.archived_at = m.utcnow()
    g.name = f"{g.name} (archived {g.archived_at:%Y-%m-%d %H%M%S})"[:80]
    await audit(s, "group.archive", actor=p.user, tenant_id=p.tenant_id, target_type="group", target_id=g.id, ip=client_ip(request))
    await s.commit()
    return {"ok": True}


@router.post("/groups/{group_id}/archive")
async def set_group_archived(group_id: uuid.UUID, request: Request, archived: bool = True,
                             p: Principal = Depends(require_broker), s: AsyncSession = Depends(broker_db)):
    """Archive or restore a channel. History and members are kept."""
    g = await s.get(m.ClientGroup, group_id)
    if g is None or g.tenant_id != p.tenant_id:
        raise api_error(404, "NOT_FOUND", "Group not found.")
    if archived:
        live = (await s.execute(select(m.Signal.id).join(m.SignalAudience, m.SignalAudience.signal_id == m.Signal.id).where(
            m.SignalAudience.group_id == g.id, m.Signal.status.in_(m.LIVE_SIGNAL_STATUSES)).limit(1))).first()
        if live:
            raise api_error(409, "LIVE_TRADES", "Close this channel's live trades first.")
    g.archived_at = m.utcnow() if archived else None
    await audit(s, "group.archive" if archived else "group.restore", actor=p.user, tenant_id=p.tenant_id, target_type="group",
                target_id=g.id, data={"name": g.name}, ip=client_ip(request))
    await s.commit()
    return {"ok": True}


@router.post("/groups/{group_id}/default")
async def set_group_default(group_id: uuid.UUID, on: bool = True, p: Principal = Depends(require_broker),
                            s: AsyncSession = Depends(broker_db)):
    """Whether this channel is already selected when the AP starts a new trade. A choice of the workspace, not an access right."""
    g = await _get_group(s, p, group_id)
    if g.category not in TRADE_CATEGORIES:
        raise api_error(422, "NOT_A_TRADE_CHANNEL", "Trades can't be sent to this channel.")
    g.is_default = on
    await s.commit()
    return {"ok": True}


class GroupMembersIn(BaseModel):
    add: list[uuid.UUID] = []
    remove: list[uuid.UUID] = []


@router.get("/groups/{group_id}/members")
async def group_members(group_id: uuid.UUID, p: Principal = Depends(require_broker), s: AsyncSession = Depends(broker_db)):
    g = await _get_group(s, p, group_id)
    rows = (await s.execute(select(m.User, m.TenantMember).join(m.GroupMember, m.GroupMember.user_id == m.User.id)
                            .join(m.TenantMember, m.TenantMember.user_id == m.User.id)
                            .where(m.GroupMember.group_id == g.id).order_by(m.User.full_name))).all()
    return [_client_dto(u, tm) for u, tm in rows]


@router.post("/groups/{group_id}/members")
async def change_group_members(group_id: uuid.UUID, body: GroupMembersIn, request: Request,
                               p: Principal = Depends(require_broker), s: AsyncSession = Depends(broker_db)):
    g = await _get_group(s, p, group_id)
    ids = set(body.add) | set(body.remove)
    if ids:
        valid = set((await s.execute(select(m.TenantMember.user_id).where(
            m.TenantMember.user_id.in_(ids), m.TenantMember.tenant_id == p.tenant_id, m.TenantMember.role == "client"))).scalars())
        if valid != ids:
            raise api_error(422, "INVALID_CLIENT", "One or more clients are not in your workspace.")
    existing = set((await s.execute(select(m.GroupMember.user_id).where(m.GroupMember.group_id == g.id))).scalars())
    for uid in set(body.add) - existing:
        s.add(m.GroupMember(tenant_id=p.tenant_id, group_id=g.id, user_id=uid, added_by=p.user_id))
    if body.remove:
        await s.execute(delete(m.GroupMember).where(m.GroupMember.group_id == g.id, m.GroupMember.user_id.in_(body.remove)))
    await s.flush()
    await sync_group_members(s, g)
    for uid in set(body.add) - existing:
        await _tell_member(s, p, uid, g)
    await audit(s, "group.members", actor=p.user, tenant_id=p.tenant_id, target_type="group", target_id=g.id,
                data={"name": g.name, "added": len(set(body.add) - existing), "removed": len(body.remove)}, ip=client_ip(request))
    await s.commit()
    return {"ok": True}


# --- team & settings -------------------------------------------------------------------------


@router.get("/team")
async def team(p: Principal = Depends(require_broker), s: AsyncSession = Depends(broker_db)):
    rows = (await s.execute(select(m.User, m.TenantMember).join(m.TenantMember, m.TenantMember.user_id == m.User.id)
                            .where(m.TenantMember.tenant_id == p.tenant_id, m.TenantMember.role.in_(("owner", "staff")))
                            .order_by(m.TenantMember.created_at))).all()
    return [{"id": str(u.id), "full_name": u.full_name, "email": u.email, "role": tm.role, "status": tm.status,
             "can_publish": tm.can_publish or tm.role == "owner", "mfa_enabled": u.mfa_enabled} for u, tm in rows]


class StaffUpdateIn(BaseModel):
    can_publish: bool | None = None
    status: str | None = Field(default=None, pattern="^(active|suspended)$")


@router.patch("/team/{user_id}")
async def update_staff(user_id: uuid.UUID, body: StaffUpdateIn, request: Request,
                       p: Principal = Depends(require_broker_owner), s: AsyncSession = Depends(broker_db)):
    tm = (await s.execute(select(m.TenantMember).where(m.TenantMember.user_id == user_id,
                                                       m.TenantMember.tenant_id == p.tenant_id,
                                                       m.TenantMember.role == "staff"))).scalar_one_or_none()
    if tm is None:
        raise api_error(404, "NOT_FOUND", "Team member not found.")
    if body.can_publish is not None:
        tm.can_publish = body.can_publish
    if body.status:
        tm.status = body.status
    await audit(s, "team.update", actor=p.user, tenant_id=p.tenant_id, target_type="user", target_id=user_id,
                data=body.model_dump(exclude_none=True), ip=client_ip(request))
    await s.commit()
    return {"ok": True}


@router.get("/settings")
async def get_settings_(p: Principal = Depends(require_broker), s: AsyncSession = Depends(broker_db)):
    t = await s.get(m.Tenant, p.tenant_id)
    auths = (await s.execute(select(m.PublisherAuthorization).where(m.PublisherAuthorization.tenant_id == t.id)
                             .order_by(m.PublisherAuthorization.created_at.desc()))).scalars().all()
    from app.services.signals import DEFAULT_RISK_DISCLOSURE
    return {
        "name": t.name, "status": t.status, "publishing_mode": t.publishing_mode, "plan": t.plan,
        "max_clients": t.max_clients, "subscription_status": t.subscription_status,
        "subscription_renews_on": t.subscription_renews_on, "contact_email": t.contact_email,
        "contact_phone": t.contact_phone, "default_risk_disclosure": t.default_risk_disclosure or DEFAULT_RISK_DISCLOSURE,
        "authorizations": [{"id": str(a.id), "registration_type": a.registration_type,
                            "registration_number": a.registration_number, "status": a.status,
                            "review_notes": a.review_notes, "valid_until": a.valid_until, "created_at": a.created_at}
                           for a in auths],
    }


class SettingsIn(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    contact_email: EmailStr | None = None
    contact_phone: str | None = Field(default=None, max_length=32)
    default_risk_disclosure: str | None = Field(default=None, min_length=40, max_length=4000)


@router.patch("/settings")
async def update_settings(body: SettingsIn, request: Request, p: Principal = Depends(require_broker_owner),
                          s: AsyncSession = Depends(broker_db)):
    t = await s.get(m.Tenant, p.tenant_id)
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(t, k, v)
    await audit(s, "tenant.settings", actor=p.user, tenant_id=t.id, target_type="tenant", target_id=t.id,
                data=list(body.model_dump(exclude_none=True)), ip=client_ip(request))
    await s.commit()
    return {"ok": True}


class AuthorizationIn(BaseModel):
    registration_type: str = Field(pattern="^(SEBI_RA|SEBI_IA|OTHER)$")
    registration_number: str = Field(min_length=3, max_length=64)
    holder_name: str = Field(min_length=2, max_length=120)
    valid_until: str | None = None


@router.post("/authorizations", status_code=201)
async def submit_authorization(body: AuthorizationIn, request: Request, p: Principal = Depends(require_broker_owner),
                               s: AsyncSession = Depends(broker_db)):
    from datetime import date
    a = m.PublisherAuthorization(tenant_id=p.tenant_id, registration_type=body.registration_type,
                                 registration_number=body.registration_number.strip(), holder_name=body.holder_name,
                                 valid_until=date.fromisoformat(body.valid_until) if body.valid_until else None)
    s.add(a)
    await s.flush()
    await audit(s, "authorization.submit", actor=p.user, tenant_id=p.tenant_id, target_type="authorization",
                target_id=a.id, ip=client_ip(request))
    await s.commit()
    return {"id": str(a.id)}
