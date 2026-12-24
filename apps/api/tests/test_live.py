"""Live updates carry what changed. Nobody may get more this way than by asking, and it must be the same."""
import json
import uuid

from sqlalchemy import select, update

from app import models as m
from app.db import RLSContext, session_for
from app.services import desk, receipts
from app.services.outbox import process_outbox_once
from app.services.realtime import manager
from tests.conftest import make_client
from tests.test_ap_platform import verified_ap

SYSTEM = RLSContext.system()


class Phone:
    def __init__(self):
        self.got = []

    async def send_text(self, text):
        self.got.append(json.loads(text))

    async def close(self, code=1000):
        pass

    def patch(self, event):
        return [x["data"]["patch"] for x in self.got if x["event"] == event][-1]


async def drain():
    while await process_outbox_once():
        pass


async def room(client):
    _, ap = await verified_ap(client)
    group = (await ap.post("/api/broker/groups", json={"name": "Index", "clients_can_post": True})).json()["id"]
    ravi, sita = [await make_client(client, ap, n, [group]) for n in ("Ravi", "Sita")]
    other = await make_client(client, ap, "Outside")
    await drain()
    phones = {}
    for who in (ap, ravi, sita, other):
        phones[who] = Phone()
        await manager.add(uuid.UUID(str(who.user_id)), phones[who])
    return ap, group, ravi, sita, other, phones


async def publish(ap, group):
    r = await ap.post("/api/desk/trades/publish", json={
        "exchange": "NSE", "segment": "EQ", "symbol": "RELIANCE", "side": "BUY", "holding": "Positional", "lots": 10, "lot_size": 1, "entry": "1500.00",
        "stop_loss": "1450.00", "targets": ["1550.00"], "rationale": "", "category": "BROKER", "channel_ids": [group], "agreed": True})
    assert r.status_code in (200, 201), r.text
    await drain()
    return r.json()["id"]


async def state(who, **params):
    r = await who.c.get("/api/desk/state", params={"parts": "trades,messages,notices", **params}, headers=who.h)
    assert r.status_code == 200, r.text
    return r.json()


async def test_a_trade_arrives_whole_and_only_where_it_belongs(client):
    ap, group, ravi, sita, other, phones = await room(client)
    trade = await publish(ap, group)
    now = await state(ravi)
    patch = phones[ravi].patch("signal.new")
    assert patch["trades"] == [x for x in now["trades"] if x["id"] == trade]
    assert patch["messages"] == [x for x in now["messages"] if x["tradeId"] == trade] and len(patch["messages"]) == 1
    assert patch["notices"] == [x for x in now["notices"] if x.get("tradeId") == trade] and patch["notices"][0]["to"] == str(ravi.user_id)
    assert phones[other].got == [], "not a member of the channel"
    team, seen = phones[ap].patch("desk.patch"), await state(ap)
    assert team["trades"] == seen["trades"] and team["messages"] == seen["messages"]

    r = await ap.post(f"/api/signals/{trade}/modify", json={"stop_loss": "1460.00", "targets": ["1550.00"], "reason": "Changed by AP"})
    assert r.status_code == 200, r.text
    await drain()
    patch = phones[sita].patch("signal.updated")
    assert patch["trades"][0]["sl"] == 1460 and patch["trades"] == (await state(sita))["trades"]
    assert [x["kind"] for x in patch["messages"]] == ["update"], "the first card is not sent again: it would look unread"


async def test_clients_do_not_learn_about_each_other(client):
    ap, group, ravi, sita, other, phones = await room(client)
    conv = (await client.get("/api/desk/conversation", params={"channel_id": group}, headers=ravi.h)).json()["conversation_id"]
    assert (await client.post(f"/api/chat/conversations/{conv}/messages", json={"body": "Is this for today?"}, headers=ravi.h)).status_code == 201
    await drain()
    for_sita, for_ap, for_ravi = [phones[x].patch("message.new")["messages"][0] for x in (sita, ap, ravi)]
    assert for_sita["from"] == "member" and str(ravi.user_id) not in json.dumps(phones[sita].got)
    assert for_ap["from"] == for_ravi["from"] == str(ravi.user_id)
    assert for_sita == [x for x in (await state(sita))["messages"] if x["id"] == for_sita["id"]][0]
    assert phones[other].got == []
    # Only the AP hears that Sita has read it.
    for p in phones.values():
        p.got.clear()
    assert (await client.post(f"/api/chat/conversations/{conv}/read", json={}, headers=sita.h)).status_code == 200
    assert [x["event"] for x in phones[ap].got] == ["message.read"] and phones[ravi].got == phones[sita].got == []
    # When the AP reads it, Ravi hears it: he asked. Sita wrote nothing.
    assert (await client.post(f"/api/chat/conversations/{conv}/read", json={}, headers=ap.h)).status_code == 200
    assert [x["event"] for x in phones[ravi].got] == ["message.read"] and phones[sita].got == []


