"""Passwords, emails, devices, recovery codes, the first admin, and the AP's team."""
from contextlib import asynccontextmanager
from datetime import timedelta
import logging
import re
import uuid

import httpx
import pytest
from sqlalchemy import func, select, update

from app import models as m
from app.config import get_settings
from app.db import RLSContext, session_for
from app.main import app
from app.routers import auth
from app.services import accounts, email, storage
from app.services.outbox import process_outbox_once
from conftest import PASSWORD, Actor, enrol_mfa, make_admin, make_broker, make_client, new_code

NEW = "An0therPassw0rd!"
CSRF = {"X-Requested-With": "tradepulsar"}


@pytest.fixture
def mailbox(monkeypatch):
    """Email is set up, and what would be sent lands in this list."""
    sent = []

    async def post(payload):
        sent.append({"to": payload["to"][0]["email"], "subject": payload["subject"], "text": payload["textContent"], "html": payload["htmlContent"]})

    monkeypatch.setattr(get_settings(), "brevo_api_key", "key")
    monkeypatch.setattr(get_settings(), "email_from", "hello@tp.example.com")
    monkeypatch.setattr(email, "_post", post)
    return sent


async def drain() -> None:
    """Everything that is waiting, and what follows from it (a notice asks for its email)."""
    while await process_outbox_once():
        pass


def link_in(mail: dict, kind: str) -> str:
    return re.search(rf"http://testserver/{kind}/([\w-]+)", mail["text"]).group(1)


@asynccontextmanager
async def device(name: str = "Phone"):
    """Another browser, with cookies of its own."""
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://testserver", headers={"User-Agent": name}) as c:
        yield c


async def sign_in(c, actor, password=PASSWORD) -> str:
    r = await c.post("/api/auth/login", json={"email": actor.email, "password": password})
    assert r.status_code == 200, r.text
    if r.json().get("mfa_required"):
        r = await c.post("/api/auth/mfa/verify", json={"mfa_token": r.json()["mfa_token"], "code": await new_code(actor.email, actor.totp)})
        assert r.status_code == 200, r.text
    return r.json()["access_token"]


async def me(c, token: str):
    return await c.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})


async def staff_of(c, broker, name="Kiran") -> Actor:
    address = f"{name.lower()}-{uuid.uuid4().hex[:6]}@staff.example.com"
    r = await broker.post("/api/broker/invitations", json={"email": address, "full_name": name, "role": "staff"})
    token = r.json()["invite_link"].rsplit("/", 1)[-1]
    r = await c.post(f"/api/auth/invitations/{token}/accept", json={"full_name": name, "password": PASSWORD, "accept_terms": True, "accept_risk_disclosure": True})
    assert r.status_code == 200, r.text
    access, secret = await enrol_mfa(c, r.json()["access_token"])
    return Actor(c, address, access, (await me(c, access)).json()["user"]["id"], broker.tenant_id, totp=secret)


def code(r) -> tuple[int, str]:
    return r.status_code, r.json()["detail"]["code"]


# --- forgotten password -----------------------------------------------------------------


