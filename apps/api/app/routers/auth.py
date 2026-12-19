"""Authentication: password + TOTP MFA, rotating refresh sessions, onboarding.

Access token (15 min) is returned in the body and kept in memory by the app.
Refresh token is an opaque random string in an httpOnly cookie, stored only as
a SHA-256 hash, rotated on every use. Re-use of a rotated token revokes the
whole session family (stolen-token detection).
"""
from __future__ import annotations

from datetime import timedelta
import re
import uuid

from fastapi import APIRouter, Cookie, Depends, Header, Request, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select, update

from app import models as m
from app.config import get_settings
from app.db import RLSContext, session_for
from app.deps import Principal, api_error, client_ip, current_principal_any
from app.security import (
    create_access_token,
    create_mfa_token,
    decode_token,
    decrypt,
    encrypt,
    hash_password,
    new_token,
    new_totp_secret,
    password_problems,
    token_hash,
    totp_uri,
    verify_password,
    verify_totp,
)
from app.services.common import RateLimiter, audit, enqueue

router = APIRouter(prefix="/api/auth", tags=["auth"])
REFRESH_COOKIE = "tp_refresh"
TERMS_VERSION = "2026-12"
RISK_VERSION = "2026-12"

_cfg = get_settings()
login_limiter = RateLimiter(_cfg.auth_rate_limit, _cfg.auth_rate_window_seconds)
mfa_limiter = RateLimiter(_cfg.auth_rate_limit, _cfg.auth_rate_window_seconds)
signup_limiter = RateLimiter(5, 3600)
MAX_FAILED_LOGINS = 8
LOCK_MINUTES = 15


def _limit(limiter: RateLimiter, key: str) -> None:
    if not limiter.allow(key):
        raise api_error(429, "RATE_LIMITED", "Too many attempts. Please wait a minute and try again.")


def _set_refresh_cookie(response: Response, token: str) -> None:
    s = get_settings()
    response.set_cookie(
        REFRESH_COOKIE, token, max_age=s.refresh_token_days * 86400, httponly=True, secure=s.cookie_secure,
        samesite=s.cookie_samesite, domain=s.cookie_domain or None, path="/api/auth",
    )


def _clear_refresh_cookie(response: Response) -> None:
    s = get_settings()
    response.delete_cookie(REFRESH_COOKIE, path="/api/auth", domain=s.cookie_domain or None)


async def _issue_session(s, response: Response, user: m.User, amr: list[str], request: Request,
                         family: uuid.UUID | None = None) -> dict:
    token = new_token()
    s.add(m.RefreshSession(
        user_id=user.id, token_hash=token_hash(token), family_id=family or uuid.uuid4(), amr=",".join(amr),
        expires_at=m.utcnow() + timedelta(days=get_settings().refresh_token_days),
        user_agent=(request.headers.get("user-agent") or "")[:255], ip=client_ip(request),
    ))
    _set_refresh_cookie(response, token)
    return {"access_token": create_access_token(user.id, amr), "token_type": "bearer",
            "expires_in": get_settings().access_token_minutes * 60}


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=200)


@router.post("/login")
async def login(body: LoginIn, request: Request, response: Response):
    email = body.email.lower()
    _limit(login_limiter, f"{client_ip(request)}:{email}")
    async with session_for(RLSContext.system()) as s:
        user = (await s.execute(select(m.User).where(m.User.email == email))).scalar_one_or_none()
        if user and user.locked_until and user.locked_until > m.utcnow():
            raise api_error(429, "ACCOUNT_LOCKED", "Too many failed sign-ins. Try again in 15 minutes.")
        if not verify_password(body.password, user.password_hash if user else None):
            if user:
                user.failed_logins += 1
                if user.failed_logins >= MAX_FAILED_LOGINS:
                    user.locked_until = m.utcnow() + timedelta(minutes=LOCK_MINUTES)
                    user.failed_logins = 0
                    await audit(s, "auth.locked", actor=user, ip=client_ip(request))
                await s.commit()
            raise api_error(401, "INVALID_CREDENTIALS", "Email or password is incorrect.")
        if user.status != "active":
            raise api_error(403, "ACCOUNT_SUSPENDED", "This account is suspended. Contact support.")
        user.failed_logins = 0
        if user.mfa_enabled:
            await s.commit()
            return {"mfa_required": True, "mfa_token": create_mfa_token(user.id)}
        user.last_login_at = m.utcnow()
        await audit(s, "auth.login", actor=user, ip=client_ip(request))
        out = await _issue_session(s, response, user, ["pwd"], request)
        await s.commit()
        return out


