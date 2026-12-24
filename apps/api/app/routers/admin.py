"""Super Admin console. Every privileged change is written to audit_logs."""
from __future__ import annotations

from datetime import date, timedelta
import uuid

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app import models as m
from app.config import get_settings
from app.deps import Principal, api_error, client_ip, db_for, require_admin
from app.services import accounts, email as mail, permissions as perm, reference, storage
from app.services.common import audit, enqueue, page_limit
from app.services.permissions import TRADE_CATEGORIES, rights_for
from app.services.realtime import manager

router = APIRouter(prefix="/api/admin", tags=["admin"])
admin_db = db_for(require_admin)


@router.get("/overview")
async def overview(p: Principal = Depends(require_admin), s: AsyncSession = admin_db):
    T, TM = m.Tenant, m.TenantMember
    tenants = dict((await s.execute(select(T.status, func.count()).where(T.kind == "broker").group_by(T.status))).all())
    members = dict((await s.execute(select(TM.role, func.count()).where(TM.status == "active").group_by(TM.role))).all())
    day_ago = m.utcnow() - timedelta(days=1)
    signals_24h = (await s.execute(select(func.count()).select_from(m.Signal).where(m.Signal.published_at >= day_ago))).scalar_one()
    live = (await s.execute(select(func.count()).select_from(m.Signal).where(m.Signal.status.in_(m.LIVE_SIGNAL_STATUSES)))).scalar_one()
    msgs_24h = (await s.execute(select(func.count()).select_from(m.Message).where(m.Message.created_at >= day_ago))).scalar_one()
    to_review = (await s.execute(select(func.count()).select_from(m.VerificationCheck).where(m.VerificationCheck.status == "review"))).scalar_one()
    tickets = dict((await s.execute(select(m.SupportTicket.kind, func.count()).where(m.SupportTicket.status != "resolved")
                                    .group_by(m.SupportTicket.kind))).all())
    ref = reference.current()
    return {
        "tenants": {"active": tenants.get("active", 0), "pending": tenants.get("pending", 0),
                    "suspended": tenants.get("suspended", 0)},
        "users": {"brokers": members.get("owner", 0) + members.get("staff", 0), "clients": members.get("client", 0)},
        "signals": {"published_24h": signals_24h, "live": live}, "messages_24h": msgs_24h,
        "attention": {"documents_to_review": to_review, "open_complaints": tickets.get("complaint", 0), "open_questions": tickets.get("support", 0),
                      "instruments_old": bool(get_settings().instrument_source_list) and not (ref and ref.fresh), **(await _failure_counts(s))},
    }


async def _failure_counts(s: AsyncSession) -> dict:
    dead_events = (await s.execute(select(func.count()).select_from(m.OutboxEvent).where(m.OutboxEvent.status == "dead"))).scalar_one()
    lagging = (await s.execute(select(func.count()).select_from(m.OutboxEvent).where(
        m.OutboxEvent.status == "pending", m.OutboxEvent.created_at < m.utcnow() - timedelta(minutes=2)))).scalar_one()
    dead_push = (await s.execute(select(func.count()).select_from(m.NotificationDelivery).where(
        m.NotificationDelivery.status == "dead", m.NotificationDelivery.created_at >= m.utcnow() - timedelta(days=7)))).scalar_one()
    return {"dead_events": dead_events, "lagging_events": lagging, "failed_push_7d": dead_push}


# --- APs -------------------------------------------------------------------------------


@router.get("/tenants")
async def tenants(status: str | None = None, q: str | None = None, p: Principal = Depends(require_admin),
                  s: AsyncSession = admin_db):
    T, TM = m.Tenant, m.TenantMember
    stmt = select(T).where(T.kind == "broker")
    if status:
        stmt = stmt.where(T.status == status)
    if q:
        stmt = stmt.where(or_(T.name.ilike(f"%{q}%"), T.contact_email.ilike(f"%{q}%")))
    rows = (await s.execute(stmt.order_by(T.created_at.desc()).limit(500))).scalars().all()
    counts = dict((await s.execute(select(TM.tenant_id, func.count()).where(TM.role == "client").group_by(TM.tenant_id))).all())
    checks, now = await perm.current_checks(s, [t.id for t in rows]), m.utcnow()
    return [{"id": str(t.id), "name": t.name, "status": t.status, "publishing_mode": t.publishing_mode, "plan": t.plan,
             "max_clients": t.max_clients, "clients": counts.get(t.id, 0), "contact_email": t.contact_email,
             "verified": perm.rights(t, checks[t.id], now, mode="live").verified, "created_at": t.created_at} for t in rows]


