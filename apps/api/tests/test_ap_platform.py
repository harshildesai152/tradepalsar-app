"""AP verification, joining by code, the desk read model, and the trade lifecycle."""
import asyncio
from datetime import date, datetime, timedelta, timezone
import json
import uuid

import pytest
from sqlalchemy import select, text, update

from app import models as m
from app.db import RLSContext, session_for
from app.services import calendar
from app.services.outbox import expire_once, process_outbox_once
from tests.conftest import PASSWORD, enrol_mfa, make_admin, make_broker, make_client, publish_signal

PDF = ("letter.pdf", b"%PDF-1.4 sample", "application/pdf")
VALUES = {"IDENTITY": "Asha Rao", "PAN": "ABCDE1234F", "BROKER": "CONF-1", "EXCHANGE": "EX-1", "AP_REG": "AP-1", "SEGMENTS": "SEG-1", "COMMS": "COM-1"}
BASE = [k for k in VALUES if k != "COMMS"]
ALL_SEGMENTS = ["NSE_EQ", "BSE_EQ", "NSE_FO", "BSE_FO"]


def far_expiry() -> str:
    d = date.today() + timedelta(days=30)
    return d.isoformat()


def trade(channels, **over) -> dict:
    return {"exchange": "NSE", "segment": "OPT", "symbol": "NIFTY", "expiry": far_expiry(), "strike": "26000", "option_type": "CE", "side": "BUY",
            "holding": "Positional", "lots": 2, "lot_size": 65, "entry": "120.00", "stop_loss": "95.00", "targets": ["145.00", "170.00", "200.00"],
            "rationale": "Support held twice", "category": "BROKER", "channel_ids": channels, "agreed": True, **over}


async def pending_ap(client):
    from tests.conftest import Actor

    email = f"ap-{uuid.uuid4().hex[:6]}@broker.example.com"
    r = await client.post("/api/auth/broker-application", json={"full_name": "Asha Rao", "email": email, "password": PASSWORD,
                                                               "business_name": "Asha Trades", "accept_terms": True})
    assert r.status_code == 201, r.text
    token, _ = await enrol_mfa(client, (await client.post("/api/auth/login", json={"email": email, "password": PASSWORD})).json()["access_token"])
    me = (await client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})).json()
    ap = Actor(client, email, token, me["user"]["id"], me["tenant"]["id"])
    r = await ap.put("/api/broker/registration", json={"name": "Asha Trades", "broker": "Demo Broker Ltd", "reg_no": "AP-1", "kinds": ["AP"],
                                                       "segments": ALL_SEGMENTS})
    assert r.status_code == 200, r.text
    return ap


async def submit(ap, step, value=None, file=PDF):
    return await ap.post(f"/api/broker/verification/{step}", data={"value": value or VALUES[step]}, files={"file": file})


async def approve(ap, admin, steps):
    for step in steps:
        r = await submit(ap, step)
        assert r.status_code == 201, r.text
        r = await admin.post(f"/api/admin/verification/{r.json()['id']}/decide", json={"approve": True})
        assert r.status_code == 200, r.text


async def verified_ap(client):
    admin = await make_admin(client)
    ap = await pending_ap(client)
    await approve(ap, admin, VALUES)
    assert (await admin.patch(f"/api/admin/tenants/{ap.tenant_id}", json={"publishing_mode": "live"})).status_code == 200
    return admin, ap


async def channel(ap, name="Index options", category="BROKER", members=(), replies=False) -> str:
    r = await ap.post("/api/broker/groups", json={"name": name, "category": category, "clients_can_post": replies})
    assert r.status_code == 201, r.text
    if members:
        assert (await ap.post(f"/api/broker/groups/{r.json()['id']}/members", json={"add": [c.user_id for c in members]})).status_code == 200
    return r.json()["id"]


async def desk(actor, *parts) -> dict:
    r = await actor.get("/api/desk/state", params={"parts": ",".join(parts)})
    assert r.status_code == 200, r.text
    return r.json()


async def one_trade(actor, tid) -> dict:
    return next(t for t in (await desk(actor, "trades"))["trades"] if t["id"] == tid)


