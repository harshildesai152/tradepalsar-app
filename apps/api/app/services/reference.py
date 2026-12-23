"""The real list of what can be traded: symbols, expiries, lot sizes and strikes, plus the market's holidays.

Once a day, before the market opens, the list is read from a broker's public instrument file. NSE's own
website refuses requests from cloud servers, so it cannot be the source. If a file is missing or looks
wrong, the next source is tried; if all fail, yesterday's list stays in use.

Prices are not part of this. They need a licensed feed; until there is one, the AP enters them.
"""
from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Iterable
from datetime import date, datetime, time as clock, timedelta, timezone
from decimal import Decimal
import gzip
import hashlib
import json
import logging
import re
import zlib

import httpx
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app import models as m
from app.config import get_settings
from app.db import RLSContext, session_for
from app.services import calendar
from app.services.realtime import manager

logger = logging.getLogger(__name__)
IST = calendar.IST
DAILY = clock(8, 45)  # the files of the day are out by then, and the market opens at 9:15
STALE = timedelta(days=5)  # older than this, the list no longer decides what may be published
SYMBOL = re.compile(r"[A-Z0-9][A-Z0-9&\-]{0,39}")

INDEX_NAMES = {
    "NIFTY": "Nifty 50", "BANKNIFTY": "Nifty Bank", "FINNIFTY": "Nifty Financial Services", "MIDCPNIFTY": "Nifty Midcap Select",
    "NIFTYNXT50": "Nifty Next 50", "SENSEX": "BSE Sensex", "BANKEX": "BSE Bankex", "SENSEX50": "BSE Sensex 50",
}


# --- reading a file ----------------------------------------------------------------------


class Book:
    """Collects one file."""

    def __init__(self) -> None:
        self.names: dict[str, str] = {}
        self.cash: dict[str, set[str]] = {}  # symbol -> exchanges where the share itself trades
        self.home: dict[str, tuple[str, bool]] = {}  # underlying -> (exchange of its F&O, is it an index)
        self.contracts: dict[str, dict[date, dict]] = {}

    def share(self, exchange: str, symbol: str, name: str = "") -> None:
        if SYMBOL.fullmatch(symbol) and "NSETEST" not in symbol:
            self.cash.setdefault(symbol, set()).add(exchange)
            if name and symbol not in self.names:
                self.names[symbol] = tidy_name(name)

    def contract(self, exchange: str, symbol: str, is_index: bool, expiry: date, lot: int, strike: int | None) -> None:
        """`strike` in paise; None for a future. Stock F&O is taken from NSE only: on BSE it hardly trades."""
        if lot <= 0 or not SYMBOL.fullmatch(symbol) or "NSETEST" in symbol or (exchange == "BSE" and not is_index):
            return
        self.home[symbol] = (exchange, is_index)
        c = self.contracts.setdefault(symbol, {}).setdefault(expiry, {"lot": lot, "fut": False, "strikes": set()})
        c["lot"] = lot
        if strike is None:
            c["fut"] = True
        elif strike > 0:
            c["strikes"].add(strike)


_KEEP_CAPITALS = {"ICICI", "IDBI", "IIFL", "ITC", "ITI", "LIC", "UPL", "ABB", "ACC", "UCO", "IRB", "IEX", "BSE", "NSE", "IRCTC", "IRFC", "IREDA",
                  "IDFC", "NIIT", "AIA", "DLF", "SBI", "ONGC", "NTPC", "ETF", "USA", "AU", "PI", "PB"}
_SMALL = {"OF", "AND", "THE", "FOR", "IN"}


def tidy_name(raw: str) -> str:
    """'STATE BANK OF INDIA LTD' -> 'State Bank of India'"""
    out = []
    for i, w in enumerate(re.sub(r"\b(LIMITED|LTD)\b\.?", "", raw.upper()).split()):
        if i and w in _SMALL:
            out.append(w.lower())
        elif w in _KEEP_CAPITALS or not re.search(r"[AEIOUY]", w):
            out.append(w)
        else:
            out.append(w[:1] + w[1:].lower())
    return " ".join(out)[:80]


def _upstox(rows: Iterable[dict], book: Book) -> None:
    for r in rows:
        segment, kind = r.get("segment"), r.get("instrument_type")
        if segment in ("NSE_FO", "BSE_FO") and kind in ("FUT", "CE", "PE"):
            expiry = datetime.fromtimestamp(r["expiry"] / 1000, IST).date()
            strike = None if kind == "FUT" else round(float(r["strike_price"]) * 100)
            book.contract(segment[:3], r.get("underlying_symbol") or r["asset_symbol"], r.get("underlying_type") == "INDEX", expiry, int(r["lot_size"]), strike)
        elif (segment == "NSE_EQ" and kind in ("EQ", "BE")) or (segment == "BSE_EQ" and kind in ("A", "B", "E", "T", "X", "XT")):
            book.share(segment[:3], r["trading_symbol"], r.get("name") or "")


