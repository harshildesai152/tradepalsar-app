"""Signal engine: validation, audience resolution, publication, versioning, lifecycle.

One canonical `signals` row, immutable `signal_versions` per published
version, and one `signal_recipients` row per client. Publication happens in a
single transaction together with its outbox event, so either everything is
recorded and will be distributed, or nothing is.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
import uuid

from sqlalchemy import and_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app import models as m
from app.deps import Principal, api_error
from app.services.common import audit, enqueue

SEGMENTS = ("EQUITY", "FUTURES", "OPTIONS", "INDEX", "COMMODITY", "CURRENCY")
VALIDITIES = ("INTRADAY", "BTST", "SWING", "POSITIONAL")
DEFAULT_RISK_DISCLOSURE = (
    "Trading in securities and derivatives involves risk, including loss of capital. "
    "This is not a guarantee of returns. Past performance does not indicate future results. "
    "Consider your financial situation and risk appetite before acting on any recommendation."
)


@dataclass
class Audience:
    kind: str  # ALL_CLIENTS | GROUPS | CLIENTS | TENANTS
    group_ids: list[uuid.UUID] = field(default_factory=list)
    client_ids: list[uuid.UUID] = field(default_factory=list)
    tenant_ids: list[uuid.UUID] = field(default_factory=list)


def validate_levels(direction: str, entry_low: Decimal, entry_high: Decimal, stop_loss: Decimal, targets: list) -> None:
    if entry_low <= 0 or entry_high <= 0 or stop_loss <= 0:
        raise api_error(422, "INVALID_PRICE", "Prices must be greater than zero.")
    if entry_low > entry_high:
        raise api_error(422, "INVALID_ENTRY", "Entry low cannot be above entry high.")
    if not targets or len(targets) > 5:
        raise api_error(422, "INVALID_TARGETS", "Add between one and five targets.")
    tgts = [Decimal(str(t)) for t in targets]
    if any(t <= 0 for t in tgts):
        raise api_error(422, "INVALID_TARGETS", "Targets must be greater than zero.")
    if direction == "BUY":
        if stop_loss >= entry_low:
            raise api_error(422, "INVALID_STOP_LOSS", "For a BUY signal the stop loss must be below the entry.")
        if any(t <= entry_high for t in tgts):
            raise api_error(422, "INVALID_TARGETS", "For a BUY signal every target must be above the entry.")
        if tgts != sorted(tgts):
            raise api_error(422, "INVALID_TARGETS", "List BUY targets from nearest to furthest (ascending).")
    elif direction == "SELL":
        if stop_loss <= entry_high:
            raise api_error(422, "INVALID_STOP_LOSS", "For a SELL signal the stop loss must be above the entry.")
        if any(t >= entry_low for t in tgts):
            raise api_error(422, "INVALID_TARGETS", "For a SELL signal every target must be below the entry.")
        if tgts != sorted(tgts, reverse=True):
            raise api_error(422, "INVALID_TARGETS", "List SELL targets from nearest to furthest (descending).")
    else:
        raise api_error(422, "INVALID_DIRECTION", "Direction must be BUY or SELL.")


def snapshot(sig: m.Signal) -> dict:
    return {
        "instrument": sig.instrument,
        "segment": sig.segment,
        "contract": sig.contract,
        "expiry": sig.expiry.isoformat() if sig.expiry else None,
        "direction": sig.direction,
        "entry_low": str(sig.entry_low),
        "entry_high": str(sig.entry_high),
        "stop_loss": str(sig.stop_loss),
        "targets": [str(t) for t in sig.targets],
        "validity": sig.validity,
        "valid_until": sig.valid_until.isoformat() if sig.valid_until else None,
        "analysis": sig.analysis,
        "risk_disclosure": sig.risk_disclosure,
    }


async def ensure_can_publish(s: AsyncSession, p: Principal, tenant_id: uuid.UUID) -> m.Tenant:
    tenant = await s.get(m.Tenant, tenant_id)
    if tenant is None:
        raise api_error(404, "NOT_FOUND", "Workspace not found.")
    if p.is_admin:
        return tenant
    if tenant.status != "active":
        raise api_error(403, "TENANT_INACTIVE", "Your workspace is not active.")
    if tenant.publishing_mode == "disabled":
        raise api_error(
            403,
            "PUBLISHING_DISABLED",
            "Signal publishing is not enabled for your workspace yet. Trade Pulsar admin enables it "
            "after reviewing your publisher registration.",
        )
    if not p.can_publish:
        raise api_error(403, "NOT_A_PUBLISHER", "You are not authorised to publish signals.")
    return tenant


async def resolve_recipients(
    s: AsyncSession, tenant_id: uuid.UUID, audience: Audience, platform: bool
) -> list[tuple[uuid.UUID, uuid.UUID]]:
    """Return [(user_id, recipient_tenant_id)] of ACTIVE clients for the audience.

    Raises if the audience names groups/clients/tenants outside the publisher's scope,
    so a mistaken or tampered audience fails loudly instead of silently shrinking.
    """
    TM, T = m.TenantMember, m.Tenant
    active_clients = select(TM.user_id, TM.tenant_id).join(T, T.id == TM.tenant_id).where(
        TM.role == "client", TM.status == "active", T.status == "active"
    )
    kind = audience.kind
    if platform:
        if kind == "ALL_CLIENTS":
            q = active_clients.where(T.kind == "broker")
        elif kind == "TENANTS":
            if not audience.tenant_ids:
                raise api_error(422, "EMPTY_AUDIENCE", "Choose at least one sub-broker.")
            found = set((await s.execute(select(T.id).where(T.id.in_(audience.tenant_ids), T.kind == "broker"))).scalars())
            if found != set(audience.tenant_ids):
                raise api_error(422, "INVALID_AUDIENCE", "One or more selected sub-brokers do not exist.")
            q = active_clients.where(TM.tenant_id.in_(audience.tenant_ids))
        else:
            raise api_error(422, "INVALID_AUDIENCE", "Platform signals go to all clients or selected sub-brokers.")
    else:
        q = active_clients.where(TM.tenant_id == tenant_id)
        if kind == "ALL_CLIENTS":
            pass
        elif kind == "GROUPS":
            if not audience.group_ids:
                raise api_error(422, "EMPTY_AUDIENCE", "Choose at least one group.")
            groups = set(
                (
                    await s.execute(
                        select(m.ClientGroup.id).where(
                            m.ClientGroup.id.in_(audience.group_ids),
                            m.ClientGroup.tenant_id == tenant_id,
                            m.ClientGroup.archived_at.is_(None),
                        )
                    )
                ).scalars()
            )
            if groups != set(audience.group_ids):
                raise api_error(422, "INVALID_AUDIENCE", "One or more selected groups are not in your workspace.")
            q = q.where(
                TM.user_id.in_(
                    select(m.GroupMember.user_id).where(
                        m.GroupMember.group_id.in_(audience.group_ids), m.GroupMember.tenant_id == tenant_id
                    )
                )
            )
        elif kind == "CLIENTS":
            if not audience.client_ids:
                raise api_error(422, "EMPTY_AUDIENCE", "Choose at least one client.")
            found = set(
                (
                    await s.execute(
                        select(TM.user_id).where(
                            TM.user_id.in_(audience.client_ids), TM.tenant_id == tenant_id, TM.role == "client"
                        )
                    )
                ).scalars()
            )
            if found != set(audience.client_ids):
                raise api_error(422, "INVALID_AUDIENCE", "One or more selected clients are not in your workspace.")
            q = q.where(TM.user_id.in_(audience.client_ids))
        else:
            raise api_error(422, "INVALID_AUDIENCE", "Unknown audience type.")
    rows = (await s.execute(q.order_by(TM.user_id))).all()
    seen: dict[uuid.UUID, uuid.UUID] = {}
    for uid, tid in rows:
        seen.setdefault(uid, tid)
    return list(seen.items())


async def publish(
    s: AsyncSession, p: Principal, signal_id: uuid.UUID, audience: Audience, confirm_count: int, ip: str | None
) -> m.Signal:
    sig = (await s.execute(select(m.Signal).where(m.Signal.id == signal_id).with_for_update())).scalar_one_or_none()
    if sig is None or (not p.is_admin and sig.tenant_id != p.tenant_id):
        raise api_error(404, "NOT_FOUND", "Signal not found.")
    if sig.status != "DRAFT":
        raise api_error(409, "ALREADY_PUBLISHED", "This signal has already been published.")
    tenant = await ensure_can_publish(s, p, sig.tenant_id)
    platform = sig.tenant_id == m.PLATFORM_TENANT_ID
    if sig.valid_until and sig.valid_until <= m.utcnow():
        raise api_error(422, "ALREADY_EXPIRED", "The validity time is already in the past.")
    recipients = await resolve_recipients(s, sig.tenant_id, audience, platform)
    if not recipients:
        raise api_error(422, "NO_RECIPIENTS", "No active clients match this audience.")
    if confirm_count != len(recipients):
        raise api_error(
            409,
            "AUDIENCE_CHANGED",
            f"The audience now has {len(recipients)} recipients, not {confirm_count}. Review and confirm again.",
        )
    now = m.utcnow()
    sig.status = "PUBLISHED"
    sig.current_version = 1
    sig.published_at = now
    sig.updated_at = now
    sig.audience_kind = audience.kind
    sig.recipient_count = len(recipients)
    sig.is_pilot = (not platform) and tenant.publishing_mode == "pilot"
    s.add(
        m.SignalVersion(
            tenant_id=sig.tenant_id, signal_id=sig.id, version=1,
            entry_low=sig.entry_low, entry_high=sig.entry_high, stop_loss=sig.stop_loss,
            targets=sig.targets, valid_until=sig.valid_until, analysis=sig.analysis,
            snapshot=snapshot(sig), change_reason=None, changed_by=p.user_id,
        )
    )
    aud_rows = []
    if audience.kind == "GROUPS":
        aud_rows = [dict(kind="GROUP", group_id=g) for g in audience.group_ids]
    elif audience.kind == "CLIENTS":
        aud_rows = [dict(kind="CLIENT", user_id=u) for u in audience.client_ids]
    elif audience.kind == "TENANTS":
        aud_rows = [dict(kind="TENANT", target_tenant_id=t) for t in audience.tenant_ids]
    else:
        aud_rows = [dict(kind="ALL_CLIENTS")]
    for a in aud_rows:
        s.add(m.SignalAudience(tenant_id=sig.tenant_id, signal_id=sig.id, **a))
    await s.flush()
    # Recipient rows: unique (signal_id, user_id) makes retries harmless.
    for chunk_start in range(0, len(recipients), 1000):
        chunk = recipients[chunk_start : chunk_start + 1000]
        await s.execute(
            pg_insert(m.SignalRecipient)
            .values([
                {"id": uuid.uuid4(), "tenant_id": tid, "signal_id": sig.id, "user_id": uid, "published_at": now}
                for uid, tid in chunk
            ])
            .on_conflict_do_nothing(constraint="uq_signal_recipient")
        )
    s.add(m.SignalEvent(tenant_id=sig.tenant_id, signal_id=sig.id, event_type="PUBLISHED", version=1,
                        actor_id=p.user_id, data={"recipients": len(recipients), "audience": audience.kind}))
    await enqueue(s, "SIGNAL_PUBLISHED", {"signal_id": str(sig.id), "version": 1}, f"signal:{sig.id}:v1", sig.tenant_id)
    await audit(s, "signal.publish", actor=p.user, tenant_id=sig.tenant_id, target_type="signal", target_id=sig.id,
                data={"recipients": len(recipients), "audience": audience.kind, "ref": sig.ref}, ip=ip)
    return sig


async def load_live_for_update(s: AsyncSession, p: Principal, signal_id: uuid.UUID) -> m.Signal:
    sig = (await s.execute(select(m.Signal).where(m.Signal.id == signal_id).with_for_update())).scalar_one_or_none()
    if sig is None or (not p.is_admin and sig.tenant_id != p.tenant_id):
        raise api_error(404, "NOT_FOUND", "Signal not found.")
    if not p.is_admin and not p.can_publish:
        raise api_error(403, "NOT_A_PUBLISHER", "You are not authorised to change signals.")
    if sig.status not in m.LIVE_SIGNAL_STATUSES:
        raise api_error(409, "NOT_LIVE", f"This signal is {sig.status.replace('_', ' ').lower()} and can no longer change.")
    return sig


async def modify(s: AsyncSession, p: Principal, signal_id: uuid.UUID, changes: dict, reason: str, ip: str | None) -> m.Signal:
    sig = await load_live_for_update(s, p, signal_id)
    before = {
        "entry_low": sig.entry_low, "entry_high": sig.entry_high, "stop_loss": sig.stop_loss,
        "targets": [Decimal(str(t)) for t in sig.targets], "valid_until": sig.valid_until, "analysis": sig.analysis,
    }
    after = dict(before)
    for k, v in changes.items():
        if v is not None:
            after[k] = [Decimal(str(t)) for t in v] if k == "targets" else v
    changed = [k for k in after if after[k] != before[k]]
    if not changed:
        raise api_error(422, "NO_CHANGES", "Nothing changed compared with the current version.")
    validate_levels(sig.direction, after["entry_low"], after["entry_high"], after["stop_loss"], after["targets"])
    if after["valid_until"] and after["valid_until"] <= m.utcnow():
        raise api_error(422, "INVALID_VALIDITY", "Validity must be in the future.")
    sig.entry_low, sig.entry_high, sig.stop_loss = after["entry_low"], after["entry_high"], after["stop_loss"]
    sig.targets = [str(t) for t in after["targets"]]
    sig.valid_until, sig.analysis = after["valid_until"], after["analysis"]
    sig.current_version += 1
    sig.status = "MODIFIED"
    sig.updated_at = m.utcnow()
    v = sig.current_version
    s.add(m.SignalVersion(
        tenant_id=sig.tenant_id, signal_id=sig.id, version=v,
        entry_low=sig.entry_low, entry_high=sig.entry_high, stop_loss=sig.stop_loss, targets=sig.targets,
        valid_until=sig.valid_until, analysis=sig.analysis, snapshot=snapshot(sig),
        change_reason=reason, changed_by=p.user_id,
    ))
    if set(changed) == {"targets"}:
        event = "SIGNAL_TARGET_UPDATE"
    elif set(changed) == {"stop_loss"}:
        event = "SIGNAL_STOP_LOSS_UPDATE"
    else:
        event = "SIGNAL_MODIFIED"
    diff = {k: {"from": _j(before[k]), "to": _j(after[k])} for k in changed}
    s.add(m.SignalEvent(tenant_id=sig.tenant_id, signal_id=sig.id, event_type="MODIFIED", version=v,
                        actor_id=p.user_id, data={"changes": diff, "reason": reason, "notify": event}))
    await enqueue(s, event, {"signal_id": str(sig.id), "version": v}, f"signal:{sig.id}:v{v}", sig.tenant_id)
    await audit(s, "signal.modify", actor=p.user, tenant_id=sig.tenant_id, target_type="signal", target_id=sig.id,
                data={"version": v, "changes": diff, "reason": reason}, ip=ip)
    return sig


async def cancel(s: AsyncSession, p: Principal, signal_id: uuid.UUID, reason: str, ip: str | None) -> m.Signal:
    sig = await load_live_for_update(s, p, signal_id)
    sig.status = "CANCELLED"
    sig.closed_at = sig.updated_at = m.utcnow()
    s.add(m.SignalEvent(tenant_id=sig.tenant_id, signal_id=sig.id, event_type="CANCELLED",
                        version=sig.current_version, actor_id=p.user_id, data={"reason": reason}))
    await enqueue(s, "SIGNAL_CANCELLED", {"signal_id": str(sig.id), "reason": reason}, f"signal:{sig.id}:cancel", sig.tenant_id)
    await audit(s, "signal.cancel", actor=p.user, tenant_id=sig.tenant_id, target_type="signal", target_id=sig.id,
                data={"reason": reason}, ip=ip)
    return sig


async def record_outcome(
    s: AsyncSession, p: Principal, signal_id: uuid.UUID, kind: str, target_index: int | None,
    price: Decimal | None, note: str | None, close: bool, ip: str | None,
) -> m.Signal:
    """Publisher reports what happened. Statuses come only from these reports."""
    sig = await load_live_for_update(s, p, signal_id)
    if kind == "TARGET":
        if target_index is None or not (1 <= target_index <= len(sig.targets)):
            raise api_error(422, "INVALID_TARGET", "Choose which target was achieved.")
        new_status = "TARGET_HIT" if close else None
    elif kind == "STOP_LOSS":
        new_status = "SL_HIT"
        close = True
    elif kind == "EXIT":
        new_status = "CLOSED"
        close = True
    else:
        raise api_error(422, "INVALID_OUTCOME", "Unknown outcome.")
    s.add(m.SignalOutcome(tenant_id=sig.tenant_id, signal_id=sig.id, kind=kind, target_index=target_index,
                          price=price, note=note, recorded_by=p.user_id))
    if new_status:
        sig.status = new_status
        sig.closed_at = m.utcnow()
    sig.updated_at = m.utcnow()
    n = (await s.execute(select(m.SignalOutcome.id).where(m.SignalOutcome.signal_id == sig.id))).all()
    seq = len(n) + 1
    s.add(m.SignalEvent(tenant_id=sig.tenant_id, signal_id=sig.id,
                        event_type=new_status or "TARGET_ACHIEVED", version=sig.current_version, actor_id=p.user_id,
                        data={"kind": kind, "target_index": target_index, "price": str(price) if price else None, "note": note}))
    await enqueue(s, "SIGNAL_OUTCOME", {"signal_id": str(sig.id), "kind": kind, "target_index": target_index,
                                        "status": sig.status}, f"signal:{sig.id}:outcome:{seq}", sig.tenant_id)
    await audit(s, "signal.outcome", actor=p.user, tenant_id=sig.tenant_id, target_type="signal", target_id=sig.id,
                data={"kind": kind, "target_index": target_index, "close": close}, ip=ip)
    return sig


async def expire_due(s: AsyncSession) -> int:
    now = m.utcnow()
    due = (
        await s.execute(
            select(m.Signal)
            .where(and_(m.Signal.status.in_(m.LIVE_SIGNAL_STATUSES), m.Signal.valid_until.is_not(None), m.Signal.valid_until <= now))
            .with_for_update(skip_locked=True)
            .limit(200)
        )
    ).scalars().all()
    for sig in due:
        sig.status = "EXPIRED"
        sig.closed_at = sig.updated_at = now
        s.add(m.SignalEvent(tenant_id=sig.tenant_id, signal_id=sig.id, event_type="EXPIRED", version=sig.current_version))
        await enqueue(s, "SIGNAL_EXPIRED", {"signal_id": str(sig.id)}, f"signal:{sig.id}:expired", sig.tenant_id)
    await s.commit()
    return len(due)


def _j(v):
    if isinstance(v, list):
        return [str(x) for x in v]
    if isinstance(v, (Decimal, datetime)):
        return str(v)
    return v
