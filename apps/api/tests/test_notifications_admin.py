"""Notifications (in-app + push retries), announcements, support, admin console."""
import uuid

from sqlalchemy import func, select, update

from app import models as m
from app.db import RLSContext, session_for
from app.services import notify
from app.services.outbox import process_outbox_once
from conftest import make_admin, make_broker, make_client, publish_signal


async def _register_device(actor, n=1):
    await process_outbox_once()  # flush earlier account notices so only new events get push
    for i in range(n):
        r = await actor.post("/api/push/devices", json={"endpoint": f"https://push.example.com/{uuid.uuid4()}",
                                                         "p256dh": "B" * 20, "auth": "A" * 16})
        assert r.status_code == 201, r.text


async def test_push_delivery_failures_are_retried_then_marked_dead(client):
    admin = await make_admin(client)
    broker = await make_broker(client, admin, "Alpha")
    c1 = await make_client(client, broker, "Ravi")
    await _register_device(c1)
    await publish_signal(broker)
    await process_outbox_once()
    calls = []

    def failing(device, payload):
        calls.append(payload)
        raise RuntimeError("push service unavailable")

    async with session_for(RLSContext.system()) as s:
        assert await notify.process_push_deliveries(s, sender=failing) == 1
    async with session_for(RLSContext.system()) as s:
        d = (await s.execute(select(m.NotificationDelivery))).scalar_one()
        assert d.status == "failed" and d.attempts == 1 and "unavailable" in d.last_error
    # Lock-screen payload hides signal content by default.
    assert calls[0]["title"] == "New trade" and "NIFTY" not in calls[0]["body"]
    for _ in range(notify.MAX_PUSH_ATTEMPTS - 1):
        async with session_for(RLSContext.system()) as s:
            await s.execute(update(m.NotificationDelivery).values(next_attempt_at=m.utcnow()))
            await s.commit()
        async with session_for(RLSContext.system()) as s:
            await notify.process_push_deliveries(s, sender=failing)
    async with session_for(RLSContext.system()) as s:
        d = (await s.execute(select(m.NotificationDelivery))).scalar_one()
        assert d.status == "dead" and d.attempts == notify.MAX_PUSH_ATTEMPTS
    fails = (await admin.get("/api/admin/failures")).json()["push"]
    assert len(fails) == 1 and fails[0]["status"] == "dead"
    # The signal is still in the client's feed and notification centre regardless of push.
    assert len((await c1.get("/api/feed/signals")).json()["items"]) == 1
    assert len((await c1.get("/api/notifications?category=signals")).json()["items"]) == 1


async def test_push_success_and_expired_subscription(client):
    admin = await make_admin(client)
    broker = await make_broker(client, admin, "Alpha")
    c1 = await make_client(client, broker, "Ravi")
    await _register_device(c1, n=2)
    await publish_signal(broker)
    await process_outbox_once()

    class Gone(Exception):
        response = type("R", (), {"status_code": 410})()

    state = {"n": 0}

    def sender(device, payload):
        state["n"] += 1
        if state["n"] == 2:
            raise Gone("expired")

    async with session_for(RLSContext.system()) as s:
        await notify.process_push_deliveries(s, sender=sender)
    async with session_for(RLSContext.system()) as s:
        statuses = sorted(d.status for d in (await s.execute(select(m.NotificationDelivery))).scalars())
        disabled = (await s.execute(select(func.count()).select_from(m.PushDevice).where(m.PushDevice.disabled_at.is_not(None)))).scalar_one()
    assert statuses == ["dead", "sent"] and disabled == 1


async def test_preferences_suppress_push_but_not_in_app(client):
    admin = await make_admin(client)
    broker = await make_broker(client, admin, "Alpha")
    c1 = await make_client(client, broker, "Ravi")
    await _register_device(c1)
    r = await c1.put("/api/notification-preferences", json={"push_signals": False, "push_signal_updates": True,
                                                              "push_messages": True, "push_announcements": True,
                                                              "show_details_in_push": False})
    assert r.status_code == 200
    await publish_signal(broker)
    await process_outbox_once()
    async with session_for(RLSContext.system()) as s:
        assert (await s.execute(select(func.count()).select_from(m.NotificationDelivery))).scalar_one() == 0
    assert len((await c1.get("/api/notifications?category=signals")).json()["items"]) == 1


async def test_notifications_are_private(client):
    admin = await make_admin(client)
    broker = await make_broker(client, admin, "Alpha")
    c1 = await make_client(client, broker, "Ravi")
    c2 = await make_client(client, broker, "Meera")
    await publish_signal(broker, {"kind": "CLIENTS", "client_ids": [c1.user_id]})
    await process_outbox_once()
    nid = (await c1.get("/api/notifications?category=signals")).json()["items"][0]["id"]
    assert (await c2.get("/api/notifications?category=signals")).json()["items"] == []
    await c2.post(f"/api/notifications/{nid}/read")
    assert (await c1.get("/api/notifications?category=signals")).json()["items"][0]["read"] is False