def _angel(rows: Iterable[dict], book: Book) -> None:
    dates: dict[str, date] = {}
    for r in rows:
        segment, kind = r.get("exch_seg"), r.get("instrumenttype") or ""
        if segment in ("NFO", "BFO") and kind in ("FUTIDX", "FUTSTK", "OPTIDX", "OPTSTK"):
            text = r["expiry"].upper()
            if text not in dates:
                dates[text] = datetime.strptime(text, "%d%b%Y").date()
            strike = None if kind.startswith("FUT") else round(float(r["strike"]))  # already in paise
            book.contract("NSE" if segment == "NFO" else "BSE", r["name"], kind.endswith("IDX"), dates[text], int(float(r["lotsize"])), strike)
        elif segment == "NSE" and r["symbol"].endswith(("-EQ", "-BE")):
            book.share("NSE", r["symbol"][:-3])  # -EQ is the normal series, -BE is delivery only
        elif segment == "BSE" and not kind and re.fullmatch(r"5\d{5}", str(r["token"])):  # 5xxxxx are shares; bonds and funds have other codes
            book.share("BSE", r["symbol"].strip())


READERS = {"upstox": _upstox, "angel": _angel}


async def _batches(url: str) -> AsyncIterator[list[dict]]:
    """The file is one long JSON list of small objects. It is read piece by piece while it downloads:
    in one go it would need several hundred MB of memory, more than the server has."""
    async with httpx.AsyncClient(timeout=httpx.Timeout(60, connect=15), follow_redirects=True, headers={"User-Agent": "Mozilla/5.0"}) as c:
        async with c.stream("GET", url) as r:
            r.raise_for_status()
            unzip, rest, total = None, b"", 0
            async for chunk in r.aiter_bytes(64 * 1024):
                if unzip is None:
                    unzip = zlib.decompressobj(31) if chunk[:2] == b"\x1f\x8b" else False
                data = rest + (unzip.decompress(chunk) if unzip else chunk)
                total += len(data) - len(rest)
                if total > 400 * 1024 * 1024:
                    raise ValueError("the file is far too big")
                cut = data.rfind(b"}") + 1
                rest = data[cut:]
                if cut:
                    yield json.loads(b"[" + data[:cut].lstrip(b"[, \r\n\t") + b"]")
                await asyncio.sleep(0)  # requests go on being answered in between


# --- the list as it is stored, served and checked ------------------------------------------


def to_ranges(strikes: Iterable[int]) -> list[list[float]]:
    """Strikes in paise as [first, last, step] in rupees: 1000, 1050, 1100, 1200 -> [[1000, 1100, 50], [1200, 1200, 0]]"""
    vs, out, i = sorted(strikes), [], 0
    neat = lambda v: v // 100 if v % 100 == 0 else v / 100  # noqa: E731
    while i < len(vs):
        j = i
        step = vs[i + 1] - vs[i] if i + 1 < len(vs) else 0
        while j + 1 < len(vs) and vs[j + 1] - vs[j] == step:
            j += 1
        out.append([neat(vs[i]), neat(vs[j]), neat(step) if j > i else 0])
        i = j + 1
    return out


def is_strike(ranges: list[list[float]], strike: Decimal) -> bool:
    """Is this a listed strike? The exchange adds strikes during the day when the price moves, so the next
    steps beyond the ends also count, up to 15% further."""
    k = round(strike * 100)
    r = [tuple(round(x * 100) for x in part) for part in ranges]
    if any(a <= k <= b and (k - a) % (s or 1) == 0 for a, b, s in r):
        return True
    if not r:
        return False
    # The distance between the last two strikes at either end
    (low, end, step), (start, high, step2) = r[0], r[-1]
    first = step or (r[1][0] - end if len(r) > 1 else 0)
    last = step2 or (start - r[-2][1] if len(r) > 1 else 0)
    return (0 < first and low * 85 <= k * 100 < low * 100 and (low - k) % first == 0) or (
        0 < last and high * 100 < k * 100 <= high * 115 and (k - high) % last == 0)


