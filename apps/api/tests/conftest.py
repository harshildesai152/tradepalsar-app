"""Test harness: a real PostgreSQL database (RLS needs it), migrated with Alembic.

Set TEST_DATABASE_URL to a disposable database owned by a NON-superuser role
(superusers bypass row-level security, which would hide isolation bugs).
"""
from __future__ import annotations

import os
import subprocess
import sys
import uuid

TEST_DB = os.environ.get("TEST_DATABASE_URL", "postgresql+asyncpg://tp:tp@127.0.0.1:5432/tp_test")
os.environ.update({
    "DATABASE_URL": TEST_DB,
    "APP_ENV": "test",
    "RUN_BACKGROUND_WORKERS": "false",
    "REQUIRE_MFA_FOR_PRIVILEGED": "true",
    "PUBLIC_APP_URL": "http://testserver",
    "BREVO_API_KEY": "",
    # A throwaway VAPID pair is not needed: push sends are faked in tests.
    "VAPID_PUBLIC_KEY": "test-public",
    "VAPID_PRIVATE_KEY": "test-private",
})

import httpx  # noqa: E402
import pyotp  # noqa: E402
import pytest  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.db import RLSContext, get_engine, reset_engine, session_for  # noqa: E402
from app.main import app  # noqa: E402

API_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TABLES = [
    "attachment_blobs", "message_attachments", "messages", "conversation_members", "conversations",
    "notification_deliveries", "notifications", "push_devices", "notification_preferences",
    "announcement_recipients", "announcements", "signal_outcomes", "signal_events", "signal_recipients",
    "signal_audiences", "signal_versions", "signals", "verification_checks", "ticket_replies", "group_members", "client_groups", "invitations",
    "client_profiles", "publisher_authorizations", "subscriptions", "consents", "support_tickets",
    "tenant_members", "refresh_sessions", "audit_logs", "outbox_events", "idempotency_keys", "users",
]


@pytest.fixture(scope="session", autouse=True)
def migrated_db():
    env = {**os.environ, "DATABASE_URL": TEST_DB}
    subprocess.run([sys.executable, "-m", "alembic", "downgrade", "base"], cwd=API_DIR, env=env, check=True,
                   capture_output=True)
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=API_DIR, env=env, check=True,
                   capture_output=True)
    yield


@pytest.fixture(autouse=True)
async def clean_db():
    # Triggers make some tables append-only; TRUNCATE is not row-level, so it is allowed.
    async with get_engine().begin() as c:
        await c.execute(text(f"TRUNCATE {', '.join(TABLES)} CASCADE"))
        await c.execute(text("SELECT set_config('app.bypass','on',true)"))
        await c.execute(text("DELETE FROM tenants WHERE kind <> 'platform'"))
    from app.routers import auth as auth_router, chat as chat_router, verification

    for lim in (auth_router.login_limiter, auth_router.mfa_limiter, auth_router.signup_limiter, chat_router.send_limiter,
                verification.code_limiter):
        lim.reset()
    from app.services.realtime import manager

    manager._sockets.clear()
    yield


@pytest.fixture(scope="session", autouse=True)
async def dispose_engine():
    yield
    await reset_engine()


@pytest.fixture
async def client():
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as c:
        yield c


# --- helpers ---------------------------------------------------------------------------

PASSWORD = "Str0ngPassw0rd!"


class Actor:
    def __init__(self, client: httpx.AsyncClient, email: str, token: str, user_id: str | None = None,
                 tenant_id: str | None = None, totp: str | None = None):
        self.c, self.email, self.token, self.user_id, self.tenant_id, self.totp = client, email, token, user_id, tenant_id, totp

    @property
    def h(self) -> dict:
        return {"Authorization": f"Bearer {self.token}"}

    async def get(self, url, **kw):
        return await self.c.get(url, headers={**self.h, **kw.pop("headers", {})}, **kw)

    async def post(self, url, **kw):
        return await self.c.post(url, headers={**self.h, **kw.pop("headers", {})}, **kw)

    async def put(self, url, **kw):
        return await self.c.put(url, headers={**self.h, **kw.pop("headers", {})}, **kw)

    async def patch(self, url, **kw):
        return await self.c.patch(url, headers={**self.h, **kw.pop("headers", {})}, **kw)

    async def delete(self, url, **kw):
        return await self.c.delete(url, headers={**self.h, **kw.pop("headers", {})}, **kw)


