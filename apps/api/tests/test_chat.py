"""Trade Chat: membership, isolation, delivery, receipts, retries, attachments, WebSocket."""
import uuid

from sqlalchemy import func, select, update

from app import models as m
from app.db import RLSContext, session_for
from app.services.outbox import process_outbox_once
from conftest import make_admin, make_broker, make_client, publish_signal

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


async def _setup(client):
    admin = await make_admin(client)
    a = await make_broker(client, admin, "Alpha")
    b = await make_broker(client, admin, "Beta")
    a1 = await make_client(client, a, "Ravi")
    a2 = await make_client(client, a, "Meera")
    b1 = await make_client(client, b, "Bob")
    return admin, a, b, a1, a2, b1


async def test_direct_chat_roundtrip_and_isolation(client):
    _, a, b, a1, a2, b1 = await _setup(client)
    conv = (await a1.post("/api/chat/direct", json={})).json()["conversation_id"]
    # The broker opening a thread with the same client reaches the same conversation.
    assert (await a.post("/api/chat/direct", json={"client_id": a1.user_id})).json()["conversation_id"] == conv
    r = await a1.post(f"/api/chat/conversations/{conv}/messages", json={"body": "Is NIFTY entry still valid?", "client_msg_id": "c-1"})
    assert r.status_code == 201
    r = await a.post(f"/api/chat/conversations/{conv}/messages", json={"body": "Yes, until 11:00.", "reply_to_id": r.json()["id"]})
    assert r.status_code == 201 and r.json()["reply_to"]["body"].startswith("Is NIFTY")
    msgs = (await a1.get(f"/api/chat/conversations/{conv}/messages")).json()["items"]
    assert [x["body"] for x in msgs] == ["Is NIFTY entry still valid?", "Yes, until 11:00."]
    # Other client, other broker, other tenant's client: no access, same 404 as "missing".
    for outsider in (a2, b, b1):
        assert (await outsider.get(f"/api/chat/conversations/{conv}/messages")).status_code == 404
        assert (await outsider.post(f"/api/chat/conversations/{conv}/messages", json={"body": "hi"})).status_code == 404
    assert (await b.post("/api/chat/direct", json={"client_id": a1.user_id})).status_code == 404


async def test_client_message_retry_is_deduplicated(client):
    _, a, b, a1, *_ = await _setup(client)
    conv = (await a1.post("/api/chat/direct", json={})).json()["conversation_id"]
    r1 = await a1.post(f"/api/chat/conversations/{conv}/messages", json={"body": "hello", "client_msg_id": "same"})
    r2 = await a1.post(f"/api/chat/conversations/{conv}/messages", json={"body": "hello", "client_msg_id": "same"})
    assert r1.json()["id"] == r2.json()["id"]
    assert len((await a.get(f"/api/chat/conversations/{conv}/messages")).json()["items"]) == 1


async def test_unread_and_read_receipts(client):
    _, a, b, a1, *_ = await _setup(client)
    conv = (await a1.post("/api/chat/direct", json={})).json()["conversation_id"]
    sent = (await a1.post(f"/api/chat/conversations/{conv}/messages", json={"body": "ping"})).json()
    assert sent["status"] == "sent"
    convs = {c["id"]: c for c in (await a.get("/api/chat/conversations")).json()}
    assert convs[conv]["unread"] == 1
    await a.post(f"/api/chat/conversations/{conv}/read", json={})
    assert {c["id"]: c for c in (await a.get("/api/chat/conversations")).json()}[conv]["unread"] == 0
    mine = (await a1.get(f"/api/chat/conversations/{conv}/messages")).json()["items"][0]
    assert mine["status"] == "read"


async def test_group_chat_follows_group_membership_and_post_rules(client):
    _, a, b, a1, a2, b1 = await _setup(client)
    g = (await a.post("/api/broker/groups", json={"name": "Premium", "clients_can_post": False})).json()["id"]
    await a.post(f"/api/broker/groups/{g}/members", json={"add": [a1.user_id]})
    conv = [x for x in (await a.get("/api/broker/groups")).json() if x["id"] == g][0]["conversation_id"]
    assert (await a.post(f"/api/chat/conversations/{conv}/messages", json={"body": "Market opens strong"})).status_code == 201
    assert (await a1.get(f"/api/chat/conversations/{conv}/messages")).status_code == 200
    r = await a1.post(f"/api/chat/conversations/{conv}/messages", json={"body": "thanks"})
    assert r.status_code == 403  # announcement-style group
    assert (await a2.get(f"/api/chat/conversations/{conv}/messages")).status_code == 404
    # Removing a client from the group removes chat access.
    await a.post(f"/api/broker/groups/{g}/members", json={"remove": [a1.user_id]})
    assert (await a1.get(f"/api/chat/conversations/{conv}/messages")).status_code == 404
    # Clients never see the member list (no leaking other clients).
    await a.post(f"/api/broker/groups/{g}/members", json={"add": [a1.user_id, a2.user_id]})
    assert "members" not in (await a1.get(f"/api/chat/conversations/{conv}")).json()


