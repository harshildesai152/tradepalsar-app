"""Verification steps and who may publish what.

DRAFT RULES: a securities lawyer and the stockbroker must confirm them before launch.
Uploading a document never grants anything; only a reviewer's approval does, and it lapses.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta
import re
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import models as m
from app.deps import api_error

REVERIFY = timedelta(days=365)
CATEGORIES = ("OPERATIONAL", "BROKER", "RESEARCH", "ADVICE", "EDUCATION", "MARKET")
TRADE_CATEGORIES = ("BROKER", "RESEARCH")
SEGMENTS = ("NSE_EQ", "BSE_EQ", "NSE_FO", "BSE_FO")


@dataclass(frozen=True)
class Step:
    label: str
    pattern: str | None = None
    secret: bool = False


STEPS = {
    "IDENTITY": Step("Identity"),
    "PAN": Step("PAN", r"[A-Z]{5}\d{4}[A-Z]", secret=True),
    "BROKER": Step("Broker affiliation"),
    "EXCHANGE": Step("Exchange approval"),
    "AP_REG": Step("AP registration"),
    "SEGMENTS": Step("Approved segments"),
    "COMMS": Step("Broker's written approval to publish trades"),
    "SEBI_RA": Step("SEBI Research Analyst registration", r"INH\d{9}"),
    "SEBI_IA": Step("SEBI Investment Adviser registration", r"INA\d{9}"),
    "SEBI_BROKER": Step("SEBI Stockbroker registration", r"INZ\d{9}"),
}
_COMMON = {"OPERATIONAL": (), "EDUCATION": (), "MARKET": ()}
# kind -> (steps needed for anything, extra steps per content category)
KINDS = {
    "AP": (("IDENTITY", "PAN", "BROKER", "EXCHANGE", "AP_REG", "SEGMENTS"), {**_COMMON, "BROKER": ("COMMS",)}),
    "RA": (("IDENTITY", "PAN", "SEBI_RA"), {**_COMMON, "RESEARCH": ()}),
    "IA": (("IDENTITY", "PAN", "SEBI_IA"), {**_COMMON, "ADVICE": ()}),
    "BROKER": (("IDENTITY", "PAN", "SEBI_BROKER", "SEGMENTS"), {**_COMMON, "BROKER": ()}),
}


def steps_for(kinds: list[str]) -> list[str]:
    out: list[str] = []
    for k in kinds:
        base, allows = KINDS[k]
        for step in (*base, *(x for extra in allows.values() for x in extra)):
            if step not in out:
                out.append(step)
    return out


def check_value(step: str, raw: str) -> tuple[str, str]:
    """Return (clean value, masked value) or raise a clear error."""
    value = re.sub(r"\s+", "", raw).upper() if STEPS[step].pattern else raw.strip()
    if len(value) < 2 or len(value) > 120:
        raise api_error(422, "INVALID_VALUE", f"Enter the details for {STEPS[step].label}.")
    if STEPS[step].pattern and not re.fullmatch(STEPS[step].pattern, value):
        raise api_error(422, "INVALID_VALUE", f"This does not look like a valid number for {STEPS[step].label}.")
    return value, (f"••••••{value[-4:]}" if STEPS[step].secret else value[:80])


async def current_checks(s: AsyncSession, tenant_ids) -> dict[uuid.UUID, dict[str, m.VerificationCheck]]:
    ids = list(tenant_ids)
    out: dict[uuid.UUID, dict[str, m.VerificationCheck]] = {i: {} for i in ids}
    if ids:
        VC = m.VerificationCheck
        rows = (await s.execute(select(VC).where(VC.tenant_id.in_(ids)).distinct(VC.tenant_id, VC.step)
                                .order_by(VC.tenant_id, VC.step, VC.created_at.desc()))).scalars()
        for c in rows:
            out[c.tenant_id][c.step] = c
    return out


@dataclass(frozen=True)
class Rights:
    verified: bool
    allowed: tuple[str, ...]


def rights(tenant: m.Tenant, checks: dict[str, m.VerificationCheck], now: datetime, has_ra: bool = False,
           mode: str | None = None) -> Rights:
    """What the workspace may publish right now.

    Pilot mode is an administrator's explicit test setting: trades are allowed but marked as pilot.
    `has_ra`: a SEBI Research Analyst registration verified through the older authorizations screen.
    """
    def ok(steps) -> bool:
        return all((c := checks.get(x)) and c.status == "approved" and c.valid_until and c.valid_until > now for x in steps)

    mode = mode or tenant.publishing_mode
    verified, allowed = False, set()
    for kind in tenant.kinds or ["AP"]:
        base, cats = KINDS[kind]
        if ok(base):
            verified = True
            allowed |= {cat for cat, extra in cats.items() if ok(extra)}
    if has_ra:
        allowed.add("RESEARCH")
    if mode == "pilot":
        verified = True
        allowed |= {"OPERATIONAL", "EDUCATION", "MARKET", "BROKER"}
    if mode == "disabled":
        allowed -= set(TRADE_CATEGORIES)
    return Rights(verified, tuple(c for c in CATEGORIES if c in allowed))


async def rights_for(s: AsyncSession, tenant: m.Tenant, mode: str | None = None) -> Rights:
    """`mode` answers "what if": for example, may this workspace go live?"""
    checks = (await current_checks(s, [tenant.id]))[tenant.id]
    A = m.PublisherAuthorization
    has_ra = (await s.execute(select(A.id).where(
        A.tenant_id == tenant.id, A.status == "verified", A.registration_type == "SEBI_RA",
        A.valid_until.is_(None) | (A.valid_until >= date.today())).limit(1))).first() is not None
    return rights(tenant, checks, m.utcnow(), has_ra, mode)


async def require_category(s: AsyncSession, tenant: m.Tenant, category: str) -> None:
    if category not in (await rights_for(s, tenant)).allowed:
        raise api_error(403, "NOT_PERMITTED", "Your verification does not cover this type of content yet.")