async def test_forgotten_password(client, mailbox):
    admin = await make_admin(client)
    ravi = await make_client(client, await make_broker(client, admin, "Alpha"), "Ravi")
    await drain()
    mailbox.clear()
    # The same answer for an address without an account, and no email to it.
    unknown = await client.post("/api/auth/password/forgot", json={"email": "nobody@example.com"})
    known = await client.post("/api/auth/password/forgot", json={"email": ravi.email.upper()})
    assert unknown.status_code == known.status_code == 202 and unknown.json() == known.json()
    assert [x["to"] for x in mailbox] == [ravi.email]
    first = link_in(mailbox[0], "reset")
    # Only the newest link works.
    await client.post("/api/auth/password/forgot", json={"email": ravi.email})
    second = link_in(mailbox[1], "reset")
    assert code(await client.get(f"/api/auth/password/reset/{first}")) == (404, "LINK_INVALID")
    shown = (await client.get(f"/api/auth/password/reset/{second}")).json()["email"]
    assert shown.startswith("ra•") and shown.endswith("@client.example.com") and ravi.email not in shown
    assert code(await client.post("/api/auth/password/reset", json={"token": second, "new_password": "short-one-1"})) == (422, "WEAK_PASSWORD")
    assert (await client.post("/api/auth/password/reset", json={"token": second, "new_password": NEW})).status_code == 200
    # It worked once, signed out every device, and the old password is gone.
    assert code(await client.post("/api/auth/password/reset", json={"token": second, "new_password": NEW})) == (404, "LINK_INVALID")
    assert (await ravi.get("/api/auth/me")).status_code == 401
    assert (await client.post("/api/auth/refresh", headers=CSRF)).status_code == 401
    assert (await client.post("/api/auth/login", json={"email": ravi.email, "password": PASSWORD})).status_code == 401
    token = await sign_in(client, ravi, NEW)
    assert (await me(client, token)).json()["user"]["email_verified"] is True
    # The owner of the address is told.
    await process_outbox_once()
    assert mailbox[-1]["to"] == ravi.email and mailbox[-1]["subject"] == "Your password was changed"


async def test_reset_links_end(client, mailbox):
    admin = await make_admin(client)
    await client.post("/api/auth/password/forgot", json={"email": admin.email})
    token = link_in(mailbox[-1], "reset")
    async with session_for(RLSContext.system()) as s:
        await s.execute(update(m.OneTimeLink).values(expires_at=m.utcnow() - timedelta(seconds=1)))
        await s.commit()
    assert code(await client.post("/api/auth/password/reset", json={"token": token, "new_password": NEW})) == (404, "LINK_INVALID")
    await storage.clean_up()
    async with session_for(RLSContext.system()) as s:
        assert (await s.execute(select(func.count()).select_from(m.OneTimeLink))).scalar_one() == 0
        # Neither the link nor the text of an email is kept anywhere.
        assert {x.kind for x in (await s.execute(select(m.EmailLog))).scalars()} == {"reset"}


async def test_reset_keeps_the_second_step(client, mailbox):
    """Whoever reads an AP's mailbox still needs the phone."""
    admin = await make_admin(client)
    await client.post("/api/auth/password/forgot", json={"email": admin.email})
    await client.post("/api/auth/password/reset", json={"token": link_in(mailbox[-1], "reset"), "new_password": NEW})
    assert (await client.post("/api/auth/login", json={"email": admin.email, "password": NEW})).json()["mfa_required"] is True


async def test_forgot_is_limited_and_needs_email(client, mailbox, monkeypatch):
    admin = await make_admin(client)
    answers = [(await client.post("/api/auth/password/forgot", json={"email": admin.email})).status_code for _ in range(5)]
    assert answers == [202, 202, 202, 202, 429]
    monkeypatch.setattr(get_settings(), "brevo_api_key", "")
    assert code(await client.post("/api/auth/password/forgot", json={"email": "x@example.com"})) == (503, "EMAIL_OFF")


async def test_suspended_people_get_no_link(client, mailbox):
    admin = await make_admin(client)
    ravi = await make_client(client, await make_broker(client, admin, "Alpha"), "Ravi")
    await client.post("/api/auth/password/forgot", json={"email": ravi.email})
    token = link_in(mailbox[-1], "reset")
    assert (await admin.patch(f"/api/admin/users/{ravi.user_id}", json={"status": "suspended"})).status_code == 200
    mailbox.clear()
    assert (await client.post("/api/auth/password/forgot", json={"email": ravi.email})).status_code == 202 and mailbox == []
    assert code(await client.post("/api/auth/password/reset", json={"token": token, "new_password": NEW})) == (404, "LINK_INVALID")


# --- confirmed email -----------------------------------------------------------------------


