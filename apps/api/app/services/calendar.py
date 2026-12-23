"""Indian market calendar: when a trade must stop being live.

The days that differ from the normal week are kept in the table `market_days`. The first ones come from the
exchange's yearly circular; an admin or the daily update adds later ones (see services/reference.py).
"""
from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))
CLOSE = time(15, 30)

# NSE and BSE holidays on weekdays, used until the table has been read. 2027: circular NSE/CMTR/78111.
_closed: frozenset[date] = frozenset(map(date.fromisoformat, (
    "2026-12-25", "2027-01-26", "2027-03-10", "2027-03-22", "2027-03-26", "2027-04-14", "2027-04-15", "2027-04-19",
    "2027-05-17", "2027-06-16", "2027-10-29")))
_open: frozenset[date] = frozenset()


def set_days(closed, opened) -> None:
    global _closed, _open
    _closed, _open = frozenset(closed), frozenset(opened)


def is_trading_day(d: date) -> bool:
    return d not in _closed and (d.weekday() < 5 or d in _open)


def next_trading_day(d: date) -> date:
    d += timedelta(days=1)
    while not is_trading_day(d):
        d += timedelta(days=1)
    return d


def close_of(d: date) -> datetime:
    return datetime.combine(d, CLOSE, IST).astimezone(timezone.utc)


def trade_deadline(validity: str, expiry: date | None, now: datetime) -> datetime | None:
    """Intraday: same day's close. BTST: next trading day's close. Always by contract expiry."""
    limits = [close_of(expiry)] if expiry else []
    if validity in ("INTRADAY", "BTST"):
        day = now.astimezone(IST).date()
        if not is_trading_day(day) or now >= close_of(day):
            day = next_trading_day(day)
        if validity == "BTST":
            day = next_trading_day(day)
        limits.append(close_of(day))
    return min(limits) if limits else None
