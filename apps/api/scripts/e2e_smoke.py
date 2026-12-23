"""End-to-end smoke test against running servers (web on :3000 proxying /api, API on :8000).

Exercises the real stack: Next.js proxy + cookies + API + Postgres + outbox worker + WebSocket.
Usage:
    python scripts/e2e_smoke.py  (run from apps/api) --web http://localhost:3000 --ws ws://localhost:8000/ws \
        --admin-email admin@example.com --admin-password '...' --admin-totp-secret BASE32
The admin must already exist (python -m app.cli.create_admin) and have MFA enrolled, or pass
--enrol-admin to enrol it during the run (prints the secret).
"""
from __future__ import annotations

import argparse
import asyncio
from datetime import date, timedelta
import json
import sys
import uuid

import httpx
import pyotp
import websockets

PASSWORD = "Sm0keTest-Passw0rd"


def ok(cond, msg):
    if not cond:
        print(f"FAIL: {msg}")
        sys.exit(1)
    print(f"  ok  {msg}")


async def login(c: httpx.AsyncClient, email: str, password: str, secret: str | None) -> str:
    r = await c.post("/api/auth/login", json={"email": email, "password": password})
    r.raise_for_status()
    body = r.json()
    if body.get("mfa_required"):
        r = await c.post("/api/auth/mfa/verify", json={"mfa_token": body["mfa_token"], "code": pyotp.TOTP(secret).now()})
        r.raise_for_status()
        return r.json()["access_token"]
    return body["access_token"]


async def enrol(c, token):
    s = (await c.post("/api/auth/mfa/setup", headers={"Authorization": f"Bearer {token}"})).json()["secret"]
    r = await c.post("/api/auth/mfa/confirm", headers={"Authorization": f"Bearer {token}"}, json={"code": pyotp.TOTP(s).now()})
    r.raise_for_status()
    return r.json()["access_token"], s


async def ws_listen(url: str, token: str, events: list, ready: asyncio.Event):
    async with websockets.connect(url) as ws:
        await ws.send(json.dumps({"type": "auth", "token": token}))
        async for raw in ws:
            msg = json.loads(raw)
            if msg["event"] == "ready":
                ready.set()
            else:
                events.append(msg)


async def wait_for(events, name, timeout=15):
    for _ in range(timeout * 10):
        for e in events:
            if e["event"] == name:
                return e
        await asyncio.sleep(0.1)
    return None