async def setup_trade(client, **over):
    admin, ap = await verified_ap(client)
    ravi = await make_client(client, ap, "Ravi")
    ch = await channel(ap, members=[ravi])
    r = await ap.post("/api/desk/trades/publish", json=trade([ch], **over))
    assert r.status_code == 201, r.text
    return admin, ap, ravi, ch, r.json()["id"]


async def record(ap, tid, **body):
    return await ap.post(f"/api/signals/{tid}/outcome", json=body)


# --- verification ---------------------------------------------------------------------


async def test_upload_is_not_approval_and_workspace_opens_after_review(client):
    admin = await make_admin(client)
    ap = await pending_ap(client)
    assert (await desk(ap, "aps"))["aps"][0]["status"] == "pending"  # a waiting AP can open the compliance page
    assert (await ap.get("/api/broker/clients")).status_code == 403  # but not the workspace
    ids = {}
    for step in BASE:
        r = await submit(ap, step)
        assert r.status_code == 201, r.text
        ids[step] = r.json()["id"]
    me = (await desk(ap, "aps"))["aps"][0]
    assert me["verified"] is False and me["status"] == "pending"
    assert (await ap.post(f"/api/admin/verification/{ids['PAN']}/decide", json={"approve": True})).status_code == 403
    assert (await admin.post(f"/api/admin/verification/{ids['PAN']}/decide", json={"approve": False})).status_code == 422
    for i, step in enumerate(BASE):
        r = await admin.post(f"/api/admin/verification/{ids[step]}/decide", json={"approve": True})
        assert r.json()["tenant_status"] == ("active" if i == len(BASE) - 1 else "pending")
    assert (await admin.post(f"/api/admin/verification/{ids['PAN']}/decide", json={"approve": True})).status_code == 409
    me = (await desk(ap, "aps"))["aps"][0]
    assert me["verified"] and me["inviteCode"].startswith("TP-")
    # Live trade publishing still needs the broker's written approval.
    assert "BROKER" not in me["allowed"]
    r = await admin.patch(f"/api/admin/tenants/{ap.tenant_id}", json={"publishing_mode": "live"})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "NOT_VERIFIED"


async def test_verification_input_checks_and_encryption(client):
    admin = await make_admin(client)
    ap = await pending_ap(client)
    assert (await submit(ap, "PAN", "12345")).status_code == 422
    assert (await submit(ap, "SEBI_RA", "INH000000001")).status_code == 404  # not this registration type
    assert (await submit(ap, "PAN", file=("x.pdf", b"MZ not a pdf", "application/pdf"))).status_code == 415
    r = await submit(ap, "PAN")
    assert r.status_code == 201
    assert (await submit(ap, "PAN")).status_code == 409  # already in review
    assert "ABCDE1234F" not in json.dumps(await desk(ap, "aps", "audit"))
    async with session_for(RLSContext.system()) as s:
        row = (await s.execute(text("select value_enc, value_shown, doc_enc from verification_checks"))).one()
    assert "ABCDE" not in row.value_enc and row.value_shown == "••••••234F" and b"%PDF" not in row.doc_enc
    doc = f"/api/admin/verification/{r.json()['id']}/document"
    assert (await ap.get(doc)).status_code == 403
    got = await admin.get(doc)
    assert got.content == PDF[1] and got.headers["cache-control"] == "no-store"
    other = await pending_ap(client)
    assert (await desk(other, "aps"))["aps"][0]["checks"] == {}


async def test_approval_lapses_and_changes_need_a_new_check(client):
    admin, ap = await verified_ap(client)
    ravi = await make_client(client, ap, "Ravi")
    ch = await channel(ap, members=[ravi])
    async with session_for(RLSContext.system()) as s:
        await s.execute(update(m.VerificationCheck).where(m.VerificationCheck.step == "COMMS").values(valid_until=m.utcnow() - timedelta(days=1)))
        await s.commit()
    r = await ap.post("/api/desk/trades/publish", json=trade([ch]))
    assert r.status_code == 403 and r.json()["detail"]["code"] == "NOT_PERMITTED"
    assert (await desk(ap, "trades"))["trades"] == []  # a refused publish leaves nothing behind
    await approve(ap, admin, ["COMMS"])
    assert (await ap.post("/api/desk/trades/publish", json=trade([ch]))).status_code == 201
    body = {"name": "Asha Trades", "broker": "Another Broker Ltd", "reg_no": "AP-1", "kinds": ["AP"], "segments": ALL_SEGMENTS}
    assert (await ap.put("/api/broker/registration", json=body)).status_code == 200
    me = (await desk(ap, "aps"))["aps"][0]
    assert me["checks"]["BROKER"]["status"] == me["checks"]["COMMS"]["status"] == "review" and not me["verified"]


