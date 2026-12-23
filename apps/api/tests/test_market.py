"""The real instrument list, lot sizes per expiry, and the market calendar."""
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import functools
import gzip
import json
import uuid

import httpx
import pytest
from sqlalchemy import delete, select

from app import models as m
from app.config import get_settings
from app.db import RLSContext, session_for
from app.services import calendar, reference
from tests import market_files
from tests.conftest import make_client
from tests.test_ap_platform import channel, trade, verified_ap

SYSTEM = RLSContext.system()
TODAY = datetime.now(calendar.IST).date()
RealClient = httpx.AsyncClient


@pytest.fixture(autouse=True)
async def as_before(monkeypatch):
    days = (calendar._closed, calendar._open)
    monkeypatch.setattr(reference, "_current", None)
    monkeypatch.setattr(reference, "_next_try", None)
    monkeypatch.setattr(reference, "_failures", 0)
    monkeypatch.setattr(get_settings(), "holiday_source", "")
    yield
    calendar.set_days(*days)
    async with session_for(SYSTEM) as s:
        await s.execute(delete(m.MarketFile))
        await s.execute(delete(m.MarketDay).where(m.MarketDay.source != "circular"))
        await s.commit()


def web(monkeypatch, answers: dict):
    """Answers for addresses, instead of the internet."""
    asked = []

    def handler(request):
        asked.append(request.url.host)
        a = answers[request.url.host]
        return httpx.Response(a) if isinstance(a, int) else httpx.Response(200, content=a) if isinstance(a, bytes) else httpx.Response(200, json=a)

    monkeypatch.setattr(reference.httpx, "AsyncClient", functools.partial(RealClient, transport=httpx.MockTransport(handler)))
    monkeypatch.setattr(get_settings(), "instrument_sources", "upstox=https://one.example/a.json.gz,angel=https://two.example/b.json")
    return asked


async def people(client):
    admin, ap = await verified_ap(client)
    ravi = await make_client(client, ap, "Ravi")
    return admin, ap, ravi, await channel(ap, members=[ravi])


async def loaded(monkeypatch):
    web(monkeypatch, {"one.example": market_files.upstox(TODAY)})
    assert await reference.update()
    monkeypatch.setattr(reference.httpx, "AsyncClient", RealClient)
    return reference.current()


def test_both_files_give_the_same_contracts():
    docs = []
    for name, raw in (("upstox", gzip.decompress(market_files.upstox(TODAY))), ("angel", market_files.angel(TODAY))):
        book = reference.Book()
        reference.READERS[name](json.loads(raw), book)
        docs.append(json.loads(gzip.decompress(reference.build(book, TODAY, None))))
    a, b = docs
    assert [{**u, "name": ""} for u in a["underlyings"]] == [{**u, "name": ""} for u in b["underlyings"]]
    assert [(x[0], x[2]) for x in a["shares"]] == [(x[0], x[2]) for x in b["shares"]]
    by = {u["symbol"]: u for u in a["underlyings"]}
    e = market_files.expiries(TODAY)
    assert (by["NIFTY"]["name"], by["NIFTY"]["kind"], by["NIFTY"]["exchange"]) == ("Nifty 50", "index", "NSE")
    assert by["SENSEX"]["exchange"] == "BSE" and by["RELIANCE"]["exchange"] == "NSE" and by["RELIANCE"]["contracts"][e["STOCK"][0].isoformat()]["lot"] == 500
    assert [c["lot"] for c in by["INFY"]["contracts"].values()] == [400, 500, 500], "a lot size belongs to an expiry, not to a share"
    assert by["NIFTY"]["contracts"][e["NIFTY"][0].isoformat()] == {"lot": 65, "fut": True, "strikes": [[23000, 25000, 100], [25050, 27500, 50], [27600, 29000, 100]]}
    assert by["TATASTEEL"]["contracts"][e["STOCK"][0].isoformat()]["strikes"] == [[97.5, 105, 2.5], [110, 115, 5]]
    shares = {s: (n, x) for s, n, x in a["shares"]}
    assert shares["SBIN"] == ("State Bank of India", "NB") and shares["ONLYBSE"][1] == "B" and shares["NIFTYBEES"][1] == "N"
    assert not {"719GS2060", "071NSETEST", "10GS2026A", "GOLDBOND", "GOLD"} & (set(shares) | set(by))