@router.get("/tenants/{tenant_id}")
async def tenant_detail(tenant_id: uuid.UUID, p: Principal = Depends(require_admin), s: AsyncSession = admin_db):
    t = await s.get(m.Tenant, tenant_id)
    if t is None or t.kind != "broker":
        raise api_error(404, "NOT_FOUND", "AP not found.")
    team = (await s.execute(select(m.User, m.TenantMember).join(m.TenantMember, m.TenantMember.user_id == m.User.id)
                            .where(m.TenantMember.tenant_id == t.id, m.TenantMember.role.in_(("owner", "staff"))))).all()
    stats = (await s.execute(select(func.count()).select_from(m.Signal).where(m.Signal.tenant_id == t.id,
                                                                              m.Signal.status != "DRAFT"))).scalar_one()
    clients = (await s.execute(select(m.TenantMember.status, func.count()).where(
        m.TenantMember.tenant_id == t.id, m.TenantMember.role == "client").group_by(m.TenantMember.status))).all()
    subs = (await s.execute(select(m.Subscription).where(m.Subscription.tenant_id == t.id)
                            .order_by(m.Subscription.created_at.desc()).limit(10))).scalars().all()
    return {
        "id": str(t.id), "name": t.name, "status": t.status, "publishing_mode": t.publishing_mode, "plan": t.plan,
        "max_clients": t.max_clients, "subscription_status": t.subscription_status,
        "subscription_renews_on": t.subscription_renews_on, "contact_email": t.contact_email,
        "contact_phone": t.contact_phone, "created_at": t.created_at, "approved_at": t.approved_at,
        "signals_published": stats, "clients": dict(clients),
        "team": [{"id": str(u.id), "full_name": u.full_name, "email": u.email, "role": tm.role, "status": tm.status,
                  "can_publish": tm.can_publish or tm.role == "owner", "mfa_enabled": u.mfa_enabled} for u, tm in team],
        "subscriptions": [{"plan": x.plan, "max_clients": x.max_clients, "status": x.status, "renews_on": x.renews_on,
                           "created_at": x.created_at} for x in subs],
    }


class TenantUpdateIn(BaseModel):
    status: str | None = Field(default=None, pattern="^(active|suspended|rejected)$")
    publishing_mode: str | None = Field(default=None, pattern="^(disabled|pilot|live)$")
    reason: str | None = Field(default=None, max_length=500)


async def _owner_id(s: AsyncSession, tenant_id: uuid.UUID) -> uuid.UUID | None:
    return (await s.execute(select(m.TenantMember.user_id).where(m.TenantMember.tenant_id == tenant_id,
                                                                 m.TenantMember.role == "owner"))).scalar_one_or_none()


@router.patch("/tenants/{tenant_id}")
async def update_tenant(tenant_id: uuid.UUID, body: TenantUpdateIn, request: Request, p: Principal = Depends(require_admin),
                        s: AsyncSession = admin_db):
    t = await s.get(m.Tenant, tenant_id)
    if t is None or t.kind != "broker":
        raise api_error(404, "NOT_FOUND", "AP not found.")
    changes = {}
    if body.status and body.status != t.status:
        if body.status == "active" and t.approved_at is None:
            t.approved_at, t.approved_by = m.utcnow(), p.user_id
        t.status = body.status
        changes["status"] = body.status
    if body.publishing_mode and body.publishing_mode != t.publishing_mode:
        if body.publishing_mode == "live":
            allowed = (await rights_for(s, t, mode="live")).allowed
            if not set(allowed) & set(TRADE_CATEGORIES):
                raise api_error(409, "NOT_VERIFIED", "Approve this AP's verification before turning on live publishing.")
        t.publishing_mode = body.publishing_mode
        changes["publishing_mode"] = body.publishing_mode
    if not changes:
        return {"ok": True}
    owner = await _owner_id(s, t.id)
    if owner:
        msg = {"active": "Your Trade Pulsar workspace is approved", "suspended": "Your workspace was suspended",
               "rejected": "Your application was not approved"}.get(changes.get("status", ""), "Your workspace settings changed")
        if "publishing_mode" in changes and "status" not in changes:
            msg = {"pilot": "Signal publishing is enabled (pilot)", "live": "Live signal publishing is enabled",
                   "disabled": "Signal publishing was turned off"}[changes["publishing_mode"]]
        await enqueue(s, "ACCOUNT_UPDATE", {"user_id": str(owner), "title": msg, "body": body.reason or "",
                                            "link": "/open", "email": True, "dedupe_key": f"tenant:{t.id}:{m.utcnow().timestamp()}"},
                      f"tenant:{t.id}:{m.utcnow().timestamp()}", t.id)
    await audit(s, "admin.tenant_update", actor=p.user, tenant_id=t.id, target_type="tenant", target_id=t.id,
                data={**changes, "reason": body.reason}, ip=client_ip(request))
    await s.commit()
    return {"ok": True}


