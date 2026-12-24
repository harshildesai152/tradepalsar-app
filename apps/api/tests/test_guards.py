"""Limits that protect a small server: size of requests, sockets per person, memory of the counters."""
import asyncio
import uuid

from app import main
from app.config import get_settings
from app.services import common, realtime
from conftest import make_admin, make_broker, make_client


async def test_oversized_requests_are_refused_before_they_are_read(client):
    r = await client.post("/api/auth/login", json={"email": "a@example.com", "password": "x" * 600_000})
    assert r.status_code == 413 and r.json()["detail"]["code"] == "TOO_LARGE" and r.headers["x-frame-options"] == "DENY"

    sent = 0

    async def endless():  # no length announced
        nonlocal sent
        while sent < 50_000_000:
            sent += 100_000
            yield b"x" * 100_000
    r = await client.post("/api/auth/login", content=endless(), headers={"Content-Type": "application/json"})
    assert r.status_code == 413 and r.json()["detail"]["code"] == "TOO_LARGE"


async def test_a_full_size_photo_still_fits(client):
    admin = await make_admin(client)
    broker = await make_broker(client, admin, "Asha Trades")
    c = await make_client(client, broker, "Ravi")
    conv = (await client.get("/api/desk/conversation", headers=c.h)).json()["conversation_id"]
    data = b"\x89PNG\r\n\x1a\n" + b"0" * (get_settings().max_upload_bytes - 8)
    r = await client.post(f"/api/chat/conversations/{conv}/attachments", headers=c.h, files={"file": ("a\r\nb.png", data, "image/png")})
    assert r.status_code == 200 or r.status_code == 201, r.text
    got = await client.get(f"/api/chat/attachments/{r.json()['id']}", headers=c.h)
    assert got.status_code == 200 and len(got.content) == len(data)
    r = await client.post(f"/api/chat/conversations/{conv}/attachments", headers=c.h, files={"file": ("a.png", data + b"0", "image/png")})
    assert r.status_code == 413


class Phone:
    def __init__(self, slow=False):
        self.slow, self.got, self.closed = slow, [], None

    async def send_text(self, text):
        if self.slow:
            await asyncio.sleep(60)
        self.got.append(text)

    async def close(self, code=1000):
        self.closed = code


async def test_one_bad_connection_does_not_hold_up_the_others(monkeypatch):
    manager = realtime.ConnectionManager()
    people = [(uuid.uuid4(), Phone(slow=i % 10 == 0)) for i in range(500)]
    for uid, ws in people:
        await manager.add(uid, ws)
    real = asyncio.wait_for
    monkeypatch.setattr(realtime.asyncio, "wait_for", lambda job, timeout: real(job, 0.2))
    began = asyncio.get_running_loop().time()
    assert await manager.publish_to_users([u for u, _ in people], "x", {}) == 450
    assert asyncio.get_running_loop().time() - began < 2
    assert manager.connection_count == 450 and all(ws.closed for _, ws in people if ws.slow)


async def test_sockets_per_person_are_limited():
    manager, uid = realtime.ConnectionManager(), uuid.uuid4()
    phones = [Phone() for _ in range(realtime.MAX_SOCKETS + 3)]
    for ws in phones:
        await manager.add(uid, ws)
    assert manager.connection_count == realtime.MAX_SOCKETS and [ws.closed for ws in phones[:4]] == [1000, 1000, 1000, None]


def test_the_counter_forgets_quiet_addresses(monkeypatch):
    now = [0.0]
    monkeypatch.setattr(common.time, "monotonic", lambda: now[0])
    limiter = common.RateLimiter(2, 60)
    for i in range(5000):
        now[0] += 1
        limiter.allow(f"ip{i}")
    assert len(limiter._hits) < 1200
    assert limiter.allow("me") and limiter.allow("me") and not limiter.allow("me")


def test_the_guard_covers_every_answer():
    assert any(x.cls is main.Guard for x in main.app.user_middleware)