@pytest.mark.parametrize("raw,want", [
    ("HDFC BANK LTD", "HDFC Bank"), ("STATE BANK OF INDIA", "State Bank of India"), ("ICICI BANK LTD.", "ICICI Bank"), ("LARSEN & TOUBRO LTD.", "Larsen & Toubro"),
    ("Tata Steel Limited", "Tata Steel"), ("OF THE FIRST", "Of the First"),
])
def test_company_names(raw, want):
    assert reference.tidy_name(raw) == want


@pytest.mark.parametrize("strike,ok", [("23000", 1), ("25050", 1), ("25075", 0), ("29000", 1), ("23050", 0), ("29100", 1), ("29050", 0), ("40000", 0), ("22900", 1), ("2600", 0), ("26000.5", 0)])
def test_strikes_with_room_for_new_ones(strike, ok):
    assert reference.is_strike([[23000, 25000, 100], [25050, 27500, 50], [27600, 29000, 100]], Decimal(strike)) == bool(ok)
    assert reference.is_strike([[97.5, 105, 2.5], [110, 115, 5]], Decimal("102.5")) and not reference.is_strike([], Decimal("100"))


async def test_second_source_when_the_first_refuses(monkeypatch):
    asked = web(monkeypatch, {"one.example": 403, "two.example": market_files.angel(TODAY)})
    assert await reference.update()
    ref = reference.current()
    assert asked == ["one.example", "two.example"] and ref.source == "angel" and ref.fresh and reference.last_error is None
    # A restarted server has it at once, and plans the next update for a quarter to nine.
    monkeypatch.setattr(reference, "_current", None)
    await reference.load_stored()
    assert reference.current().version == ref.version
    due = reference.next_update().astimezone(calendar.IST)
    assert (due.hour, due.minute) == (8, 45) and due > datetime.now(calendar.IST)


async def test_a_wrong_file_never_replaces_the_list(monkeypatch):
    good = await loaded(monkeypatch)
    small = json.dumps([{"exch_seg": "NSE", "symbol": "SBIN-EQ", "name": "SBIN", "token": "3045", "instrumenttype": ""}]).encode()
    web(monkeypatch, {"one.example": b"<html>Maintenance</html>", "two.example": small})
    for minutes in (10, 20, 40):
        assert not await reference.update()
        assert abs((reference.next_update() - m.utcnow()).total_seconds() - minutes * 60) < 30
    assert reference.current() is good and "NIFTY has fewer than 3" in reference.last_error
    async with session_for(SYSTEM) as s:
        assert (await s.execute(select(m.MarketFile.version))).scalar_one() == good.version


async def test_names_stay_when_the_other_source_has_none(monkeypatch):
    await loaded(monkeypatch)
    web(monkeypatch, {"one.example": 500, "two.example": market_files.angel(TODAY)})
    assert await reference.update()
    assert reference.current().source == "angel" and reference.current().shares["SBIN"][0] == "State Bank of India"


async def test_file_in_small_pieces(monkeypatch):
    async def pieces(data):
        for i in range(0, len(data), 1000):
            yield data[i:i + 1000]

    for data in (market_files.angel(TODAY)[:300_000].rsplit(b",{", 1)[0] + b"]", gzip.compress(b'[{"a":1},{"a":2}]')):
        monkeypatch.setattr(reference.httpx, "AsyncClient", functools.partial(RealClient, transport=httpx.MockTransport(lambda r, d=data: httpx.Response(200, content=pieces(d)))))
        rows = [x async for batch in reference._batches("https://x.example/") for x in batch]
        assert rows == json.loads(data if data[:1] == b"[" else gzip.decompress(data))