# --- joining --------------------------------------------------------------------------


async def test_join_with_code_waits_for_approval(client):
    _, ap = await verified_ap(client)
    code = (await desk(ap, "aps"))["aps"][0]["inviteCode"]
    info = (await client.get(f"/api/auth/join/{code.lower()}")).json()
    assert info["ap_name"] == "Asha Trades" and info["risk_disclosure"]
    body = {"code": code, "email": "new@client.example.com", "full_name": "Meera", "password": PASSWORD, "accept_terms": True, "accept_risk_disclosure": True}
    assert (await client.post("/api/auth/join", json={**body, "code": "TP-NOPE-0000"})).status_code == 404
    assert (await client.post("/api/auth/join", json={**body, "accept_risk_disclosure": False})).status_code == 422
    r = await client.post("/api/auth/join", json=body)
    assert r.status_code == 201, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    assert (await client.get("/api/desk/state", headers=h)).status_code == 403
    row = (await desk(ap, "clients"))["clients"][0]
    assert row["status"] == "pending"
    assert (await ap.patch(f"/api/broker/clients/{row['id']}", json={"status": "active"})).status_code == 200
    assert (await client.get("/api/desk/state", headers=h)).status_code == 200
    assert (await ap.post("/api/broker/join-code")).json()["code"] != code
    assert (await client.get(f"/api/auth/join/{code}")).status_code == 404


# --- isolation ------------------------------------------------------------------------


async def test_desk_shows_only_own_records(client):
    admin, ap, ravi, ch, tid = await setup_trade(client)
    sita = await make_client(client, ap, "Sita")
    edu = await channel(ap, "Learning", "EDUCATION", [ravi, sita], replies=True)
    conv = (await sita.get("/api/desk/conversation", params={"channel_id": edu})).json()["conversation_id"]
    assert (await sita.post(f"/api/chat/conversations/{conv}/messages", json={"body": "What is a lot?"})).status_code == 201
    other = await make_broker(client, admin, "Other Desk")
    mohan = await make_client(client, other, "Mohan")
    dump = json.dumps(await desk(other))
    assert all(x not in dump for x in ("Ravi", "Sita", "NIFTY", "Index options", tid, ravi.user_id, "Asha"))
    dump = json.dumps(await desk(mohan))
    assert all(x not in dump for x in ("Ravi", "Sita", "NIFTY", "Asha"))
    # Sita is not in the trade's channel. Ravi sees her message, but not who wrote it.
    assert (await desk(sita, "trades"))["trades"] == []
    seen = await desk(ravi)
    dump = json.dumps(seen)
    assert "What is a lot?" in dump and "Sita" not in dump and sita.user_id not in dump
    assert not any(k in dump for k in ("inviteCode", "checks", "allowed")) and seen["audit"] == [] and seen["convos"] == []
    # Another AP's ids behave as if they do not exist.
    assert (await other.get("/api/desk/conversation", params={"channel_id": ch})).status_code == 404
    assert (await other.get("/api/desk/conversation", params={"client_id": ravi.user_id})).status_code == 404
    assert (await other.post(f"/api/broker/groups/{ch}/archive")).status_code == 404
    assert (await record(other, tid, kind="ENTRY")).status_code == 404
    r = await other.post("/api/desk/trades/publish", json=trade([ch]))
    assert r.status_code == 422 and r.json()["detail"]["code"] == "INVALID_AUDIENCE"


# --- trades ---------------------------------------------------------------------------


