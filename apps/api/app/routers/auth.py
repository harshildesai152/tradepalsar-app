"""Authentication: password + TOTP MFA, rotating refresh sessions, onboarding, password reset.

Access token (15 min) is returned in the body and kept in memory by the app.
Refresh token is an opaque random string in an httpOnly cookie, stored only as
a SHA-256 hash, rotated on every use. Re-use of a rotated token revokes the
whole session family (stolen-token detection), except in the first minute: two tabs
opened together send the same cookie, and that must not sign anyone out.
"""
from __future__ import annotations

from datetime import timedelta
import json
import re
import uuid

from fastapi import APIRouter, BackgroundTasks, Cookie, Depends, Header, Request, Response
from pydantic import BaseModel, EmailStr, Field, JsonValue
from sqlalchemy import func, select, update

from app import models as m
from app.config import get_settings
from app.db import RLSContext, session_for
from app.deps import Principal, api_error, client_ip, current_principal, current_principal_any
from app.security import (
    create_access_token,
    create_mfa_token,
    decode_token,
    decrypt,
    encrypt,
    make_password_hash,
    new_recovery_codes,
    new_token,
    new_totp_secret,
    password_problems,
    recovery_hash,
    token_hash,
    totp_step,
    totp_uri,
    password_matches,
)
from app.services import accounts, email as mail
from app.services.chat import sync_group_members, sync_team
from app.services.common import RateLimiter, Typed, audit, enqueue
from app.services.realtime import manager

router = APIRouter(prefix="/api/auth", tags=["auth"])
REFRESH_COOKIE = "tp_refresh"
TERMS_VERSION = "2026-12"
RISK_VERSION = "2026-12"

_cfg = get_settings()
login_limiter = RateLimiter(_cfg.auth_rate_limit, _cfg.auth_rate_window_seconds)
mfa_limiter = RateLimiter(_cfg.auth_rate_limit, _cfg.auth_rate_window_seconds)
signup_limiter = RateLimiter(40, 3600)  # an AP may help a room full of clients on one Wi-Fi
forgot_limiter = RateLimiter(4, 3600)
MAX_FAILED_LOGINS = 8
LOCK_MINUTES = 15
SAME_MOMENT = timedelta(seconds=60)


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


def _wrong(user: m.User) -> bool:
    """Count a wrong password or code. True when this one locks the account."""
    user.failed_logins += 1
    if user.failed_logins < MAX_FAILED_LOGINS:
        return False
    user.failed_logins, user.locked_until = 0, m.utcnow() + timedelta(minutes=LOCK_MINUTES)
    return True


def _check_lock(user: m.User) -> None:
    if user.locked_until and user.locked_until > m.utcnow():
        raise api_error(429, "ACCOUNT_LOCKED", "Too many failed sign-ins. Try again in 15 minutes.")


async def _family(s, token: str | None) -> uuid.UUID | None:
    """The session this browser is in."""
    if not token:
        return None
    return (await s.execute(select(m.RefreshSession.family_id).where(m.RefreshSession.token_hash == token_hash(token)))).scalar_one_or_none()