class Reference:
    def __init__(self, data: bytes, source: str, loaded_at: datetime) -> None:
        self.data, self.source, self.loaded_at = data, source, loaded_at
        self.version = hashlib.sha256(data).hexdigest()[:16]
        doc = json.loads(gzip.decompress(data))
        self.shares: dict[str, tuple[str, str]] = {s: (name, places) for s, name, places in doc["shares"]}
        self.underlyings: dict[str, dict] = {u["symbol"]: u for u in doc["underlyings"]}

    @property
    def fresh(self) -> bool:
        return m.utcnow() - self.loaded_at < STALE

    def counts(self) -> dict:
        return {"shares": len(self.shares), "underlyings": len(self.underlyings),
                "expiries": sum(len(u["contracts"]) for u in self.underlyings.values())}

    def check(self, *, exchange: str, segment: str, symbol: str, expiry: date | None, strike: Decimal | None) -> int:
        """Lot size of the contract. Raises LookupError, worded for the AP, if it is not listed."""
        if segment == "EQ":
            if exchange[0] not in self.shares.get(symbol, ("", ""))[1]:
                raise LookupError(f"{symbol} is not on today's {exchange} list. Choose it from the instrument list.")
            return 1
        u = self.underlyings.get(symbol)
        if u is None or u["exchange"] != exchange:
            raise LookupError(f"{symbol} has no futures and options on {exchange}.")
        c = u["contracts"].get(expiry.isoformat() if expiry else "")
        if c is None or not (c["strikes"] if segment == "OPT" else c["fut"]):
            raise LookupError(f"{symbol} has no {'option' if segment == 'OPT' else 'future'} with this expiry. Choose another expiry.")
        if segment == "OPT" and not is_strike(c["strikes"], strike):
            raise LookupError(f"{strike.normalize():f} is not a listed strike of {symbol} for this expiry.")
        return c["lot"]


def build(book: Book, today: date, old: Reference | None) -> bytes:
    """The document that is stored and sent to the app. Raises ValueError if the file cannot be right."""
    known = {**({s: n for s, (n, _) in old.shares.items() if n} if old else {}), **book.names}
    underlyings = []
    for symbol, by_date in sorted(book.contracts.items()):
        exchange, is_index = book.home[symbol]
        coming = {d.isoformat(): {"lot": c["lot"], "fut": c["fut"], "strikes": to_ranges(c["strikes"])} for d, c in sorted(by_date.items()) if d >= today}
        if coming:
            underlyings.append({"symbol": symbol, "name": INDEX_NAMES.get(symbol) or known.get(symbol, ""), "kind": "index" if is_index else "stock",
                                "exchange": exchange, "contracts": coming})
    shares = [[s, known.get(s, ""), "".join(sorted((x[0] for x in places), reverse=True))] for s, places in sorted(book.cash.items())]
    nifty = next((u for u in underlyings if u["symbol"] == "NIFTY"), {"contracts": {}})["contracts"]
    stocks = sum(u["kind"] == "stock" for u in underlyings)
    problems = [text for bad, text in (
        (sum(bool(c["strikes"]) for c in nifty.values()) < 3, "NIFTY has fewer than 3 option expiries"),
        (stocks < 100, f"only {stocks} stocks with F&O"),
        (sum("N" in x[2] for x in shares) < 1000, "fewer than 1,000 NSE shares"),
    ) if bad]
    if problems:
        raise ValueError("; ".join(problems))
    doc = {"underlyings": underlyings, "shares": shares}
    return gzip.compress(json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode(), 9, mtime=0)


# --- current state and the daily update ----------------------------------------------------

_current: Reference | None = None
_next_try: datetime | None = None
_failures = 0
_one_at_a_time = asyncio.Lock()
last_error: str | None = None


def current() -> Reference | None:
    return _current


def next_update() -> datetime | None:
    return _next_try if get_settings().instrument_source_list else None


def _after(now: datetime) -> datetime:
    """The next 8:45 in India."""
    local = now.astimezone(IST)
    due = datetime.combine(local.date(), DAILY, IST)
    return (due if local < due else due + timedelta(days=1)).astimezone(timezone.utc)


async def load_stored() -> None:
    """At the start: use what the database has, and plan the next update."""
    global _current, _next_try
    async with session_for(RLSContext.system()) as s:
        row = await s.get(m.MarketFile, "instruments")
        await load_days(s)
    now = m.utcnow()
    if row:
        _current = Reference(row.data, row.source, row.loaded_at)
    _next_try = _after(row.loaded_at) if row else now
    if _next_try < now:
        _next_try = now + timedelta(seconds=5)  # let the server start first


async def load_days(s) -> None:
    rows = (await s.execute(select(m.MarketDay.day, m.MarketDay.is_open))).all()
    calendar.set_days((d for d, is_open in rows if not is_open), (d for d, is_open in rows if is_open))


