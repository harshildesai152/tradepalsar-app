"""The app lives in a database that belongs to another application as well."""
import asyncio
from datetime import timedelta
import time
import uuid

import httpx
import pytest
from sqlalchemy import event, func, select, text, update
from sqlalchemy.exc import DBAPIError

from app import models as m
from app.config import Settings, get_settings
from app.db import RLSContext, UnsafeDatabase, check_database, elevated, get_engine, session_for
from app.main import app
from app.services import outbox, storage
from tests.conftest import make_admin, make_broker, make_client

SYSTEM = RLSContext.system()


async def test_app_works_as_a_role_that_cannot_skip_row_security():
    async with session_for(SYSTEM) as s:
        who, home, login = (await s.execute(text("SELECT current_user, current_schema(), session_user"))).one()
        assert (who, home) == (get_settings().db_role, get_settings().db_schema) and login != who
        role = (await s.execute(text("SELECT rolcanlogin, rolbypassrls, rolsuper, rolcreaterole FROM pg_roles WHERE rolname = current_user"))).one()
        assert not any(role)
        assert (await s.execute(text("SELECT rolbypassrls FROM pg_roles WHERE rolname = session_user"))).scalar_one(), \
            "run the tests with a login role that has BYPASSRLS, like the one of the hosted database"
    await check_database()
    # The role belongs to the transaction, so the next user of the connection does not inherit it.
    async with get_engine().connect() as c:
        assert (await c.execute(text("SELECT current_user"))).scalar_one() == login


@pytest.mark.parametrize("sql", [
    "SELECT * FROM public.users", "UPDATE public.signals SET side = 'SELL'", "DELETE FROM public.chat_messages",
    "CREATE TABLE extra (id int)", "DROP TABLE messages", "TRUNCATE messages", "UPDATE alembic_version SET version_num = 'x'",
    "ALTER TABLE messages DISABLE ROW LEVEL SECURITY",
])
async def test_role_reaches_nothing_else(sql):
    async with session_for(SYSTEM) as s:
        with pytest.raises(DBAPIError, match="permission denied|must be owner"):
            await s.execute(text(sql))


async def test_start_is_refused_when_row_security_would_be_skipped(monkeypatch):
    monkeypatch.setattr(get_settings(), "db_role", "")
    with pytest.raises(UnsafeDatabase, match="DB_ROLE"):
        await check_database()


@pytest.mark.parametrize("given,want", [
    ("postgres://u:p%40ss@ep-x-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require",
     "postgresql+asyncpg://u:p%40ss@ep-x-pooler.ap-southeast-1.aws.neon.tech/neondb?ssl=require"),
    ("postgresql+asyncpg://u:p@h:5432/db?ssl=require", "postgresql+asyncpg://u:p@h:5432/db?ssl=require"),
    ("'postgresql://u:p@h/db?options=project%3Dx&pgbouncer=true'", "postgresql+asyncpg://u:p@h/db"),
])
def test_database_address_as_the_host_shows_it(given, want):
    assert Settings(database_url=given).database_url == want


@pytest.mark.parametrize("bad", [{"database_url": "sqlite:///x.db"}, {"db_schema": "public"}, {"db_schema": 'a"; drop'},
                                 {"db_schema": ""}, {"db_role": "pg_write_all_data"}, {"db_role": "none"}])
def test_bad_database_settings(bad):
    with pytest.raises(ValueError):
        Settings(**bad)


async def test_health_leaves_the_database_alone(monkeypatch):
    def away():
        raise ConnectionRefusedError("asleep")

    monkeypatch.setattr("app.db.get_sessionmaker", away)
    monkeypatch.setattr("app.db.get_engine", away)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app, raise_app_exceptions=False), base_url="http://testserver") as c:
        assert (await c.get("/api/health")).json() == {"ok": True}
        assert (await c.get("/api/ready")).status_code == 503
        r = await c.post("/api/auth/login", json={"email": "a@example.com", "password": "x"}, headers={"X-Requested-With": "tp"})
        assert r.status_code == 503 and r.json()["detail"]["code"] == "TRY_LATER" and r.headers["retry-after"] == "30"


async def test_extra_rights_end_even_after_an_error():
    async with session_for(RLSContext.anonymous()) as s:
        await s.execute(text("SELECT 1"))
        with pytest.raises(ValueError):
            async with elevated(s):
                assert (await s.execute(text("SELECT current_setting('app.bypass')"))).scalar_one() == "on"
                raise ValueError
        assert (await s.execute(text("SELECT current_setting('app.bypass')"))).scalar_one() == "off"
        with pytest.raises(DBAPIError):
            async with elevated(s):
                await s.execute(text("SELECT * FROM missing_table"))
        await s.rollback()
        assert (await s.execute(text("SELECT current_setting('app.bypass')"))).scalar_one() == "off"


