"""Signal engine: create, publish, distribute, modify, cancel, close, acknowledge."""
import asyncio
import uuid

from sqlalchemy import func, select, update

from app import models as m
from app.db import RLSContext, session_for
from app.services.outbox import process_outbox_once
from conftest import make_admin, make_broker, make_client, publish_signal, signal_body


async def _setup(client, publishing="pilot"):
    admin = await make_admin(client)
    broker = await make_broker(client, admin, "Alpha", publishing)
    return admin, broker


async def test_publishing_disabled_until_admin_enables(client):
    admin, broker = await _setup(client, publishing="disabled")
    r = await broker.post("/api/signals", json=signal_body())
    assert r.status_code == 403 and r.json()["detail"]["code"] == "PUBLISHING_DISABLED"


async def test_live_mode_requires_verified_registration(client):
    admin, broker = await _setup(client)
    r = await admin.patch(f"/api/admin/tenants/{broker.tenant_id}", json={"publishing_mode": "live"})
    assert r.status_code == 409
    detail = (await admin.get(f"/api/admin/tenants/{broker.tenant_id}")).json()
    auth_id = detail["authorizations"][0]["id"]
    assert (await admin.post(f"/api/admin/authorizations/{auth_id}/review", json={"status": "verified"})).status_code == 200
    assert (await admin.patch(f"/api/admin/tenants/{broker.tenant_id}", json={"publishing_mode": "live"})).status_code == 200


async def test_level_validation(client):
    _, broker = await _setup(client)
    bad = [
        signal_body(stop_loss="130.00"),  # BUY SL above entry
        signal_body(targets=["110.00"]),  # BUY target below entry
        signal_body(direction="SELL"),  # SELL with BUY-shaped levels
        signal_body(targets=["160.00", "140.00"]),  # unordered
        signal_body(entry_low="130.00", entry_high="125.00"),
        signal_body(segment="OPTIONS", expiry=None),
    ]
    for body in bad:
        r = await broker.post("/api/signals", json=body)
        assert r.status_code == 422, body


async def test_publish_distributes_to_exact_audience(client):
    _, broker = await _setup(client)
    g = (await broker.post("/api/broker/groups", json={"name": "NIFTY OPTIONS"})).json()["id"]
    g2 = (await broker.post("/api/broker/groups", json={"name": "BANKNIFTY"})).json()["id"]
    c1 = await make_client(client, broker, "Ravi", [g])
    c2 = await make_client(client, broker, "Meera", [g, g2])
    c3 = await make_client(client, broker, "Arjun", [g2])
    c4 = await make_client(client, broker, "Paused")
    await broker.patch(f"/api/broker/clients/{c4.user_id}", json={"status": "suspended"})

    prev = (await broker.post("/api/signals/audience-preview", json={"kind": "GROUPS", "group_ids": [g, g2]})).json()
    assert prev["recipient_count"] == 3  # c2 counted once, c4 excluded
    sig = await publish_signal(broker, {"kind": "GROUPS", "group_ids": [g]})
    assert sig["recipient_count"] == 2
    async with session_for(RLSContext.system()) as s:
        users = set((await s.execute(select(m.SignalRecipient.user_id).where(
            m.SignalRecipient.signal_id == uuid.UUID(sig["id"])))).scalars())
    assert users == {uuid.UUID(c1.user_id), uuid.UUID(c2.user_id)}
    all_sig = await publish_signal(broker, instrument="RELIANCE", segment="EQUITY", expiry=None, contract=None,
                                   entry_low="2500.00", entry_high="2510.00", stop_loss="2450.00", targets=["2560.00"])
    assert all_sig["recipient_count"] == 3


async def test_publish_requires_matching_confirmation_and_is_idempotent(client):
    _, broker = await _setup(client)
    await make_client(client, broker, "Ravi")
    sid = (await broker.post("/api/signals", json=signal_body())).json()["id"]
    aud = {"kind": "ALL_CLIENTS"}
    r = await broker.post(f"/api/signals/{sid}/publish", json={"audience": aud, "confirm_recipient_count": 5})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "AUDIENCE_CHANGED"
    h = {"Idempotency-Key": "k-1"}
    r1 = await broker.post(f"/api/signals/{sid}/publish", json={"audience": aud, "confirm_recipient_count": 1}, headers=h)
    r2 = await broker.post(f"/api/signals/{sid}/publish", json={"audience": aud, "confirm_recipient_count": 1}, headers=h)
    assert r1.status_code == r2.status_code == 200 and r1.json() == r2.json()
    r3 = await broker.post(f"/api/signals/{sid}/publish", json={"audience": aud, "confirm_recipient_count": 1})
    assert r3.status_code == 409 and r3.json()["detail"]["code"] == "ALREADY_PUBLISHED"