async def _issue_session(s, response: Response, user: m.User, amr: list[str], request: Request,
                         family: uuid.UUID | None = None, after: m.RefreshSession | None = None) -> dict:
    token, new_id = new_token(), uuid.uuid4()
    if after is not None:
        after.replaced_by = new_id
    s.add(m.RefreshSession(
        id=new_id, user_id=user.id, token_hash=token_hash(token), family_id=family or uuid.uuid4(), amr=",".join(amr),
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
        # With two-factor on, wrong passwords do not lock the account: otherwise anyone who knows an AP's address could
        # keep them out during market hours. There, wrong codes lock it, and those need the right password first.
        lockable = user is not None and not user.mfa_enabled
        if lockable:
            _check_lock(user)
        await s.commit()  # give the connection back: checking a password takes long
        if not await password_matches(body.password, user.password_hash if user else None):
            if lockable:
                user = await s.get(m.User, user.id, with_for_update=True, populate_existing=True)  # tries side by side all count
                if _wrong(user):
                    await audit(s, "auth.locked", actor=user, ip=client_ip(request))
                await s.commit()
            raise api_error(401, "INVALID_CREDENTIALS", "Email or password is incorrect.")
        if user.status != "active":
            raise api_error(403, "ACCOUNT_SUSPENDED", "This account is suspended. Contact support.")
        if user.mfa_enabled:
            return {"mfa_required": True, "mfa_token": create_mfa_token(user.id)}
        user.failed_logins, user.last_login_at = 0, m.utcnow()
        await audit(s, "auth.login", actor=user, ip=client_ip(request))
        out = await _issue_session(s, response, user, ["pwd"], request)
        await s.commit()
        return out


class MfaVerifyIn(BaseModel):
    mfa_token: str
    code: str = Field(min_length=6, max_length=16)  # 6 digits, or a recovery code


@router.post("/mfa/verify")
async def mfa_verify(body: MfaVerifyIn, request: Request, response: Response):
    try:
        uid = uuid.UUID(decode_token(body.mfa_token, "mfa")["sub"])
    except Exception:
        raise api_error(401, "MFA_TOKEN_INVALID", "Your sign-in step expired. Please sign in again.")
    _limit(mfa_limiter, f"mfa:{uid}")
    async with session_for(RLSContext.system()) as s:
        user = await s.get(m.User, uid, with_for_update=True)
        if user is None or user.status != "active":
            raise api_error(401, "MFA_TOKEN_INVALID", "Please sign in again.")
        _check_lock(user)
        secret = decrypt(user.mfa_secret_enc) if user.mfa_secret_enc else None
        step = totp_step(secret, body.code, user.mfa_last_step) if secret else None
        recovery = recovery_hash(body.code) if step is None and len(body.code.strip()) > 8 else None
        if step is None and recovery not in (user.recovery_codes or []):
            if _wrong(user):
                await accounts.alert(s, user, "Your account was locked for 15 minutes", "Someone entered your password, and then a wrong code 8 times.")
            await audit(s, "auth.mfa_failed", actor=user, ip=client_ip(request))
            await s.commit()
            raise api_error(401, "MFA_INVALID", "That code is not valid. Wait for the next code in your authenticator app.")
        if step is None:
            user.recovery_codes = [c for c in user.recovery_codes if c != recovery]
            await accounts.alert(s, user, "A recovery code was used",
                                 f"Someone signed in to your account with a recovery code. {len(user.recovery_codes)} are left.")
        else:
            user.mfa_last_step = step
        user.failed_logins, user.last_login_at = 0, m.utcnow()
        await audit(s, "auth.login", actor=user, data={"mfa": "recovery" if step is None else True}, ip=client_ip(request))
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
        if user.mfa_enabled:
            raise api_error(409, "MFA_ALREADY_ENABLED", "Two-factor authentication is already on.")
        secret = decrypt(user.mfa_secret_enc) if user.mfa_secret_enc else None
        step = totp_step(secret, body.code) if secret else None
        if step is None:
            raise api_error(422, "MFA_INVALID", "That code is not valid. Try the newest code in your app.")
        codes = new_recovery_codes()
        user.mfa_enabled, user.mfa_last_step, user.recovery_codes = True, step, [recovery_hash(c) for c in codes]
        await audit(s, "auth.mfa_enabled", actor=user, ip=client_ip(request))
        out = await _issue_session(s, response, user, ["pwd", "mfa"], request)
        await s.commit()
        return {**out, "recovery_codes": codes}


class PasswordIn(BaseModel):
    password: str = Field(max_length=128)


@router.post("/mfa/recovery-codes")
async def renew_recovery_codes(body: PasswordIn, request: Request, p: Principal = Depends(current_principal)):
    """New codes; the old ones stop working."""
    _limit(mfa_limiter, f"mfa:{p.user_id}")
    codes = new_recovery_codes()
    async with session_for(RLSContext.system()) as s:
        user = await s.get(m.User, p.user_id)
        if not user.mfa_enabled:
            raise api_error(409, "MFA_OFF", "Turn on two-factor authentication first.")
        if not await password_matches(body.password, user.password_hash):
            raise api_error(422, "WRONG_PASSWORD", "Your password is incorrect.")
        user.recovery_codes = [recovery_hash(c) for c in codes]
        await audit(s, "auth.recovery_codes", actor=user, ip=client_ip(request))
        await s.commit()
    return {"recovery_codes": codes}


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
        twin = sess.revoked_at is not None and sess.replaced_by is not None and m.utcnow() - sess.revoked_at < SAME_MOMENT
        if sess.revoked_at is not None and not twin:
            # A rotated token was used again: treat as theft, end the whole family.
            # When no token of the family is alive, this is only a device that was signed out before.
            R = m.RefreshSession
            alive = (await s.execute(select(R.id).where(R.family_id == sess.family_id, R.revoked_at.is_(None)).limit(1))).first()
            if alive:
                await s.execute(update(R).where(R.family_id == sess.family_id).values(**accounts.ENDED))
                await audit(s, "auth.refresh_reuse", actor=None, data={"user_id": str(sess.user_id)}, ip=client_ip(request))
                await s.commit()
            _clear_refresh_cookie(response)
            raise api_error(401, "SESSION_REVOKED", "Your session was ended for security. Please sign in again.")
        user = await s.get(m.User, sess.user_id)
        if user is None or user.status != "active":
            raise api_error(401, "NO_SESSION", "Please sign in.")
        if not twin:
            sess.revoked_at = m.utcnow()
        out = await _issue_session(s, response, user, sess.amr.split(","), request, family=sess.family_id, after=sess)
        await s.commit()
        return out


@router.post("/logout")
async def logout(response: Response, tp_refresh: str | None = Cookie(default=None)):
    if tp_refresh:
        async with session_for(RLSContext.system()) as s:
            family = await _family(s, tp_refresh)
            await s.execute(update(m.RefreshSession).where(m.RefreshSession.family_id == family).values(**accounts.ENDED))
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
                 "mfa_enabled": p.user.mfa_enabled, "email_verified": p.user.email_verified_at is not None,
                 "recovery_codes_left": len(p.user.recovery_codes or []), "ui": p.user.ui or {}},
        "kind": p.kind, "member_role": p.member_role, "member_status": p.member_status,
        "can_publish": p.can_publish, "tenant": tenant,
        "mfa_required": p.requires_mfa and get_settings().require_mfa_for_privileged,
        "mfa_satisfied": p.mfa_satisfied,
    }