async def test_one_request_uses_one_connection(client, monkeypatch):
    """With as many requests at once as there are connections, nobody waits for a second one."""
    broker = await make_broker(client, await make_admin(client), "pool")
    user = await make_client(client, broker, "pool-client")
    conv = (await user.post("/api/chat/direct", json={})).json()["conversation_id"]
    await user.post(f"/api/chat/conversations/{conv}/messages", json={"body": "hello"})
    engine = get_engine().sync_engine
    held, most = [0], [0]

    def out(*_):
        held[0] += 1
        most[0] = max(most[0], held[0])

    def back(*_):
        held[0] -= 1

    event.listen(engine, "checkout", out)
    event.listen(engine, "checkin", back)
    try:
        for who, path in [(user, "/api/desk/state"), (broker, "/api/desk/state"), (user, "/api/chat/conversations"), (broker, "/api/chat/conversations"),
                          (user, f"/api/chat/conversations/{conv}/messages"), (broker, f"/api/desk/messages?client_id={user.user_id}"),
                          (user, "/api/notifications"), (broker, "/api/broker/groups"), (user, "/api/feed/signals"), (broker, "/api/signals")]:
            most[0] = held[0] = 0
            r = await who.get(path)
            assert r.status_code == 200, (path, r.text)
            assert most[0] == 1, f"{path} held {most[0]} connections at once"
        for who, path, kw in [(user, f"/api/chat/conversations/{conv}/messages", {"json": {"body": "one"}}), (user, f"/api/chat/conversations/{conv}/read", {"json": {}}),
                              (user, f"/api/chat/conversations/{conv}/attachments", {"files": {"file": ("a.png", b"\x89PNG\r\n\x1a\n0", "image/png")}})]:
            most[0] = held[0] = 0
            r = await who.post(path, **kw)
            assert r.status_code < 300, (path, r.text)
            assert most[0] == 1, f"{path} held {most[0]} connections at once"
    finally:
        event.remove(engine, "checkout", out)
        event.remove(engine, "checkin", back)


async def test_worker_sleeps_until_there_is_work(client):
    broker = await make_broker(client, await make_admin(client), "wake")
    user = await make_client(client, broker, "wake-client")
    while await outbox.process_outbox_once():
        pass
    statements = []
    count = lambda *a: statements.append(a[2])  # noqa: E731
    engine = get_engine().sync_engine
    event.listen(engine, "before_cursor_execute", count)
    stop = asyncio.Event()
    task = asyncio.create_task(outbox.worker_loop(stop))
    try:
        await asyncio.sleep(1)
        assert statements, "it looks once at the start"
        statements.clear()
        await asyncio.sleep(2)
        assert not statements, "nothing to do: the database is left alone"

        conv = (await user.post("/api/chat/direct", json={})).json()["conversation_id"]
        sent = await client.post(f"/api/chat/conversations/{conv}/messages", json={"body": "hi"}, headers=broker.h)
        assert sent.status_code == 201, sent.text
        t0 = time.monotonic()
        while time.monotonic() - t0 < 3:
            async with session_for(SYSTEM) as s:
                if not (await s.execute(select(func.count()).select_from(m.OutboxEvent).where(m.OutboxEvent.status == "pending"))).scalar_one():
                    break
            await asyncio.sleep(0.05)
        else:
            pytest.fail("the message was not processed")
        async with session_for(SYSTEM) as s:
            assert (await s.execute(select(func.count()).select_from(m.Notification).where(m.Notification.user_id == uuid.UUID(str(user.user_id)), m.Notification.category == "message"))).scalar_one() == 1
        await asyncio.sleep(0.5)
        statements.clear()
        await asyncio.sleep(1.5)
        assert not statements, "asleep again"

        # An event that has to wait for a retry is picked up at its time without anything else happening.
        async with session_for(SYSTEM) as s:
            from app.services.common import enqueue
            await enqueue(s, "ACCOUNT_UPDATE", {"user_id": str(user.user_id), "title": "Later", "dedupe_key": "later:1"}, "later")
            await s.execute(update(m.OutboxEvent).where(m.OutboxEvent.dedupe_key == "later").values(available_at=m.utcnow() + timedelta(seconds=1.5)))
            await s.commit()
        await asyncio.sleep(0.7)
        async with session_for(SYSTEM) as s:
            assert (await s.execute(select(m.OutboxEvent.status).where(m.OutboxEvent.dedupe_key == "later"))).scalar_one() == "pending"
        await asyncio.sleep(1.5)
        async with session_for(SYSTEM) as s:
            assert (await s.execute(select(m.OutboxEvent.status).where(m.OutboxEvent.dedupe_key == "later"))).scalar_one() == "done"
    finally:
        event.remove(engine, "before_cursor_execute", count)
        stop.set()
        outbox.wake()
        await asyncio.wait_for(task, 5)


async def test_worker_survives_a_database_that_is_away(monkeypatch):
    calls = []

    async def failing(kinds):
        calls.append(time.monotonic())
        raise ConnectionRefusedError("away")

    monkeypatch.setattr(outbox, "work", failing)
    stop = asyncio.Event()
    task = asyncio.create_task(outbox.worker_loop(stop))
    await asyncio.sleep(0.3)
    assert len(calls) == 2 and not task.done(), "both workers wait before the next try"
    outbox.wake()
    await asyncio.sleep(0.1)
    assert len(calls) == 4, "new work means a new try at once"
    stop.set()
    outbox.wake()
    await asyncio.wait_for(task, 2)


