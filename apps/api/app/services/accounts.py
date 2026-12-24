"""Passwords, one-time links, sessions and the start of a new installation."""
from __future__ import annotations

import base64
from datetime import timedelta
import logging
import secrets
import uuid

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app import models as m
from app.config import get_settings
from app.db import RLSContext, session_for
from app.security import decrypt, encrypt, make_password_hash, new_token, token_hash
from app.services import email
from app.services.common import enqueue

logger = logging.getLogger(__name__)
# Rows of a session that is over. Without `replaced_by`, the minute for two tabs no longer applies to its older cookies.
ENDED = {"revoked_at": func.coalesce(m.RefreshSession.revoked_at, func.now()), "replaced_by": None}
LIFETIME = {"reset": timedelta(minutes=60), "verify": timedelta(days=7)}


async def new_link(s, user_id: uuid.UUID, kind: str, lifetime: timedelta | None = None) -> str:
    """The address of the page. Only the newest link of a kind works."""
    token = new_token()
    await s.execute(delete(m.OneTimeLink).where(m.OneTimeLink.user_id == user_id, m.OneTimeLink.kind == kind))
    s.add(m.OneTimeLink(user_id=user_id, kind=kind, token_hash=token_hash(token), expires_at=m.utcnow() + (lifetime or LIFETIME[kind])))
    return email.url(f"/{kind}/{token}")


async def find_link(s, token: str, kind: str) -> tuple[m.OneTimeLink, m.User] | None:
    row = (await s.execute(select(m.OneTimeLink, m.User).join(m.User, m.User.id == m.OneTimeLink.user_id).where(
        m.OneTimeLink.token_hash == token_hash(token), m.OneTimeLink.kind == kind, m.OneTimeLink.expires_at > m.utcnow())
        .with_for_update())).first()
    return tuple(row) if row and row[1].status == "active" else None


async def end_sessions(s, user: m.User, keep: uuid.UUID | None = None) -> None:
    """Sign out everywhere, except on the device whose session family is `keep`."""
    R = m.RefreshSession
    await s.execute(update(R).where(R.user_id == user.id, *([R.family_id != keep] if keep else [])).values(**ENDED))
    user.tokens_after = m.utcnow()


async def set_password(s, user: m.User, password: str, keep: uuid.UUID | None = None) -> None:
    user.password_hash = await make_password_hash(password)
    user.failed_logins, user.locked_until = 0, None
    await s.execute(delete(m.OneTimeLink).where(m.OneTimeLink.user_id == user.id, m.OneTimeLink.kind == "reset"))
    await end_sessions(s, user, keep)


async def alert(s, user: m.User, title: str, text: str) -> None:
    """Email about the safety of an account. Sent by the worker, so it also goes out when the request ends in an error."""
    key = f"alert:{user.id}:{m.utcnow().timestamp()}"
    await enqueue(s, "EMAIL", {"user_id": str(user.id), "kind": "alert", "title": title, "lines": [text],
                               "note": "If this was not you, choose a new password at once.", "button": ["Choose a new password", "/forgot"]}, key)


async def email_verification(user_id: uuid.UUID) -> bool:
    """Send (again) the link that confirms the address."""
    async with session_for(RLSContext.system()) as s:
        user = await s.get(m.User, user_id)
        if user is None or user.email_verified_at or not get_settings().email_enabled:
            return False
        link = await new_link(s, user.id, "verify")
        await s.commit()
    return await email.send_verify(user, link)


# --- a new installation ------------------------------------------------------------------


async def prepare() -> None:
    """At every start: push keys, and the first admin if there is none."""
    st = get_settings()
    if not st.push_enabled:
        st.vapid_private_key, st.vapid_public_key = await _push_keys()
    if st.admin_email:
        await first_admin(st.admin_email.strip().lower())


async def _push_keys() -> tuple[str, str]:
    async with session_for(RLSContext.system()) as s:
        row = await s.get(m.AppSecret, "vapid")
        if row is None:
            key = ec.generate_private_key(ec.SECP256R1())
            b64 = lambda raw: base64.urlsafe_b64encode(raw).rstrip(b"=").decode()  # noqa: E731
            private = b64(key.private_numbers().private_value.to_bytes(32, "big"))
            public = b64(key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint))
            # Two servers may start at the same moment: the first pair stays.
            await s.execute(pg_insert(m.AppSecret).values(name="vapid", value_enc=encrypt(f"{private} {public}"), created_at=m.utcnow())
                            .on_conflict_do_nothing())
            await s.commit()
            row = (await s.execute(select(m.AppSecret).where(m.AppSecret.name == "vapid").execution_options(populate_existing=True))).scalar_one()
        value = decrypt(row.value_enc)
    if value is None:
        logger.error("the stored push keys cannot be read: ENCRYPTION_KEY changed")
        return "", ""
    private, public = value.split()
    return private, public


async def first_admin(address: str) -> None:
    async with session_for(RLSContext.system()) as s:
        admins = (await s.execute(select(m.User).where(m.User.platform_role == "admin"))).scalars().all()
        user = next((u for u in admins if u.email == address), None)
        if admins and (user is None or user.last_login_at):
            return
        if user is None:
            if (await s.execute(select(m.User.id).where(m.User.email == address))).first():
                logger.error("ADMIN_EMAIL belongs to an AP or a client. Use another address for the first admin.")
                return
            user = m.User(email=address, full_name="Platform admin", password_hash=await make_password_hash(secrets.token_urlsafe(32)), platform_role="admin")
            s.add(user)
            await s.flush()
            s.add(m.AuditLog(action="admin.created", actor_email="start-up", target_type="user", target_id=str(user.id)))
        link = await new_link(s, user.id, "reset", timedelta(hours=24))
        await s.commit()
    if not await email.send_reset(user, link, 24 * 60):
        # Only the owner of the server can read its log.
        logger.warning("No email could be sent. First admin %s: choose a password at %s (works for 24 hours)", address, link)