async def test_concurrent_publish_creates_one_set_of_recipients(client):
    _, broker = await _setup(client)
    for n in ("Ravi", "Meera", "Arjun"):
        await make_client(client, broker, n)
    sid = (await broker.post("/api/signals", json=signal_body())).json()["id"]
    body = {"audience": {"kind": "ALL_CLIENTS"}, "confirm_recipient_count": 3}
    results = await asyncio.gather(*[broker.post(f"/api/signals/{sid}/publish", json=body) for _ in range(5)])
    codes = sorted(r.status_code for r in results)
    assert codes.count(200) == 1 and codes.count(409) == 4
    async with session_for(RLSContext.system()) as s:
        n = (await s.execute(select(func.count()).select_from(m.SignalRecipient).where(
            m.SignalRecipient.signal_id == uuid.UUID(sid)))).scalar_one()
        versions = (await s.execute(select(func.count()).select_from(m.SignalVersion).where(
            m.SignalVersion.signal_id == uuid.UUID(sid)))).scalar_one()
    assert n == 3 and versions == 1


async def test_distribution_retry_does_not_duplicate(client):
    _, broker = await _setup(client)
    c1 = await make_client(client, broker, "Ravi")
    sig = await publish_signal(broker)
    await process_outbox_once()
    # Force the same event to run again, as a crashed worker would.
    async with session_for(RLSContext.system()) as s:
        await s.execute(update(m.OutboxEvent).values(status="pending"))
        await s.commit()
    await process_outbox_once()
    async with session_for(RLSContext.system()) as s:
        notes = (await s.execute(select(func.count()).select_from(m.Notification).where(
            m.Notification.user_id == uuid.UUID(c1.user_id), m.Notification.event_type == "NEW_SIGNAL"))).scalar_one()
        recips = (await s.execute(select(func.count()).select_from(m.SignalRecipient).where(
            m.SignalRecipient.signal_id == uuid.UUID(sig["id"])))).scalar_one()
        status = (await s.get(m.Signal, uuid.UUID(sig["id"]))).status
    assert notes == 1 and recips == 1 and status == "ACTIVE"


async def test_funnel_stages_are_tracked_separately(client):
    _, broker = await _setup(client)
    c1 = await make_client(client, broker, "Ravi")
    sig = await publish_signal(broker)
    rep = (await broker.get(f"/api/signals/{sig['id']}")).json()["funnel"]
    assert rep == {"recipients": 1, "dispatched": 0, "delivered": 0, "opened": 0, "acknowledged": 0}
    await process_outbox_once()
    assert (await broker.get(f"/api/signals/{sig['id']}")).json()["funnel"]["dispatched"] == 1
    await c1.get("/api/feed/signals")
    f = (await broker.get(f"/api/signals/{sig['id']}")).json()["funnel"]
    assert f["delivered"] == 1 and f["opened"] == 0
    d = (await c1.get(f"/api/feed/signals/{sig['id']}")).json()
    f = (await broker.get(f"/api/signals/{sig['id']}")).json()["funnel"]
    assert f["opened"] == 1 and f["acknowledged"] == 0
    r = await c1.post(f"/api/feed/signals/{sig['id']}/acknowledge", json={"version": d["version"]})
    assert r.status_code == 200
    assert (await broker.get(f"/api/signals/{sig['id']}")).json()["funnel"]["acknowledged"] == 1


async def test_modify_creates_version_and_keeps_original(client):
    _, broker = await _setup(client)
    c1 = await make_client(client, broker, "Ravi")
    sig = await publish_signal(broker)
    await process_outbox_once()
    r = await broker.post(f"/api/signals/{sig['id']}/modify", json={"stop_loss": "110.00", "reason": "Trail SL to cost"})
    assert r.status_code == 200 and r.json()["version"] == 2 and r.json()["status"] == "MODIFIED"
    r = await broker.post(f"/api/signals/{sig['id']}/modify", json={"targets": ["145.00", "170.00"], "reason": "Extend"})
    assert r.json()["version"] == 3
    d = (await c1.get(f"/api/feed/signals/{sig['id']}")).json()
    assert d["original"]["stop_loss"] == "100.00"
    assert d["stop_loss"] == "110.00" and d["targets"] == ["145.00", "170.00"]
    assert [v["version"] for v in d["versions"]] == [1, 2, 3]
    assert d["versions"][1]["reason"] == "Trail SL to cost"
    # Acknowledging an old version is refused.
    r = await c1.post(f"/api/feed/signals/{sig['id']}/acknowledge", json={"version": 1})
    assert r.status_code == 409
    # Event types picked by what changed.
    async with session_for(RLSContext.system()) as s:
        types = [e.event_type for e in (await s.execute(select(m.OutboxEvent).order_by(m.OutboxEvent.created_at))).scalars()]
    assert "SIGNAL_STOP_LOSS_UPDATE" in types and "SIGNAL_TARGET_UPDATE" in types