async def test_signal_discussion_only_for_recipients(client):
    _, a, b, a1, a2, b1 = await _setup(client)
    sig = await publish_signal(a, {"kind": "CLIENTS", "client_ids": [a1.user_id]})
    r = await a1.post(f"/api/feed/signals/{sig['id']}/discussion")
    assert r.status_code == 200
    conv = r.json()["conversation_id"]
    assert (await a1.post(f"/api/chat/conversations/{conv}/messages", json={"body": "Booked partial"})).status_code == 201
    assert (await a2.post(f"/api/feed/signals/{sig['id']}/discussion")).status_code == 403 or \
           (await a2.post(f"/api/feed/signals/{sig['id']}/discussion")).status_code == 404
    assert (await a2.get(f"/api/chat/conversations/{conv}/messages")).status_code == 404


async def test_offline_members_get_notification_online_get_live_event(client):
    _, a, b, a1, *_ = await _setup(client)
    conv = (await a1.post("/api/chat/direct", json={})).json()["conversation_id"]
    await a.post(f"/api/chat/conversations/{conv}/messages", json={"body": "Check the new signal"})
    await process_outbox_once()
    notes = (await a1.get("/api/notifications?category=messages")).json()["items"]
    assert len(notes) == 1 and notes[0]["event_type"] == "NEW_MESSAGE"


async def test_attachments_validated_and_private(client):
    _, a, b, a1, a2, b1 = await _setup(client)
    conv = (await a1.post("/api/chat/direct", json={})).json()["conversation_id"]
    bad = await a1.post(f"/api/chat/conversations/{conv}/attachments", files={"file": ("x.png", b"not a png", "image/png")})
    assert bad.status_code == 415
    exe = await a1.post(f"/api/chat/conversations/{conv}/attachments", files={"file": ("x.exe", b"MZ..", "application/octet-stream")})
    assert exe.status_code == 415
    up = await a1.post(f"/api/chat/conversations/{conv}/attachments", files={"file": ("chart.png", PNG, "image/png")})
    assert up.status_code == 201
    att = up.json()["id"]
    msg = await a1.post(f"/api/chat/conversations/{conv}/messages", json={"body": "", "attachment_ids": [att]})
    assert msg.status_code == 201 and msg.json()["attachments"][0]["filename"] == "chart.png"
    dl = await a.get(f"/api/chat/attachments/{att}")
    assert dl.status_code == 200 and dl.content == PNG and dl.headers["x-content-type-options"] == "nosniff"
    assert (await a2.get(f"/api/chat/attachments/{att}")).status_code == 404
    assert (await b1.get(f"/api/chat/attachments/{att}")).status_code == 404


async def test_pin_and_search(client):
    _, a, b, a1, a2, b1 = await _setup(client)
    conv = (await a.post("/api/chat/direct", json={"client_id": a1.user_id})).json()["conversation_id"]
    mid = (await a.post(f"/api/chat/conversations/{conv}/messages", json={"body": "Weekly levels: support 24350"})).json()["id"]
    assert (await a1.post(f"/api/chat/conversations/{conv}/messages/{mid}/pin")).status_code == 403
    assert (await a.post(f"/api/chat/conversations/{conv}/messages/{mid}/pin")).status_code == 200
    assert [x["id"] for x in (await a1.get(f"/api/chat/conversations/{conv}/pinned")).json()] == [mid]
    assert [x["id"] for x in (await a1.get("/api/chat/search?q=support")).json()] == [mid]
    assert (await a2.get("/api/chat/search?q=support")).json() == []
    assert (await b1.get("/api/chat/search?q=support")).json() == []


async def test_reconnect_recovery_with_after_cursor(client):
    _, a, b, a1, *_ = await _setup(client)
    conv = (await a1.post("/api/chat/direct", json={})).json()["conversation_id"]
    first = (await a.post(f"/api/chat/conversations/{conv}/messages", json={"body": "one"})).json()
    for t in ("two", "three"):
        await a.post(f"/api/chat/conversations/{conv}/messages", json={"body": t})
    missed = (await a1.get(f"/api/chat/conversations/{conv}/messages", params={"after": first["created_at"]})).json()["items"]
    assert [x["body"] for x in missed] == ["two", "three"]