async def test_trade_lifecycle_reaches_the_client(client):
    _, ap, ravi, ch, tid = await setup_trade(client)
    await process_outbox_once()
    t = await one_trade(ravi, tid)
    assert (t["status"], t["entry"], t["lots"], t["lotSize"], t["channelIds"]) == ("PUBLISHED", 120.0, 2, 65, [ch])
    assert (await record(ap, tid, kind="BOOK", price="130")).status_code == 409  # no entry yet
    assert (await record(ap, tid, kind="ENTRY")).status_code == 200
    assert (await record(ap, tid, kind="ENTRY")).status_code == 409
    r = await ap.post(f"/api/signals/{tid}/modify", json={"entry_low": "121.00", "entry_high": "121.00", "reason": "Changed by AP"})
    assert r.status_code == 409  # entry is fixed once active
    assert (await record(ap, tid, kind="TARGET", target_index=1)).status_code == 200
    assert (await record(ap, tid, kind="TARGET", target_index=1)).status_code == 409
    r = await ap.post(f"/api/signals/{tid}/modify", json={"stop_loss": "120.00", "reason": "Changed by AP"})
    assert r.status_code == 200, r.text  # stop loss may move to cost after entry
    r = await ap.post(f"/api/signals/{tid}/modify", json={"stop_loss": "171.00", "reason": "Changed by AP"})
    assert r.status_code == 422  # but not beyond the next target
    r = await ap.post(f"/api/signals/{tid}/modify", json={"targets": ["150.00", "170.00", "200.00"], "reason": "Changed by AP"})
    assert r.status_code == 422  # a hit target is history
    assert (await record(ap, tid, kind="BOOK", price="160.00")).status_code == 200
    t = await one_trade(ravi, tid)
    assert t["status"] == "PARTIAL" and t["hits"] == 1 and t["sl"] == 120.0 and t["initialSl"] == 95.0
    assert [round(b["part"], 3) for b in t["bookings"]] == [0.333, 0.333]
    assert (await record(ap, tid, kind="STOP_LOSS")).status_code == 200
    t = await one_trade(ravi, tid)
    assert t["status"] == "SL" and round(sum(b["part"] for b in t["bookings"]), 5) == 1
    assert [h["type"] for h in t["history"]] == ["PUBLISHED", "ACTIVE", "PARTIAL", "MODIFIED", "PARTIAL", "SL"]
    assert t["history"][3]["before"] == {"sl": {"from": 95.0, "to": 120.0}}
    assert (await record(ap, tid, kind="TARGET", target_index=2)).status_code == 409
    while await process_outbox_once():
        pass
    s = await desk(ravi, "messages", "notices")
    kinds = [x["kind"] for x in s["messages"] if x.get("channelId") == ch]
    assert kinds == ["trade"] + ["update"] * 5
    assert len([n for n in s["notices"] if n["type"] == "trade" and n.get("tradeId") == tid]) == 6


async def test_publish_rules(client):
    admin, ap = await verified_ap(client)
    ravi = await make_client(client, ap, "Ravi")
    ch = await channel(ap, members=[ravi])
    edu = await channel(ap, "Learning", "EDUCATION", [ravi])
    empty = await channel(ap, "Empty")

    async def code(**over):
        r = await ap.post("/api/desk/trades/publish", json=trade([ch], **over))
        return r.status_code, r.json()["detail"]["code"] if r.status_code != 201 else None

    assert await code(agreed=False) == (422, "AGREEMENT_REQUIRED")
    assert await code(channel_ids=[]) == (422, "EMPTY_AUDIENCE")
    assert await code(channel_ids=[edu]) == (422, "WRONG_CHANNEL")
    assert await code(channel_ids=[empty]) == (422, "NO_RECIPIENTS")
    assert await code(category="RESEARCH") == (403, "NOT_PERMITTED")
    assert await code(stop_loss="120.00") == (422, "INVALID_STOP_LOSS")
    assert await code(entry="120.02") == (422, "VALIDATION")
    assert await code(expiry="2020-01-30") == (422, "EXPIRED")
    assert (await desk(ap, "trades"))["trades"] == []
    assert (await ap.post("/api/broker/groups", json={"name": "Calls", "category": "RESEARCH"})).status_code == 403
    body = {"name": "Asha Trades", "broker": "Demo Broker Ltd", "reg_no": "AP-1", "kinds": ["AP"], "segments": ["NSE_EQ"]}
    await ap.put("/api/broker/registration", json=body)
    await admin.post(f"/api/admin/verification/{(await desk(ap, 'aps'))['aps'][0]['checks']['SEGMENTS']['id']}/decide", json={"approve": True})
    assert await code() == (403, "SEGMENT_NOT_APPROVED")
    assert (await code(segment="EQ", symbol="RELIANCE", expiry=None, strike=None, option_type=None, entry="1400", stop_loss="1380",
                       targets=["1420"]))[0] == 201