async def test_published_versions_are_immutable_in_db(client):
    _, broker = await _setup(client)
    await make_client(client, broker, "Ravi")
    sig = await publish_signal(broker)
    import pytest
    from sqlalchemy.exc import DBAPIError

    async with session_for(RLSContext.system()) as s:
        with pytest.raises(DBAPIError):
            await s.execute(update(m.SignalVersion).where(m.SignalVersion.signal_id == uuid.UUID(sig["id"]))
                            .values(stop_loss=1))
            await s.commit()


async def test_cancel_and_terminal_states(client):
    _, broker = await _setup(client)
    c1 = await make_client(client, broker, "Ravi")
    sig = await publish_signal(broker)
    r = await broker.post(f"/api/signals/{sig['id']}/cancel", json={"reason": "Market halted"})
    assert r.json()["status"] == "CANCELLED"
    assert (await broker.post(f"/api/signals/{sig['id']}/modify", json={"stop_loss": "110.00", "reason": "x y z"})).status_code == 409
    await process_outbox_once()
    notes = (await c1.get("/api/notifications?category=cancellations")).json()["items"]
    assert notes and notes[0]["event_type"] == "SIGNAL_CANCELLED"
    hist = (await c1.get("/api/feed/signals?scope=history")).json()["items"]
    assert [x["id"] for x in hist] == [sig["id"]]
    assert (await c1.get("/api/feed/signals?scope=live")).json()["items"] == []


async def test_outcomes_are_publisher_recorded(client):
    _, broker = await _setup(client)
    await make_client(client, broker, "Ravi")
    sig = await publish_signal(broker)
    r = await broker.post(f"/api/signals/{sig['id']}/outcome", json={"kind": "TARGET", "target_index": 1, "price": "140.50"})
    assert r.json()["status"] in ("PUBLISHED", "ACTIVE")  # target 1 does not close it
    r = await broker.post(f"/api/signals/{sig['id']}/outcome", json={"kind": "TARGET", "target_index": 2, "close": True})
    assert r.json()["status"] == "TARGET_HIT"
    d = (await broker.get(f"/api/signals/{sig['id']}")).json()
    assert [o["target_index"] for o in d["outcomes"]] == [1, 2]


async def test_expiry_job(client):
    _, broker = await _setup(client)
    await make_client(client, broker, "Ravi")
    sig = await publish_signal(broker)
    async with session_for(RLSContext.system()) as s:
        await s.execute(update(m.Signal).where(m.Signal.id == uuid.UUID(sig["id"])).values(
            valid_until=m.utcnow().replace(year=2020)))
        await s.commit()
    from app.services.outbox import expire_once

    assert await expire_once() == 1
    assert (await broker.get(f"/api/signals/{sig['id']}")).json()["status"] == "EXPIRED"


async def test_admin_platform_signal_reaches_selected_brokers_clients(client):
    admin = await make_admin(client)
    a = await make_broker(client, admin, "Alpha")
    b = await make_broker(client, admin, "Beta")
    a1 = await make_client(client, a, "A One")
    b1 = await make_client(client, b, "B One")
    sig = await publish_signal(admin, {"kind": "TENANTS", "tenant_ids": [a.tenant_id]})
    assert sig["recipient_count"] == 1
    assert [x["id"] for x in (await a1.get("/api/feed/signals")).json()["items"]] == [sig["id"]]
    assert (await b1.get("/api/feed/signals")).json()["items"] == []
    item = (await a1.get(f"/api/feed/signals/{sig['id']}")).json()
    assert item["publisher_name"] == "Trade Pulsar" and item["is_platform"] is True
    # Brokers can't see or change platform signals.
    assert (await a.get(f"/api/signals/{sig['id']}")).status_code == 404


async def test_staff_without_permission_cannot_publish(client):
    admin, broker = await _setup(client)
    r = await broker.post("/api/broker/invitations", json={"email": "staff@b.example.com", "full_name": "Staff Member", "role": "staff"})
    token = r.json()["invite_link"].rsplit("/", 1)[-1]
    from conftest import PASSWORD

    r = await client.post(f"/api/auth/invitations/{token}/accept", json={
        "full_name": "Staff Member", "password": PASSWORD, "accept_terms": True, "accept_risk_disclosure": True})
    staff_token = r.json()["access_token"]
    r = await client.post("/api/signals", json=signal_body(), headers={"Authorization": f"Bearer {staff_token}"})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "NOT_A_PUBLISHER"