def _strong(password: str) -> None:
    if (err := password_problems(password)):
        raise api_error(422, "WEAK_PASSWORD", err)


class PasswordChangeIn(BaseModel):
    current_password: str = Field(max_length=128)
    new_password: str = Field(min_length=10, max_length=128)


@router.post("/password")
async def change_password(body: PasswordChangeIn, request: Request, p: Principal = Depends(current_principal_any),
                          tp_refresh: str | None = Cookie(default=None)):
    """Stays signed in here; every other device is signed out."""
    _limit(login_limiter, f"change:{p.user_id}")
    _strong(body.new_password)
    async with session_for(RLSContext.system()) as s:
        user = await s.get(m.User, p.user_id)
        if not await password_matches(body.current_password, user.password_hash):
            raise api_error(422, "WRONG_PASSWORD", "Your current password is incorrect.")
        await accounts.set_password(s, user, body.new_password, keep=await _family(s, tp_refresh))
        await accounts.alert(s, user, "Your password was changed", "The password of your account was changed just now.")
        await audit(s, "auth.password_changed", actor=user, ip=client_ip(request))
        await s.commit()
    await manager.disconnect(user.id)
    return {"ok": True, "access_token": create_access_token(user.id, list(p.amr))}


class ForgotIn(BaseModel):
    email: EmailStr