class MfaVerifyIn(BaseModel):
    mfa_token: str
    code: str = Field(min_length=6, max_length=8)


@router.post("/mfa/verify")
async def mfa_verify(body: MfaVerifyIn, request: Request, response: Response):
    try:
        uid = uuid.UUID(decode_token(body.mfa_token, "mfa")["sub"])
    except Exception:
        raise api_error(401, "MFA_TOKEN_INVALID", "Your sign-in step expired. Please sign in again.")
    _limit(mfa_limiter, f"mfa:{uid}")
    async with session_for(RLSContext.system()) as s:
        user = await s.get(m.User, uid)
        secret = decrypt(user.mfa_secret_enc) if user and user.mfa_secret_enc else None
        if not user or not secret or not verify_totp(secret, body.code):
            if user:
                await audit(s, "auth.mfa_failed", actor=user, ip=client_ip(request))
                await s.commit()
            raise api_error(401, "MFA_INVALID", "That code is not valid. Check your authenticator app.")
        user.last_login_at = m.utcnow()
        await audit(s, "auth.login", actor=user, data={"mfa": True}, ip=client_ip(request))
        out = await _issue_session(s, response, user, ["pwd", "mfa"], request)
        await s.commit()
        return out


@router.post("/mfa/setup")
async def mfa_setup(p: Principal = Depends(current_principal_any)):
    """Start enrolment: returns a secret + otpauth URI (shown as QR in the app)."""
    secret = new_totp_secret()
    async with session_for(RLSContext.system()) as s:
        user = await s.get(m.User, p.user_id)
        if user.mfa_enabled:
            raise api_error(409, "MFA_ALREADY_ENABLED", "Two-factor authentication is already on.")
        user.mfa_secret_enc = encrypt(secret)
        await s.commit()
    return {"secret": secret, "otpauth_uri": totp_uri(secret, p.user.email)}


class MfaConfirmIn(BaseModel):
    code: str = Field(min_length=6, max_length=8)


@router.post("/mfa/confirm")
async def mfa_confirm(body: MfaConfirmIn, request: Request, response: Response,
                      p: Principal = Depends(current_principal_any)):
    async with session_for(RLSContext.system()) as s:
        user = await s.get(m.User, p.user_id)
        secret = decrypt(user.mfa_secret_enc) if user.mfa_secret_enc else None
        if not secret or not verify_totp(secret, body.code):
            raise api_error(422, "MFA_INVALID", "That code is not valid. Try the newest code in your app.")
        user.mfa_enabled = True
        await audit(s, "auth.mfa_enabled", actor=user, ip=client_ip(request))
        out = await _issue_session(s, response, user, ["pwd", "mfa"], request)
        await s.commit()
        return out


@router.post("/refresh")
async def refresh(request: Request, response: Response,
                  tp_refresh: str | None = Cookie(default=None),
                  x_requested_with: str | None = Header(default=None)):
    if x_requested_with != "tradepulsar":  # CSRF guard for this cookie-authenticated POST
        raise api_error(403, "CSRF", "Missing request header.")
    if not tp_refresh:
        raise api_error(401, "NO_SESSION", "Please sign in.")
    async with session_for(RLSContext.system()) as s:
        sess = (await s.execute(
            select(m.RefreshSession).where(m.RefreshSession.token_hash == token_hash(tp_refresh)).with_for_update()
        )).scalar_one_or_none()
        if sess is None or sess.expires_at <= m.utcnow():
            _clear_refresh_cookie(response)
            raise api_error(401, "NO_SESSION", "Your session has expired. Please sign in again.")
        if sess.revoked_at is not None:
            # A rotated token was used again: treat as theft, end the whole family.
            await s.execute(update(m.RefreshSession).where(m.RefreshSession.family_id == sess.family_id,
                                                           m.RefreshSession.revoked_at.is_(None)).values(revoked_at=m.utcnow()))
            await audit(s, "auth.refresh_reuse", actor=None, data={"user_id": str(sess.user_id)}, ip=client_ip(request))
            await s.commit()
            _clear_refresh_cookie(response)
            raise api_error(401, "SESSION_REVOKED", "Your session was ended for security. Please sign in again.")
        user = await s.get(m.User, sess.user_id)
        if user is None or user.status != "active":
            raise api_error(401, "NO_SESSION", "Please sign in.")
        sess.revoked_at = m.utcnow()
        out = await _issue_session(s, response, user, sess.amr.split(","), request, family=sess.family_id)
        await s.commit()
        return out