async def test_double_tap_publishes_once(client):
    _, ap = await verified_ap(client)
    ravi = await make_client(client, ap, "Ravi")
    ch = await channel(ap, members=[ravi])
    h = {"Idempotency-Key": "tap-1"}
    rs = await asyncio.gather(*(ap.post("/api/desk/trades/publish", json=trade([ch]), headers=h) for _ in range(4)))
    assert {r.status_code for r in rs} == {201} and len({r.json()["id"] for r in rs}) == 1
    assert len((await desk(ap, "trades"))["trades"]) == 1


async def test_draft_then_publish_and_expiry(client):
    _, ap = await verified_ap(client)
    ravi = await make_client(client, ap, "Ravi")
    ch = await channel(ap, members=[ravi])
    tid = (await ap.post("/api/desk/trades", json=trade([ch]))).json()["id"]
    assert (await one_trade(ap, tid))["channelIds"] == [ch] and (await desk(ravi, "trades"))["trades"] == []
    r = await ap.post("/api/desk/trades/publish", json=trade([ch], id=tid))
    assert r.json()["id"] == tid
    assert (await ap.post("/api/desk/trades/publish", json=trade([ch], id=tid))).status_code == 409
    async with session_for(RLSContext.system()) as s:
        assert (await s.get(m.Signal, uuid.UUID(tid))).valid_until == calendar.close_of(date.fromisoformat(far_expiry()))
        await s.execute(update(m.Signal).values(valid_until=m.utcnow() - timedelta(minutes=1)))
        await s.commit()
    assert await expire_once() == 1
    t = await one_trade(ravi, tid)
    assert t["status"] == "EXPIRED" and t["bookings"] == []


@pytest.mark.parametrize("now,validity,expiry,want", [
    ("2026-12-23T05:00", "INTRADAY", None, "2026-12-23"),
    ("2026-12-23T11:00", "INTRADAY", None, "2026-12-24"),  # after 15:30 IST: next session
    ("2026-12-24T05:00", "BTST", None, "2026-12-28"),  # 25 Dec is a holiday, then the weekend
    ("2026-12-24T05:00", "POSITIONAL", "2026-12-29", "2026-12-29"),
    ("2026-12-28T05:00", "BTST", "2026-12-28", "2026-12-28"),  # never after expiry
])
def test_trade_deadline(now, validity, expiry, want):
    t = datetime.fromisoformat(now).replace(tzinfo=timezone.utc)
    got = calendar.trade_deadline(validity, date.fromisoformat(expiry) if expiry else None, t)
    assert got == datetime.fromisoformat(f"{want}T10:00").replace(tzinfo=timezone.utc)
    assert calendar.trade_deadline("POSITIONAL", None, t) is None


# --- chat -----------------------------------------------------------------------------


async def test_chat_from_the_desk(client):
    _, ap, ravi, ch, tid = await setup_trade(client)
    sita = await make_client(client, ap, "Sita")
    conv = (await ravi.get("/api/desk/conversation")).json()["conversation_id"]
    assert conv == (await ap.get("/api/desk/conversation", params={"client_id": ravi.user_id})).json()["conversation_id"]
    url = f"/api/chat/conversations/{conv}"
    assert (await ravi.post(f"{url}/messages", json={"body": "Still valid?", "signal_id": tid})).status_code == 201
    sconv = (await sita.get("/api/desk/conversation")).json()["conversation_id"]
    r = await sita.post(f"/api/chat/conversations/{sconv}/messages", json={"body": "And this?", "signal_id": tid})
    assert r.status_code == 422  # she cannot see that trade
    dm = [x for x in (await desk(ap, "messages"))["messages"] if x.get("clientId") == ravi.user_id]
    assert dm[0]["from"] == ravi.user_id and dm[0]["tradeId"] == tid and dm[0]["read"] == []
    await ap.post(f"{url}/read", json={})
    assert next(x for x in (await desk(ravi, "messages"))["messages"] if x.get("clientId"))["read"] == [ap.tenant_id]
    assert (await ravi.patch(f"{url}/flags", json={"important": True})).status_code == 403
    await ap.patch(f"{url}/flags", json={"important": True, "resolved": True})
    assert next(c for c in (await desk(ap, "convos"))["convos"] if c["id"] == ravi.user_id)["resolved"]
    await ravi.post(f"{url}/messages", json={"body": "One more thing"})
    c = next(c for c in (await desk(ap, "convos"))["convos"] if c["id"] == ravi.user_id)
    assert c["important"] and not c["resolved"]  # a new question reopens it
    old = await ravi.get("/api/desk/messages", params={"before": m.utcnow().isoformat(), "limit": 1})
    assert [x["text"] for x in old.json()["messages"]] == ["One more thing"] and old.json()["has_more"]