@router.post("/password/forgot", status_code=202)
async def forgot_password(body: ForgotIn, request: Request, later: BackgroundTasks):
    """The answer is the same whether or not the address has an account."""
    if not get_settings().email_enabled:
        raise api_error(503, "EMAIL_OFF", "Emails are not set up yet. Ask Trade Pulsar for a link to choose a new password.")
    address, ip = body.email.lower(), client_ip(request)
    _limit(forgot_limiter, f"forgot:{address}")
    _limit(signup_limiter, f"forgot:{ip}")

    async def work() -> None:
        async with session_for(RLSContext.system()) as s:
            user = (await s.execute(select(m.User).where(m.User.email == address, m.User.status == "active"))).scalar_one_or_none()
            if user is None:
                return
            link = await accounts.new_link(s, user.id, "reset")
            await audit(s, "auth.reset_asked", actor=user, ip=ip)
            await s.commit()
        await mail.send_reset(user, link, 60)

    later.add_task(work)
    return {"ok": True}


async def _link(s, token: str, kind: str) -> tuple[m.OneTimeLink, m.User]:
    found = await accounts.find_link(s, token, kind)
    if found is None:
        raise api_error(404, "LINK_INVALID", "This link has ended or was used before. Ask for a new one.")
    return found


@router.get("/password/reset/{token}")
async def reset_info(token: str):
    async with session_for(RLSContext.system()) as s:
        _, user = await _link(s, token, "reset")
        name, _, domain = user.email.partition("@")
        return {"email": f"{name[:2]}{'•' * max(2, len(name) - 2)}@{domain}"}


class ResetIn(BaseModel):
    token: str = Field(max_length=100)
    new_password: str = Field(min_length=10, max_length=128)


@router.post("/password/reset")
async def reset_password(body: ResetIn, request: Request):
    """Then the person signs in as usual, with the second factor if it is on."""
    _strong(body.new_password)
    async with session_for(RLSContext.system()) as s:
        _, user = await _link(s, body.token, "reset")
        await accounts.set_password(s, user, body.new_password)
        user.email_verified_at = user.email_verified_at or m.utcnow()  # the link was in this mailbox
        await accounts.alert(s, user, "Your password was changed", "A new password was chosen for your account with a link from an email.")
        await audit(s, "auth.password_reset", actor=user, ip=client_ip(request))
        await s.commit()
    await manager.disconnect(user.id)
    return {"ok": True}


class TokenIn(BaseModel):
    token: str = Field(max_length=100)


@router.post("/email/confirm")
async def confirm_email(body: TokenIn, request: Request):
    async with session_for(RLSContext.system()) as s:
        link, user = await _link(s, body.token, "verify")
        user.email_verified_at = user.email_verified_at or m.utcnow()
        await s.delete(link)
        await audit(s, "auth.email_confirmed", actor=user, ip=client_ip(request))
        await s.commit()
    return {"ok": True}


@router.post("/email/send-link")
async def resend_confirmation(p: Principal = Depends(current_principal_any)):
    if not get_settings().email_enabled:
        raise api_error(503, "EMAIL_OFF", "Emails are not set up yet.")
    _limit(forgot_limiter, f"verify:{p.user_id}")
    if not p.user.email_verified_at and not await accounts.email_verification(p.user_id):
        raise api_error(502, "EMAIL_FAILED", "The email could not be sent. Try again later.")
    return {"ok": True}


@router.get("/sessions")
async def sessions(p: Principal = Depends(current_principal_any), tp_refresh: str | None = Cookie(default=None)):
    """The devices that are signed in."""
    R = m.RefreshSession
    async with session_for(RLSContext.system()) as s:
        here = await _family(s, tp_refresh)
        rows = (await s.execute(select(R).where(R.user_id == p.user_id, R.revoked_at.is_(None), R.expires_at > m.utcnow())
                                .order_by(R.created_at.desc()))).scalars().all()
    newest = {r.family_id: r for r in reversed(rows)}
    return [{"id": str(f), "user_agent": r.user_agent, "ip": r.ip, "last_used": r.created_at, "here": f == here}
            for f, r in sorted(newest.items(), key=lambda x: x[1].created_at, reverse=True)]


@router.post("/sessions/end-others")
async def end_other_sessions(request: Request, p: Principal = Depends(current_principal_any), tp_refresh: str | None = Cookie(default=None)):
    async with session_for(RLSContext.system()) as s:
        user = await s.get(m.User, p.user_id)
        await accounts.end_sessions(s, user, keep=await _family(s, tp_refresh))
        await audit(s, "auth.others_signed_out", actor=user, ip=client_ip(request))
        await s.commit()
    await manager.disconnect(p.user_id)
    return {"ok": True, "access_token": create_access_token(p.user_id, list(p.amr))}