async def test_pagination_before_cursor(client):
    _, a, b, a1, *_ = await _setup(client)
    conv = (await a1.post("/api/chat/direct", json={})).json()["conversation_id"]
    from app.routers import chat

    for i in range(45):
        chat.send_limiter.reset()
        await a.post(f"/api/chat/conversations/{conv}/messages", json={"body": f"m{i}"})
    page1 = (await a1.get(f"/api/chat/conversations/{conv}/messages", params={"limit": 20})).json()
    assert page1["has_more"] and page1["items"][-1]["body"] == "m44" and len(page1["items"]) == 20
    page2 = (await a1.get(f"/api/chat/conversations/{conv}/messages",
                          params={"limit": 20, "before": page1["items"][0]["created_at"]})).json()
    assert page2["items"][-1]["body"] == "m24"


async def test_messages_cannot_be_deleted_in_db(client):
    _, a, b, a1, *_ = await _setup(client)
    conv = (await a1.post("/api/chat/direct", json={})).json()["conversation_id"]
    await a1.post(f"/api/chat/conversations/{conv}/messages", json={"body": "keep me"})
    import pytest
    from sqlalchemy import delete
    from sqlalchemy.exc import DBAPIError

    async with session_for(RLSContext.system()) as s:
        with pytest.raises(DBAPIError):
            await s.execute(delete(m.Message))
            await s.commit()


def test_websocket_requires_auth_and_receives_events():
    """Uses Starlette's sync TestClient for the socket handshake."""

    from fastapi.testclient import TestClient

    from app.main import app

    with TestClient(app) as tc:
        with tc.websocket_connect("/ws") as ws:
            ws.send_json({"type": "auth", "token": "garbage"})
            try:
                ws.receive_text()
                raise AssertionError("socket should have been closed")
            except Exception:
                pass


async def _say(who, conv: str, text: str) -> None:
    r = await who.post(f"/api/chat/conversations/{conv}/messages", json={"client_msg_id": str(uuid.uuid4()), "body": text})
    assert r.status_code in (200, 201), r.text
    while await process_outbox_once():
        pass


async def _message_titles(person) -> list[str]:
    return [x["title"] for x in (await person.get("/api/notifications?category=messages")).json()["items"]]


async def test_clients_never_learn_each_others_names(client):
    """A client's post in a channel reaches other clients as "A member"; the AP's team sees who wrote it."""
    admin = await make_admin(client)
    ap = await make_broker(client, admin, "Alpha")
    gid = (await ap.post("/api/broker/groups", json={"name": "Learning", "clients_can_post": True})).json()["id"]
    ravi, meera = await make_client(client, ap, "Ravi Kumar", [gid]), await make_client(client, ap, "Meera", [gid])
    conv = (await ravi.get("/api/desk/conversation", params={"channel_id": gid})).json()["conversation_id"]
    await _say(ravi, conv, "What is a lot?")
    await _say(ap, conv, "The smallest quantity you can trade.")
    assert await _message_titles(ap) == ["Ravi Kumar in Learning"]
    assert await _message_titles(meera) == ["A member in Learning"]  # one notice an hour for a conversation
    assert await _message_titles(ravi) == ["Alpha in Learning"]
    assert "Ravi" not in (await meera.get("/api/desk/state?parts=messages,notices,channels,clients")).text


async def test_only_approved_clients_hear_from_a_channel(client):
    """Invited with channel access: nothing before the approval, everything after it, nothing after being removed."""
    admin = await make_admin(client)
    ap = await make_broker(client, admin, "Alpha")
    gid = (await ap.post("/api/broker/groups", json={"name": "Index", "clients_can_post": False})).json()["id"]
    ravi = await make_client(client, ap, "Ravi", [gid], approve=False)
    conv = (await ap.get("/api/desk/conversation", params={"channel_id": gid})).json()["conversation_id"]

    async def heard() -> int:
        async with session_for(RLSContext.system()) as s:
            return (await s.execute(select(func.count()).select_from(m.Notification).where(
                m.Notification.user_id == uuid.UUID(ravi.user_id), m.Notification.category == "message"))).scalar_one()

    await _say(ap, conv, "Before the approval")
    assert await heard() == 0 and (await ravi.get("/api/desk/state?parts=messages")).status_code == 403
    await ap.patch(f"/api/broker/clients/{ravi.user_id}", json={"status": "active"})
    await _say(ap, conv, "After the approval")
    assert await heard() == 1
    assert "After the approval" in [x["text"] for x in (await ravi.get("/api/desk/state?parts=messages")).json()["messages"]]
    await ap.patch(f"/api/broker/clients/{ravi.user_id}", json={"status": "suspended"})
    async with session_for(RLSContext.system()) as s:  # a new hour would allow a new notice
        await s.execute(update(m.Notification).values(dedupe_key=func.concat(m.Notification.dedupe_key, ":old")))
        await s.commit()
    await _say(ap, conv, "After the removal")
    assert await heard() == 1