async def test_email_is_confirmed(client, mailbox):
    admin = await make_admin(client)
    ap = await make_broker(client, admin, "Alpha")
    mail = next(x for x in mailbox if x["to"] == ap.email)
    assert (await ap.get("/api/auth/me")).json()["user"]["email_verified"] is False
    token = link_in(mail, "verify")
    assert code(await client.post("/api/auth/password/reset", json={"token": token, "new_password": NEW})) == (404, "LINK_INVALID")  # not a reset link
    assert (await client.post("/api/auth/email/confirm", json={"token": token})).status_code == 200
    assert code(await client.post("/api/auth/email/confirm", json={"token": token})) == (404, "LINK_INVALID")
    assert (await ap.get("/api/auth/me")).json()["user"]["email_verified"] is True
    mailbox.clear()
    assert (await ap.post("/api/auth/email/send-link")).status_code == 200 and mailbox == []  # nothing left to confirm
    # Someone who came through an emailed invitation has shown that the address works.
    ravi = await make_client(client, ap, "Ravi")
    assert mailbox[0]["subject"] == "Alpha invited you to Trade Pulsar" and "/invite/" in mailbox[0]["text"]
    assert (await ravi.get("/api/auth/me")).json()["user"]["email_verified"] is True
    clients = (await ap.get("/api/desk/state?parts=clients")).json()["clients"]
    assert clients[0]["emailVerified"] is True


# --- devices -------------------------------------------------------------------------------


async def test_devices_and_password_change(client):
    admin = await make_admin(client)
    ravi = await make_client(client, await make_broker(client, admin, "Alpha"), "Ravi")
    async with device("Laptop") as laptop:
        here = await sign_in(client, ravi)
        there = await sign_in(laptop, ravi)
        rows = (await client.get("/api/auth/sessions", headers={"Authorization": f"Bearer {here}"})).json()
        assert len(rows) == 3 and [x["user_agent"] for x in rows if not x["here"]].count("Laptop") == 1 and sum(x["here"] for x in rows) == 1
        r = await client.post("/api/auth/password", headers={"Authorization": f"Bearer {here}"}, json={"current_password": "wrong", "new_password": NEW})
        assert code(r) == (422, "WRONG_PASSWORD")
        r = await client.post("/api/auth/password", headers={"Authorization": f"Bearer {here}"}, json={"current_password": PASSWORD, "new_password": NEW})
        assert r.status_code == 200
        # This device stays signed in, the other one does not.
        assert (await me(client, r.json()["access_token"])).status_code == 200
        assert (await client.post("/api/auth/refresh", headers=CSRF)).status_code == 200
        assert (await laptop.post("/api/auth/refresh", headers=CSRF)).status_code == 401
        assert code(await me(laptop, there)) == (401, "TOKEN_INVALID")


async def test_sign_out_other_devices(client):
    admin = await make_admin(client)
    ravi = await make_client(client, await make_broker(client, admin, "Alpha"), "Ravi")
    async with device() as phone:
        await sign_in(phone, ravi)
        token = await sign_in(client, ravi)
        r = await client.post("/api/auth/sessions/end-others", headers={"Authorization": f"Bearer {token}"})
        rows = (await client.get("/api/auth/sessions", headers={"Authorization": f"Bearer {r.json()['access_token']}"})).json()
        assert len(rows) == 1 and rows[0]["here"] is True
        assert (await phone.post("/api/auth/refresh", headers=CSRF)).status_code == 401
        assert (await client.post("/api/auth/refresh", headers=CSRF)).status_code == 200


async def thefts() -> int:
    async with session_for(RLSContext.system()) as s:
        return await s.scalar(select(func.count()).select_from(m.AuditLog).where(m.AuditLog.action == "auth.refresh_reuse"))