class UiIn(BaseModel):
    name: str = Field(pattern=r"^[a-z][a-z0-9:_\-]{1,40}$")
    value: JsonValue


@router.put("/ui")
async def keep_choice(body: UiIn, p: Principal = Depends(current_principal_any)):
    """A small display choice that follows the person to every device, such as a hidden list."""
    async with session_for(RLSContext.system()) as s:
        user = await s.get(m.User, p.user_id, with_for_update=True)
        ui = {**(user.ui or {}), body.name: body.value}
        if len(ui) > 40 or len(json.dumps(ui)) > 8000:
            raise api_error(413, "TOO_MUCH", "This can't be saved.")
        user.ui = ui
        await s.commit()
    return {"ok": True}


# --- AP application ---------------------------------------------------------------


class BrokerApplyIn(BaseModel):
    full_name: Typed = Field(min_length=2, max_length=120)
    email: EmailStr
    phone: str | None = Field(default=None, max_length=32)
    password: str = Field(min_length=10, max_length=128)
    business_name: Typed = Field(min_length=2, max_length=120)
    accept_terms: bool


def _slugify(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:40] or "broker"
    return f"{base}-{uuid.uuid4().hex[:6]}"


@router.post("/broker-application", status_code=201)
async def broker_apply(body: BrokerApplyIn, request: Request, later: BackgroundTasks):
    _limit(signup_limiter, f"apply:{client_ip(request)}")
    if not body.accept_terms:
        raise api_error(422, "TERMS_REQUIRED", "Please accept the terms to continue.")
    _strong(body.password)
    email = body.email.lower()
    async with session_for(RLSContext.system()) as s:
        if (await s.execute(select(m.User.id).where(m.User.email == email))).first():
            raise api_error(409, "EMAIL_TAKEN", "An account with this email already exists. Sign in instead.")
        user = m.User(email=email, full_name=body.full_name.strip(), phone=body.phone, password_hash=await make_password_hash(body.password))
        tenant = m.Tenant(name=body.business_name.strip(), slug=_slugify(body.business_name), status="pending",
                          contact_email=email, contact_phone=body.phone)
        s.add_all([user, tenant])
        await s.flush()
        s.add(m.TenantMember(tenant_id=tenant.id, user_id=user.id, role="owner", status="active", can_publish=True))
        s.add(m.Subscription(tenant_id=tenant.id, plan="trial", max_clients=50, status="trial"))
        s.add(m.Consent(user_id=user.id, tenant_id=tenant.id, kind="terms", version=TERMS_VERSION, ip=client_ip(request),
                        user_agent=(request.headers.get("user-agent") or "")[:255]))
        await audit(s, "broker.applied", actor=user, tenant_id=tenant.id, target_type="tenant", target_id=tenant.id,
                    ip=client_ip(request))
        await s.commit()
    later.add_task(accounts.email_verification, user.id)
    return {"ok": True, "message": "Application received. Sign in to set up two-factor authentication. "
                                   "Trade Pulsar will review your application."}


# --- invitations ------------------------------------------------------------------


@router.get("/invitations/{token}")
async def get_invitation(token: str):
    async with session_for(RLSContext.system()) as s:
        inv = (await s.execute(select(m.Invitation).where(m.Invitation.token_hash == token_hash(token)))).scalar_one_or_none()
        if inv is None or inv.status != "pending" or inv.expires_at <= m.utcnow():
            raise api_error(404, "INVITE_INVALID", "This invitation link is invalid or has expired. Ask your AP for a new one.")
        tenant = await s.get(m.Tenant, inv.tenant_id)
    return {"email": inv.email, "full_name": inv.full_name, "role": inv.role, "broker_name": tenant.name,
            "risk_disclosure": tenant.default_risk_disclosure or _risk_text(), "terms_version": TERMS_VERSION,
            "risk_version": RISK_VERSION}


def _risk_text() -> str:
    from app.services.signals import DEFAULT_RISK_DISCLOSURE
    return DEFAULT_RISK_DISCLOSURE