async def enrol_mfa(c: httpx.AsyncClient, token: str) -> tuple[str, str]:
    r = await c.post("/api/auth/mfa/setup", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200, r.text
    secret = r.json()["secret"]
    r = await c.post("/api/auth/mfa/confirm", headers={"Authorization": f"Bearer {token}"},
                     json={"code": pyotp.TOTP(secret).now()})
    assert r.status_code == 200, r.text
    return r.json()["access_token"], secret


async def make_admin(c: httpx.AsyncClient, email: str = "admin@tp.example.com") -> Actor:
    from app import models as m
    from app.security import hash_password

    async with session_for(RLSContext.system()) as s:
        s.add(m.User(email=email, full_name="Platform Admin", password_hash=hash_password(PASSWORD), platform_role="admin"))
        await s.commit()
    r = await c.post("/api/auth/login", json={"email": email, "password": PASSWORD})
    token, secret = await enrol_mfa(c, r.json()["access_token"])
    me = (await c.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})).json()
    return Actor(c, email, token, me["user"]["id"], totp=secret)


async def make_broker(c: httpx.AsyncClient, admin: Actor, name: str, publishing: str = "pilot") -> Actor:
    email = f"{name.lower().replace(' ', '')}-{uuid.uuid4().hex[:6]}@broker.example.com"
    r = await c.post("/api/auth/broker-application", json={
        "full_name": f"{name} Owner", "email": email, "password": PASSWORD, "business_name": name,
        "registration_type": "SEBI_RA", "registration_number": "INH000000000", "accept_terms": True})
    assert r.status_code == 201, r.text
    r = await c.post("/api/auth/login", json={"email": email, "password": PASSWORD})
    token, secret = await enrol_mfa(c, r.json()["access_token"])
    me = (await c.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})).json()
    tid = me["tenant"]["id"]
    r = await admin.patch(f"/api/admin/tenants/{tid}", json={"status": "active", "publishing_mode": publishing})
    assert r.status_code == 200, r.text
    return Actor(c, email, token, me["user"]["id"], tid, totp=secret)


async def make_client(c: httpx.AsyncClient, broker: Actor, name: str, group_ids: list[str] | None = None,
                      approve: bool = True) -> Actor:
    email = f"{name.lower().replace(' ', '')}-{uuid.uuid4().hex[:6]}@client.example.com"
    r = await broker.post("/api/broker/invitations", json={"email": email, "full_name": name, "group_ids": group_ids or []})
    assert r.status_code == 201, r.text
    token = r.json()["invite_link"].rsplit("/", 1)[-1]
    r = await c.post(f"/api/auth/invitations/{token}/accept", json={
        "full_name": name, "password": PASSWORD, "accept_terms": True, "accept_risk_disclosure": True})
    assert r.status_code == 200, r.text
    access = r.json()["access_token"]
    me = (await c.get("/api/auth/me", headers={"Authorization": f"Bearer {access}"})).json()
    actor = Actor(c, email, access, me["user"]["id"], broker.tenant_id)
    if approve:
        r = await broker.patch(f"/api/broker/clients/{actor.user_id}", json={"status": "active"})
        assert r.status_code == 200, r.text
    return actor


def signal_body(**over) -> dict:
    body = {"instrument": "NIFTY", "segment": "OPTIONS", "contract": "NIFTY 24500 CE", "expiry": "2026-12-31",
            "direction": "BUY", "entry_low": "120.00", "entry_high": "125.00", "stop_loss": "100.00",
            "targets": ["140.00", "160.00"], "validity": "INTRADAY", "analysis": "Breakout above resistance."}
    body.update(over)
    return body


async def publish_signal(broker: Actor, audience: dict | None = None, **over) -> dict:
    audience = audience or {"kind": "ALL_CLIENTS"}
    r = await broker.post("/api/signals", json=signal_body(**over))
    assert r.status_code == 201, r.text
    sid = r.json()["id"]
    prev = await broker.post("/api/signals/audience-preview", json=audience)
    assert prev.status_code == 200, prev.text
    r = await broker.post(f"/api/signals/{sid}/publish", json={"audience": audience,
                                                               "confirm_recipient_count": prev.json()["recipient_count"]})
    assert r.status_code == 200, r.text
    return {"id": sid, **r.json()}
