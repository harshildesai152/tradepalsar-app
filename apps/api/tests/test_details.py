"""Small things that went wrong once: each test here failed before its fix (full check of the app, December 2026)."""
import json
import uuid

from sqlalchemy import select

from app import models as m
from app.db import RLSContext, session_for
from app.services import notify
from app.services.outbox import process_outbox_once
from app.services.realtime import manager
from conftest import PASSWORD, enrol_mfa, make_admin, make_broker, make_client, publish_signal, signal_body


class Phone:
    """An open app"""
    def __init__(self):
        self.got = []

    async def send_text(self, text):
        self.got.append(json.loads(text)["event"])

    async def close(self, code=1000):
        pass


async def _ap(client, name="Alpha"):
    admin = await make_admin(client)
    return admin, await make_broker(client, admin, name)


async def _channel(ap, name, member_ids=()):
    gid = (await ap.post("/api/broker/groups", json={"name": name})).json()["id"]
    if member_ids:
        await ap.post(f"/api/broker/groups/{gid}/members", json={"add": list(member_ids)})
    return gid


async def test_a_time_without_a_zone_or_a_wrong_one_is_no_server_error(client):
    admin, ap = await _ap(client)
    c1 = await make_client(client, ap, "Ravi")
    conv = (await c1.post("/api/chat/direct", json={})).json()["conversation_id"]
    await ap.post(f"/api/chat/conversations/{conv}/messages", json={"body": "Hello"})
    t = "2030-01-01T10:00:00"
    for who, url in ((admin, f"/api/admin/audit-logs?before={t}"), (c1, f"/api/chat/conversations/{conv}/messages?before={t}"), (c1, f"/api/chat/conversations/{conv}/messages?after={t}"),
                     (c1, f"/api/desk/messages?conversation_id={conv}&before={t}"), (c1, f"/api/notifications?before={t}"), (c1, f"/api/feed/signals?before={t}"),
                     (ap, f"/api/signals?before={t}")):
        assert (await who.get(url)).status_code == 200, url
        assert (await who.get(url.replace(t, "yesterday"))).status_code == 422, url
    assert (await c1.post(f"/api/chat/conversations/{conv}/read", json={"up_to": t})).status_code == 200
    r = await ap.post("/api/signals", json=signal_body(validity="POSITIONAL", valid_until=t))
    assert r.status_code < 500, r.text


async def test_only_who_may_publish_touches_drafts(client):
    _, ap = await _ap(client)
    r = await ap.post("/api/broker/invitations", json={"email": "staff@b.example.com", "full_name": "Staff Member", "role": "staff"})
    token = r.json()["invite_link"].rsplit("/", 1)[-1]
    await client.post(f"/api/auth/invitations/{token}/accept", json={"full_name": "Staff Member", "password": PASSWORD, "accept_terms": True, "accept_risk_disclosure": True})
    r = await client.post("/api/auth/login", json={"email": "staff@b.example.com", "password": PASSWORD})
    staff = {"Authorization": f"Bearer {(await enrol_mfa(client, r.json()['access_token']))[0]}"}
    draft = (await ap.post("/api/signals", json=signal_body())).json()["id"]
    r = await client.put(f"/api/signals/{draft}", json=signal_body(stop_loss="90.00"), headers=staff)
    assert r.status_code == 403 and r.json()["detail"]["code"] == "NOT_A_PUBLISHER"
    assert (await client.delete(f"/api/signals/{draft}", headers=staff)).status_code == 403
    assert (await ap.delete(f"/api/signals/{draft}")).status_code == 200


async def test_two_targets_at_the_same_price_are_refused(client):
    _, ap = await _ap(client)
    r = await ap.post("/api/signals", json=signal_body(targets=["140.00", "140.00"]))
    assert r.status_code == 422 and r.json()["detail"]["code"] == "INVALID_TARGETS"
    r = await ap.post("/api/signals", json=signal_body(direction="SELL", stop_loss="150.00", targets=["100.00", "100.00"]))
    assert r.status_code == 422 and r.json()["detail"]["code"] == "INVALID_TARGETS"


async def test_a_message_after_reading_is_announced_again(client):
    _, ap = await _ap(client)
    c1 = await make_client(client, ap, "Ravi")
    conv = (await c1.post("/api/chat/direct", json={})).json()["conversation_id"]
    last = None

    async def write(text):
        nonlocal last
        last = (await ap.post(f"/api/chat/conversations/{conv}/messages", json={"body": text})).json()
        await process_outbox_once()
        return [n["body"] for n in (await c1.get("/api/notifications?category=messages")).json()["items"]]

    assert await write("First") == ["First"]
    assert await write("Second") == ["First"]  # still unread: once is enough
    assert (await c1.post(f"/api/chat/conversations/{conv}/read", json={"up_to": last["created_at"]})).status_code == 200
    assert await write("Third") == ["Third", "First"]
    assert await write("Fourth") == ["Third", "First"]