async def test_two_tabs_wake_up_together(client):
    """Both send the same cookie. Neither may be signed out, but a copy used later still ends the session."""
    await make_admin(client)
    old = client.cookies.get("tp_refresh")
    async with device() as tab:
        tab.cookies.set("tp_refresh", old, path="/api/auth")
        a = await client.post("/api/auth/refresh", headers=CSRF)
        b = await tab.post("/api/auth/refresh", headers=CSRF)
        assert (a.status_code, b.status_code) == (200, 200)
        assert (await client.post("/api/auth/refresh", headers=CSRF)).status_code == 200
        assert (await tab.post("/api/auth/refresh", headers=CSRF)).status_code == 200
    async with session_for(RLSContext.system()) as s:
        R = m.RefreshSession
        await s.execute(update(R).where(R.revoked_at.is_not(None)).values(revoked_at=R.revoked_at - timedelta(minutes=2)))
        await s.commit()
    async with device() as thief:
        thief.cookies.set("tp_refresh", old, path="/api/auth")
        assert code(await thief.post("/api/auth/refresh", headers=CSRF)) == (401, "SESSION_REVOKED")
    assert (await client.post("/api/auth/refresh", headers=CSRF)).status_code == 401
    assert await thefts() == 1  # the owner's own next try is not a second one


async def test_sign_out_ends_the_session_at_once(client):
    """The minute for two tabs does not apply after signing out."""
    await make_admin(client)
    cookie = client.cookies.get("tp_refresh")
    assert (await client.post("/api/auth/refresh", headers=CSRF)).status_code == 200
    newest = client.cookies.get("tp_refresh")
    assert (await client.post("/api/auth/logout")).status_code == 200
    for old in (cookie, newest):
        async with device() as c:
            c.cookies.set("tp_refresh", old, path="/api/auth")
            assert (await c.post("/api/auth/refresh", headers=CSRF)).status_code == 401
    assert await thefts() == 0


# --- the second step ---------------------------------------------------------------------------


async def _step(c, actor) -> str:
    auth.login_limiter.reset()
    return (await c.post("/api/auth/login", json={"email": actor.email, "password": PASSWORD})).json()["mfa_token"]


async def test_a_code_works_once(client):
    admin = await make_admin(client)
    now = await new_code(admin.email, admin.totp)
    assert (await client.post("/api/auth/mfa/verify", json={"mfa_token": await _step(client, admin), "code": now})).status_code == 200
    assert code(await client.post("/api/auth/mfa/verify", json={"mfa_token": await _step(client, admin), "code": now})) == (401, "MFA_INVALID")


async def test_recovery_codes(client, mailbox):
    admin = await make_admin(client)
    ap = await make_broker(client, admin, "Alpha")
    r = await ap.post("/api/auth/mfa/recovery-codes", json={"password": "wrong"})
    assert code(r) == (422, "WRONG_PASSWORD")
    codes = (await ap.post("/api/auth/mfa/recovery-codes", json={"password": PASSWORD})).json()["recovery_codes"]
    assert len(set(codes)) == 8 and all(re.fullmatch(r"[2-9A-HJ-NP-Z]{5}-[2-9A-HJ-NP-Z]{5}", x) for x in codes)
    async with session_for(RLSContext.system()) as s:
        kept = (await s.execute(select(m.User.recovery_codes).where(m.User.email == ap.email))).scalar_one()
    assert len(kept) == 8 and not set(kept) & set(codes)  # only a keyed hash is stored
    # Written the way people write them: small letters, no dash.
    r = await client.post("/api/auth/mfa/verify", json={"mfa_token": await _step(client, ap), "code": codes[0].lower().replace("-", " ")})
    assert r.status_code == 200 and (await me(client, r.json()["access_token"])).json()["user"]["recovery_codes_left"] == 7
    assert code(await client.post("/api/auth/mfa/verify", json={"mfa_token": await _step(client, ap), "code": codes[0]})) == (401, "MFA_INVALID")
    await process_outbox_once()
    assert any(x["subject"] == "A recovery code was used" and x["to"] == ap.email for x in mailbox)
    # New codes replace the old ones.
    await ap.post("/api/auth/mfa/recovery-codes", json={"password": PASSWORD})
    assert code(await client.post("/api/auth/mfa/verify", json={"mfa_token": await _step(client, ap), "code": codes[1]})) == (401, "MFA_INVALID")


