"""Tenant and client isolation — at the API and directly at the database (RLS)."""
import uuid

from sqlalchemy import func, select

from app import models as m
from app.db import RLSContext, session_for
from conftest import make_admin, make_broker, make_client, publish_signal


async def _two_tenants(client):
    admin = await make_admin(client)
    a = await make_broker(client, admin, "Broker A")
    b = await make_broker(client, admin, "Broker B")
    a1 = await make_client(client, a, "Client A1")
    a2 = await make_client(client, a, "Client A2")
    b1 = await make_client(client, b, "Client B1")
    return admin, a, b, a1, a2, b1


async def test_broker_cannot_see_other_tenants_clients(client):
    _, a, b, a1, a2, b1 = await _two_tenants(client)
    ids = {x["id"] for x in (await a.get("/api/broker/clients")).json()["items"]}
    assert ids == {a1.user_id, a2.user_id}
    assert (await a.get(f"/api/broker/clients/{b1.user_id}")).status_code == 404
    assert (await a.patch(f"/api/broker/clients/{b1.user_id}", json={"status": "suspended"})).status_code == 404


async def test_broker_cannot_target_other_tenants_clients_or_groups(client):
    _, a, b, a1, a2, b1 = await _two_tenants(client)
    gb = (await b.post("/api/broker/groups", json={"name": "B Premium"})).json()["id"]
    r = await a.post("/api/signals/audience-preview", json={"kind": "CLIENTS", "client_ids": [b1.user_id]})
    assert r.status_code == 422
    r = await a.post("/api/signals/audience-preview", json={"kind": "GROUPS", "group_ids": [gb]})
    assert r.status_code == 422
    r = await a.post(f"/api/broker/groups/{gb}/members", json={"add": [a1.user_id]})
    assert r.status_code == 404


async def test_broker_cannot_read_or_change_other_tenants_signals(client):
    _, a, b, *_ = await _two_tenants(client)
    sig = await publish_signal(b)
    assert (await a.get(f"/api/signals/{sig['id']}")).status_code == 404
    assert (await a.post(f"/api/signals/{sig['id']}/cancel", json={"reason": "not mine"})).status_code == 404
    listed = (await a.get("/api/signals")).json()["items"]
    assert all(x["id"] != sig["id"] for x in listed)


async def test_client_only_sees_signals_sent_to_them(client):
    _, a, b, a1, a2, b1 = await _two_tenants(client)
    s_all = await publish_signal(a)
    s_one = await publish_signal(a, {"kind": "CLIENTS", "client_ids": [a1.user_id]}, instrument="BANKNIFTY")
    s_b = await publish_signal(b)
    feed_a2 = {x["id"] for x in (await a2.get("/api/feed/signals")).json()["items"]}
    assert feed_a2 == {s_all["id"]}
    assert (await a2.get(f"/api/feed/signals/{s_one['id']}")).status_code == 404
    assert (await a2.get(f"/api/feed/signals/{s_b['id']}")).status_code == 404
    feed_a1 = {x["id"] for x in (await a1.get("/api/feed/signals")).json()["items"]}
    assert feed_a1 == {s_all["id"], s_one["id"]}


async def test_client_cannot_use_broker_or_admin_api(client):
    _, a, b, a1, *_ = await _two_tenants(client)
    for url in ("/api/broker/clients", "/api/broker/dashboard", "/api/admin/overview", "/api/signals"):
        assert (await a1.get(url)).status_code == 403, url
    assert (await a1.post("/api/signals", json={})).status_code in (403, 422)


async def test_broker_cannot_use_admin_api(client):
    _, a, *_ = await _two_tenants(client)
    for url in ("/api/admin/overview", "/api/admin/tenants", "/api/admin/users", "/api/admin/audit-logs"):
        assert (await a.get(url)).status_code == 403, url
    r = await a.patch(f"/api/admin/tenants/{a.tenant_id}", json={"publishing_mode": "live"})
    assert r.status_code == 403


async def test_rls_blocks_cross_tenant_rows_even_without_where_clause(client):
    """Directly at the database: a broker-scoped session sees only its tenant."""
    _, a, b, a1, a2, b1 = await _two_tenants(client)
    await publish_signal(a)
    await publish_signal(b)
    ctx_a = RLSContext(user_id=uuid.UUID(a.user_id), tenant_ids=(uuid.UUID(a.tenant_id),))
    async with session_for(ctx_a) as s:
        tenants = set((await s.execute(select(m.TenantMember.tenant_id))).scalars())
        assert tenants == {uuid.UUID(a.tenant_id)}
        sig_tenants = set((await s.execute(select(m.Signal.tenant_id))).scalars())
        assert sig_tenants == {uuid.UUID(a.tenant_id)}
        rec_users = set((await s.execute(select(m.SignalRecipient.user_id))).scalars())
        assert uuid.UUID(b1.user_id) not in rec_users
        assert (await s.execute(select(func.count()).select_from(m.Invitation).where(
            m.Invitation.tenant_id == uuid.UUID(b.tenant_id)))).scalar_one() == 0


async def test_rls_client_sees_only_own_rows(client):
    _, a, b, a1, a2, b1 = await _two_tenants(client)
    await publish_signal(a, {"kind": "CLIENTS", "client_ids": [a2.user_id]})
    ctx = RLSContext(user_id=uuid.UUID(a1.user_id), client_tenant=uuid.UUID(a.tenant_id))
    async with session_for(ctx) as s:
        assert (await s.execute(select(func.count()).select_from(m.Signal))).scalar_one() == 0
        members = (await s.execute(select(m.TenantMember.user_id, m.TenantMember.role))).all()
        # Own row + the broker's staff, never other clients.
        assert {r for _, r in members} <= {"client", "owner", "staff"}
        assert all(r != "client" or uid == uuid.UUID(a1.user_id) for uid, r in members)


async def test_rls_blocks_cross_tenant_write(client):
    _, a, b, *_ = await _two_tenants(client)
    ctx_a = RLSContext(user_id=uuid.UUID(a.user_id), tenant_ids=(uuid.UUID(a.tenant_id),))
    import pytest
    from sqlalchemy.exc import DBAPIError

    async with session_for(ctx_a) as s:
        s.add(m.ClientGroup(tenant_id=uuid.UUID(b.tenant_id), name="Injected", created_by=uuid.UUID(a.user_id)))
        with pytest.raises(DBAPIError):
            await s.commit()


async def test_audit_log_is_append_only(client):
    """No UPDATE/DELETE policy exists, and a trigger backs it up: rows cannot change."""
    await make_admin(client)
    from sqlalchemy import delete, update

    async with session_for(RLSContext.system()) as s:
        before = (await s.execute(select(func.count()).select_from(m.AuditLog))).scalar_one()
        assert before > 0
        r1 = await s.execute(update(m.AuditLog).values(action="tampered"))
        r2 = await s.execute(delete(m.AuditLog))
        await s.commit()
        assert r1.rowcount == 0 and r2.rowcount == 0
        assert (await s.execute(select(func.count()).select_from(m.AuditLog))).scalar_one() == before