async def test_client_read_receipt_is_pushed_to_the_ap(client, monkeypatch):
    from app.services.realtime import manager

    _, ap, ravi, *_ = await setup_trade(client)
    conv = (await ap.get("/api/desk/conversation", params={"client_id": ravi.user_id})).json()["conversation_id"]
    await ap.post(f"/api/chat/conversations/{conv}/messages", json={"body": "Hello"})
    told = []

    async def spy(users, event, data):
        told.append((set(map(str, users)), event))

    monkeypatch.setattr(manager, "publish_to_users", spy)
    await ravi.post(f"/api/chat/conversations/{conv}/read", json={})
    assert told == [({ap.user_id}, "message.read")]


async def test_announcement_and_archive(client):
    _, ap, ravi, ch, tid = await setup_trade(client)
    conv = (await ap.get("/api/desk/conversation", params={"channel_id": ch})).json()["conversation_id"]
    url = f"/api/chat/conversations/{conv}/messages"
    assert (await ap.post(url, json={"body": "Market shut on Friday", "announcement": True})).status_code == 201
    assert (await ravi.post(url, json={"body": "ok"})).status_code == 403
    while await process_outbox_once():
        pass
    s = await desk(ravi, "messages", "notices")
    assert s["messages"][-1]["kind"] == "announcement"
    assert any(n["type"] == "channel" and n.get("channelId") == ch for n in s["notices"])
    r = await ap.post(f"/api/broker/groups/{ch}/archive")
    assert r.status_code == 409 and r.json()["detail"]["code"] == "LIVE_TRADES"
    await ap.post(f"/api/signals/{tid}/cancel", json={"reason": "Setup changed"})
    assert (await ap.post(f"/api/broker/groups/{ch}/archive")).status_code == 200
    assert (await ap.post(url, json={"body": "hello"})).status_code == 403
    assert (await desk(ravi, "channels"))["channels"] == []
    assert (await ap.post(f"/api/broker/groups/{ch}/archive", params={"archived": "false"})).status_code == 200
    assert (await ap.post(url, json={"body": "hello"})).status_code == 201


async def test_complaint_thread(client):
    _, ap, ravi, *_ = await setup_trade(client)
    tid = (await ravi.post("/api/support/tickets", json={"kind": "complaint", "subject": "Late update", "body": "Stop loss came late"})).json()["id"]
    assert (await ravi.post(f"/api/support/tickets/{tid}/replies", json={"body": "x"})).status_code == 403
    assert (await ap.post(f"/api/support/tickets/{tid}/replies", json={"body": "Checking"})).status_code == 201
    assert (await ap.post(f"/api/support/tickets/{tid}/replies", json={"body": "Fixed", "resolve": True})).status_code == 201
    assert (await ap.post(f"/api/support/tickets/{tid}/replies", json={"body": "again"})).status_code == 409
    g = (await desk(ravi, "grievances"))["grievances"][0]
    assert g["status"] == "resolved" and [x["text"] for x in g["thread"]] == ["Stop loss came late", "Checking", "Fixed"]


async def test_older_publish_form_still_works(client):
    admin = await make_admin(client)
    broker = await make_broker(client, admin, "Pilot Desk")
    ravi = await make_client(client, broker, "Ravi")
    sig = await publish_signal(broker)
    t = await one_trade(ravi, sig["id"])
    assert t["label"] == "NIFTY 24500 CE" and t["pilot"] and t["category"] == "BROKER"
    async with session_for(RLSContext.system()) as s:
        assert (await s.execute(select(m.Signal.category))).scalar_one() == "BROKER"