async def test_nobody_can_lock_an_ap_out(client):
    """Wrong passwords do not lock an account with a second step. Wrong codes do, and they need the password first."""
    admin = await make_admin(client)
    ap = await make_broker(client, admin, "Alpha")
    for _ in range(12):
        auth.login_limiter.reset()
        assert (await client.post("/api/auth/login", json={"email": ap.email, "password": "wrong"})).status_code == 401
    step = await _step(client, ap)
    for _ in range(auth.MAX_FAILED_LOGINS):
        auth.mfa_limiter.reset()
        assert code(await client.post("/api/auth/mfa/verify", json={"mfa_token": step, "code": "000000"})) == (401, "MFA_INVALID")
    auth.mfa_limiter.reset()
    r = await client.post("/api/auth/mfa/verify", json={"mfa_token": step, "code": await new_code(ap.email, ap.totp)})
    assert code(r) == (429, "ACCOUNT_LOCKED")
    assert (await ap.get("/api/broker/dashboard")).status_code == 200  # the AP who is signed in goes on working


# --- emails ----------------------------------------------------------------------------------------


async def test_emails_keep_to_their_share(client, mailbox, monkeypatch):
    """The account is shared with TradePulse's sign-in codes, so notices stop first and password mails last."""
    admin = await make_admin(client)
    ap = await make_broker(client, admin, "Alpha")
    ravi = await make_client(client, ap, "Ravi")
    await drain()
    already = len(mailbox)
    monkeypatch.setattr(get_settings(), "email_daily_notices", already + 1)
    monkeypatch.setattr(get_settings(), "email_daily_limit", already + 2)
    for i in range(3):
        assert (await ravi.post("/api/support/tickets", json={"kind": "complaint", "subject": f"Complaint {i}", "body": "Please look at it."})).status_code == 201
    await drain()
    assert len(mailbox) == already + 1 and mailbox[-1]["to"] == ap.email and "Complaint from Ravi" in mailbox[-1]["subject"]
    await client.post("/api/auth/password/forgot", json={"email": ravi.email})
    await client.post("/api/auth/password/forgot", json={"email": ap.email})
    assert len(mailbox) == already + 2 and mailbox[-1]["to"] == ravi.email
    health = (await admin.get("/api/admin/health")).json()
    assert health["emails_24h"] == {"sent": already + 2, "skipped": 3} and health["email_configured"] is True
    # The notices are in the app all the same.
    assert len([x for x in (await ap.get("/api/desk/state?parts=notices")).json()["notices"] if x["type"] == "complaint"]) == 3


async def test_emails_can_be_turned_off(client, mailbox):
    admin = await make_admin(client)
    ap = await make_broker(client, admin, "Alpha")
    ravi = await make_client(client, ap, "Ravi")
    prefs = (await ap.get("/api/notification-preferences")).json()
    assert prefs["email_updates"] is True and prefs["email_available"] is True
    keys = ("push_signals", "push_signal_updates", "push_messages", "push_announcements", "show_details_in_push")
    assert (await ap.put("/api/notification-preferences", json={**{k: prefs[k] for k in keys}, "email_updates": False})).status_code == 200
    await drain()
    mailbox.clear()
    await ravi.post("/api/support/tickets", json={"kind": "complaint", "subject": "Late trade", "body": "It came after the entry."})
    await drain()
    assert mailbox == []


async def test_a_failed_email_is_tried_again(client, mailbox, monkeypatch):
    admin = await make_admin(client)
    ravi = await make_client(client, await make_broker(client, admin, "Alpha"), "Ravi")
    await drain()
    works = email._post

    async def broken(payload):
        raise httpx.ConnectError("no network")

    monkeypatch.setattr(email, "_post", broken)
    assert (await ravi.post("/api/auth/password", json={"current_password": PASSWORD, "new_password": NEW})).status_code == 200
    await process_outbox_once()
    mailbox.clear()
    monkeypatch.setattr(email, "_post", works)
    async with session_for(RLSContext.system()) as s:
        ev = (await s.execute(select(m.OutboxEvent).where(m.OutboxEvent.event_type == "EMAIL", m.OutboxEvent.status == "pending"))).scalar_one()
        ev.available_at = m.utcnow()
        await s.commit()
    await process_outbox_once()
    assert [x["subject"] for x in mailbox] == ["Your password was changed"]
    async with session_for(RLSContext.system()) as s:
        rows = (await s.execute(select(m.EmailLog.status, m.EmailLog.error).where(m.EmailLog.kind == "alert").order_by(m.EmailLog.created_at))).all()
    assert [r[0] for r in rows] == ["failed", "sent"] and "ConnectError" in rows[0][1]


