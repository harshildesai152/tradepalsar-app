"""Notification centre, preferences, Web Push devices, announcements and support."""
from __future__ import annotations

from datetime import datetime
from urllib.parse import urlsplit
import uuid

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app import models as m
from app.config import get_settings
from app.db import elevated
from app.deps import (
    Principal, api_error, client_ip, current_principal, db_for, require_admin, require_broker, require_client, require_member,
)
from app.services.common import audit, enqueue, page_limit
from app.services.notify import mark_all_read

router = APIRouter(prefix="/api", tags=["notifications"])
any_db = db_for(current_principal)
broker_db = db_for(require_broker)
client_db = db_for(require_client)
member_db = db_for(require_member)
admin_db = db_for(require_admin)

CATEGORY_GROUPS = {
    "signals": ("signal",), "updates": ("signal_update",), "cancellations": ("signal_cancel",),
    "announcements": ("announcement",), "messages": ("message",), "account": ("account",),
}


@router.get("/notifications")
async def list_notifications(category: str | None = None, before: datetime | None = None, limit: int = 30,
                             p: Principal = Depends(current_principal), s: AsyncSession = any_db):
    q = select(m.Notification).where(m.Notification.user_id == p.user_id)
    if category in CATEGORY_GROUPS:
        q = q.where(m.Notification.category.in_(CATEGORY_GROUPS[category]))
    if before:
        q = q.where(m.Notification.created_at < before)
    lim = page_limit(limit)
    rows = (await s.execute(q.order_by(m.Notification.created_at.desc()).limit(lim + 1))).scalars().all()
    unread = (await s.execute(select(m.Notification.category, func.count()).where(
        m.Notification.user_id == p.user_id, m.Notification.read_at.is_(None)).group_by(m.Notification.category))).all()
    return {
        "items": [{"id": str(n.id), "category": n.category, "event_type": n.event_type, "title": n.title, "body": n.body,
                   "link": n.link, "read": n.read_at is not None, "created_at": n.created_at} for n in rows[:lim]],
        "next_before": rows[lim - 1].created_at if len(rows) > lim else None,
        "unread": {"total": sum(c for _, c in unread), **{k: c for k, c in unread}},
    }


@router.post("/notifications/{notif_id}/read")
async def read_one(notif_id: uuid.UUID, p: Principal = Depends(current_principal), s: AsyncSession = any_db):
    await s.execute(update(m.Notification).where(m.Notification.id == notif_id, m.Notification.user_id == p.user_id,
                                                 m.Notification.read_at.is_(None)).values(read_at=m.utcnow()))
    await s.commit()
    return {"ok": True}


@router.post("/notifications/read-all")
async def read_all(p: Principal = Depends(current_principal), s: AsyncSession = any_db):
    await mark_all_read(s, p.user_id)
    await s.commit()
    return {"ok": True}


class PrefsIn(BaseModel):
    email_updates: bool = True
    push_signals: bool
    push_signal_updates: bool
    push_messages: bool
    push_announcements: bool
    show_details_in_push: bool


@router.get("/notification-preferences")
async def get_prefs(p: Principal = Depends(current_principal), s: AsyncSession = any_db):
    pref = await s.get(m.NotificationPreference, p.user_id) or m.NotificationPreference(
        user_id=p.user_id, push_signals=True, push_signal_updates=True, push_messages=True, push_announcements=True,
        show_details_in_push=False, email_updates=True)
    devices = (await s.execute(select(func.count()).select_from(m.PushDevice).where(
        m.PushDevice.user_id == p.user_id, m.PushDevice.disabled_at.is_(None)))).scalar_one()
    return {k: getattr(pref, k) for k in PrefsIn.model_fields} | {
        "email_available": get_settings().email_enabled, "push_available": get_settings().push_enabled, "vapid_public_key": get_settings().vapid_public_key or None,
        "registered_devices": devices}


@router.put("/notification-preferences")
async def put_prefs(body: PrefsIn, p: Principal = Depends(current_principal), s: AsyncSession = any_db):
    await s.execute(pg_insert(m.NotificationPreference).values(user_id=p.user_id, updated_at=m.utcnow(), **body.model_dump())
                    .on_conflict_do_update(index_elements=["user_id"], set_={**body.model_dump(), "updated_at": m.utcnow()}))
    await s.commit()
    return {"ok": True}