@router.post("/logout")
async def logout(response: Response, tp_refresh: str | None = Cookie(default=None)):
    if tp_refresh:
        async with session_for(RLSContext.system()) as s:
            await s.execute(update(m.RefreshSession).where(m.RefreshSession.token_hash == token_hash(tp_refresh))
                            .values(revoked_at=m.utcnow()))
            await s.commit()
    _clear_refresh_cookie(response)
    return {"ok": True}


@router.get("/me")
async def me(p: Principal = Depends(current_principal_any)):
    tenant = None
    if p.tenant_id:
        async with session_for(RLSContext.system()) as s:
            t = await s.get(m.Tenant, p.tenant_id)
            tenant = {"id": str(t.id), "name": t.name, "status": t.status, "publishing_mode": t.publishing_mode}
    return {
        "user": {"id": str(p.user.id), "email": p.user.email, "full_name": p.user.full_name, "phone": p.user.phone,
                 "mfa_enabled": p.user.mfa_enabled},
        "kind": p.kind, "member_role": p.member_role, "member_status": p.member_status,
        "can_publish": p.can_publish, "tenant": tenant,
        "mfa_required": p.requires_mfa and get_settings().require_mfa_for_privileged,
        "mfa_satisfied": p.mfa_satisfied,
    }


class PasswordChangeIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=10, max_length=128)


@router.post("/password")
async def change_password(body: PasswordChangeIn, request: Request, p: Principal = Depends(current_principal_any)):
    if (err := password_problems(body.new_password)):
        raise api_error(422, "WEAK_PASSWORD", err)
    async with session_for(RLSContext.system()) as s:
        user = await s.get(m.User, p.user_id)
        if not verify_password(body.current_password, user.password_hash):
            raise api_error(422, "WRONG_PASSWORD", "Your current password is incorrect.")
        user.password_hash = hash_password(body.new_password)
        await s.execute(update(m.RefreshSession).where(m.RefreshSession.user_id == user.id,
                                                       m.RefreshSession.revoked_at.is_(None)).values(revoked_at=m.utcnow()))
        await audit(s, "auth.password_changed", actor=user, ip=client_ip(request))
        await s.commit()
    return {"ok": True}


# --- sub-broker application ------------------------------------------------------


class BrokerApplyIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    phone: str | None = Field(default=None, max_length=32)
    password: str = Field(min_length=10, max_length=128)
    business_name: str = Field(min_length=2, max_length=120)
    registration_type: str = Field(default="NONE", pattern="^(SEBI_RA|SEBI_IA|OTHER|NONE)$")
    registration_number: str | None = Field(default=None, max_length=64)
    accept_terms: bool


def _slugify(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:40] or "broker"
    return f"{base}-{uuid.uuid4().hex[:6]}"


@router.post("/broker-application", status_code=201)
async def broker_apply(body: BrokerApplyIn, request: Request):
    _limit(signup_limiter, f"apply:{client_ip(request)}")
    if not body.accept_terms:
        raise api_error(422, "TERMS_REQUIRED", "Please accept the terms to continue.")
    if (err := password_problems(body.password)):
        raise api_error(422, "WEAK_PASSWORD", err)
    email = body.email.lower()
    async with session_for(RLSContext.system()) as s:
        if (await s.execute(select(m.User.id).where(m.User.email == email))).first():
            raise api_error(409, "EMAIL_TAKEN", "An account with this email already exists. Sign in instead.")
        user = m.User(email=email, full_name=body.full_name.strip(), phone=body.phone, password_hash=hash_password(body.password))
        tenant = m.Tenant(name=body.business_name.strip(), slug=_slugify(body.business_name), status="pending",
                          contact_email=email, contact_phone=body.phone)
        s.add_all([user, tenant])
        await s.flush()
        s.add(m.TenantMember(tenant_id=tenant.id, user_id=user.id, role="owner", status="active", can_publish=True))
        s.add(m.PublisherAuthorization(tenant_id=tenant.id, registration_type=body.registration_type,
                                       registration_number=body.registration_number, holder_name=body.business_name))
        s.add(m.Subscription(tenant_id=tenant.id, plan="trial", max_clients=50, status="trial"))
        s.add(m.Consent(user_id=user.id, tenant_id=tenant.id, kind="terms", version=TERMS_VERSION, ip=client_ip(request),
                        user_agent=(request.headers.get("user-agent") or "")[:255]))
        await audit(s, "broker.applied", actor=user, tenant_id=tenant.id, target_type="tenant", target_id=tenant.id,
                    ip=client_ip(request))
        await s.commit()
    return {"ok": True, "message": "Application received. Sign in to set up two-factor authentication. "
                                   "Trade Pulsar will review your application."}


# --- invitations ------------------------------------------------------------------