async def test_text_from_people_is_harmless_in_emails():
    doc, text = email.page("Hello <b>Ravi</b>", ["<script>alert(1)</script>"], ("Open", "http://x/?a=1&b='2'"), "R&D")
    assert "<script>" not in doc and "&lt;script&gt;" in doc and "<b>Ravi" not in doc and "href='http://x/?a=1&amp;b=&#x27;2&#x27;'" in doc
    assert "<script>alert(1)</script>" in text  # plain text stays plain


# --- a new installation -------------------------------------------------------------------------------


async def test_first_admin(client, monkeypatch, caplog):
    monkeypatch.setattr(get_settings(), "admin_email", " Owner@TP.example.com ")
    with caplog.at_level(logging.WARNING):
        await accounts.prepare()
    token = re.search(r"/reset/([\w-]+)", caplog.text).group(1)
    assert (await client.post("/api/auth/password/reset", json={"token": token, "new_password": NEW})).status_code == 200
    r = await client.post("/api/auth/login", json={"email": "owner@tp.example.com", "password": NEW})
    access, _ = await enrol_mfa(client, r.json()["access_token"])
    assert (await client.get("/api/admin/overview", headers={"Authorization": f"Bearer {access}"})).status_code == 200
    # Signed in once: later starts leave the account alone, and another address does not make a second admin.
    caplog.clear()
    for address in ("owner@tp.example.com", "someone@example.com"):
        monkeypatch.setattr(get_settings(), "admin_email", address)
        await accounts.prepare()
    assert "/reset/" not in caplog.text
    async with session_for(RLSContext.system()) as s:
        assert (await s.execute(select(func.count()).select_from(m.User).where(m.User.platform_role == "admin"))).scalar_one() == 1


async def test_first_admin_is_never_someone_elses_account(client, monkeypatch, caplog):
    admin = await make_admin(client)
    ap = await make_broker(client, admin, "Alpha")
    async with session_for(RLSContext.system()) as s:
        await s.execute(update(m.User).where(m.User.email == admin.email).values(platform_role=None))
        await s.commit()
    monkeypatch.setattr(get_settings(), "admin_email", ap.email)
    await accounts.prepare()
    async with session_for(RLSContext.system()) as s:
        assert (await s.execute(select(m.User.platform_role).where(m.User.email == ap.email))).scalar_one() != "admin"
    assert "/reset/" not in caplog.text


async def test_push_keys_are_made_once(client, monkeypatch):
    st = get_settings()
    async with session_for(RLSContext.system()) as s:
        await s.execute(m.AppSecret.__table__.delete())
        await s.commit()
    monkeypatch.setattr(st, "vapid_private_key", "")
    monkeypatch.setattr(st, "vapid_public_key", "")
    await accounts.prepare()
    first = (st.vapid_private_key, st.vapid_public_key)
    assert len(first[0]) == 43 and len(first[1]) == 87 and st.push_enabled
    st.vapid_private_key = st.vapid_public_key = ""
    await accounts.prepare()
    assert (st.vapid_private_key, st.vapid_public_key) == first
    async with session_for(RLSContext.system()) as s:
        assert first[0] not in (await s.execute(select(m.AppSecret.value_enc))).scalar_one()
    # The library that sends the notifications accepts the pair.
    from py_vapid import Vapid

    assert Vapid.from_string(first[0]).sign({"sub": "mailto:a@example.com", "aud": "https://push.example.com"})["Authorization"]