class DeviceIn(BaseModel):
    endpoint: str = Field(min_length=10, max_length=2000)
    p256dh: str = Field(min_length=10, max_length=255)
    auth: str = Field(min_length=8, max_length=255)


# The server sends to this address by itself, so it must be one of the browsers' own services and nothing else:
# otherwise anyone could make the server call addresses inside its network.
PUSH_SERVICES = ("fcm.googleapis.com", ".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com")


def push_service(endpoint: str) -> bool:
    try:
        url = urlsplit(endpoint)
        host, port = (url.hostname or "").lower(), url.port
    except ValueError:
        return False
    return url.scheme == "https" and port in (None, 443) and "@" not in url.netloc and any(
        host == x or (x[0] == "." and host.endswith(x)) for x in PUSH_SERVICES)


@router.post("/push/devices", status_code=201)
async def register_device(body: DeviceIn, request: Request, p: Principal = Depends(current_principal),
                          s: AsyncSession = any_db):
    if not push_service(body.endpoint):
        raise api_error(422, "INVALID_ENDPOINT", "This browser's push service is not supported.")
    # The endpoint is unique per browser; re-registering moves it to the current user.
    async with elevated(s):
        await s.execute(pg_insert(m.PushDevice).values(
            id=uuid.uuid4(), user_id=p.user_id, endpoint=body.endpoint, p256dh=body.p256dh, auth=body.auth,
            user_agent=(request.headers.get("user-agent") or "")[:255], created_at=m.utcnow(),
        ).on_conflict_do_update(index_elements=["endpoint"], set_={
            "user_id": p.user_id, "p256dh": body.p256dh, "auth": body.auth, "disabled_at": None, "created_at": m.utcnow()}))
        old = select(m.PushDevice.id).where(m.PushDevice.user_id == p.user_id, m.PushDevice.disabled_at.is_(None)).order_by(
            m.PushDevice.created_at.desc()).offset(10)  # ten devices for one person are plenty
        await s.execute(update(m.PushDevice).where(m.PushDevice.id.in_(old)).values(disabled_at=m.utcnow()))
        await s.commit()
    return {"ok": True}


class DeviceDel(BaseModel):
    endpoint: str


@router.post("/push/devices/remove")
async def remove_device(body: DeviceDel, p: Principal = Depends(current_principal), s: AsyncSession = any_db):
    await s.execute(update(m.PushDevice).where(m.PushDevice.endpoint == body.endpoint, m.PushDevice.user_id == p.user_id)
                    .values(disabled_at=m.utcnow()))
    await s.commit()
    return {"ok": True}


# --- announcements from Trade Pulsar -----------------------------------------------------
# An AP announces inside their own channels (a chat message of the kind "announcement").


class AnnouncementIn(BaseModel):
    title: str = Field(min_length=3, max_length=160)
    body: str = Field(min_length=3, max_length=1500)  # the notification carries the whole text
    audience_kind: str = Field(pattern="^(ALL_CLIENTS|ALL_BROKERS|ALL_USERS|TENANTS|TEAMS)$")
    tenant_ids: list[uuid.UUID] = Field(default=[], max_length=500)
    confirm_recipient_count: int = Field(default=0, ge=0)


async def announcement_recipients(s: AsyncSession, body: AnnouncementIn) -> list[tuple[uuid.UUID, uuid.UUID]]:
    TM, T = m.TenantMember, m.Tenant
    team, chosen = TM.role.in_(("owner", "staff")), TM.tenant_id.in_(body.tenant_ids)
    q = select(TM.user_id, TM.tenant_id).join(T, T.id == TM.tenant_id).where(TM.status == "active")
    if body.audience_kind == "TEAMS":  # a message to an AP, who may still be waiting for approval
        q = q.where(chosen, team)
    else:
        extra = {"ALL_USERS": (), "ALL_BROKERS": (team,), "ALL_CLIENTS": (TM.role == "client",), "TENANTS": (chosen,)}
        q = q.where(T.status == "active", *extra[body.audience_kind])
    return list(dict((await s.execute(q)).all()).items())


@router.post("/announcements/preview")
async def preview_announcement(body: AnnouncementIn, p: Principal = Depends(require_admin), s: AsyncSession = admin_db):
    return {"recipient_count": len(await announcement_recipients(s, body))}