async def test_the_app_reads_the_list_once(client, monkeypatch):
    _, ap, _, _ = await people(client)
    assert (await ap.get("/api/market/instruments")).status_code == 404
    ref = await loaded(monkeypatch)
    r = await ap.get("/api/market/instruments")
    assert r.status_code == 200 and r.headers["content-encoding"] == "gzip" and len(r.json()["underlyings"]) == 120
    tag = r.headers["etag"]
    assert ref.version in tag and r.headers["cache-control"] == "private, no-cache"
    again = await ap.get("/api/market/instruments", headers={"If-None-Match": tag})
    assert again.status_code == 304 and not again.content
    plain = await ap.get("/api/market/instruments", headers={"Accept-Encoding": "identity"})
    assert "content-encoding" not in plain.headers and plain.json() == r.json()
    assert (await client.get("/api/market/instruments")).status_code == 401


async def test_only_real_contracts_with_the_real_lot_size(client, monkeypatch):
    _, ap, _, ch = await people(client)
    await loaded(monkeypatch)
    e = market_files.expiries(TODAY)
    january = next(d for d in e["SENSEX"] if d.year == 2027) if TODAY.year == 2026 else e["SENSEX"][-1]
    body = trade([ch], exchange="BSE", symbol="SENSEX", expiry=january.isoformat(), strike="85000", lot_size=20)
    r = await ap.post("/api/desk/trades/publish", json=body)
    assert r.status_code == 201, r.text
    mine = next(t for t in (await ap.get("/api/desk/state?parts=trades")).json()["trades"] if t["id"] == r.json()["id"])
    assert mine["lotSize"] == 25, "the app sent the old lot size of 20"
    first = e["NIFTY"][0].isoformat()
    for change, words in [
        ({"strike": "26013"}, "26013 is not a listed strike of NIFTY"), ({"expiry": (e["NIFTY"][0] + timedelta(days=1)).isoformat()}, "no option with this expiry"),
        ({"symbol": "NIFFTY"}, "NIFFTY has no futures and options on NSE"), ({"exchange": "BSE"}, "NIFTY has no futures and options on BSE"),
        ({"segment": "FUT", "strike": None, "option_type": None, "expiry": e["NIFTY"][1].isoformat()}, "no future with this expiry"),
        ({"segment": "EQ", "symbol": "SBI", "expiry": None, "strike": None, "option_type": None}, "SBI is not on today's NSE list"),
    ]:
        r = await ap.post("/api/desk/trades/publish", json=trade([ch], **{"symbol": "NIFTY", "expiry": first, "strike": "26000", **change}))
        assert (r.status_code, r.json()["detail"]["code"]) == (422, "NOT_LISTED"), (change, r.text)
        assert words in r.json()["detail"]["message"]
    # Nobody is stopped by a list that could not be renewed for days.
    monkeypatch.setattr(reference.current(), "loaded_at", m.utcnow() - timedelta(days=6))
    r = await ap.post("/api/desk/trades/publish", json=trade([ch], symbol="NIFTY", expiry=first, strike="26013", lot_size=65))
    assert r.status_code == 201, r.text


