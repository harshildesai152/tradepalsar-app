"""API of the AP app and client app: one read endpoint, plus trade publishing in a single step."""
from __future__ import annotations

from datetime import date, datetime, timedelta
from decimal import Decimal
import uuid

from fastapi import APIRouter, Depends, Header, Request
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app import models as m
from app.db import RLSContext, session_for
from app.deps import Principal, api_error, client_ip, current_principal, db_for, require_broker, require_member
from app.routers.chat import DirectIn, open_direct
from app.services import calendar, desk, reference, signals as svc
from app.services.common import audit, new_signal_ref, page_limit

router = APIRouter(prefix="/api/desk", tags=["desk"])
broker_db = db_for(require_broker)


async def require_desk(p: Principal = Depends(current_principal)) -> Principal:
    """Admins (review screen), clients of an open workspace, and brokers whose workspace is open or awaiting review."""
    if p.is_admin:
        return p
    if p.kind not in ("broker", "client") or p.member_status != "active":
        raise api_error(403, "FORBIDDEN", "Your account is not active in a workspace.")
    if p.is_broker:
        async with session_for(RLSContext.system()) as s:
            t = await s.get(m.Tenant, p.tenant_id)
        if t.status not in ("pending", "active"):
            raise api_error(403, "TENANT_INACTIVE", "This workspace is closed. Contact support.")
    return p


desk_db = db_for(require_desk)


@router.get("/state")
async def read_state(parts: str = "", p: Principal = Depends(require_desk), s: AsyncSession = desk_db):
    wanted = [x for x in parts.split(",") if x] or list(desk.PARTS)
    if unknown := set(wanted) - set(desk.PARTS):
        raise api_error(422, "UNKNOWN_PART", f"Unknown part: {', '.join(sorted(unknown))}")
    if p.is_client:  # shows the AP how recently the client was here; written at most every 5 minutes
        async with session_for(RLSContext.system()) as sys:
            TM = m.TenantMember
            await sys.execute(update(TM).where(TM.user_id == p.user_id, TM.last_active_at.is_(None) | (
                TM.last_active_at < m.utcnow() - timedelta(minutes=5))).values(last_active_at=m.utcnow()))
            await sys.commit()
    return await desk.state(s, p, wanted)


async def _conversation(s: AsyncSession, p: Principal, channel_id: uuid.UUID | None, client_id: uuid.UUID | None) -> uuid.UUID:
    if channel_id:
        CM = m.ConversationMember
        cid = (await s.execute(select(m.Conversation.id).join(CM, CM.conversation_id == m.Conversation.id).where(
            m.Conversation.group_id == channel_id, CM.user_id == p.user_id, CM.removed_at.is_(None)))).scalar_one_or_none()
        if cid is None:
            raise api_error(404, "NOT_FOUND", "Channel not found.")
        return cid
    return uuid.UUID((await open_direct(DirectIn(client_id=client_id), p))["conversation_id"])


@router.get("/conversation")
async def find_conversation(channel_id: uuid.UUID | None = None, client_id: uuid.UUID | None = None,
                            p: Principal = Depends(require_member)):
    async with session_for(p.rls()) as s:
        return {"conversation_id": str(await _conversation(s, p, channel_id, client_id))}


@router.get("/messages")
async def some_messages(before: datetime | None = None, conversation_id: uuid.UUID | None = None, channel_id: uuid.UUID | None = None,
                        client_id: uuid.UUID | None = None, limit: int = 50,
                        p: Principal = Depends(require_member), s: AsyncSession = db_for(require_member)):
    """One conversation, newest page first. `desk.messages` only looks at conversations the caller belongs to."""
    cid = conversation_id or await _conversation(s, p, channel_id, client_id)
    before = before or m.utcnow() + timedelta(minutes=1)
    lim = page_limit(limit, 50, 100)
    items = await desk.messages(s, p, conv_id=cid, before=before, limit=lim)
    return {"messages": items, "has_more": len(items) == lim}


# --- trades ------------------------------------------------------------------------------

_SEG = {"EQ": "EQUITY", "FUT": "FUTURES", "OPT": "OPTIONS"}
_HOLD = {"Intraday": "INTRADAY", "BTST": "BTST", "Positional": "POSITIONAL"}
Price = Field(gt=0, max_digits=14, decimal_places=2)


class TradeIn(BaseModel):
    id: uuid.UUID | None = None
    exchange: str = Field(pattern="^(NSE|BSE)$")
    segment: str = Field(pattern="^(EQ|FUT|OPT)$")
    symbol: str = Field(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9&\-]+$")
    expiry: date | None = None
    strike: Decimal | None = Field(default=None, gt=0, max_digits=14, decimal_places=2)
    option_type: str | None = Field(default=None, pattern="^(CE|PE)$")
    side: str = Field(pattern="^(BUY|SELL)$")
    holding: str = Field(pattern="^(Intraday|BTST|Positional)$")
    lots: int = Field(ge=1, le=1_000_000)
    lot_size: int = Field(ge=1, le=1_000_000)
    entry: Decimal = Price
    stop_loss: Decimal = Price
    targets: list[Decimal] = Field(min_length=1, max_length=3)
    rationale: str = Field(default="", max_length=500)
    category: str = Field(pattern="^(BROKER|RESEARCH)$")
    channel_ids: list[uuid.UUID] = Field(default=[], max_length=50)

    @model_validator(mode="after")
    def _contract(self):
        if self.segment != "EQ" and not self.expiry:
            raise ValueError("choose the expiry")
        if self.segment == "OPT" and not (self.strike and self.option_type):
            raise ValueError("choose the strike and option type")
        for v in (self.entry, self.stop_loss, *self.targets):
            if v % Decimal("0.05"):
                raise ValueError("prices must be in steps of 0.05")
        return self