# --- the AP's team -----------------------------------------------------------------------------------------


async def test_team_sees_channels_and_chats(client):
    admin = await make_admin(client)
    ap = await make_broker(client, admin, "Alpha")
    gid = (await ap.post("/api/broker/groups", json={"name": "Index", "clients_can_post": True})).json()["id"]
    ravi = await make_client(client, ap, "Ravi", [gid])
    chat = (await ravi.get("/api/desk/conversation", params={"client_id": ravi.user_id})).json()["conversation_id"]
    r = await ravi.post(f"/api/chat/conversations/{chat}/messages", json={"client_msg_id": str(uuid.uuid4()), "body": "Can I still enter?"})
    assert r.status_code in (200, 201), r.text
    kiran = await staff_of(client, ap)  # joined later than the channel and the chat
    seen = (await kiran.get("/api/desk/state?parts=channels,messages")).json()
    assert [c["name"] for c in seen["channels"]] == ["Index"] and "Can I still enter?" in [x["text"] for x in seen["messages"]]
    assert (await kiran.get("/api/desk/conversation", params={"channel_id": gid})).status_code == 200
    # Off the team: nothing is open any more, at once.
    assert (await ap.patch(f"/api/broker/team/{kiran.user_id}", json={"status": "suspended"})).status_code == 200
    assert (await kiran.get("/api/desk/state?parts=messages")).status_code in (401, 403)
    async with session_for(RLSContext.system()) as s:
        CM = m.ConversationMember
        assert (await s.execute(select(func.count()).select_from(CM).where(CM.user_id == uuid.UUID(kiran.user_id), CM.removed_at.is_(None)))).scalar_one() == 0
    assert (await ap.patch(f"/api/broker/team/{kiran.user_id}", json={"status": "active"})).status_code == 200
    back = await sign_in(client, kiran)
    assert [c["name"] for c in (await client.get("/api/desk/state?parts=channels", headers={"Authorization": f"Bearer {back}"})).json()["channels"]] == ["Index"]


async def test_platform_admins_cannot_read_chats(client):
    admin = await make_admin(client)
    ap = await make_broker(client, admin, "Alpha")
    ravi = await make_client(client, ap, "Ravi")
    chat = (await ravi.get("/api/desk/conversation", params={"client_id": ravi.user_id})).json()["conversation_id"]
    assert (await admin.get(f"/api/chat/conversations/{chat}/messages")).status_code in (403, 404)
    assert (await admin.post(f"/api/chat/conversations/{chat}/messages", json={"client_msg_id": str(uuid.uuid4()), "body": "Hello"})).status_code in (403, 404)


async def test_complaints_and_questions_reach_someone(client):
    admin = await make_admin(client)
    ap = await make_broker(client, admin, "Alpha")
    ravi = await make_client(client, ap, "Ravi")
    await ravi.post("/api/support/tickets", json={"kind": "complaint", "subject": "Late trade", "body": "It came after the entry."})
    r = await ap.post("/api/support/tickets", json={"kind": "support", "subject": "More seats", "body": "I need room for 80 clients."})
    await drain()
    note = next(x for x in (await ap.get("/api/desk/state?parts=notices")).json()["notices"] if x["type"] == "complaint")
    assert note["text"] == "Complaint from Ravi. Late trade"
    mine = (await admin.get("/api/notifications")).json()["items"]
    assert [x["title"] for x in mine] == ["Question from Alpha Owner"] and mine[0]["link"] == "/admin/support"
    assert (await admin.get("/api/admin/overview")).json()["attention"]["open_questions"] == 1
    # The answer finds its way back.
    r = await admin.patch(f"/api/support/tickets/{r.json()['id']}", json={"status": "resolved", "resolution": "Done: 100 clients."})
    assert r.status_code == 200
    await drain()
    assert any("More seats" in x["text"] and "Done: 100 clients." in x["text"] for x in (await ap.get("/api/desk/state?parts=notices")).json()["notices"])