async def test_admin_keeps_the_calendar(client, monkeypatch):
    admin, ap, ravi, ch = await people(client)
    days = (await ravi.get("/api/market/calendar")).json()
    assert "2027-10-29" in days["closed"] and days["open"] == []
    # A bank holiday announced while an overnight trade is open: the trade ends one trading day later.
    now = m.utcnow()
    before = calendar.trade_deadline("BTST", None, now)
    off = before.astimezone(calendar.IST).date()
    r = await ap.post("/api/desk/trades/publish", json=trade([ch], holding="BTST", segment="EQ", symbol="RELIANCE", expiry=None, strike=None, option_type=None))
    assert r.status_code == 201, r.text
    sid = uuid.UUID(r.json()["id"])
    assert (await ap.put(f"/api/admin/market/days/{off}", json={"name": "Election"})).status_code == 403
    r = await admin.put(f"/api/admin/market/days/{off}", json={"name": "Election"})
    assert r.status_code == 200, r.text
    assert off.isoformat() in (await ravi.get("/api/market/calendar")).json()["closed"] and not calendar.is_trading_day(off)
    async with session_for(SYSTEM) as s:
        assert (await s.get(m.Signal, sid)).valid_until == calendar.close_of(calendar.next_trading_day(off)) > before
    # A weekend day on which the exchange works, and entries that make no sense.
    saturday = off + timedelta(days=(5 - off.weekday()) % 7)
    assert (await admin.put(f"/api/admin/market/days/{saturday}", json={"name": "Budget session", "is_open": True})).status_code == 200
    assert calendar.is_trading_day(saturday)
    assert (await admin.put(f"/api/admin/market/days/{saturday}", json={"name": "Closed anyway"})).status_code == 422
    assert (await admin.delete(f"/api/admin/market/days/{off}")).status_code == 200 and calendar.is_trading_day(off)
    state = (await admin.get("/api/admin/market")).json()
    assert state["list"] is None and saturday.isoformat() in [d["day"] for d in state["days"]]


async def test_holidays_announced_later(monkeypatch):
    monday = TODAY + timedelta(days=(7 - TODAY.weekday()) + 14)
    async with session_for(SYSTEM) as s:
        await reference.set_day(s, monday + timedelta(days=1), "Added by an admin", False)
    day = lambda d, name, kind="TRADING_HOLIDAY", closed=("NSE", "BSE", "NFO"): {"date": d.isoformat(), "description": name, "holiday_type": kind, "closed_exchanges": list(closed)}  # noqa: E731
    monkeypatch.setattr(get_settings(), "holiday_source", "https://days.example/")
    web(monkeypatch, {"days.example": {"status": "success", "data": [
        day(monday, "Polling day"), day(monday + timedelta(days=1), "Other name"), day(monday + timedelta(days=2), "Bank holiday", "SETTLEMENT_HOLIDAY"),
        day(monday + timedelta(days=3), "Evening session", closed=("MCX",)), day(monday + timedelta(days=5), "On a Saturday"), day(TODAY - timedelta(days=30), "Long ago")]}})
    await reference.update_days()
    async with session_for(SYSTEM) as s:
        added = dict((await s.execute(select(m.MarketDay.day, m.MarketDay.name).where(m.MarketDay.source.in_(("broker", "admin"))))).all())
    assert added == {monday: "Polling day", monday + timedelta(days=1): "Added by an admin"}
    assert not calendar.is_trading_day(monday) and calendar.is_trading_day(monday + timedelta(days=2))
    web(monkeypatch, {"days.example": b"not json"})
    await reference.update_days()  # only noted in the log


def test_next_update_time():
    at = lambda *a: datetime(*a, tzinfo=calendar.IST)  # noqa: E731
    assert reference._after(at(2026, 12, 24, 8, 0)) == at(2026, 12, 24, 8, 45) and reference._after(at(2026, 12, 24, 8, 45)) == at(2026, 12, 25, 8, 45)
    assert reference._after(datetime(2026, 12, 23, 23, 0, tzinfo=timezone.utc)) == at(2026, 12, 24, 8, 45)


async def test_table_and_code_agree_on_the_circular():
    async with session_for(SYSTEM) as s:
        assert set((await s.execute(select(m.MarketDay.day))).scalars()) == set(calendar._closed)
    assert not calendar.is_trading_day(date(2027, 10, 29)) and calendar.is_trading_day(date(2027, 3, 23))