async def test_announcements_reach_audience_only(client):
    admin = await make_admin(client)
    a = await make_broker(client, admin, "Alpha")
    b = await make_broker(client, admin, "Beta")
    a1 = await make_client(client, a, "Ravi")
    b1 = await make_client(client, b, "Bob")

    async def heard(who) -> list[str]:
        return [x["title"] for x in (await who.get("/api/notifications?category=announcements")).json()["items"]]

    body = {"title": "New features", "body": "Trades now show the lot size.", "audience_kind": "ALL_BROKERS"}
    assert (await admin.post("/api/announcements/preview", json=body)).json()["recipient_count"] == 2
    r = await admin.post("/api/announcements", json={**body, "confirm_recipient_count": 1})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "AUDIENCE_CHANGED"
    assert (await admin.post("/api/announcements", json={**body, "confirm_recipient_count": 2})).status_code == 201
    r = await admin.post("/api/announcements", json={"title": "For Alpha", "body": "Your plan changes.", "audience_kind": "TENANTS",
                                                      "tenant_ids": [a.tenant_id], "confirm_recipient_count": 2})
    assert r.status_code == 201
    while await process_outbox_once():
        pass
    assert (await heard(a), await heard(a1)) == (["For Alpha", "New features"], ["For Alpha"])
    assert (await heard(b), await heard(b1)) == (["New features"], [])
    sent = (await admin.get("/api/announcements")).json()
    assert [(x["title"], x["tenants"]) for x in sent] == [("For Alpha", ["Alpha"]), ("New features", [])]
    for who in (a, a1):  # an AP announces in their channels instead
        assert (await who.post("/api/announcements", json={**body, "confirm_recipient_count": 2})).status_code == 403
        assert (await who.get("/api/announcements")).status_code == 403


async def test_support_tickets_scoped(client):
    admin = await make_admin(client)
    a = await make_broker(client, admin, "Alpha")
    b = await make_broker(client, admin, "Beta")
    a1 = await make_client(client, a, "Ravi")
    r = await a1.post("/api/support/tickets", json={"kind": "complaint", "subject": "Late signal", "body": "Got it after entry."})
    assert r.status_code == 201
    tid = r.json()["id"]
    assert len((await a.get("/api/support/tickets")).json()) == 1
    assert (await b.get("/api/support/tickets")).json() == []
    assert (await b.patch(f"/api/support/tickets/{tid}", json={"status": "resolved"})).status_code == 404
    assert (await a.patch(f"/api/support/tickets/{tid}", json={"status": "resolved", "resolution": "Explained delay"})).status_code == 200
    seen = (await admin.get("/api/support/tickets")).json()
    assert {(t["kind"], t["tenant"], t["status"]) for t in seen} >= {("complaint", "Alpha", "resolved")}


async def test_admin_suspends_user_and_tenant(client):
    admin = await make_admin(client)
    a = await make_broker(client, admin, "Alpha")
    a1 = await make_client(client, a, "Ravi")
    assert (await admin.patch(f"/api/admin/users/{a1.user_id}", json={"status": "suspended"})).status_code == 200
    assert (await a1.get("/api/feed/signals")).status_code == 401
    assert (await admin.patch(f"/api/admin/tenants/{a.tenant_id}", json={"status": "suspended"})).status_code == 200
    assert (await a.get("/api/broker/dashboard")).status_code == 403
    logs = (await admin.get("/api/admin/audit-logs?action=admin.")).json()
    assert {x["action"] for x in logs} >= {"admin.user_status", "admin.tenant_update"}


async def test_admin_overview_health_and_dead_event_retry(client):
    admin = await make_admin(client)
    await make_broker(client, admin, "Alpha")
    ov = (await admin.get("/api/admin/overview")).json()
    assert ov["tenants"]["active"] == 1
    h = (await admin.get("/api/admin/health")).json()
    assert h["database_ms"] >= 0
    async with session_for(RLSContext.system()) as s:
        s.add(m.OutboxEvent(event_type="UNKNOWN", payload={}, dedupe_key="x", status="dead", attempts=8))
        await s.commit()
    ev = (await admin.get("/api/admin/failures")).json()["events"][0]
    assert (await admin.post(f"/api/admin/failures/events/{ev['id']}/retry")).status_code == 200


async def test_broker_dashboard_counts(client):
    admin = await make_admin(client)
    a = await make_broker(client, admin, "Alpha")
    await make_client(client, a, "Ravi")
    await make_client(client, a, "Meera", approve=False)
    await publish_signal(a)
    d = (await a.get("/api/broker/dashboard")).json()
    assert d["clients"]["total"] == 2 and d["clients"]["pending"] == 1
    assert d["signals"]["published_today"] == 1 and d["signals"]["active"] == 1