class PublishIn(TradeIn):
    agreed: bool


async def _save(s: AsyncSession, p: Principal, b: TradeIn) -> m.Signal:
    tenant = await svc.ensure_can_publish(s, p, p.tenant_id)
    svc.validate_levels(b.side, b.entry, b.entry, b.stop_loss, b.targets)
    now = m.utcnow()
    if b.expiry and calendar.close_of(b.expiry) <= now:
        raise api_error(422, "EXPIRED", "This contract has expired.")
    symbol, lot_size = b.symbol.upper(), 1 if b.segment == "EQ" else b.lot_size
    if (ref := reference.current()) and ref.fresh:
        try:  # the exchange's lot size counts, not the one the app sent
            lot_size = ref.check(exchange=b.exchange, segment=b.segment, symbol=symbol, expiry=b.expiry, strike=b.strike)
        except LookupError as exc:
            raise api_error(422, "NOT_LISTED", str(exc))
    if b.id:
        sig = (await s.execute(select(m.Signal).where(m.Signal.id == b.id).with_for_update())).scalar_one_or_none()
        if sig is None or sig.tenant_id != p.tenant_id:
            raise api_error(404, "NOT_FOUND", "Draft not found.")
        if sig.status != "DRAFT":
            raise api_error(409, "NOT_DRAFT", "This trade is already published. Change its levels instead.")
    else:
        sig = m.Signal(tenant_id=p.tenant_id, ref=new_signal_ref(), publisher_id=p.user_id, status="DRAFT", current_version=0)
        s.add(sig)
    sig.instrument, sig.segment, sig.exchange = symbol, _SEG[b.segment], b.exchange
    sig.expiry = None if b.segment == "EQ" else b.expiry
    sig.strike, sig.option_type = (b.strike, b.option_type) if b.segment == "OPT" else (None, None)
    sig.contract = None
    sig.contract = svc.label_of(sig) if b.segment != "EQ" else None
    sig.direction, sig.validity = b.side, _HOLD[b.holding]
    sig.lots, sig.lot_size = b.lots, lot_size
    sig.entry_low = sig.entry_high = b.entry
    sig.stop_loss, sig.targets = b.stop_loss, [str(t) for t in b.targets]
    sig.analysis, sig.category = b.rationale.strip() or None, b.category
    sig.risk_disclosure = tenant.default_risk_disclosure or svc.DEFAULT_RISK_DISCLOSURE
    sig.audience_draft = [str(c) for c in b.channel_ids]
    sig.updated_at = now
    await s.flush()
    return sig


@router.post("/trades", status_code=201)
async def save_draft(body: TradeIn, request: Request, p: Principal = Depends(require_broker), s: AsyncSession = broker_db):
    sig = await _save(s, p, body)
    await audit(s, "signal.draft", actor=p.user, tenant_id=p.tenant_id, target_type="signal", target_id=sig.id,
                data={"label": svc.label_of(sig)}, ip=client_ip(request))
    await s.commit()
    return {"id": str(sig.id)}


@router.post("/trades/publish", status_code=201)
async def publish(body: PublishIn, request: Request, idempotency_key: str | None = Header(default=None, max_length=100),
                  p: Principal = Depends(require_broker), s: AsyncSession = broker_db):
    """Save and publish together. `agreed` stands for the statement shown next to the Publish button. Repeating the call with the same Idempotency-Key never publishes twice."""
    if idempotency_key:
        await s.execute(pg_insert(m.IdempotencyKey).values(key=idempotency_key, user_id=p.user_id, scope="desk.publish", response={},
                                                           created_at=m.utcnow()).on_conflict_do_nothing())
        # A second call waits here for the first one, then reads its answer.
        row = (await s.execute(select(m.IdempotencyKey).where(m.IdempotencyKey.key == idempotency_key, m.IdempotencyKey.user_id == p.user_id)
                               .with_for_update())).scalar_one()
        if row.response:
            return row.response
    if not body.agreed:
        raise api_error(422, "AGREEMENT_REQUIRED", "Confirm the publishing statement.")
    # Optional for an AP, who must be able to share a trade in one tap. A research analyst has to keep the reason on record:
    # SEBI (Research Analysts) Regulations 2014, reg. 25(1)(iii).
    if body.category == "RESEARCH" and not body.rationale.strip():
        raise api_error(422, "REASON_REQUIRED", "Add a reason. SEBI asks research analysts to keep it on record.")
    if not body.channel_ids:
        raise api_error(422, "EMPTY_AUDIENCE", "Choose at least one channel.")
    sig = await _save(s, p, body)
    sig.valid_until = calendar.trade_deadline(sig.validity, sig.expiry, m.utcnow())
    audience = svc.Audience("GROUPS", group_ids=list(dict.fromkeys(body.channel_ids)))
    people = await svc.resolve_recipients(s, p.tenant_id, audience, platform=False)
    if not people:
        raise api_error(422, "NO_RECIPIENTS", "These channels have no active clients yet.")
    sig = await svc.publish(s, p, sig.id, audience, len(people), client_ip(request))
    s.add(m.Consent(user_id=p.user_id, tenant_id=p.tenant_id, kind="publish_statement", version="2026-12-23", ip=client_ip(request),
                    user_agent=(request.headers.get("user-agent") or "")[:255]))
    out = {"id": str(sig.id), "recipients": len(people)}
    if idempotency_key:
        row.response = out
    await s.commit()
    return out