async def test_platform_can_write_to_one_ap(client):
    """Also to one who is still waiting for approval."""
    admin = await make_admin(client)
    a = await make_broker(client, admin, "Alpha")
    await make_client(client, a, "Ravi")
    await client.post("/api/auth/broker-application", json={"full_name": "New AP", "email": "new@b.example.com", "password": PASSWORD, "business_name": "New Desk", "accept_terms": True})
    token, _ = await enrol_mfa(client, (await client.post("/api/auth/login", json={"email": "new@b.example.com", "password": PASSWORD})).json()["access_token"])
    tid = (await me(client, token)).json()["tenant"]["id"]
    body = {"title": "One document is missing", "body": "Please add the exchange approval.", "audience_kind": "TEAMS", "tenant_ids": [tid]}
    assert (await a.post("/api/announcements/preview", json=body)).status_code == 403  # not for APs
    r = await admin.post("/api/announcements", json={**body, "confirm_recipient_count": 1})
    assert r.status_code == 201 and r.json()["recipient_count"] == 1
    await process_outbox_once()
    notes = (await client.get("/api/desk/state?parts=notices", headers={"Authorization": f"Bearer {token}"})).json()["notices"]
    assert ("platform", "One document is missing. Please add the exchange approval.") in [(x["type"], x["text"]) for x in notes]
    assert not [x for x in (await a.get("/api/desk/state?parts=notices")).json()["notices"] if x["type"] == "platform"]


# --- the admin helps ------------------------------------------------------------------------------------------


async def test_admin_password_link(client, mailbox, monkeypatch):
    admin = await make_admin(client)
    ap = await make_broker(client, admin, "Alpha")
    mailbox.clear()
    r = await admin.post(f"/api/admin/users/{ap.user_id}/password-link")
    assert r.json() == {"emailed": True} and link_in(mailbox[-1], "reset")  # the admin does not see it
    monkeypatch.setattr(get_settings(), "brevo_api_key", "")
    r = (await admin.post(f"/api/admin/users/{ap.user_id}/password-link")).json()
    assert r["emailed"] is False and r["link"].startswith("http://testserver/reset/")
    assert code(await admin.post(f"/api/admin/users/{admin.user_id}/password-link")) == (422, "SELF")
    assert (await ap.post(f"/api/admin/users/{ap.user_id}/password-link")).status_code == 403


async def test_admin_resets_the_second_step(client):
    admin = await make_admin(client)
    ap = await make_broker(client, admin, "Alpha")
    assert (await admin.post(f"/api/admin/users/{ap.user_id}/reset-mfa")).status_code == 200
    r = await client.post("/api/auth/login", json={"email": ap.email, "password": PASSWORD})
    assert "mfa_required" not in r.json()
    assert code(await client.get("/api/broker/dashboard", headers={"Authorization": f"Bearer {r.json()['access_token']}"})) == (403, "MFA_SETUP_REQUIRED")
    await enrol_mfa(client, r.json()["access_token"])


# --- display choices ---------------------------------------------------------------------------------------------


async def test_choices_follow_the_person(client):
    admin = await make_admin(client)
    ap = await make_broker(client, admin, "Alpha")
    ravi = await make_client(client, ap, "Ravi")
    assert (await ap.put("/api/auth/ui", json={"name": "ap:activity", "value": False})).status_code == 200
    assert (await ap.put("/api/auth/ui", json={"name": "ap:quick", "value": ["a", "b"]})).status_code == 200
    assert (await ap.get("/api/auth/me")).json()["user"]["ui"] == {"ap:activity": False, "ap:quick": ["a", "b"]}
    assert (await ravi.get("/api/auth/me")).json()["user"]["ui"] == {}
    assert (await ap.put("/api/auth/ui", json={"name": "Bad name", "value": 1})).status_code == 422
    assert code(await ap.put("/api/auth/ui", json={"name": "big", "value": "x" * 9000})) == (413, "TOO_MUCH")
