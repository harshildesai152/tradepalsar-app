"""AP verification: registration details, documents, reviewer decisions, and joining by code."""
from __future__ import annotations

import re
import secrets
import uuid

from cryptography.fernet import InvalidToken
from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Request, Response, UploadFile
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import undefer

from app import models as m
from app.config import get_settings
from app.db import RLSContext, session_for
from app.deps import Principal, api_error, client_ip, current_principal, db_for, require_admin, require_broker
from app.routers import auth as auth_api
from app.routers.chat import ALLOWED_TYPES
from app.security import decrypt_bytes, encrypt, encrypt_bytes, make_password_hash, password_problems
from app.services import accounts, permissions as perm
from app.services.common import RateLimiter, Typed, audit, enqueue
from app.services.storage import make_room

router = APIRouter(prefix="/api", tags=["verification"])
admin_db = db_for(require_admin)
code_limiter = RateLimiter(20, 600)  # wrong codes from one address
DOC_TYPES = {k: v for k, v in ALLOWED_TYPES.items() if k != "image/webp"}
_CODE = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"


async def require_workspace(p: Principal = Depends(current_principal)) -> Principal:
    """A workspace owner, including one who is still waiting for approval."""
    if not p.is_broker or p.member_role != "owner" or p.member_status != "active":
        raise api_error(403, "FORBIDDEN", "Only the workspace owner can do this.")
    return p


owner_db = db_for(require_workspace)


async def own_tenant(s: AsyncSession, p: Principal) -> m.Tenant:
    t = await s.get(m.Tenant, p.tenant_id)
    if t.status not in ("pending", "active"):
        raise api_error(403, "TENANT_INACTIVE", "This workspace is closed. Contact support.")
    return t


async def new_join_code(s: AsyncSession, t: m.Tenant) -> None:
    for _ in range(5):
        code = "TP-" + "".join(secrets.choice(_CODE) for _ in range(4)) + "-" + "".join(secrets.choice(_CODE) for _ in range(4))
        try:
            async with s.begin_nested():
                t.join_code = code
                await s.flush()
            return
        except IntegrityError:
            continue
    raise api_error(503, "TRY_AGAIN", "Could not create a code. Try again.")


# --- the workspace's own side ----------------------------------------------------


class RegistrationIn(BaseModel):
    name: Typed = Field(min_length=2, max_length=120)
    broker: Typed = Field(min_length=2, max_length=160)
    reg_no: Typed = Field(min_length=2, max_length=64)
    kinds: list[str] = Field(min_length=1, max_length=4)
    segments: list[str] = Field(max_length=4)

    @field_validator("kinds")
    @classmethod
    def _kinds(cls, v):
        if any(k not in perm.KINDS for k in v):
            raise ValueError("unknown registration type")
        return list(dict.fromkeys(v))

    @field_validator("segments")
    @classmethod
    def _segments(cls, v):
        if any(k not in perm.SEGMENTS for k in v):
            raise ValueError("unknown segment")
        return [x for x in perm.SEGMENTS if x in v]


@router.put("/broker/registration")
async def set_registration(body: RegistrationIn, request: Request, p: Principal = Depends(require_workspace),
                           s: AsyncSession = owner_db):
    t = await own_tenant(s, p)
    # A changed fact needs a fresh review of the checks that depend on it.
    recheck = {
        "name": (t.name, body.name.strip(), ("IDENTITY", "PAN")),
        "stockbroker": (t.stockbroker, body.broker.strip(), ("BROKER", "COMMS")),
        "ap_reg_no": (t.ap_reg_no, body.reg_no.strip(), ("AP_REG", "EXCHANGE")),
        "segments": (t.segments or [], body.segments, ("SEGMENTS",)),
    }
    checks = (await perm.current_checks(s, [t.id]))[t.id]
    changed = []
    for field, (old, new, steps) in recheck.items():
        if old == new:
            continue
        changed.append(field)
        setattr(t, field, new)
        for step in steps:
            c = checks.get(step)
            if c and c.status == "approved":
                c.status, c.valid_until, c.note = "review", None, "Details changed"
    if t.kinds != body.kinds:
        t.kinds = body.kinds
        changed.append("kinds")
    await audit(s, "verification.registration", actor=p.user, tenant_id=t.id, target_type="tenant", target_id=t.id,
                data={"changed": changed}, ip=client_ip(request))
    await s.commit()
    return {"ok": True}