async def update() -> bool:
    """Read today's list. On failure the old list stays and a new try is planned."""
    async with _one_at_a_time:
        ok = await _update_list()
        await update_days()
    await manager.publish_to_all("market.changed", {})  # open apps read it again
    return ok


async def _update_list() -> bool:
    global _current, _next_try, _failures, last_error
    now, errors = m.utcnow(), []
    for name, url in get_settings().instrument_source_list:
        book = Book()
        try:
            async with asyncio.timeout(180):
                async for rows in _batches(url):
                    READERS[name](rows, book)
            data = build(book, now.astimezone(IST).date(), _current)
            async with session_for(RLSContext.system()) as s:
                fresh = Reference(data, name, now)
                values = {"version": fresh.version, "source": name, "loaded_at": now, "data": data}
                await s.execute(pg_insert(m.MarketFile).values(kind="instruments", **values).on_conflict_do_update(index_elements=["kind"], set_=values))
                await s.commit()
            _current, _failures, last_error, _next_try = fresh, 0, None, _after(now)
            logger.info("instrument list from %s: %s", name, fresh.counts())
            return True
        except Exception as exc:  # noqa: BLE001 - whatever is wrong with one source, the next one may work
            errors.append(f"{name}: {type(exc).__name__} {exc}"[:200])
            logger.warning("instrument list from %s failed: %s %s", name, type(exc).__name__, exc)
    _failures += 1
    last_error = "; ".join(errors)
    _next_try = now + timedelta(minutes=min(10 * 2 ** (_failures - 1), 120))
    return False


async def keep_updated(stop: asyncio.Event) -> None:
    """Runs for the life of the process, apart from the worker that delivers trades: a slow download must not hold those up."""
    global _next_try
    sources = get_settings().instrument_source_list
    while not stop.is_set():
        pause: float | None = 60.0
        try:
            if _next_try is None:
                await load_stored()
            elif sources and _next_try <= m.utcnow():
                await update()
            pause = max(0.0, (_next_try - m.utcnow()).total_seconds()) if sources else None
        except Exception as exc:  # noqa: BLE001 - the database is away: look again in a minute
            logger.error("instrument list: %s", type(exc).__name__)
        try:
            await asyncio.wait_for(stop.wait(), timeout=pause)
        except asyncio.TimeoutError:
            pass


async def update_days() -> None:
    """Holidays that were announced during the year. An entry made by an admin is never changed."""
    url = get_settings().holiday_source
    if not url:
        return
    try:
        async with httpx.AsyncClient(timeout=20, headers={"Accept": "application/json"}) as c:
            r = await c.get(url)
            r.raise_for_status()
            closed = {date.fromisoformat(x["date"][:10]): str(x.get("description") or "Holiday")[:120] for x in r.json()["data"]
                      if x.get("holiday_type") == "TRADING_HOLIDAY" and "NSE" in (x.get("closed_exchanges") or [])}
        new = {d: n for d, n in closed.items() if d.weekday() < 5 and d >= m.utcnow().astimezone(IST).date() and calendar.is_trading_day(d)}
        if new:
            async with session_for(RLSContext.system()) as s:
                await s.execute(pg_insert(m.MarketDay).values([{"day": d, "is_open": False, "name": n, "source": "broker", "updated_at": m.utcnow()}
                                                               for d, n in new.items()]).on_conflict_do_nothing())
                await days_changed(s, new)
            logger.info("new market holidays: %s", sorted(new))
    except Exception as exc:  # noqa: BLE001 - the yearly list of the exchange is in the table already
        logger.warning("holiday list not updated: %s", type(exc).__name__)


async def set_day(s, day: date, name: str, is_open: bool) -> None:
    values = {"is_open": is_open, "name": name, "source": "admin", "updated_at": m.utcnow()}
    await s.execute(pg_insert(m.MarketDay).values(day=day, **values).on_conflict_do_update(index_elements=["day"], set_=values))
    await days_changed(s, [day])


async def remove_day(s, day: date) -> None:
    await s.execute(delete(m.MarketDay).where(m.MarketDay.day == day))
    await days_changed(s, [day])


async def days_changed(s, days: Iterable[date]) -> None:
    """Use the new calendar, also for overnight trades that would have ended on one of these days."""
    await load_days(s)
    ends = [calendar.close_of(d) for d in days]
    for sig in (await s.execute(select(m.Signal).where(m.Signal.status.in_(m.LIVE_SIGNAL_STATUSES), m.Signal.validity == "BTST",
                                                       m.Signal.valid_until.in_(ends)).with_for_update())).scalars():
        sig.valid_until = calendar.trade_deadline("BTST", sig.expiry, sig.published_at)
    s.info["queued"] = True  # the worker plans the next expiry again
    await s.commit()
