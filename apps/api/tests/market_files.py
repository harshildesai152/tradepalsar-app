"""Small copies of the two public instrument files, in their real formats. Lot sizes as on 23 December 2026:
SENSEX goes from 20 to 25 and INFY from 400 to 500 with the January contracts."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import gzip
import json

IST = timezone(timedelta(hours=5, minutes=30))


def _next(day: date, weekday: int) -> date:
    return day + timedelta(days=(weekday - day.weekday()) % 7)


def expiries(today: date) -> dict[str, list[date]]:
    """Weekly Tuesdays for NIFTY, Thursdays for SENSEX, and two later months."""
    tue, thu = _next(today + timedelta(days=1), 1), _next(today + timedelta(days=1), 3)
    return {"NIFTY": [tue + timedelta(days=7 * i) for i in (0, 1, 2, 3, 8, 52)], "SENSEX": [thu + timedelta(days=7 * i) for i in (0, 1, 2, 5)],
            "STOCK": [tue + timedelta(days=7 * i) for i in (0, 4, 8)]}


NAMES = {"RELIANCE": "RELIANCE INDUSTRIES LTD", "HDFCBANK": "HDFC BANK LTD", "ICICIBANK": "ICICI BANK LTD.", "SBIN": "STATE BANK OF INDIA", "INFY": "INFOSYS LIMITED",
         "M&M": "MAHINDRA & MAHINDRA LTD", "BAJAJ-AUTO": "BAJAJ AUTO LIMITED", "TATASTEEL": "TATA STEEL LIMITED"}
LOTS = {"RELIANCE": 500, "HDFCBANK": 550, "ICICIBANK": 700, "SBIN": 750, "INFY": 400, "M&M": 200, "BAJAJ-AUTO": 75, "TATASTEEL": 5500}
FILLER = [f"FNO{i:03d}" for i in range(110)]


def contracts(today: date):
    """(exchange, symbol, is_index, expiry, lot, strikes or None for a future)"""
    e = expiries(today)
    for i, d in enumerate(e["NIFTY"]):
        yield "NSE", "NIFTY", True, d, 65, [*range(23000, 25000, 100), *range(25000, 27501, 50), *range(27600, 29001, 100)]
        if i in (0, 4):
            yield "NSE", "NIFTY", True, d, 65, None
    for d in e["SENSEX"]:
        yield "BSE", "SENSEX", True, d, 20 if d.year == 2026 else 25, range(80000, 90001, 100)
    for i, d in enumerate(e["STOCK"]):
        for s in [*LOTS, *FILLER]:
            lot = 500 if s == "INFY" and i else LOTS.get(s, 1000)
            yield "NSE", s, False, d, lot, None
            yield "NSE", s, False, d, lot, [97.5, 100, 102.5, 105, 110, 115] if s == "TATASTEEL" else range(1000, 1601, 20)
        yield "BSE", "RELIANCE", False, d, 999, range(1000, 1601, 20)  # hardly traded: must not replace the NSE contract


def shares():
    for s in [*LOTS, *FILLER, *(f"CASH{i:04d}" for i in range(1000)), "NIFTYBEES"]:
        yield "NSE", s, NAMES.get(s, f"{s} COMPANY LIMITED")
    for s in [*LOTS, "ONLYBSE"]:
        yield "BSE", s, NAMES.get(s, "ONLY ON BSE LTD")


def upstox(today: date) -> bytes:
    rows = [{"segment": f"{x}_EQ", "name": n, "exchange": x, "isin": "INE000A01000", "instrument_type": "EQ" if x == "NSE" else "A", "lot_size": 1,
             "tick_size": 5.0, "trading_symbol": s, "short_name": s} for x, s, n in shares()]
    rows += [{"segment": "NSE_EQ", "name": "GOVT BOND", "exchange": "NSE", "instrument_type": "GS", "lot_size": 1, "trading_symbol": "719GS2060"},
             {"segment": "NSE_INDEX", "name": "Nifty 50", "exchange": "NSE", "instrument_type": "INDEX", "trading_symbol": "NIFTY"},
             {"weekly": False, "segment": "NSE_FO", "name": "071NSETEST", "exchange": "NSE", "expiry": 2111423399000, "instrument_type": "FUT",
              "underlying_symbol": "071NSETEST", "lot_size": 50, "underlying_type": "EQUITY", "trading_symbol": "071NSETEST FUT 27 NOV 36", "strike_price": 0.0},
             {"segment": "MCX_FO", "name": "GOLD", "exchange": "MCX", "expiry": 2111423399000, "instrument_type": "FUT", "lot_size": 1, "strike_price": 0.0}]
    for x, s, is_index, d, lot, strikes in contracts(today):
        ends = int(datetime(d.year, d.month, d.day, 23, 59, 59, tzinfo=IST).timestamp() * 1000)
        base = {"weekly": False, "segment": f"{x}_FO", "name": s, "exchange": x, "expiry": ends, "asset_symbol": s, "underlying_symbol": s, "lot_size": lot,
                "tick_size": 5.0, "underlying_type": "INDEX" if is_index else "EQUITY"}
        for k, t in [(0, "FUT")] if strikes is None else [(k, t) for k in strikes for t in ("CE", "PE")]:
            rows.append({**base, "instrument_type": t, "strike_price": float(k), "trading_symbol": f"{s} {k} {t}"})
    return gzip.compress(json.dumps(rows).encode())


def angel(today: date) -> bytes:
    row = lambda **k: {"token": "1", "symbol": "", "name": "", "expiry": "", "strike": "-1.000000", "lotsize": "1", "instrumenttype": "",  # noqa: E731
                       "exch_seg": "NSE", "tick_size": "5.000000", **k}
    rows = [row(symbol=f"{s}-EQ" if x == "NSE" else s, name=s, exch_seg=x, token="500325") for x, s, _ in shares()]
    rows += [row(symbol="10GS2026A", name="10GS2026A", exch_seg="BSE", token="800123"), row(symbol="GOLDBOND-GB", name="GOLDBOND"),
             row(symbol="Nifty 50", name="NIFTY", instrumenttype="AMXIDX", strike="0.000000"),
             row(symbol="GOLD26FEB", name="GOLD", instrumenttype="FUTCOM", exch_seg="MCX", expiry="05FEB2027")]
    for x, s, is_index, d, lot, strikes in contracts(today):
        kind, exp = "IDX" if is_index else "STK", d.strftime("%d%b%Y").upper()
        seg = "NFO" if x == "NSE" else "BFO"
        for k, t in [(None, "FUT")] if strikes is None else [(k, t) for k in strikes for t in ("CE", "PE")]:
            rows.append(row(symbol=f"{s}{exp[:7]}{k or ''}{t}", name=s, expiry=exp, strike="-1.000000" if k is None else f"{k * 100:.6f}", lotsize=str(lot),
                            instrumenttype=("FUT" if k is None else "OPT") + kind, exch_seg=seg))
    return json.dumps(rows, separators=(",", ":")).encode()
