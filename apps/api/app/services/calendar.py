"""Indian market calendar: when a trade must stop being live.

Holidays come from MARKET_HOLIDAYS (comma-separated YYYY-MM-DD). The default holds only the
fixed dates known so far; add the exchange's yearly list when it is published.
"""
from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone

from app.config import get_settings

IST = timezone(timedelta(hours=5, minutes=30))
CLOSE = time(15, 30)


def is_trading_day(d: date) -> bool:
    return d.weekday() < 5 and d.isoformat() not in get_settings().market_holiday_set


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