@router.post("/announcements", status_code=201)
async def create_announcement(body: AnnouncementIn, request: Request, p: Principal = Depends(require_admin), s: AsyncSession = admin_db):
    recips = await announcement_recipients(s, body)
    if not recips:
        raise api_error(422, "NO_RECIPIENTS", "Nobody matches this audience yet.")
    if len(recips) != body.confirm_recipient_count:
        raise api_error(409, "AUDIENCE_CHANGED", f"The audience now has {len(recips)} people. Review and confirm again.")
    tid = m.PLATFORM_TENANT_ID
    ann = m.Announcement(tenant_id=tid, author_id=p.user_id, title=body.title.strip(), body=body.body.strip(), priority="normal",
                         audience_kind=body.audience_kind, recipient_count=len(recips), audience={"tenant_ids": [str(t) for t in body.tenant_ids]})
    s.add(ann)
    await s.flush()
    for i in range(0, len(recips), 1000):
        await s.execute(pg_insert(m.AnnouncementRecipient).values([
            {"id": uuid.uuid4(), "tenant_id": rt, "announcement_id": ann.id, "user_id": u, "created_at": m.utcnow()}
            for u, rt in recips[i:i + 1000]]).on_conflict_do_nothing())
    await enqueue(s, "ANNOUNCEMENT_PUBLISHED", {"announcement_id": str(ann.id)}, f"announcement:{ann.id}", tid)
    await audit(s, "announcement.publish", actor=p.user, tenant_id=tid, target_type="announcement", target_id=ann.id,
                data={"recipients": len(recips), "audience": body.audience_kind}, ip=client_ip(request))
    await s.commit()
    return {"id": str(ann.id), "recipient_count": len(recips)}


@router.get("/announcements")
async def list_announcements(limit: int = 30, p: Principal = Depends(require_admin), s: AsyncSession = admin_db):
    A = m.Announcement
    rows = (await s.execute(select(A).where(A.tenant_id == m.PLATFORM_TENANT_ID).order_by(A.created_at.desc()).limit(page_limit(limit)))).scalars().all()
    ids = {uuid.UUID(t) for a in rows for t in (a.audience or {}).get("tenant_ids", [])}
    names = dict((await s.execute(select(m.Tenant.id, m.Tenant.name).where(m.Tenant.id.in_(ids)))).all()) if ids else {}
    return [{"id": str(a.id), "title": a.title, "body": a.body, "created_at": a.created_at, "audience_kind": a.audience_kind, "recipient_count": a.recipient_count,
             "tenants": [names.get(uuid.UUID(t), "") for t in (a.audience or {}).get("tenant_ids", [])]} for a in rows]


# --- support & complaints --------------------------------------------------------------


class TicketIn(BaseModel):
    kind: str = Field(default="support", pattern="^(support|complaint)$")
    subject: str = Field(min_length=3, max_length=160)
    body: str = Field(min_length=5, max_length=4000)


@router.post("/support/tickets", status_code=201)
async def create_ticket(body: TicketIn, request: Request, p: Principal = Depends(require_member), s: AsyncSession = member_db):
    if p.is_admin:
        raise api_error(422, "NOT_FOR_ADMIN", "Admins manage tickets from the admin console.")
    t = m.SupportTicket(tenant_id=p.tenant_id, user_id=p.user_id, kind=body.kind, subject=body.subject.strip(), body=body.body.strip())
    s.add(t)
    await s.flush()
    await audit(s, f"support.{body.kind}", actor=p.user, tenant_id=p.tenant_id, target_type="ticket", target_id=t.id,
                data={"name": t.subject}, ip=client_ip(request))
    async with elevated(s):  # a client's question goes to the AP, an AP's question to the platform
        if p.is_client:
            who = select(m.TenantMember.user_id).where(m.TenantMember.tenant_id == p.tenant_id, m.TenantMember.role == "owner")
        else:
            who = select(m.User.id).where(m.User.platform_role == "admin", m.User.status == "active")
        to = (await s.execute(who)).scalars().all()
    for uid in to:
        key = f"ticket:{t.id}:new:{uid}"
        await enqueue(s, "ACCOUNT_UPDATE", {
            "user_id": str(uid), "title": f"{'Complaint' if body.kind == 'complaint' else 'Question'} from {p.user.full_name}", "body": t.subject,
            "link": "/open?page=complaints" if p.is_client else "/admin/support", "email": True, "event_type": "COMPLAINT", "dedupe_key": key}, key, p.tenant_id)
    await s.commit()
    return {"id": str(t.id)}


