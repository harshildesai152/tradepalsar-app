"""Signal publishing (sub-brokers and admin) and the client signal feed."""
from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
import uuid

from fastapi import APIRouter, Depends, Header, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app import models as m
from app.deps import Principal, api_error, client_ip, current_principal, db_for, require_client
from app.services import signals as svc
from app.services.chat import get_or_create_signal_conversation
from app.services.common import audit, new_signal_ref, page_limit

router = APIRouter(prefix="/api", tags=["signals"])


async def require_publisher_side(p: Principal = Depends(current_principal)) -> Principal:
    from app.deps import require_broker

    if p.is_admin:
        return p
    return await require_broker(p)


pub_db = db_for(require_publisher_side)
client_db = db_for(require_client)


def _tenant_for(p: Principal) -> uuid.UUID:
    return m.PLATFORM_TENANT_ID if p.is_admin else p.tenant_id


# --- schemas ------------------------------------------------------------------------


class SignalDraftIn(BaseModel):
    instrument: str = Field(min_length=1, max_length=64)
    segment: str
    contract: str | None = Field(default=None, max_length=64)
    expiry: date | None = None
    direction: str
    entry_low: Decimal = Field(gt=0, max_digits=14, decimal_places=2)
    entry_high: Decimal | None = Field(default=None, gt=0, max_digits=14, decimal_places=2)
    stop_loss: Decimal = Field(gt=0, max_digits=14, decimal_places=2)
    targets: list[Decimal] = Field(min_length=1, max_length=5)
    validity: str
    valid_until: datetime | None = None
    analysis: str | None = Field(default=None, max_length=4000)
    risk_disclosure: str | None = Field(default=None, max_length=4000)

    @field_validator("segment")
    @classmethod
    def _seg(cls, v):
        if v not in svc.SEGMENTS:
            raise ValueError(f"segment must be one of {', '.join(svc.SEGMENTS)}")
        return v

    @field_validator("validity")
    @classmethod
    def _val(cls, v):
        if v not in svc.VALIDITIES:
            raise ValueError(f"validity must be one of {', '.join(svc.VALIDITIES)}")
        return v

    @field_validator("direction")
    @classmethod
    def _dir(cls, v):
        if v not in ("BUY", "SELL"):
            raise ValueError("direction must be BUY or SELL")
        return v


class AudienceIn(BaseModel):
    kind: str = Field(pattern="^(ALL_CLIENTS|GROUPS|CLIENTS|TENANTS)$")
    group_ids: list[uuid.UUID] = []
    client_ids: list[uuid.UUID] = []
    tenant_ids: list[uuid.UUID] = []

    def to_svc(self) -> svc.Audience:
        return svc.Audience(self.kind, list(dict.fromkeys(self.group_ids)), list(dict.fromkeys(self.client_ids)),
                            list(dict.fromkeys(self.tenant_ids)))


class PublishIn(BaseModel):
    audience: AudienceIn
    confirm_recipient_count: int = Field(ge=1)


class ModifyIn(BaseModel):
    entry_low: Decimal | None = Field(default=None, gt=0, max_digits=14, decimal_places=2)
    entry_high: Decimal | None = Field(default=None, gt=0, max_digits=14, decimal_places=2)
    stop_loss: Decimal | None = Field(default=None, gt=0, max_digits=14, decimal_places=2)
    targets: list[Decimal] | None = Field(default=None, min_length=1, max_length=5)
    valid_until: datetime | None = None
    analysis: str | None = Field(default=None, max_length=4000)
    reason: str = Field(min_length=3, max_length=500)