class AcceptInviteIn(BaseModel):
    full_name: Typed = Field(min_length=2, max_length=120)
    password: str = Field(min_length=10, max_length=128)
    phone: str | None = Field(default=None, max_length=32)
    accept_terms: bool
    accept_risk_disclosure: bool


@router.post("/invitations/{token}/accept")
async def accept_invitation(token: str, body: AcceptInviteIn, request: Request, response: Response, later: BackgroundTasks):
    _limit(signup_limiter, f"invite:{client_ip(request)}")
    if not (body.accept_terms and body.accept_risk_disclosure):
        raise api_error(422, "CONSENT_REQUIRED", "Please accept the terms and the risk disclosure to continue.")
    _strong(body.password)
    async with session_for(RLSContext.system()) as s:
        inv = (await s.execute(select(m.Invitation).where(m.Invitation.token_hash == token_hash(token)).with_for_update())).scalar_one_or_none()
        if inv is None or inv.status != "pending" or inv.expires_at <= m.utcnow():
            raise api_error(404, "INVITE_INVALID", "This invitation link is invalid or has expired.")
        if (await s.execute(select(m.User.id).where(m.User.email == inv.email))).first():
            raise api_error(409, "EMAIL_TAKEN", "An account with this email already exists. Sign in instead, or ask your AP to contact support.")
        tenant = await s.get(m.Tenant, inv.tenant_id)
        if inv.role == "client":
            count = (await s.execute(select(func.count()).select_from(m.TenantMember).where(
                m.TenantMember.tenant_id == tenant.id, m.TenantMember.role == "client"))).scalar_one()
            if count >= tenant.max_clients:
                raise api_error(409, "CLIENT_LIMIT", "Your AP has no free client seats. Please contact them.")
        user = m.User(email=inv.email, full_name=body.full_name.strip(), phone=body.phone or inv.phone,
                      password_hash=await make_password_hash(body.password), email_verified_at=m.utcnow() if inv.emailed else None)
        s.add(user)
        await s.flush()
        # Clients wait for the broker's approval; staff are active at once.
        status = "pending" if inv.role == "client" else "active"
        s.add(m.TenantMember(tenant_id=tenant.id, user_id=user.id, role=inv.role, status=status))
        if inv.role == "staff":
            await s.flush()
            await sync_team(s, tenant.id)
        if inv.role == "client":
            s.add(m.ClientProfile(user_id=user.id, tenant_id=tenant.id))
            for gid in inv.group_ids or []:
                g = await s.get(m.ClientGroup, uuid.UUID(gid))
                if g and g.tenant_id == tenant.id and g.archived_at is None:
                    s.add(m.GroupMember(tenant_id=tenant.id, group_id=g.id, user_id=user.id, added_by=inv.invited_by))
                    await s.flush()
                    await sync_group_members(s, g)
        ua = (request.headers.get("user-agent") or "")[:255]
        s.add(m.Consent(user_id=user.id, tenant_id=tenant.id, kind="terms", version=TERMS_VERSION, ip=client_ip(request), user_agent=ua))
        s.add(m.Consent(user_id=user.id, tenant_id=tenant.id, kind="risk_disclosure", version=RISK_VERSION, ip=client_ip(request), user_agent=ua))
        inv.status, inv.accepted_at, inv.accepted_user_id = "accepted", m.utcnow(), user.id
        await audit(s, "invitation.accepted", actor=user, tenant_id=tenant.id, target_type="invitation", target_id=inv.id,
                    ip=client_ip(request))
        await enqueue(s, "ACCOUNT_UPDATE", {
            "user_id": str(inv.invited_by), "title": f"{user.full_name} accepted your invitation",
            "body": "Approve them in your client list." if inv.role == "client" else "They can sign in now.",
            "link": "/open?page=clients", "event_type": "CLIENT_JOINED", "dedupe_key": f"invite:{inv.id}:accepted",
        }, f"invite:{inv.id}:accepted", tenant.id)
        out = await _issue_session(s, response, user, ["pwd"], request)
        await s.commit()
    if not user.email_verified_at:
        later.add_task(accounts.email_verification, user.id)
    return out