async def test_every_trade_and_every_chat_has_its_own_line_on_the_phone(client):
    _, ap = await _ap(client)
    c1 = await make_client(client, ap, "Ravi")
    await process_outbox_once()
    await c1.post("/api/push/devices", json={"endpoint": f"https://fcm.googleapis.com/fcm/send/{uuid.uuid4()}", "p256dh": "B" * 20, "auth": "A" * 16})
    one = await publish_signal(ap)
    await publish_signal(ap, instrument="BANKNIFTY")
    assert (await ap.post(f"/api/signals/{one['id']}/cancel", json={"reason": "No longer valid"})).status_code == 200
    conv = (await c1.post("/api/chat/direct", json={})).json()["conversation_id"]
    await ap.post(f"/api/chat/conversations/{conv}/messages", json={"body": "Hello"})
    await process_outbox_once()
    sent = []
    async with session_for(RLSContext.system()) as s:
        await notify.process_push_deliveries(s, sender=lambda device, payload: sent.append(payload))
    tags = {}
    for x in sent:
        tags.setdefault(x["title"], []).append(x["tag"])
    assert len(tags["New trade"]) == len(set(tags["New trade"])) == 2  # the second one does not replace the first
    assert tags["Trade cancelled"][0] in tags["New trade"]  # but news about a trade replaces its older line
    assert tags["New message"][0] not in tags["New trade"]


async def test_open_apps_learn_at_once_that_the_ap_was_suspended(client):
    admin, ap = await _ap(client)
    c1 = await make_client(client, ap, "Ravi")
    other = await make_client(client, await make_broker(client, admin, "Beta"), "Bob")
    phones = {x.user_id: Phone() for x in (ap, c1, other)}
    for uid, ws in phones.items():
        await manager.add(uuid.UUID(uid), ws)
    r = await admin.patch(f"/api/admin/tenants/{ap.tenant_id}", json={"status": "suspended", "reason": "Documents were not real"})
    assert r.status_code == 200
    assert "access.changed" in phones[ap.user_id].got and "access.changed" in phones[c1.user_id].got
    assert not phones[other.user_id].got


async def test_a_channel_with_a_live_trade_cannot_be_removed(client):
    _, ap = await _ap(client)
    c1 = await make_client(client, ap, "Ravi")
    gid = await _channel(ap, "Index options", [c1.user_id])
    await publish_signal(ap, {"kind": "GROUPS", "group_ids": [gid]})
    r = await ap.delete(f"/api/broker/groups/{gid}")
    assert r.status_code == 409 and r.json()["detail"]["code"] == "LIVE_TRADES"
    empty = await _channel(ap, "Old calls")
    assert (await ap.delete(f"/api/broker/groups/{empty}")).status_code == 200


async def test_messages_say_channel_like_the_app(client):
    _, ap = await _ap(client)
    await _channel(ap, "Index options")
    c1 = await make_client(client, ap, "Ravi")
    for r in (await ap.post("/api/broker/groups", json={"name": "Index options"}), await ap.patch(f"/api/broker/groups/{uuid.uuid4()}", json={"name": "Other"}),
              await ap.patch(f"/api/broker/clients/{c1.user_id}", json={"group_ids": [str(uuid.uuid4())]})):
        text = r.json()["detail"]["message"].lower()
        assert r.status_code >= 400 and "channel" in text and "group" not in text


async def test_failed_events_leave_nothing_half_done(client):
    """The test above rely on it: every queued event of these steps really ended."""
    _, ap = await _ap(client)
    await make_client(client, ap, "Ravi")
    await publish_signal(ap)
    await process_outbox_once(batch=100)
    async with session_for(RLSContext.system()) as s:
        assert not (await s.execute(select(m.OutboxEvent.last_error).where(m.OutboxEvent.status != "done"))).all()


async def test_a_name_or_text_of_spaces_only_is_refused(client):
    admin, ap = await _ap(client)
    c1 = await make_client(client, ap, "Ravi")
    blank = "      "
    for who, url, body in (
        (ap, "/api/broker/groups", {"name": blank}), (ap, "/api/broker/invitations", {"email": "x@example.com", "full_name": blank}),
        (c1, "/api/support/tickets", {"kind": "complaint", "subject": blank, "body": blank}), (admin, "/api/announcements/preview", {"title": blank, "body": blank, "audience_kind": "ALL_USERS"})):
        assert (await who.post(url, json=body)).status_code == 422, url
    ok = {"full_name": "Asha Rao", "email": "new@example.com", "password": PASSWORD, "business_name": "Rao Trades", "accept_terms": True}
    assert (await client.post("/api/auth/broker-application", json={**ok, "full_name": blank})).status_code == 422
    assert (await client.post("/api/auth/broker-application", json={**ok, "business_name": blank})).status_code == 422
    r = await client.post("/api/auth/broker-application", json={**ok, "full_name": "  Asha Rao  "})
    assert r.status_code == 201
    async with session_for(RLSContext.system()) as s:
        assert (await s.execute(select(m.User.full_name).where(m.User.email == "new@example.com"))).scalar_one() == "Asha Rao"


async def test_what_the_database_cannot_hold_is_the_senders_mistake(client):
    admin, ap = await _ap(client)
    c1 = await make_client(client, ap, "Ravi")
    zero = "Index\x00options"
    for r in (await ap.post("/api/broker/groups", json={"name": zero}), await admin.get("/api/admin/users", params={"q": zero}), await c1.get("/api/notifications", params={"category": zero}),
              await ap.get("/api/broker/clients", params={"offset": 10**30}), await admin.get("/api/admin/users", params={"offset": 10**30})):
        assert r.status_code < 500, (str(r.request.url)[:80], r.text)
    assert (await ap.post("/api/broker/groups", json={"name": "Index options"})).status_code == 201  # and the next one works
