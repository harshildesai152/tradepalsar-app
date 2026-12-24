from datetime import timedelta

from sqlalchemy import update

from app import models as m
from app.db import RLSContext, session_for
from conftest import PASSWORD, make_admin, make_broker, make_client, new_code


async def minutes_pass(n: int) -> None:
    """Sessions that were ended a moment ago were ended `n` minutes earlier."""
    async with session_for(RLSContext.system()) as s:
        R = m.RefreshSession
        await s.execute(update(R).where(R.revoked_at.is_not(None)).values(revoked_at=R.revoked_at - timedelta(minutes=n)))
        await s.commit()


async def test_login_wrong_password_is_generic(client):
    await make_admin(client)
    r = await client.post("/api/auth/login", json={"email": "admin@tp.example.com", "password": "nope"})
    assert r.status_code == 401
    r2 = await client.post("/api/auth/login", json={"email": "ghost@tp.example.com", "password": "nope"})
    assert r2.status_code == 401
    assert r.json()["detail"]["message"] == r2.json()["detail"]["message"]  # no account enumeration


async def test_admin_requires_mfa_before_admin_api(client):
    from app.security import hash_password

    async with session_for(RLSContext.system()) as s:
        s.add(m.User(email="a2@tp.example.com", full_name="A", password_hash=hash_password(PASSWORD), platform_role="admin"))
        await s.commit()
    r = await client.post("/api/auth/login", json={"email": "a2@tp.example.com", "password": PASSWORD})
    token = r.json()["access_token"]
    r = await client.get("/api/admin/overview", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "MFA_SETUP_REQUIRED"


async def test_mfa_login_flow(client):
    admin = await make_admin(client)
    r = await client.post("/api/auth/login", json={"email": admin.email, "password": PASSWORD})
    body = r.json()
    assert body["mfa_required"] is True and "access_token" not in body
    bad = await client.post("/api/auth/mfa/verify", json={"mfa_token": body["mfa_token"], "code": "000000"})
    assert bad.status_code == 401
    ok = await client.post("/api/auth/mfa/verify", json={"mfa_token": body["mfa_token"], "code": await new_code(admin.email, admin.totp)})
    assert ok.status_code == 200
    r = await client.get("/api/admin/overview", headers={"Authorization": f"Bearer {ok.json()['access_token']}"})
    assert r.status_code == 200


async def test_refresh_rotation_and_reuse_detection(client):
    await make_admin(client)
    old = client.cookies.get("tp_refresh")
    assert old
    r = await client.post("/api/auth/refresh", headers={"X-Requested-With": "tradepulsar"})
    assert r.status_code == 200
    new = client.cookies.get("tp_refresh")
    assert new and new != old
    # Re-using the rotated token ends the whole session family (for two tabs opened together, see test_accounts).
    await minutes_pass(2)
    client.cookies.set("tp_refresh", old, path="/api/auth")
    r = await client.post("/api/auth/refresh", headers={"X-Requested-With": "tradepulsar"})
    assert r.status_code == 401 and r.json()["detail"]["code"] == "SESSION_REVOKED"
    client.cookies.set("tp_refresh", new, path="/api/auth")
    r = await client.post("/api/auth/refresh", headers={"X-Requested-With": "tradepulsar"})
    assert r.status_code == 401


async def test_refresh_requires_csrf_header(client):
    await make_admin(client)
    r = await client.post("/api/auth/refresh")
    assert r.status_code == 403


async def test_account_lockout_after_failed_logins(client):
    admin = await make_admin(client)
    ravi = await make_client(client, await make_broker(client, admin, "Alpha"), "Ravi")
    from app.routers import auth

    for _ in range(8):
        auth.login_limiter.reset()
        await client.post("/api/auth/login", json={"email": ravi.email, "password": "wrong"})
    auth.login_limiter.reset()
    r = await client.post("/api/auth/login", json={"email": ravi.email, "password": PASSWORD})
    assert r.status_code == 429 and r.json()["detail"]["code"] == "ACCOUNT_LOCKED"


async def test_weak_password_rejected(client):
    r = await client.post("/api/auth/broker-application", json={
        "full_name": "X Y", "email": "x@b.example.com", "password": "password123", "business_name": "XB", "accept_terms": True})
    assert r.status_code == 422


async def test_pending_broker_cannot_use_workspace(client):
    r = await client.post("/api/auth/broker-application", json={
        "full_name": "Pending Owner", "email": "p@b.example.com", "password": PASSWORD, "business_name": "Pending Co",
        "accept_terms": True})
    assert r.status_code == 201
    from conftest import enrol_mfa

    r = await client.post("/api/auth/login", json={"email": "p@b.example.com", "password": PASSWORD})
    token, _ = await enrol_mfa(client, r.json()["access_token"])
    r = await client.get("/api/broker/dashboard", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "TENANT_INACTIVE"


async def test_invited_client_waits_for_approval(client):
    admin = await make_admin(client)
    broker = await make_broker(client, admin, "Alpha")
    c1 = await make_client(client, broker, "Pending Client", approve=False)
    r = await c1.get("/api/feed/signals")
    assert r.status_code == 403 and r.json()["detail"]["code"] == "CLIENT_INACTIVE"
    await broker.patch(f"/api/broker/clients/{c1.user_id}", json={"status": "active"})
    r = await c1.get("/api/feed/signals")
    assert r.status_code == 200


async def test_invitation_single_use(client):
    admin = await make_admin(client)
    broker = await make_broker(client, admin, "Alpha")
    r = await broker.post("/api/broker/invitations", json={"email": "once@c.example.com", "full_name": "Once"})
    token = r.json()["invite_link"].rsplit("/", 1)[-1]
    body = {"full_name": "Once", "password": PASSWORD, "accept_terms": True, "accept_risk_disclosure": True}
    assert (await client.post(f"/api/auth/invitations/{token}/accept", json=body)).status_code == 200
    assert (await client.post(f"/api/auth/invitations/{token}/accept", json=body)).status_code == 404


async def test_consent_required(client):
    admin = await make_admin(client)
    broker = await make_broker(client, admin, "Alpha")
    r = await broker.post("/api/broker/invitations", json={"email": "c@c.example.com", "full_name": "Cee"})
    token = r.json()["invite_link"].rsplit("/", 1)[-1]
    r = await client.post(f"/api/auth/invitations/{token}/accept", json={
        "full_name": "Cee", "password": PASSWORD, "accept_terms": True, "accept_risk_disclosure": False})
    assert r.status_code == 422