@router.post("/broker/verification/{step}", status_code=201)
async def submit_check(step: str, request: Request, value: str = Form(max_length=200), file: UploadFile = File(...),
                       p: Principal = Depends(require_workspace), s: AsyncSession = owner_db):
    t = await own_tenant(s, p)
    if step not in perm.steps_for(t.kinds or ["AP"]):
        raise api_error(404, "NOT_FOUND", "This check does not apply to your registration type.")
    clean, shown = perm.check_value(step, value)
    ctype = (file.content_type or "").lower()
    limit = get_settings().max_upload_bytes
    data = await file.read(limit + 1)
    if ctype not in DOC_TYPES or not data.startswith(DOC_TYPES[ctype]):
        raise api_error(415, "UNSUPPORTED_TYPE", "Attach a PDF, JPG or PNG document.")
    if len(data) > limit:
        raise api_error(413, "TOO_LARGE", f"Documents can be up to {limit // (1024 * 1024)} MB.")
    current = (await perm.current_checks(s, [t.id]))[t.id].get(step)
    if current and current.status == "review":
        raise api_error(409, "IN_REVIEW", "This check is already being reviewed.")
    if current and current.status == "approved" and current.valid_until and current.valid_until - m.utcnow() > perm.REVERIFY / 6:
        raise api_error(409, "STILL_VALID", "This check is approved. You can renew it in its last two months.")
    await make_room(s, t.id, len(data))
    name = re.sub(r"[\\/\x00-\x1f]", "_", file.filename or "document")[:200]
    c = m.VerificationCheck(tenant_id=t.id, step=step, status="review", value_enc=encrypt(clean), value_shown=shown, doc_name=name,
                            doc_type=ctype, doc_enc=encrypt_bytes(data), submitted_by=p.user_id)
    s.add(c)
    await s.flush()
    await audit(s, "verification.submit", actor=p.user, tenant_id=t.id, target_type="verification", target_id=c.id,
                data={"step": step}, ip=client_ip(request))
    await s.commit()
    return {"id": str(c.id)}


@router.post("/broker/join-code")
async def rotate_join_code(request: Request, p: Principal = Depends(require_broker), s: AsyncSession = db_for(require_broker)):
    t = await s.get(m.Tenant, p.tenant_id)
    if not (await perm.rights_for(s, t)).verified:
        raise api_error(403, "NOT_VERIFIED", "Complete your verification to invite clients.")
    await new_join_code(s, t)
    await audit(s, "invite.new_code", actor=p.user, tenant_id=t.id, target_type="tenant", target_id=t.id, ip=client_ip(request))
    await s.commit()
    return {"code": t.join_code}


# --- reviewer --------------------------------------------------------------------------