async def test_files_stop_before_the_database_is_full(client, monkeypatch):
    broker = await make_broker(client, await make_admin(client), "files")
    user = await make_client(client, broker, "files-client")
    conv = (await user.post("/api/chat/direct", json={})).json()["conversation_id"]
    png = {"file": ("chart.png", b"\x89PNG\r\n\x1a\n" + b"0" * 2000, "image/png")}
    up = lambda: broker.post(f"/api/chat/conversations/{conv}/attachments", files=png)  # noqa: E731
    assert (await up()).status_code == 201
    async with session_for(RLSContext(user_id=uuid.UUID(user.user_id), client_tenant=uuid.UUID(broker.tenant_id))) as s:
        assert await storage.workspace_bytes(s, uuid.UUID(broker.tenant_id)) >= 2008, "counted in full, whoever uploads"
        assert (await s.execute(text("SELECT current_setting('app.bypass')"))).scalar_one() == "off", "the extra rights end with the lookup"

    st = get_settings()
    monkeypatch.setattr(st, "workspace_storage_mb", 0)
    r = await up()
    assert (r.status_code, r.json()["detail"]["code"]) == (413, "WORKSPACE_STORAGE_FULL")
    monkeypatch.setattr(st, "workspace_storage_mb", 60)
    monkeypatch.setattr(st, "database_size_limit_mb", 1)
    monkeypatch.setattr(storage, "_measured", None)
    r = await up()
    assert (r.status_code, r.json()["detail"]["code"]) == (413, "STORAGE_FULL")
    monkeypatch.setattr(st, "max_upload_bytes", 1024 * 1024)
    big = {"file": ("big.png", b"\x89PNG\r\n\x1a\n" + b"0" * 1024 * 1024, "image/png")}
    r = await broker.post(f"/api/chat/conversations/{conv}/attachments", files=big)
    assert r.json()["detail"]["message"] == "Files can be up to 1 MB."
    r = await client.post(f"/api/chat/conversations/{conv}/messages", json={"body": "text still works"}, headers=broker.h)
    assert r.status_code == 201


async def test_clean_up_keeps_records(client):
    broker = await make_broker(client, await make_admin(client), "clean")
    user = await make_client(client, broker, "clean-client")
    conv = (await user.post("/api/chat/direct", json={})).json()["conversation_id"]
    png = {"file": ("a.png", b"\x89PNG\r\n\x1a\n0", "image/png")}
    sent, unused, fresh = [(await broker.post(f"/api/chat/conversations/{conv}/attachments", files=png)).json()["id"] for _ in range(3)]
    await client.post(f"/api/chat/conversations/{conv}/messages", json={"body": "", "attachment_ids": [sent]}, headers=broker.h)
    while await outbox.process_outbox_once():
        pass
    long_ago = m.utcnow() - timedelta(days=60)
    async with session_for(SYSTEM) as s:
        before = (await s.execute(select(func.count()).select_from(m.AuditLog))).scalar_one()
        await s.execute(update(m.OutboxEvent).values(processed_at=long_ago))
        await s.execute(update(m.MessageAttachment).where(m.MessageAttachment.id.in_([uuid.UUID(sent), uuid.UUID(unused)])).values(created_at=long_ago))
        await s.commit()
    await storage.clean_up()
    async with session_for(SYSTEM) as s:
        n = lambda model: s.scalar(select(func.count()).select_from(model))  # noqa: E731
        assert await n(m.OutboxEvent) == 0
        assert {str(x) for x in (await s.execute(select(m.MessageAttachment.id))).scalars()} == {sent, fresh}
        assert await n(m.AttachmentBlob) == 2, "the unused file's contents went with it"
        assert await n(m.Message) == 1 and await n(m.AuditLog) == before and await n(m.Consent) > 0
    assert (await broker.get("/api/auth/me")).status_code == 200, "people stay signed in"


async def test_old_notices_go_sooner_when_room_is_short(client, monkeypatch):
    admin = await make_admin(client)
    now, N = m.utcnow(), m.Notification
    async with session_for(SYSTEM) as s:
        for category, days in (("signal", 40), ("signal_update", 10), ("message", 1), ("account", 40), ("account", 400)):
            s.add(N(user_id=admin.user_id, category=category, event_type="X", title=f"{category} {days}", dedupe_key=f"{category}{days}",
                    created_at=now - timedelta(days=days)))
        await s.commit()

    async def left():
        async with session_for(SYSTEM) as s:
            return set((await s.execute(select(N.title).where(N.event_type == "X"))).scalars())
    monkeypatch.setattr(storage, "_measured", (time.monotonic(), 100 * storage.MB))
    await storage.clean_up()
    assert await left() == {"signal_update 10", "message 1", "account 40"}
    monkeypatch.setattr(storage, "_measured", (time.monotonic(), 700 * storage.MB))
    await storage.clean_up()
    assert await left() == {"message 1", "account 40"}