class CancelIn(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


class OutcomeIn(BaseModel):
    kind: str = Field(pattern="^(ENTRY|TARGET|BOOK|STOP_LOSS|EXIT)$")
    target_index: int | None = None
    price: Decimal | None = Field(default=None, gt=0, max_digits=14, decimal_places=2)
    note: str | None = Field(default=None, max_length=500)
    close: bool = False


# --- DTOs ---------------------------------------------------------------------------


def _num(v):
    return None if v is None else str(v)


def signal_dto(sig: m.Signal, publisher_name: str | None = None) -> dict:
    return {
        "id": str(sig.id), "ref": sig.ref, "status": sig.status, "version": sig.current_version,
        "is_modified": sig.current_version > 1, "instrument": sig.instrument, "segment": sig.segment,
        "contract": sig.contract, "expiry": sig.expiry, "direction": sig.direction,
        "entry_low": _num(sig.entry_low), "entry_high": _num(sig.entry_high), "stop_loss": _num(sig.stop_loss),
        "targets": [str(t) for t in sig.targets], "validity": sig.validity, "valid_until": sig.valid_until,
        "analysis": sig.analysis, "risk_disclosure": sig.risk_disclosure, "audience_kind": sig.audience_kind,
        "recipient_count": sig.recipient_count, "published_at": sig.published_at, "closed_at": sig.closed_at,
        "created_at": sig.created_at, "updated_at": sig.updated_at, "is_pilot": sig.is_pilot,
        "is_platform": sig.tenant_id == m.PLATFORM_TENANT_ID, "publisher_name": publisher_name,
    }


async def _publisher_names(s: AsyncSession, sigs: list[m.Signal]) -> dict[uuid.UUID, str]:
    tids = {x.tenant_id for x in sigs}
    if not tids:
        return {}
    from app.db import RLSContext, session_for  # tenant names are public labels

    async with session_for(RLSContext.system()) as sys:
        rows = (await sys.execute(select(m.Tenant.id, m.Tenant.name, m.Tenant.kind).where(m.Tenant.id.in_(tids)))).all()
    return {tid: ("Trade Pulsar" if kind == "platform" else name) for tid, name, kind in rows}


# --- publisher: drafts ------------------------------------------------------------------


@router.post("/signals", status_code=201)
async def create_draft(body: SignalDraftIn, request: Request, p: Principal = Depends(require_publisher_side),
                       s: AsyncSession = Depends(pub_db)):
    tid = _tenant_for(p)
    await svc.ensure_can_publish(s, p, tid)
    entry_high = body.entry_high or body.entry_low
    svc.validate_levels(body.direction, body.entry_low, entry_high, body.stop_loss, body.targets)
    if body.segment in ("OPTIONS", "FUTURES") and not body.expiry:
        raise api_error(422, "EXPIRY_REQUIRED", "Add the contract expiry for futures and options.")
    if body.valid_until and body.valid_until <= m.utcnow():
        raise api_error(422, "INVALID_VALIDITY", "Validity must be in the future.")
    tenant = await s.get(m.Tenant, tid)
    sig = m.Signal(
        tenant_id=tid, ref=new_signal_ref(), publisher_id=p.user_id, status="DRAFT", current_version=0,
        instrument=body.instrument.strip().upper(), segment=body.segment, contract=(body.contract or None),
        expiry=body.expiry, direction=body.direction, entry_low=body.entry_low, entry_high=entry_high,
        stop_loss=body.stop_loss, targets=[str(t) for t in body.targets], validity=body.validity,
        valid_until=body.valid_until, analysis=body.analysis,
        risk_disclosure=(body.risk_disclosure or tenant.default_risk_disclosure or svc.DEFAULT_RISK_DISCLOSURE),
    )
    s.add(sig)
    await s.flush()
    await audit(s, "signal.draft", actor=p.user, tenant_id=tid, target_type="signal", target_id=sig.id, ip=client_ip(request))
    await s.commit()
    return signal_dto(sig)


async def _get_own(s: AsyncSession, p: Principal, signal_id: uuid.UUID) -> m.Signal:
    sig = await s.get(m.Signal, signal_id)
    if sig is None or sig.tenant_id != _tenant_for(p):
        raise api_error(404, "NOT_FOUND", "Signal not found.")
    return sig


@router.put("/signals/{signal_id}")
async def update_draft(signal_id: uuid.UUID, body: SignalDraftIn, p: Principal = Depends(require_publisher_side),
                       s: AsyncSession = Depends(pub_db)):
    sig = await _get_own(s, p, signal_id)
    if sig.status != "DRAFT":
        raise api_error(409, "NOT_DRAFT", "Published signals change through Modify, which keeps their history.")
    entry_high = body.entry_high or body.entry_low
    svc.validate_levels(body.direction, body.entry_low, entry_high, body.stop_loss, body.targets)
    for k in ("segment", "contract", "expiry", "direction", "stop_loss", "validity", "valid_until", "analysis"):
        setattr(sig, k, getattr(body, k))
    sig.instrument = body.instrument.strip().upper()
    sig.entry_low, sig.entry_high, sig.targets = body.entry_low, entry_high, [str(t) for t in body.targets]
    if body.risk_disclosure:
        sig.risk_disclosure = body.risk_disclosure
    sig.updated_at = m.utcnow()
    await s.commit()
    return signal_dto(sig)


@router.delete("/signals/{signal_id}")
async def delete_draft(signal_id: uuid.UUID, p: Principal = Depends(require_publisher_side), s: AsyncSession = Depends(pub_db)):
    sig = await _get_own(s, p, signal_id)
    if sig.status != "DRAFT":
        raise api_error(409, "NOT_DRAFT", "Published signals cannot be deleted. Cancel or close them instead.")
    await s.delete(sig)
    await s.commit()
    return {"ok": True}


@router.post("/signals/audience-preview")
async def audience_preview(body: AudienceIn, p: Principal = Depends(require_publisher_side), s: AsyncSession = Depends(pub_db)):
    tid = _tenant_for(p)
    recips = await svc.resolve_recipients(s, tid, body.to_svc(), platform=p.is_admin)
    sample_ids = [u for u, _ in recips[:8]]
    names = []
    if sample_ids:
        names = list((await s.execute(select(m.User.full_name).where(m.User.id.in_(sample_ids)))).scalars())
    breakdown = []
    if body.kind == "GROUPS" and body.group_ids:
        rows = (await s.execute(select(m.ClientGroup.name, func.count(m.GroupMember.id))
                                .join(m.GroupMember, m.GroupMember.group_id == m.ClientGroup.id, isouter=True)
                                .where(m.ClientGroup.id.in_(body.group_ids), m.ClientGroup.tenant_id == tid)
                                .group_by(m.ClientGroup.name))).all()
        breakdown = [{"label": n, "count": c} for n, c in rows]
    if body.kind == "TENANTS" and p.is_admin:
        rows = (await s.execute(select(m.Tenant.name).where(m.Tenant.id.in_(body.tenant_ids)))).scalars()
        breakdown = [{"label": n, "count": None} for n in rows]
    return {"recipient_count": len(recips), "sample_names": names, "breakdown": breakdown}


@router.post("/signals/{signal_id}/publish")
async def publish(signal_id: uuid.UUID, body: PublishIn, request: Request,
                  idempotency_key: str | None = Header(default=None, max_length=100),
                  p: Principal = Depends(require_publisher_side), s: AsyncSession = Depends(pub_db)):
    if idempotency_key:
        prior = await s.get(m.IdempotencyKey, (idempotency_key, p.user_id))
        if prior is not None:
            return prior.response
    sig = await svc.publish(s, p, signal_id, body.audience.to_svc(), body.confirm_recipient_count, client_ip(request))
    result = {"id": str(sig.id), "ref": sig.ref, "status": sig.status, "recipient_count": sig.recipient_count}
    if idempotency_key:
        await s.execute(pg_insert(m.IdempotencyKey).values(key=idempotency_key, user_id=p.user_id, scope="signal.publish",
                                                           response=result, created_at=m.utcnow()).on_conflict_do_nothing())
    await s.commit()
    return result


@router.post("/signals/{signal_id}/modify")
async def modify(signal_id: uuid.UUID, body: ModifyIn, request: Request, p: Principal = Depends(require_publisher_side),
                 s: AsyncSession = Depends(pub_db)):
    changes = body.model_dump(exclude={"reason"}, exclude_unset=True)
    sig = await svc.modify(s, p, signal_id, changes, body.reason, client_ip(request))
    await s.commit()
    return signal_dto(sig)


@router.post("/signals/{signal_id}/cancel")
async def cancel(signal_id: uuid.UUID, body: CancelIn, request: Request, p: Principal = Depends(require_publisher_side),
                 s: AsyncSession = Depends(pub_db)):
    sig = await svc.cancel(s, p, signal_id, body.reason, client_ip(request))
    await s.commit()
    return signal_dto(sig)


@router.post("/signals/{signal_id}/outcome")
async def outcome(signal_id: uuid.UUID, body: OutcomeIn, request: Request, p: Principal = Depends(require_publisher_side),
                  s: AsyncSession = Depends(pub_db)):
    sig = await svc.record_outcome(s, p, signal_id, body.kind, body.target_index, body.price, body.note, body.close,
                                   client_ip(request))
    await s.commit()
    return signal_dto(sig)


@router.get("/signals")
async def list_published(status: str = "all", q: str | None = None, before: datetime | None = None, limit: int = 30,
                         p: Principal = Depends(require_publisher_side), s: AsyncSession = Depends(pub_db)):
    tid = _tenant_for(p)
    stmt = select(m.Signal).where(m.Signal.tenant_id == tid)
    if status == "live":
        stmt = stmt.where(m.Signal.status.in_(m.LIVE_SIGNAL_STATUSES))
    elif status == "closed":
        stmt = stmt.where(m.Signal.status.in_(m.TERMINAL_SIGNAL_STATUSES))
    elif status == "draft":
        stmt = stmt.where(m.Signal.status == "DRAFT")
    if q:
        stmt = stmt.where(m.Signal.instrument.ilike(f"%{q.strip()}%") | m.Signal.ref.ilike(f"%{q.strip()}%"))
    if before:
        stmt = stmt.where(m.Signal.created_at < before)
    lim = page_limit(limit)
    sigs = (await s.execute(stmt.order_by(m.Signal.created_at.desc()).limit(lim + 1))).scalars().all()
    more = len(sigs) > lim
    sigs = sigs[:lim]
    ids = [x.id for x in sigs]
    funnels = {}
    if ids:
        SR = m.SignalRecipient
        for sid, *vals in (await s.execute(
            select(SR.signal_id, func.count(SR.id), func.count(SR.delivered_at), func.count(SR.opened_at), func.count(SR.acknowledged_at))
            .where(SR.signal_id.in_(ids)).group_by(SR.signal_id))).all():
            funnels[sid] = dict(zip(("recipients", "delivered", "opened", "acknowledged"), vals))
    return {"items": [{**signal_dto(x), "funnel": funnels.get(x.id)} for x in sigs],
            "next_before": sigs[-1].created_at if more else None}


@router.get("/signals/{signal_id}")
async def publisher_detail(signal_id: uuid.UUID, p: Principal = Depends(require_publisher_side), s: AsyncSession = Depends(pub_db)):
    sig = await _get_own(s, p, signal_id)
    return await _detail(s, sig, include_report=True)


async def _detail(s: AsyncSession, sig: m.Signal, include_report: bool) -> dict:
    versions = (await s.execute(select(m.SignalVersion).where(m.SignalVersion.signal_id == sig.id)
                                .order_by(m.SignalVersion.version))).scalars().all()
    outcomes = (await s.execute(select(m.SignalOutcome).where(m.SignalOutcome.signal_id == sig.id)
                                .order_by(m.SignalOutcome.created_at))).scalars().all()
    names = await _publisher_names(s, [sig])
    out = {
        **signal_dto(sig, names.get(sig.tenant_id)),
        "original": versions[0].snapshot if versions else None,
        "versions": [{"version": v.version, "entry_low": _num(v.entry_low), "entry_high": _num(v.entry_high),
                      "stop_loss": _num(v.stop_loss), "targets": [str(t) for t in v.targets],
                      "valid_until": v.valid_until, "analysis": v.analysis, "reason": v.change_reason,
                      "created_at": v.created_at} for v in versions],
        "outcomes": [{"kind": o.kind, "target_index": o.target_index, "price": _num(o.price), "note": o.note,
                      "created_at": o.created_at} for o in outcomes],
    }
    if include_report:
        SR = m.SignalRecipient
        f = (await s.execute(select(func.count(SR.id), func.count(SR.dispatched_at), func.count(SR.delivered_at),
                                    func.count(SR.opened_at), func.count(SR.acknowledged_at)).where(SR.signal_id == sig.id))).one()
        out["funnel"] = dict(zip(("recipients", "dispatched", "delivered", "opened", "acknowledged"), f))
        events = (await s.execute(select(m.SignalEvent).where(m.SignalEvent.signal_id == sig.id)
                                  .order_by(m.SignalEvent.created_at))).scalars().all()
        out["events"] = [{"type": e.event_type, "version": e.version, "data": e.data, "created_at": e.created_at} for e in events]
        audiences = (await s.execute(select(m.SignalAudience).where(m.SignalAudience.signal_id == sig.id))).scalars().all()
        out["audience"] = [{"kind": a.kind, "group_id": str(a.group_id) if a.group_id else None,
                            "user_id": str(a.user_id) if a.user_id else None,
                            "tenant_id": str(a.target_tenant_id) if a.target_tenant_id else None} for a in audiences]
    return out


@router.get("/signals/{signal_id}/recipients")
async def recipients_report(signal_id: uuid.UUID, filter: str = "all", limit: int = 100, offset: int = 0,
                            p: Principal = Depends(require_publisher_side), s: AsyncSession = Depends(pub_db)):
    sig = await _get_own(s, p, signal_id)
    SR = m.SignalRecipient
    stmt = select(SR, m.User.full_name, m.User.email).join(m.User, m.User.id == SR.user_id).where(SR.signal_id == sig.id)
    if filter == "unacknowledged":
        stmt = stmt.where(SR.acknowledged_at.is_(None))
    elif filter == "unopened":
        stmt = stmt.where(SR.opened_at.is_(None))
    rows = (await s.execute(stmt.order_by(m.User.full_name).limit(page_limit(limit, 100, 500)).offset(max(offset, 0)))).all()
    return [{"user_id": str(r.user_id), "full_name": n, "email": e,
             "dispatched_at": r.dispatched_at, "delivered_at": r.delivered_at, "opened_at": r.opened_at,
             "acknowledged_at": r.acknowledged_at, "acknowledged_version": r.acknowledged_version} for r, n, e in rows]


# --- client feed --------------------------------------------------------------------------------


@router.get("/feed/signals")
async def feed(scope: str = "live", before: datetime | None = None, limit: int = 20,
               p: Principal = Depends(require_client), s: AsyncSession = Depends(client_db)):
    SR = m.SignalRecipient
    stmt = select(m.Signal, SR).join(SR, SR.signal_id == m.Signal.id).where(SR.user_id == p.user_id)
    if scope == "live":
        stmt = stmt.where(m.Signal.status.in_(m.LIVE_SIGNAL_STATUSES))
    elif scope == "history":
        stmt = stmt.where(m.Signal.status.in_(m.TERMINAL_SIGNAL_STATUSES))
    if before:
        stmt = stmt.where(SR.published_at < before)
    lim = page_limit(limit, 20, 50)
    rows = (await s.execute(stmt.order_by(SR.published_at.desc()).limit(lim + 1))).all()
    more = len(rows) > lim
    rows = rows[:lim]
    # Fetching the feed proves delivery for anything not yet marked delivered.
    undelivered = [r.id for _, r in rows if r.delivered_at is None]
    if undelivered:
        await s.execute(update(SR).where(SR.id.in_(undelivered)).values(delivered_at=m.utcnow()))
        await s.commit()
    names = await _publisher_names(s, [x for x, _ in rows])
    return {
        "items": [{**signal_dto(sig, names.get(sig.tenant_id)), "my": {
            "opened": r.opened_at is not None, "acknowledged_version": r.acknowledged_version,
            "needs_ack": r.acknowledged_version != sig.current_version and sig.status in m.LIVE_SIGNAL_STATUSES,
            "unseen_update": (r.last_seen_version or 0) < sig.current_version}} for sig, r in rows],
        "next_before": rows[-1][1].published_at if more else None,
    }


async def _client_recipient(s: AsyncSession, p: Principal, signal_id: uuid.UUID) -> tuple[m.Signal, m.SignalRecipient]:
    row = (await s.execute(select(m.Signal, m.SignalRecipient).join(m.SignalRecipient, m.SignalRecipient.signal_id == m.Signal.id)
                           .where(m.Signal.id == signal_id, m.SignalRecipient.user_id == p.user_id))).first()
    if row is None:
        raise api_error(404, "NOT_FOUND", "Signal not found.")
    return row


@router.get("/feed/signals/{signal_id}")
async def feed_detail(signal_id: uuid.UUID, p: Principal = Depends(require_client), s: AsyncSession = Depends(client_db)):
    sig, r = await _client_recipient(s, p, signal_id)
    now = m.utcnow()
    r.delivered_at = r.delivered_at or now
    r.opened_at = r.opened_at or now
    r.last_seen_version = sig.current_version
    await s.commit()
    detail = await _detail(s, sig, include_report=False)
    conv_id = (await s.execute(select(m.Conversation.id).where(m.Conversation.signal_id == sig.id))).scalar_one_or_none()
    detail["my"] = {"acknowledged_at": r.acknowledged_at, "acknowledged_version": r.acknowledged_version,
                    "needs_ack": r.acknowledged_version != sig.current_version and sig.status in m.LIVE_SIGNAL_STATUSES}
    detail["discussion_id"] = str(conv_id) if conv_id else None
    return detail


class DeliveredIn(BaseModel):
    signal_ids: list[uuid.UUID] = Field(max_length=100)


@router.post("/feed/delivered")
async def mark_delivered(body: DeliveredIn, p: Principal = Depends(require_client), s: AsyncSession = Depends(client_db)):
    SR = m.SignalRecipient
    await s.execute(update(SR).where(SR.user_id == p.user_id, SR.signal_id.in_(body.signal_ids), SR.delivered_at.is_(None))
                    .values(delivered_at=m.utcnow()))
    await s.commit()
    return {"ok": True}


class AckIn(BaseModel):
    version: int = Field(ge=1)


@router.post("/feed/signals/{signal_id}/acknowledge")
async def acknowledge(signal_id: uuid.UUID, body: AckIn, request: Request, p: Principal = Depends(require_client),
                      s: AsyncSession = Depends(client_db)):
    sig, r = await _client_recipient(s, p, signal_id)
    if body.version != sig.current_version:
        raise api_error(409, "STALE_VERSION", "This signal changed. Review the latest version before acknowledging.")
    now = m.utcnow()
    r.delivered_at = r.delivered_at or now
    r.opened_at = r.opened_at or now
    r.acknowledged_at, r.acknowledged_version, r.last_seen_version = now, sig.current_version, sig.current_version
    s.add(m.SignalEvent(tenant_id=sig.tenant_id, signal_id=sig.id, event_type="ACKNOWLEDGED", version=sig.current_version,
                        actor_id=p.user_id))
    await s.commit()
    return {"ok": True, "acknowledged_at": now, "version": sig.current_version}


@router.post("/feed/signals/{signal_id}/discussion")
async def open_discussion(signal_id: uuid.UUID, p: Principal = Depends(require_client)):
    # Creating the shared thread touches broker-side membership, so it runs as system
    # after we have verified this client is a recipient.
    from app.db import RLSContext, session_for

    async with session_for(p.rls()) as s:
        sig, _ = await _client_recipient(s, p, signal_id)
    async with session_for(RLSContext.system()) as sys:
        sig = await sys.get(m.Signal, sig.id)
        conv = await get_or_create_signal_conversation(sys, sig)
        await sys.commit()
        return {"conversation_id": str(conv.id)}