class PlanIn(BaseModel):
    plan: str = Field(min_length=2, max_length=32)
    max_clients: int = Field(ge=1, le=100000)
    subscription_status: str = Field(pattern="^(trial|active|past_due|cancelled)$")
    renews_on: date | None = None


@router.put("/tenants/{tenant_id}/subscription")
async def set_plan(tenant_id: uuid.UUID, body: PlanIn, request: Request, p: Principal = Depends(require_admin),
                   s: AsyncSession = admin_db):
    t = await s.get(m.Tenant, tenant_id)
    if t is None or t.kind != "broker":
        raise api_error(404, "NOT_FOUND", "AP not found.")
    t.plan, t.max_clients, t.subscription_status, t.subscription_renews_on = body.plan, body.max_clients, body.subscription_status, body.renews_on
    s.add(m.Subscription(tenant_id=t.id, plan=body.plan, max_clients=body.max_clients, status=body.subscription_status,
                         renews_on=body.renews_on, changed_by=p.user_id))
    await audit(s, "admin.subscription", actor=p.user, tenant_id=t.id, target_type="tenant", target_id=t.id,
                data=body.model_dump(mode="json"), ip=client_ip(request))
    await s.commit()
    return {"ok": True}


class MemberPermIn(BaseModel):
    can_publish: bool


@router.patch("/tenants/{tenant_id}/members/{user_id}")
async def set_member_permission(tenant_id: uuid.UUID, user_id: uuid.UUID, body: MemberPermIn, request: Request,
                                p: Principal = Depends(require_admin), s: AsyncSession = admin_db):
    tm = (await s.execute(select(m.TenantMember).where(m.TenantMember.tenant_id == tenant_id, m.TenantMember.user_id == user_id,
                                                       m.TenantMember.role == "staff"))).scalar_one_or_none()
    if tm is None:
        raise api_error(404, "NOT_FOUND", "Team member not found.")
    tm.can_publish = body.can_publish
    await audit(s, "admin.publish_permission", actor=p.user, tenant_id=tenant_id, target_type="user", target_id=user_id,
                data=body.model_dump(), ip=client_ip(request))
    await s.commit()
    return {"ok": True}


# --- users ------------------------------------------------------------------------------------


@router.get("/users")
async def users(q: str | None = None, role: str | None = None, limit: int = 100, offset: int = 0,
                p: Principal = Depends(require_admin), s: AsyncSession = admin_db):
    U, TM, T = m.User, m.TenantMember, m.Tenant
    stmt = select(U, TM.role, TM.status, T.name).outerjoin(TM, TM.user_id == U.id).outerjoin(T, T.id == TM.tenant_id)
    if q:
        stmt = stmt.where(or_(U.email.ilike(f"%{q}%"), U.full_name.ilike(f"%{q}%")))
    if role == "admin":
        stmt = stmt.where(U.platform_role == "admin")
    elif role:
        stmt = stmt.where(TM.role == role)
    total = (await s.execute(select(func.count()).select_from(stmt.subquery()))).scalar_one()
    rows = (await s.execute(stmt.order_by(U.created_at.desc()).limit(page_limit(limit, 100, 500)).offset(max(offset, 0)))).all()
    return {"total": total, "items": [{
        "id": str(u.id), "email": u.email, "full_name": u.full_name, "status": u.status, "mfa_enabled": u.mfa_enabled,
        "role": "admin" if u.platform_role == "admin" else r, "member_status": ms, "tenant": tn,
        "last_login_at": u.last_login_at, "created_at": u.created_at} for u, r, ms, tn in rows]}