async def test_removed_clients_get_nothing_even_with_an_open_socket(client):
    ap, group, ravi, sita, other, phones = await room(client)
    trade = await publish(ap, group)
    async with session_for(SYSTEM) as s:  # as if the socket had been missed when the access ended
        await s.execute(update(m.TenantMember).where(m.TenantMember.user_id == ravi.user_id).values(status="suspended"))
        await s.commit()
    phones[ravi].got.clear()
    await ap.post(f"/api/signals/{trade}/modify", json={"stop_loss": "1460.00", "targets": ["1550.00"], "reason": "Changed by AP"})
    await drain()
    assert phones[ravi].got == [] and phones[sita].patch("signal.updated")


async def test_catching_up_brings_only_what_changed(client):
    ap, group, ravi, sita, other, phones = await room(client)
    first, second = await publish(ap, group), await publish(ap, group)
    full = await state(ravi)
    assert "trades" in full["full"] and {x["id"] for x in full["trades"]} == {first, second}
    async with session_for(SYSTEM) as s:
        old = m.utcnow().replace(year=2025)
        await s.execute(update(m.Signal).values(updated_at=old))
        await s.commit()
    assert (await state(ravi, since=full["at"]))["trades"] == []
    await ap.post(f"/api/signals/{first}/outcome", json={"kind": "ENTRY"})
    later = await state(ravi, since=full["at"])
    assert [x["id"] for x in later["trades"]] == [first] and "trades" not in later["full"]
    assert later["trades"][0]["status"] == "ACTIVE", "kept answers are renewed when the trade changes"
    assert (await state(other, since=1))["trades"] == []


async def test_receipts_are_written_together_and_only_for_own_rows(client):
    ap, group, ravi, sita, other, phones = await room(client)
    trade = uuid.UUID(await publish(ap, group))
    conv = uuid.UUID((await client.get("/api/desk/conversation", params={"channel_id": group}, headers=ravi.h)).json()["conversation_id"])
    async with session_for(SYSTEM) as s:
        await s.execute(update(m.SignalRecipient).values(delivered_at=None))
        await s.execute(update(m.ConversationMember).values(last_delivered_at=None))
        await s.commit()
    for who in (ravi, other):
        receipts.trades([trade, uuid.uuid4()], uuid.UUID(str(who.user_id)))
        receipts.chat(conv, uuid.UUID(str(who.user_id)))
    await receipts.flush()
    async with session_for(SYSTEM) as s:
        SR, CM = m.SignalRecipient, m.ConversationMember
        assert {str(x) for x in (await s.execute(select(SR.user_id).where(SR.delivered_at.is_not(None)))).scalars()} == {str(ravi.user_id)}
        assert {str(x) for x in (await s.execute(select(CM.user_id).where(CM.last_delivered_at.is_not(None)))).scalars()} == {str(ravi.user_id)}


async def test_a_busy_channel_does_not_hide_the_private_chat(client, monkeypatch):
    monkeypatch.setattr(desk, "PER_CONVERSATION", 3)
    ap, group, ravi, sita, other, phones = await room(client)
    direct = (await client.post("/api/chat/direct", json={}, headers=ravi.h)).json()["conversation_id"]
    conv = (await client.get("/api/desk/conversation", params={"channel_id": group}, headers=ravi.h)).json()["conversation_id"]
    for c, n in ((direct, 1), (conv, 5)):
        for i in range(n):
            await client.post(f"/api/chat/conversations/{c}/messages", json={"body": f"m{i}"}, headers=ravi.h)
    got = [x["text"] for x in (await state(ravi))["messages"]]
    assert got == ["m0", "m2", "m3", "m4"]