@router.get("/admin/verification/{check_id}/document")
async def document(check_id: uuid.UUID, request: Request, p: Principal = Depends(require_admin), s: AsyncSession = admin_db):
    c = await s.get(m.VerificationCheck, check_id, options=[undefer(m.VerificationCheck.doc_enc)])
    if c is None:
        raise api_error(404, "NOT_FOUND", "Document not found.")
    try:
        data = decrypt_bytes(c.doc_enc)
    except InvalidToken:
        raise api_error(409, "UNREADABLE", "This document cannot be decrypted with the current key.")
    await audit(s, "verification.document_viewed", actor=p.user, tenant_id=c.tenant_id, target_type="verification",
                target_id=c.id, data={"step": c.step}, ip=client_ip(request))
    await s.commit()
    return Response(data, media_type=c.doc_type, headers={
        "Content-Disposition": "inline", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox"})


class DecisionIn(BaseModel):
    approve: bool
    note: str = Field(default="", max_length=500)


@router.post("/admin/verification/{check_id}/decide")
async def decide(check_id: uuid.UUID, body: DecisionIn, request: Request, p: Principal = Depends(require_admin),
                 s: AsyncSession = admin_db):
    c = (await s.execute(select(m.VerificationCheck).where(m.VerificationCheck.id == check_id).with_for_update())).scalar_one_or_none()
    if c is None:
        raise api_error(404, "NOT_FOUND", "Check not found.")
    if c.status != "review":
        raise api_error(409, "NOT_WAITING", "This check has already been decided.")
    if not body.approve and not body.note.strip():
        raise api_error(422, "REASON_REQUIRED", "Write the reason for rejection.")
    now = m.utcnow()
    c.status, c.note = ("approved" if body.approve else "rejected"), body.note.strip() or None
    c.reviewed_by, c.reviewed_at = p.user_id, now
    c.valid_until = now + perm.REVERIFY if body.approve else None
    await s.flush()
    t = await s.get(m.Tenant, c.tenant_id)
    label = perm.STEPS[c.step].label
    title = f"{label} {c.status}"
    if t.status == "pending" and (await perm.rights_for(s, t, mode="live")).verified:
        t.status, t.approved_at, t.approved_by = "active", now, p.user_id
        title = "Your workspace is verified and open"
    if t.status == "active" and t.join_code is None:
        await new_join_code(s, t)
    key = f"verification:{c.id}:{c.status}"
    await enqueue(s, "ACCOUNT_UPDATE", {"user_id": str(c.submitted_by), "title": title, "body": c.note or "", "link": "/open?page=compliance",
                                        "email": True, "event_type": "VERIFICATION", "dedupe_key": key}, key, t.id)
    await audit(s, "verification.decide", actor=p.user, tenant_id=t.id, target_type="verification", target_id=c.id,
                data={"step": c.step, "status": c.status, "note": c.note}, ip=client_ip(request))
    await s.commit()
    return {"ok": True, "tenant_status": t.status}


# --- joining an AP with a shared code -----------------------------------------------------


async def _by_code(s: AsyncSession, code: str, ip: str) -> m.Tenant:
    if code_limiter.full(ip):
        raise api_error(429, "RATE_LIMITED", "Too many wrong codes. Please wait ten minutes and try again.")
    t = (await s.execute(select(m.Tenant).where(m.Tenant.join_code == code.strip().upper(), m.Tenant.status == "active"))).scalar_one_or_none()
    if t is None or not (await perm.rights_for(s, t)).verified:
        code_limiter.allow(ip)
        raise api_error(404, "CODE_INVALID", "This invitation code is not valid. Ask your AP for a new one.")
    return t


@router.get("/auth/join/{code}")
async def join_info(code: str, request: Request):
    async with session_for(RLSContext.system()) as s:
        t = await _by_code(s, code, client_ip(request))
        return {"ap_name": t.name, "stockbroker": t.stockbroker, "reg_no": t.ap_reg_no,
                "risk_disclosure": t.default_risk_disclosure or auth_api._risk_text()}


class JoinIn(BaseModel):
    code: str = Field(min_length=4, max_length=20)
    email: EmailStr
    full_name: Typed = Field(min_length=2, max_length=120)
    phone: str | None = Field(default=None, max_length=32)
    password: str = Field(min_length=10, max_length=128)
    accept_terms: bool
    accept_risk_disclosure: bool


@router.post("/auth/join", status_code=201)
async def join(body: JoinIn, request: Request, response: Response, later: BackgroundTasks):
    """Creates a client who waits for the AP's approval, exactly like an email invitation."""
    auth_api._limit(auth_api.signup_limiter, f"join:{client_ip(request)}")
    if not (body.accept_terms and body.accept_risk_disclosure):
        raise api_error(422, "CONSENT_REQUIRED", "Please accept the terms and the risk disclosure to continue.")
    if (err := password_problems(body.password)):
        raise api_error(422, "WEAK_PASSWORD", err)
    email = body.email.lower()
    async with session_for(RLSContext.system()) as s:
        t = await _by_code(s, body.code, client_ip(request))
        if (await s.execute(select(m.User.id).where(m.User.email == email))).first():
            raise api_error(409, "EMAIL_TAKEN", "An account with this email already exists. Sign in instead.")
        used = (await s.execute(select(func.count()).select_from(m.TenantMember).where(
            m.TenantMember.tenant_id == t.id, m.TenantMember.role == "client"))).scalar_one()
        if used >= t.max_clients:
            raise api_error(409, "CLIENT_LIMIT", "This AP has no free client seats. Please contact them.")
        user = m.User(email=email, full_name=body.full_name.strip(), phone=body.phone, password_hash=await make_password_hash(body.password))
        s.add(user)
        await s.flush()
        s.add_all([
            m.TenantMember(tenant_id=t.id, user_id=user.id, role="client", status="pending"),
            m.ClientProfile(user_id=user.id, tenant_id=t.id),
            *(m.Consent(user_id=user.id, tenant_id=t.id, kind=k, version=v, ip=client_ip(request),
                        user_agent=(request.headers.get("user-agent") or "")[:255])
              for k, v in (("terms", auth_api.TERMS_VERSION), ("risk_disclosure", auth_api.RISK_VERSION))),
        ])
        await audit(s, "client.joined", actor=user, tenant_id=t.id, target_type="user", target_id=user.id,
                    data={"name": user.full_name}, ip=client_ip(request))
        owner = (await s.execute(select(m.TenantMember.user_id).where(m.TenantMember.tenant_id == t.id, m.TenantMember.role == "owner"))).scalars().first()
        if owner:
            await enqueue(s, "ACCOUNT_UPDATE", {"user_id": str(owner), "title": f"{user.full_name} wants to join",
                                                "body": "Approve them in your client list.", "link": "/open?page=clients",
                                                "event_type": "CLIENT_JOINED", "dedupe_key": f"join:{user.id}"}, f"join:{user.id}", t.id)
        out = await auth_api._issue_session(s, response, user, ["pwd"], request)
        await s.commit()
    later.add_task(accounts.email_verification, user.id)
    return out