@router.get("/support/tickets")
async def list_tickets(status: str | None = None, p: Principal = Depends(require_member), s: AsyncSession = member_db):
    T = m.SupportTicket
    q = select(T, m.User.full_name).join(m.User, m.User.id == T.user_id)
    if p.is_client:
        q = q.where(T.user_id == p.user_id)
    elif p.is_broker:
        q = q.where(T.tenant_id == p.tenant_id)
    if status:
        q = q.where(T.status == status)
    rows = (await s.execute(q.order_by(T.created_at.desc()).limit(200))).all()
    names = dict((await s.execute(select(m.Tenant.id, m.Tenant.name).where(m.Tenant.id.in_({t.tenant_id for t, _ in rows})))).all()) if p.is_admin and rows else {}
    return [{"id": str(t.id), "kind": t.kind, "subject": t.subject, "body": t.body, "status": t.status,
             "resolution": t.resolution, "created_at": t.created_at, "resolved_at": t.resolved_at, "mine": t.user_id == p.user_id,
             "from": n if not p.is_client else None,
             **({"tenant_id": str(t.tenant_id), "tenant": names.get(t.tenant_id)} if p.is_admin else {})} for t, n in rows]


class TicketReplyIn(BaseModel):
    body: str = Field(min_length=1, max_length=4000)
    resolve: bool = False


@router.post("/support/tickets/{ticket_id}/replies", status_code=201)
async def reply_ticket(ticket_id: uuid.UUID, body: TicketReplyIn, request: Request, p: Principal = Depends(require_broker),
                       s: AsyncSession = broker_db):
    t = await s.get(m.SupportTicket, ticket_id, with_for_update=True)
    if t is None or t.tenant_id != p.tenant_id:
        raise api_error(404, "NOT_FOUND", "Ticket not found.")
    if t.status == "resolved":
        raise api_error(409, "RESOLVED", "This complaint is already resolved.")
    if not body.body.strip():
        raise api_error(422, "EMPTY", "Write a reply.")
    r = m.TicketReply(tenant_id=t.tenant_id, ticket_id=t.id, author_id=p.user_id, body=body.body.strip())
    s.add(r)
    t.status = "resolved" if body.resolve else "in_progress"
    if body.resolve:
        t.resolved_at, t.resolved_by = m.utcnow(), p.user_id
    await s.flush()
    key = f"ticket:{t.id}:reply:{r.id}"
    await enqueue(s, "ACCOUNT_UPDATE", {"user_id": str(t.user_id), "title": f"Reply to your complaint: {t.subject[:80]}",
                                        "body": r.body[:200], "link": "/open?page=account", "email": True, "dedupe_key": key}, key, t.tenant_id)
    await audit(s, "support.reply", actor=p.user, tenant_id=t.tenant_id, target_type="ticket", target_id=t.id,
                data={"name": t.subject, "resolved": body.resolve}, ip=client_ip(request))
    await s.commit()
    return {"id": str(r.id)}


class TicketUpdateIn(BaseModel):
    status: str = Field(pattern="^(open|in_progress|resolved)$")
    resolution: str | None = Field(default=None, max_length=4000)


@router.patch("/support/tickets/{ticket_id}")
async def update_ticket(ticket_id: uuid.UUID, body: TicketUpdateIn, request: Request, p: Principal = Depends(require_member),
                        s: AsyncSession = member_db):
    if p.is_client:
        raise api_error(403, "FORBIDDEN", "Only your AP or Trade Pulsar can update this.")
    t = await s.get(m.SupportTicket, ticket_id)
    if t is None or (p.is_broker and t.tenant_id != p.tenant_id):
        raise api_error(404, "NOT_FOUND", "Ticket not found.")
    t.status = body.status
    if body.resolution is not None:
        t.resolution = body.resolution
    if body.status == "resolved":
        t.resolved_at, t.resolved_by = m.utcnow(), p.user_id
        await enqueue(s, "ACCOUNT_UPDATE", {"user_id": str(t.user_id), "title": f"Your request was resolved: {t.subject[:80]}",
                                            "body": (body.resolution or "")[:200], "link": "/open?page=account", "email": True,
                                            "dedupe_key": f"ticket:{t.id}:resolved"}, f"ticket:{t.id}:resolved", t.tenant_id)
    await audit(s, "support.update", actor=p.user, tenant_id=t.tenant_id, target_type="ticket", target_id=t.id,
                data={"status": body.status}, ip=client_ip(request))
    await s.commit()
    return {"ok": True}