class UserStatusIn(BaseModel):
    status: str = Field(pattern="^(active|suspended)$")
    reason: str | None = Field(default=None, max_length=500)


@router.patch("/users/{user_id}")
async def set_user_status(user_id: uuid.UUID, body: UserStatusIn, request: Request, p: Principal = Depends(require_admin),
                          s: AsyncSession = admin_db):
    if user_id == p.user_id:
        raise api_error(422, "SELF", "You cannot change your own account status.")
    u = await s.get(m.User, user_id)
    if u is None:
        raise api_error(404, "NOT_FOUND", "User not found.")
    u.status = body.status
    if body.status == "suspended":
        await accounts.end_sessions(s, u)
    await audit(s, "admin.user_status", actor=p.user, target_type="user", target_id=u.id,
                data={"status": body.status, "reason": body.reason}, ip=client_ip(request))
    await s.commit()
    if body.status == "suspended":
        await manager.disconnect(u.id)
    return {"ok": True}


async def _someone(s: AsyncSession, p: Principal, user_id: uuid.UUID) -> m.User:
    u = await s.get(m.User, user_id)
    if u is None:
        raise api_error(404, "NOT_FOUND", "User not found.")
    if u.id == p.user_id:
        raise api_error(422, "SELF", "Change your own account in its settings.")
    return u


@router.post("/users/{user_id}/password-link")
async def password_link(user_id: uuid.UUID, request: Request, p: Principal = Depends(require_admin), s: AsyncSession = admin_db):
    """For someone who cannot use "Forgot password". The link goes to their own address; only without email set up is it shown here."""
    u = await _someone(s, p, user_id)
    link = await accounts.new_link(s, u.id, "reset")
    await audit(s, "admin.password_link", actor=p.user, target_type="user", target_id=u.id, ip=client_ip(request))
    await s.commit()
    if get_settings().email_enabled:
        if not await mail.send_reset(u, link, 60):
            raise api_error(502, "EMAIL_FAILED", "The email could not be sent. Try again later.")
        return {"emailed": True}
    return {"emailed": False, "link": link}


@router.post("/users/{user_id}/reset-mfa")
async def reset_mfa(user_id: uuid.UUID, request: Request, p: Principal = Depends(require_admin), s: AsyncSession = admin_db):
    """Lost phone and no recovery codes. Check who is asking first: call the number on file."""
    u = await _someone(s, p, user_id)
    u.mfa_enabled, u.mfa_secret_enc, u.mfa_last_step, u.recovery_codes = False, None, None, []
    await accounts.end_sessions(s, u)
    await accounts.alert(s, u, "Two-factor authentication was reset", "Trade Pulsar turned off the second step of your sign-in. You set it up again the next time you sign in.")
    await audit(s, "admin.reset_mfa", actor=p.user, target_type="user", target_id=u.id, ip=client_ip(request))
    await s.commit()
    await manager.disconnect(u.id)
    return {"ok": True}


# --- monitoring & compliance -------------------------------------------------------------------


@router.get("/audit-logs")
async def audit_logs(action: str | None = None, tenant_id: uuid.UUID | None = None, before: str | None = None, limit: int = 100,
                     p: Principal = Depends(require_admin), s: AsyncSession = admin_db):
    stmt = select(m.AuditLog)
    if action:
        stmt = stmt.where(m.AuditLog.action.ilike(f"{action}%"))
    if tenant_id:
        stmt = stmt.where(m.AuditLog.tenant_id == tenant_id)
    if before:
        from datetime import datetime
        stmt = stmt.where(m.AuditLog.created_at < datetime.fromisoformat(before))
    rows = (await s.execute(stmt.order_by(m.AuditLog.created_at.desc()).limit(page_limit(limit, 100, 500)))).scalars().all()
    return [{"id": str(a.id), "action": a.action, "actor_email": a.actor_email, "tenant_id": str(a.tenant_id) if a.tenant_id else None,
             "target_type": a.target_type, "target_id": a.target_id, "data": a.data, "ip": a.ip, "created_at": a.created_at}
            for a in rows]