@router.get("/invitations/{token}")
async def get_invitation(token: str):
    async with session_for(RLSContext.system()) as s:
        inv = (await s.execute(select(m.Invitation).where(m.Invitation.token_hash == token_hash(token)))).scalar_one_or_none()
        if inv is None or inv.status != "pending" or inv.expires_at <= m.utcnow():
            raise api_error(404, "INVITE_INVALID", "This invitation link is invalid or has expired. Ask your sub-broker for a new one.")
        tenant = await s.get(m.Tenant, inv.tenant_id)
    return {"email": inv.email, "full_name": inv.full_name, "role": inv.role, "broker_name": tenant.name,
            "risk_disclosure": tenant.default_risk_disclosure or _risk_text(), "terms_version": TERMS_VERSION,
            "risk_version": RISK_VERSION}


def _risk_text() -> str:
    from app.services.signals import DEFAULT_RISK_DISCLOSURE
    return DEFAULT_RISK_DISCLOSURE


class AcceptInviteIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    password: str = Field(min_length=10, max_length=128)
    phone: str | None = Field(default=None, max_length=32)
    accept_terms: bool
    accept_risk_disclosure: bool


@router.post("/invitations/{token}/accept")
async def accept_invitation(token: str, body: AcceptInviteIn, request: Request, response: Response):
    _limit(signup_limiter, f"invite:{client_ip(request)}")
    if not (body.accept_terms and body.accept_risk_disclosure):
        raise api_error(422, "CONSENT_REQUIRED", "Please accept the terms and the risk disclosure to continue.")
    if (err := password_problems(body.password)):
        raise api_error(422, "WEAK_PASSWORD", err)
    async with session_for(RLSContext.system()) as s:
        inv = (await s.execute(select(m.Invitation).where(m.Invitation.token_hash == token_hash(token)).with_for_update())).scalar_one_or_none()
        if inv is None or inv.status != "pending" or inv.expires_at <= m.utcnow():
            raise api_error(404, "INVITE_INVALID", "This invitation link is invalid or has expired.")
        if (await s.execute(select(m.User.id).where(m.User.email == inv.email))).first():
            raise api_error(409, "EMAIL_TAKEN", "An account with this email already exists. Ask your sub-broker to contact support.")
        tenant = await s.get(m.Tenant, inv.tenant_id)
        if inv.role == "client":
            count = (await s.execute(select(func.count()).select_from(m.TenantMember).where(
                m.TenantMember.tenant_id == tenant.id, m.TenantMember.role == "client"))).scalar_one()
            if count >= tenant.max_clients:
                raise api_error(409, "CLIENT_LIMIT", "Your sub-broker's plan has no free client seats. Please contact them.")
        user = m.User(email=inv.email, full_name=body.full_name.strip(), phone=body.phone or inv.phone,
                      password_hash=hash_password(body.password))
        s.add(user)
        await s.flush()
        # Clients wait for the broker's approval; staff are active at once.
        status = "pending" if inv.role == "client" else "active"
        s.add(m.TenantMember(tenant_id=tenant.id, user_id=user.id, role=inv.role, status=status))
        if inv.role == "client":
            s.add(m.ClientProfile(user_id=user.id, tenant_id=tenant.id))
            for gid in inv.group_ids or []:
                g = await s.get(m.ClientGroup, uuid.UUID(gid))
                if g and g.tenant_id == tenant.id:
                    s.add(m.GroupMember(tenant_id=tenant.id, group_id=g.id, user_id=user.id, added_by=inv.invited_by))
        ua = (request.headers.get("user-agent") or "")[:255]
        s.add(m.Consent(user_id=user.id, tenant_id=tenant.id, kind="terms", version=TERMS_VERSION, ip=client_ip(request), user_agent=ua))
        s.add(m.Consent(user_id=user.id, tenant_id=tenant.id, kind="risk_disclosure", version=RISK_VERSION, ip=client_ip(request), user_agent=ua))
        inv.status, inv.accepted_at, inv.accepted_user_id = "accepted", m.utcnow(), user.id
        await audit(s, "invitation.accepted", actor=user, tenant_id=tenant.id, target_type="invitation", target_id=inv.id,
                    ip=client_ip(request))
        await enqueue(s, "ACCOUNT_UPDATE", {
            "user_id": str(inv.invited_by), "title": f"{user.full_name} accepted your invitation",
            "body": "Review and approve them in Clients." if inv.role == "client" else "They can sign in now.",
            "link": "/broker/clients", "dedupe_key": f"invite:{inv.id}:accepted",
        }, f"invite:{inv.id}:accepted", tenant.id)
        out = await _issue_session(s, response, user, ["pwd"], request)
        await s.commit()
    return out