async def main(a):
    tag = uuid.uuid4().hex[:6]
    async with httpx.AsyncClient(base_url=a.web, timeout=30) as admin_c, \
            httpx.AsyncClient(base_url=a.web, timeout=30) as broker_c, \
            httpx.AsyncClient(base_url=a.web, timeout=30) as client_c:
        print("Admin")
        if a.enrol_admin:
            r = await admin_c.post("/api/auth/login", json={"email": a.admin_email, "password": a.admin_password})
            admin_token, secret = await enrol(admin_c, r.json()["access_token"])
            print(f"  enrolled admin TOTP secret: {secret}")
        else:
            admin_token = await login(admin_c, a.admin_email, a.admin_password, a.admin_totp_secret)
        A = {"Authorization": f"Bearer {admin_token}"}
        ok((await admin_c.get("/api/admin/overview", headers=A)).status_code == 200, "admin console reachable through the web proxy")
        r = await admin_c.post("/api/auth/refresh", headers={"X-Requested-With": "tradepulsar"})
        ok(r.status_code == 200, "refresh cookie works first-party through the proxy")

        print("Sub-broker")
        bemail = f"smoke-broker-{tag}@example.com"
        r = await broker_c.post("/api/auth/broker-application", json={
            "full_name": "Smoke Broker", "email": bemail, "password": PASSWORD, "business_name": f"Smoke Capital {tag}",
            "registration_type": "SEBI_RA", "registration_number": "INH000SMOKE", "accept_terms": True})
        ok(r.status_code == 201, "broker application accepted")
        r = await broker_c.post("/api/auth/login", json={"email": bemail, "password": PASSWORD})
        btoken, bsecret = await enrol(broker_c, r.json()["access_token"])
        B = {"Authorization": f"Bearer {btoken}"}
        me = (await broker_c.get("/api/auth/me", headers=B)).json()
        ok((await broker_c.get("/api/broker/dashboard", headers=B)).status_code == 403, "pending broker blocked until approval")
        r = await admin_c.patch(f"/api/admin/tenants/{me['tenant']['id']}", headers=A, json={"status": "active", "publishing_mode": "pilot"})
        ok(r.status_code == 200, "admin approved broker and enabled pilot publishing")

        print("Client onboarding")
        g = (await broker_c.post("/api/broker/groups", headers=B, json={"name": "NIFTY OPTIONS"})).json()["id"]
        cemail = f"smoke-client-{tag}@example.com"
        r = await broker_c.post("/api/broker/invitations", headers=B, json={"email": cemail, "full_name": "Smoke Client", "group_ids": [g]})
        ok(r.status_code == 201, "invitation created")
        token = r.json()["invite_link"].rsplit("/", 1)[-1]
        r = await client_c.post(f"/api/auth/invitations/{token}/accept", json={
            "full_name": "Smoke Client", "password": PASSWORD, "accept_terms": True, "accept_risk_disclosure": True})
        ok(r.status_code == 200, "client accepted invitation with consents")
        ctoken = r.json()["access_token"]
        C = {"Authorization": f"Bearer {ctoken}"}
        cid = (await client_c.get("/api/auth/me", headers=C)).json()["user"]["id"]
        ok((await broker_c.patch(f"/api/broker/clients/{cid}", headers=B, json={"status": "active"})).status_code == 200, "broker approved client")

        print("Realtime signal distribution")
        events: list = []
        ready = asyncio.Event()
        listener = asyncio.create_task(ws_listen(a.ws, ctoken, events, ready))
        await asyncio.wait_for(ready.wait(), 10)
        ok(True, "client WebSocket authenticated")
        r = await broker_c.post("/api/signals", headers=B, json={
            "instrument": "NIFTY", "segment": "OPTIONS", "contract": "NIFTY 24500 CE", "expiry": (date.today() + timedelta(days=14)).isoformat(), "direction": "BUY",
            "entry_low": "120", "entry_high": "125", "stop_loss": "100", "targets": ["140", "160"], "validity": "INTRADAY"})
        sid = r.json()["id"]
        n = (await broker_c.post("/api/signals/audience-preview", headers=B, json={"kind": "GROUPS", "group_ids": [g]})).json()["recipient_count"]
        ok(n == 1, "audience preview counts exactly one recipient")
        r = await broker_c.post(f"/api/signals/{sid}/publish", headers={**B, "Idempotency-Key": f"smoke-{tag}"},
                                json={"audience": {"kind": "GROUPS", "group_ids": [g]}, "confirm_recipient_count": n})
        ok(r.status_code == 200, "signal published")
        ev = await wait_for(events, "signal.new")
        ok(ev and ev["data"]["id"] == sid, "client received signal.new live over WebSocket")
        d = (await client_c.get(f"/api/feed/signals/{sid}", headers=C)).json()
        r = await client_c.post(f"/api/feed/signals/{sid}/acknowledge", headers=C, json={"version": d["version"]})
        ok(r.status_code == 200, "client acknowledged the signal")
        r = await broker_c.post(f"/api/signals/{sid}/modify", headers=B, json={"stop_loss": "110", "reason": "Trail SL"})
        ok(r.status_code == 200 and r.json()["version"] == 2, "broker modified signal (version 2)")
        ev = await wait_for(events, "signal.updated")
        ok(ev and ev["data"]["change"] == "SIGNAL_STOP_LOSS_UPDATE", "client received the stop-loss update live")
        f = (await broker_c.get(f"/api/signals/{sid}", headers=B)).json()["funnel"]
        ok(f["dispatched"] == 1 and f["delivered"] == 1 and f["opened"] == 1 and f["acknowledged"] == 1, f"funnel tracked: {f}")

        print("Trade Chat")
        conv = (await broker_c.post("/api/chat/direct", headers=B, json={"client_id": cid})).json()["conversation_id"]
        r = await broker_c.post(f"/api/chat/conversations/{conv}/messages", headers=B, json={"body": "Hello from your broker", "client_msg_id": "m1"})
        ok(r.status_code == 201, "broker sent a message")
        ev = await wait_for(events, "message.new")
        ok(ev and ev["data"]["conversation_id"] == conv, "client received message.new live")
        msgs = (await client_c.get(f"/api/chat/conversations/{conv}/messages", headers=C)).json()["items"]
        ok(msgs[-1]["body"] == "Hello from your broker", "message persisted and readable by the client")
        listener.cancel()
    print("\nAll end-to-end checks passed.")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--web", default="http://localhost:3000")
    p.add_argument("--ws", default="ws://localhost:8000/ws")
    p.add_argument("--admin-email", required=True)
    p.add_argument("--admin-password", required=True)
    p.add_argument("--admin-totp-secret")
    p.add_argument("--enrol-admin", action="store_true")
    asyncio.run(main(p.parse_args()))