def test_form_errors_are_in_plain_words():
    from app.main import plain_error

    assert plain_error({"type": "greater_than", "loc": ("body", "entry"), "ctx": {"gt": 0}}) == "Entry must be more than 0."
    assert plain_error({"type": "string_too_short", "loc": ("body", "full_name"), "ctx": {"min_length": 2}}) == "Full name needs at least 2 characters."
    assert plain_error({"type": "too_short", "loc": ("body", "targets"), "ctx": {"min_length": 1}}) == "Targets must have at least one entry."
    assert plain_error({"type": "value_error", "loc": ("body",), "msg": "Value error, choose the expiry"}) == "Choose the expiry."
    assert plain_error({"type": "uuid_parsing", "loc": ("body", "channel_ids", 0)}) == "Channel is not valid."
    assert plain_error({}) == "Request is not valid."


async def test_one_tap_publish_needs_no_reason_and_keeps_the_statement(client):
    admin, ap = await verified_ap(client)
    ravi = await make_client(client, ap, "Ravi")
    ch = await channel(ap, members=[ravi])
    r = await ap.post("/api/desk/trades/publish", json=trade([ch], rationale=""))
    assert r.status_code == 201, r.text
    got = await one_trade(ravi, r.json()["id"])
    assert got["rationale"] == "" and got["lotSize"] == 65
    # a research analyst still has to give one: the record is their duty
    r = await ap.put("/api/broker/registration", json={"name": "Asha Trades", "broker": "Demo Broker Ltd", "reg_no": "AP-1", "kinds": ["AP", "RA"],
                                                       "segments": ALL_SEGMENTS})
    assert r.status_code == 200, r.text
    check = (await submit(ap, "SEBI_RA", "INH000001234")).json()["id"]
    assert (await admin.post(f"/api/admin/verification/{check}/decide", json={"approve": True})).status_code == 200
    ideas = await channel(ap, "Research", "RESEARCH", members=[ravi])
    r = await ap.post("/api/desk/trades/publish", json=trade([ideas], rationale=" ", category="RESEARCH"))
    assert (r.status_code, r.json()["detail"]["code"]) == (422, "REASON_REQUIRED")
    assert (await ap.post("/api/desk/trades/publish", json=trade([ideas], category="RESEARCH"))).status_code == 201
    # publishing is the confirmation, and it is stored with the version of the statement shown
    async with session_for(RLSContext.system()) as s:
        kept = (await s.execute(select(m.Consent.version).where(m.Consent.kind == "publish_statement", m.Consent.user_id == uuid.UUID(ap.user_id)))).scalars().all()
    assert kept == ["2026-12-23"] * 2


async def test_default_channel(client):
    admin, ap = await verified_ap(client)
    other = await make_broker(client, admin, "Other Desk")
    ravi = await make_client(client, ap, "Ravi")
    ch = await channel(ap, members=[ravi])
    edu = await channel(ap, "Learning", "EDUCATION")

    async def default() -> bool:
        return next(c for c in (await desk(ap, "channels"))["channels"] if c["id"] == ch)["byDefault"]

    assert await default() is False
    assert (await ap.post(f"/api/broker/groups/{ch}/default?on=true")).status_code == 200
    assert await default() is True
    assert "byDefault" not in (await desk(ravi, "channels"))["channels"][0]  # the AP's own choice, not for clients
    assert (await ap.post(f"/api/broker/groups/{edu}/default?on=true")).json()["detail"]["code"] == "NOT_A_TRADE_CHANNEL"
    assert (await other.post(f"/api/broker/groups/{ch}/default?on=false")).status_code == 404
    assert (await ravi.post(f"/api/broker/groups/{ch}/default?on=false")).status_code == 403
    # renaming the channel keeps the choice
    assert (await ap.patch(f"/api/broker/groups/{ch}", json={"name": "Index calls"})).status_code == 200
    assert await default() is True
    assert (await ap.post(f"/api/broker/groups/{ch}/default?on=false")).status_code == 200
    assert await default() is False