@router.get("/compliance")
async def compliance(p: Principal = Depends(require_admin), s: AsyncSession = admin_db):
    consents = dict((await s.execute(select(m.Consent.kind, func.count()).group_by(m.Consent.kind))).all())
    complaints = (await s.execute(select(m.SupportTicket, m.Tenant.name).join(m.Tenant, m.Tenant.id == m.SupportTicket.tenant_id)
                                  .where(m.SupportTicket.kind == "complaint").order_by(m.SupportTicket.created_at.desc()).limit(100))).all()
    modes = dict((await s.execute(select(m.Tenant.publishing_mode, func.count()).where(m.Tenant.kind == "broker")
                                  .group_by(m.Tenant.publishing_mode))).all())
    return {
        "publishing_modes": modes,
        "consents": consents,
        "complaints": [{"id": str(c.id), "tenant": n, "subject": c.subject, "status": c.status, "created_at": c.created_at}
                       for c, n in complaints],
        "retention": "Messages, signal versions, signal events and audit logs are never deleted by the application.",
    }


@router.get("/failures")
async def failures(p: Principal = Depends(require_admin), s: AsyncSession = admin_db):
    events = (await s.execute(select(m.OutboxEvent).where(m.OutboxEvent.status.in_(("dead", "pending")),
                                                          or_(m.OutboxEvent.status == "dead", m.OutboxEvent.attempts > 0))
                              .order_by(m.OutboxEvent.created_at.desc()).limit(100))).scalars().all()
    pushes = (await s.execute(select(m.NotificationDelivery, m.User.email).join(m.User, m.User.id == m.NotificationDelivery.user_id)
                              .where(m.NotificationDelivery.status.in_(("failed", "dead")))
                              .order_by(m.NotificationDelivery.created_at.desc()).limit(100))).all()
    return {
        "events": [{"id": str(e.id), "event_type": e.event_type, "status": e.status, "attempts": e.attempts,
                    "last_error": e.last_error, "created_at": e.created_at} for e in events],
        "push": [{"id": str(d.id), "user": email, "status": d.status, "attempts": d.attempts, "last_error": d.last_error,
                  "created_at": d.created_at} for d, email in pushes],
    }


@router.post("/failures/events/{event_id}/retry")
async def retry_event(event_id: uuid.UUID, request: Request, p: Principal = Depends(require_admin), s: AsyncSession = admin_db):
    e = await s.get(m.OutboxEvent, event_id)
    if e is None or e.status != "dead":
        raise api_error(404, "NOT_FOUND", "No failed event with this id.")
    e.status, e.attempts, e.available_at = "pending", 0, m.utcnow()
    await audit(s, "admin.retry_event", actor=p.user, target_type="outbox", target_id=e.id, ip=client_ip(request))
    await s.commit()
    return {"ok": True}


@router.get("/health")
async def system_health(p: Principal = Depends(require_admin), s: AsyncSession = admin_db):
    import time

    t0 = time.perf_counter()
    await s.execute(text("SELECT 1"))
    db_ms = round((time.perf_counter() - t0) * 1000, 1)
    pending = (await s.execute(select(func.count(), func.min(m.OutboxEvent.created_at)).where(m.OutboxEvent.status == "pending"))).one()
    mails = dict((await s.execute(select(m.EmailLog.status, func.count()).where(m.EmailLog.created_at > m.utcnow() - timedelta(days=1))
                                  .group_by(m.EmailLog.status))).all())
    return {"database_ms": db_ms, "database_mb": round(await storage.database_bytes(s) / storage.MB), "database_limit_mb": get_settings().database_size_limit_mb,
            "emails_24h": mails, "outbox_pending": pending[0], "oldest_pending_at": pending[1],
            "websocket_connections": manager.connection_count, "push_configured": get_settings().push_enabled,
            "email_configured": get_settings().email_enabled, "failures": await _failure_counts(s)}
