"use client";

import React, { createContext, memo, useCallback, useContext, useDeferredValue, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { StockLogo } from "@/components/ui/StockLogo";

/* ------------------------------------------------------------------ */
/*  Trade Journal PRO                                                  */
/*  Overview · Trade history · Journal · Notes, plus: backup/restore,  */
/*  CSV export, broker tradebook import, screenshots, daily risk       */
/*  limits, auto charges, weekly/monthly reviews, journal search,      */
/*  day types, plan check and grade insights.                          */
/*  Layout follows the reference journal screenshot.                   */
/*  Optional props: onToggleSidebar(), onLogout()                      */
/* ------------------------------------------------------------------ */

const STORE_KEY = "trade-journal-pro-v1";
const LEGACY_KEY = "trade-journal-v4"; // the first time this file opens it copies the original file's data, then the two stay separate

/* Charges, from Zerodha's published rates with F&O STT as revised on 1 April 2026 (Budget 2026–27).
   All rates are % of turnover and can be changed in Setup. Equity uses intraday rates. */
const DEFAULT_CHARGES = {
  auto: true,
  brokerage: 20, // ₹ per executed order; futures, equity, commodity and currency pay 0.03% when that is lower
  gst: 18,       // % on brokerage + exchange + SEBI charges
  sebi: 0.0001,  // ₹10 per crore
  seg: {
    Option: { stt: 0.15, txn: 0.03553, stamp: 0.003 },
    Futures: { stt: 0.05, txn: 0.00183, stamp: 0.002 },
    Equity: { stt: 0.025, txn: 0.00307, stamp: 0.003 },
    Commodity: { stt: 0.01, txn: 0.0021, stamp: 0.002 },
    Currency: { stt: 0, txn: 0.00035, stamp: 0.0001 },
  },
};

const DEFAULT_CFG = {
  strategies: ["SCZ", "Breakout", "Reversal"],
  emotions: ["Neutral", "Confident", "Fearful", "Greedy", "Anxious"],
  mistakes: ["None", "Moved stop-loss", "FOMO entry", "Oversized", "Early exit", "Revenge trade"],
  rules: ["Followed my pre-market plan", "Respected every stop-loss", "Sized within my risk limit", "No revenge trades", "Stopped after max daily loss"],
  dayTags: ["Expiry day", "Trend day", "Range day", "Gap up", "Gap down", "News / event"],
  risk: { maxLoss: 0, maxTrades: 0 }, // 0 = off
  charges: DEFAULT_CHARGES,
};

const DEMO_STOCKS = [
  "RELIANCE", "HDFCBANK", "ICICIBANK", "INFY", "TCS", "SBIN", "AXISBANK", "KOTAKBANK", "LT", "ITC",
  "BHARTIARTL", "HINDUNILVR", "MARUTI", "TATAMOTORS", "TATASTEEL", "JSWSTEEL", "SUNPHARMA", "DRREDDY", "CIPLA", "BAJFINANCE",
  "BAJAJFINSV", "ASIANPAINT", "TITAN", "ULTRACEMCO", "ADANIENT", "ADANIPORTS", "POWERGRID", "NTPC", "ONGC", "COALINDIA",
  "HCLTECH", "WIPRO", "TECHM", "M&M", "EICHERMOT", "HEROMOTOCO", "DLF", "AUBANK", "OFSS", "MCX",
  "COLPAL", "PNB", "BANKBARODA", "IDFCFIRSTB", "INDUSINDBK", "VEDL", "HINDALCO", "GRASIM", "DIVISLAB", "APOLLOHOSP",
  "BPCL", "IOC", "GAIL", "TRENT", "HAL", "BEL", "SIEMENS",
];

function seeded(seed) {
  let s = seed;
  return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
}

/* Demo data: 57 stocks, 1 to 13 trades each, with a different win tendency per stock */
function demoTrades() {
  const rnd = seeded(77);
  const tr = seeded(4242); // separate stream so adding times does not change the other demo values
  const dates = [];
  for (let d = new Date(Date.UTC(2026, 8, 1)); d <= new Date(Date.UTC(2026, 10, 20)); d = new Date(d.getTime() + 864e5)) {
    const w = d.getUTCDay();
    if (w && w < 6) dates.push(d.toISOString().slice(0, 10));
  }
  const slips = ["Moved stop-loss", "FOMO entry", "Oversized", "Revenge trade", "Early exit"];
  const out = [];
  let id = 1;
  DEMO_STOCKS.forEach((name) => {
    const n = 1 + Math.floor(Math.pow(rnd(), 1.6) * 13);
    const edge = 0.15 + rnd() * 0.7;
    for (let k = 0; k < n; k++) {
      // a mistake is picked first, then it shapes the result the way it does in real trading
      const mistake = rnd() < 0.34 ? slips[Math.floor(rnd() * slips.length)] : "None";
      const pWin = mistake === "None" ? Math.min(0.9, edge + 0.05) : mistake === "Early exit" ? edge : Math.max(0.1, edge - 0.22);
      const win = rnd() < pWin;
      const entry = Math.round((8 + rnd() * 340) * 20) / 20;
      let move;
      if (mistake === "Early exit") move = win ? entry * (0.04 + rnd() * 0.12) : -entry * (0.02 + rnd() * 0.06); // winner cut short, or scratched at a small loss
      else if (win) move = entry * (0.15 + rnd() * 0.6);
      else { move = -entry * (0.1 + rnd() * 0.28); if (mistake === "Moved stop-loss") move *= 1.9; }
      const strike = Math.round((50 + rnd() * 4000) / 10) * 10;
      const baseQty = [25, 50, 75, 100, 150, 250][Math.floor(rnd() * 6)];
      out.push({
        id: id++,
        date: dates[Math.floor(rnd() * dates.length)],
        time: (() => { const m = 555 + Math.floor(tr() * 370); return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); })(),
        symbol: `${name} ${strike} ${rnd() < 0.6 ? "CE" : "PE"}`,
        side: "BUY",
        qty: mistake === "Oversized" ? baseQty * 2 : baseQty,
        entry,
        exit: Math.max(0.05, Math.round((entry + move) * 20) / 20),
        stop: Math.round(entry * 0.8 * 20) / 20,
        strategy: DEFAULT_CFG.strategies[Math.floor(rnd() * 3)],
        emotion: rnd() < 0.7 ? "Neutral" : DEFAULT_CFG.emotions[1 + Math.floor(rnd() * 4)],
        mistake,
        notes: "",
      });
    }
  });
  return out;
}

const SEED_TRADES = demoTrades();

/* ----------------------------- helpers ----------------------------- */
const inr = (n) => "₹" + Math.abs(Math.round(n)).toLocaleString("en-IN");
const sg = (n) => (n >= 0 ? "+" : "-") + inr(n);
const pad = (n) => String(n).padStart(2, "0");
const fmtDate = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(2, 4)}`;
/* "now" follows India (IST) whatever time zone the device is set to, the same as trade times */
const istISO = (daysAgo = 0) => new Date(Date.now() + 330 * 6e4 - daysAgo * 864e5).toISOString();
const todayStr = () => istISO().slice(0, 10);
const nowHM = () => istISO().slice(11, 16);
const dow = (d) => new Date(d + "T00:00:00Z").getUTCDay();
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const cqOf = (t) => (t.cq != null ? t.cq : t.qty); // quantity that has actually been closed
const pnlOf = (t) => (t.exit == null ? null : (t.exit - t.entry) * cqOf(t) * (t.side === "BUY" ? 1 : -1) - (t.fee || 0));
const pctOf = (t) => (t.exit == null ? null : (pnlOf(t) / (t.entry * cqOf(t))) * 100);
const rrOf = (t) => {
  if (t.exit == null || t.stop == null) return null;
  const risk = Math.abs(t.entry - t.stop) * cqOf(t);
  return risk ? pnlOf(t) / risk : null;
};
/* When a trade's profit or loss was booked: its last exit. t.date and t.time are the entry, so a position held
   overnight belongs to the day it was closed in every daily P&L figure. Open trades keep their entry day. */
const bookCache = new WeakMap();
const bookedAt = (t) => {
  let v = bookCache.get(t);
  if (!v) {
    v = t.date + (t.time || "");
    if (t.exit != null) (t.legs || []).forEach((l) => { if (l.action !== t.side && l.date && l.date + (l.time || "") > v) v = l.date + (l.time || ""); });
    bookCache.set(t, v);
  }
  return v;
};
const dayOf = (t) => bookedAt(t).slice(0, 10);
const byBooked = (a, b) => bookedAt(a).localeCompare(bookedAt(b)) || a.id - b.id;
/* quantity not closed yet: the whole trade while it is open, the rest after a partial exit */
const openQtyOf = (t) => (t.exit == null ? t.qty : Math.max(0, t.qty - cqOf(t)));
/* "2026-12-29" -> "29 Dec 2026"; an imported monthly contract is "2026-12" -> "Dec 2026" */
const fmtExpiry = (e) => new Date((e.length === 7 ? e + "-01" : e) + "T00:00:00Z").toLocaleDateString("en-IN", { ...(e.length === 7 ? {} : { day: "numeric" }), month: "short", year: "numeric", timeZone: "UTC" });
const stockOf = (symbol) => symbol.trim().split(/\s+/)[0].toUpperCase();

function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}
function niceTicks(lo, hi, n = 4) {
  const step = niceStep((hi - lo || 1) / n);
  const a = Math.floor(lo / step) * step;
  const b = Math.ceil(hi / step) * step;
  const t = [];
  for (let v = a; v <= b + step / 2; v += step) t.push(Math.round(v * 100) / 100);
  return t;
}
/* compact Indian amounts: 950, 85.5k, 1L, 2.5L, 1.2Cr (never "100k" or "250k") */
const compact = (v) => {
  const a = Math.abs(v), sign = v < 0 ? "-" : "";
  const trim = (x, d) => String(Math.round(x * 10 ** d) / 10 ** d);
  if (a >= 9.995e6) return sign + trim(a / 1e7, 2) + "Cr";
  if (a >= 99950) return sign + trim(a / 1e5, 2) + "L";
  if (a >= 1000) return sign + trim(a / 1e3, 1) + "k";
  return sign + Math.round(a);
};
const kfmt = (v) => compact(v);

function computeStats(all) {
  const closed = all.filter((t) => t.exit != null).sort(byBooked);
  const pnls = closed.map(pnlOf);
  const wins = closed.filter((t) => pnlOf(t) > 0);
  const losses = closed.filter((t) => pnlOf(t) < 0);
  const gw = wins.reduce((a, t) => a + pnlOf(t), 0);
  const gl = Math.abs(losses.reduce((a, t) => a + pnlOf(t), 0));
  const net = pnls.reduce((a, b) => a + b, 0);
  const rrs = closed.map(rrOf).filter((v) => v != null);
  let best = 0, run = 0;
  closed.forEach((t) => { run = pnlOf(t) > 0 ? run + 1 : 0; best = Math.max(best, run); });

  const dayMap = {};
  closed.forEach((t) => { dayMap[dayOf(t)] = (dayMap[dayOf(t)] || 0) + pnlOf(t); });
  const days = Object.entries(dayMap).sort((a, b) => a[0].localeCompare(b[0]));

  const dowRows = DAYS.map((label, i) => {
    const ts = closed.filter((t) => dow(t.date) === i);
    return { label, n: ts.length, rate: ts.length ? (ts.filter((t) => pnlOf(t) > 0).length / ts.length) * 100 : 0 };
  });

  const strat = {};
  closed.forEach((t) => {
    const s = (strat[t.strategy] = strat[t.strategy] || { name: t.strategy, n: 0, w: 0, pnl: 0, rr: [] });
    s.n++; s.pnl += pnlOf(t); if (pnlOf(t) > 0) s.w++;
    const r = rrOf(t); if (r != null) s.rr.push(r);
  });
  const strategies = Object.values(strat).sort((a, b) => b.pnl - a.pnl);

  const stk = {};
  closed.forEach((t) => {
    const name = stockOf(t.symbol);
    const s = (stk[name] = stk[name] || { name, n: 0, w: 0, l: 0, net: 0 });
    const p = pnlOf(t);
    s.n++; s.net += p;
    if (p > 0) s.w++; else if (p < 0) s.l++;
  });
  const stocks = Object.values(stk).map((s) => ({ ...s, winRate: (s.w / s.n) * 100, lossRate: (s.l / s.n) * 100 }));

  const clean = closed.filter((t) => !t.mistake || t.mistake === "None").length;
  const goodDays = days.filter(([, v]) => v > 0).length;

  return {
    total: all.length,
    open: all.length - closed.length,
    closed,
    count: closed.length,
    wins: wins.length,
    losses: losses.length,
    winRate: closed.length ? (wins.length / closed.length) * 100 : 0,
    pf: gl ? gw / gl : gw ? Infinity : 0,
    net,
    expectancy: closed.length ? net / closed.length : 0,
    avgRR: rrs.length ? rrs.reduce((a, b) => a + b, 0) / rrs.length : 0,
    rrs,
    bestStreak: best,
    days,
    dowRows,
    strategies,
    stocks,
    discipline: closed.length ? (clean / closed.length) * 100 : 0,
    consistency: days.length ? (goodDays / days.length) * 100 : 0,
  };
}

/* NSE weekday trading holidays (equity and F&O), from NSE circular 212/2025 plus the 15 Jan 2026 election holiday.
   Add the next year's dates here when NSE publishes them. */
const NSE_HOLIDAYS = new Set([
  "2026-01-15", "2026-01-26", "2026-03-03", "2026-03-26", "2026-03-31", "2026-04-03", "2026-04-14", "2026-05-01",
  "2026-05-28", "2026-06-26", "2026-09-14", "2026-10-02", "2026-10-20", "2026-11-10", "2026-11-24", "2026-12-25",
]);
function useMarketOpen() {
  const calc = () => {
    try {
      const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
      const g = (t) => parts.find((p) => p.type === t).value;
      const mins = (Number(g("hour")) % 24) * 60 + Number(g("minute"));
      const holiday = NSE_HOLIDAYS.has(`${g("year")}-${g("month")}-${g("day")}`);
      return { open: !holiday && !["Sat", "Sun"].includes(g("weekday")) && mins >= 555 && mins <= 930, holiday };
    } catch (e) { return { open: false, holiday: false }; }
  };
  const [st, setSt] = useState(calc);
  useEffect(() => {
    const id = setInterval(() => setSt((o) => { const n = calc(); return n.open === o.open && n.holiday === o.holiday ? o : n; }), 30000);
    return () => clearInterval(id);
  }, []);
  return st;
}

function normCfg(c) {
  const cfg = { ...DEFAULT_CFG, ...(c && typeof c === "object" ? c : {}) };
  ["strategies", "emotions", "mistakes", "rules", "dayTags"].forEach((k) => {
    const v = cfg[k];
    cfg[k] = Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()) : DEFAULT_CFG[k];
  });
  if (!cfg.strategies.length) cfg.strategies = DEFAULT_CFG.strategies;
  if (!cfg.emotions.length) cfg.emotions = DEFAULT_CFG.emotions;
  if (!cfg.mistakes.includes("None")) cfg.mistakes = ["None", ...cfg.mistakes];
  cfg.risk = { ...DEFAULT_CFG.risk, ...(cfg.risk || {}) };
  const ch = cfg.charges || {};
  const seg = {};
  Object.keys(DEFAULT_CHARGES.seg).forEach((k) => { seg[k] = { ...DEFAULT_CHARGES.seg[k], ...((ch.seg || {})[k] || {}) }; });
  cfg.charges = { ...DEFAULT_CHARGES, ...ch, seg };
  return cfg;
}

/* Checks saved or imported data so one damaged record can never blank the page.
   Valid records are kept exactly as they are; only broken fields are repaired. */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const numOr = (v, d) => { if (v === "" || v == null) return d; const n = Number(v); return Number.isFinite(n) ? n : d; };
function cleanData(d) {
  const src = d && typeof d === "object" ? d : {};
  const out = { trades: [], notes: [], journal: {}, reviews: {}, bad: [] };
  const list = Array.isArray(src.trades) ? src.trades : [];
  const seen = new Set();
  let next = list.reduce((m, t) => (t && Number.isFinite(t.id) ? Math.max(m, t.id) : m), 0);
  list.forEach((t) => {
    const ok = t && typeof t === "object" && typeof t.symbol === "string" && t.symbol.trim() && typeof t.date === "string" && DATE_RE.test(t.date) && numOr(t.entry, 0) > 0 && numOr(t.qty, 0) > 0;
    if (!ok) { out.bad.push(t); return; }
    let x = t;
    const fix = (k, v) => { if (x === t) x = { ...t }; x[k] = v; };
    let id = t.id;
    if (!Number.isFinite(id) || seen.has(id)) { id = ++next; fix("id", id); }
    seen.add(id);
    if (typeof t.entry !== "number") fix("entry", Number(t.entry));
    if (typeof t.qty !== "number") fix("qty", Number(t.qty));
    ["exit", "stop", "target", "cq"].forEach((k) => { if (t[k] != null && typeof t[k] !== "number") fix(k, numOr(t[k], null)); });
    if (t.fee != null && typeof t.fee !== "number") fix("fee", numOr(t.fee, 0));
    if (t.side !== "BUY" && t.side !== "SELL") fix("side", "BUY");
    if (t.time != null && typeof t.time !== "string") fix("time", null);
    if (t.legs != null && !Array.isArray(t.legs)) fix("legs", undefined);
    if (t.images != null && !Array.isArray(t.images)) fix("images", []);
    out.trades.push(x);
  });
  (Array.isArray(src.notes) ? src.notes : []).forEach((n, i) => {
    if (!n || typeof n !== "object") return;
    const okNote = typeof n.text === "string" && DATE_RE.test(n.date || "") && n.id != null;
    out.notes.push(okNote ? n : { ...n, id: n.id != null ? n.id : Date.now() + i, text: typeof n.text === "string" ? n.text : String(n.text || ""), date: DATE_RE.test(n.date || "") ? n.date : todayStr() });
  });
  const obj = (v) => v && typeof v === "object" && !Array.isArray(v);
  Object.entries(obj(src.journal) ? src.journal : {}).forEach(([k, e]) => {
    if (!DATE_RE.test(k) || !obj(e)) return;
    const okE = (e.tags == null || Array.isArray(e.tags)) && (e.images == null || Array.isArray(e.images)) && (e.rules == null || obj(e.rules));
    out.journal[k] = okE ? e : { ...e, tags: Array.isArray(e.tags) ? e.tags : [], images: Array.isArray(e.images) ? e.images : [], rules: obj(e.rules) ? e.rules : {} };
  });
  Object.entries(obj(src.reviews) ? src.reviews : {}).forEach(([k, r]) => { if (obj(r)) out.reviews[k] = r; });
  return out;
}

const LOAD_INFO = { damaged: 0, rescued: false };
function setAside(key, value) {
  try {
    const prev = JSON.parse(window.localStorage.getItem(key) || "[]");
    window.localStorage.setItem(key, JSON.stringify([...(Array.isArray(prev) ? prev : []), { at: new Date().toISOString(), value }]));
  } catch (e) { /* storage unavailable */ }
}
function loadState() {
  const read = (k) => {
    let raw = null;
    try { raw = window.localStorage.getItem(k); } catch (e) { return null; }
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (e) {
      // unreadable data is copied aside before anything can overwrite it
      try { window.localStorage.setItem(`${k}-unreadable-${Date.now()}`, raw); } catch (e2) { /* no room */ }
      LOAD_INFO.rescued = true;
      return null;
    }
  };
  const s = read(STORE_KEY) || read(LEGACY_KEY);
  if (s && Array.isArray(s.trades)) {
    const c = cleanData(s);
    if (c.bad.length) { LOAD_INFO.damaged = c.bad.length; setAside("trade-journal-pro-damaged", c.bad); }
    return { trades: c.trades, notes: c.notes, journal: c.journal, reviews: c.reviews, cfg: normCfg(s.cfg), lastBackup: Number.isFinite(s.lastBackup) ? s.lastBackup : null };
  }
  return { trades: SEED_TRADES, notes: [], journal: {}, reviews: {}, cfg: normCfg(null), lastBackup: null };
}

/* ------------------------------ styles ----------------------------- */
const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap');
.tjr{--bg:#FAF9F6;--card:#FFFFFF;--ink:#0F172A;--muted:#64748B;--faint:#94A3B8;--line:#ECEAE5;--blue:#2563EB;--green:#059669;--greenBg:#D9F7E8;--red:#E11D48;--redBg:#FFE4E9;--track:#EEF1F5;--soft:#F5F6F8;--shadow:0 1px 2px rgba(15,23,42,.04),0 8px 24px rgba(15,23,42,.06);
  font-family:'Inter',system-ui,-apple-system,'Segoe UI',sans-serif;color:var(--ink);background:var(--bg);min-height:100vh;}
.tjr.dark{--bg:#0B1020;--card:#131A2E;--ink:#E6EAF5;--muted:#9AA6C0;--faint:#6C7896;--line:#222B45;--blue:#5B8DFF;--green:#34D399;--greenBg:#0F3B2E;--red:#FB7185;--redBg:#43182A;--track:#1B2440;--soft:#192140;--shadow:0 1px 2px rgba(0,0,0,.3),0 8px 24px rgba(0,0,0,.35);}
.tjr *{box-sizing:border-box;}
.tjr button{font-family:inherit;cursor:pointer;}
.tjr input,.tjr select,.tjr textarea{font-family:inherit;font-size:13px;color:var(--ink);}
.tjr :focus-visible{outline:2px solid var(--blue);outline-offset:2px;}
.tjr .mono{font-family:'JetBrains Mono',ui-monospace,monospace;}
.tjr .card{background:var(--card);border-radius:22px;box-shadow:var(--shadow);border:1px solid var(--line);}
.tjr .ttl{font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);}
.tjr .iconbtn{width:40px;height:40px;border-radius:12px;border:1px solid var(--line);background:var(--card);display:grid;place-items:center;color:var(--muted);box-shadow:var(--shadow);}
.tjr .pill{display:inline-flex;align-items:center;gap:7px;font-size:11px;font-weight:600;letter-spacing:.04em;padding:6px 12px;border-radius:999px;}
.tjr .tab{background:none;border:0;border-bottom:2px solid transparent;padding:16px 18px 14px;font-size:14px;font-weight:500;color:var(--muted);display:inline-flex;gap:8px;align-items:center;}
.tjr .tab[aria-selected="true"]{color:var(--blue);border-bottom-color:var(--blue);}
.tjr .btn{border:1px solid var(--line);background:var(--soft);border-radius:999px;padding:9px 16px;font-size:13px;font-weight:600;color:var(--ink);display:inline-flex;gap:8px;align-items:center;}
.tjr .btn:hover{filter:brightness(.97);}
.tjr .btn.primary{background:var(--blue);border-color:var(--blue);color:#fff;}
.tjr .btn.danger{color:var(--red);}
.tjr table{width:100%;border-collapse:collapse;}
.tjr th{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);font-weight:600;text-align:left;padding:12px 20px;background:var(--soft);border-top:1px solid var(--line);border-bottom:1px solid var(--line);white-space:nowrap;}
.tjr td{font-size:13px;padding:14px 20px;border-bottom:1px solid var(--line);white-space:nowrap;}
.tjr tr.row{cursor:pointer;}
.tjr .rt-row:hover{background:var(--soft);}
.tjr tr.row:hover td{background:var(--soft);}
.tjr .link{color:var(--blue);font-weight:600;background:none;border:0;padding:0;font-size:13px;}
.tjr .tag{font-size:11px;font-weight:700;padding:3px 10px;border-radius:999px;border:1px solid transparent;}
.tjr .field{display:flex;flex-direction:column;gap:5px;}
.tjr .field label{font-size:12px;font-weight:500;color:var(--muted);}
.tjr .field input,.tjr .field select,.tjr .field textarea{border:1px solid var(--line);border-radius:10px;padding:9px 11px;background:var(--card);width:100%;}
.tjr .hs{scrollbar-width:thin;scrollbar-color:var(--faint) transparent;}
.tjr .hs::-webkit-scrollbar{height:8px;}
.tjr .hs::-webkit-scrollbar-thumb{background:var(--faint);border-radius:8px;}
.tjr .seg{display:inline-flex;background:var(--track);border-radius:999px;padding:3px;gap:2px;}
.tjr .seg button{border:0;background:transparent;padding:7px 15px;min-width:58px;border-radius:999px;font-size:12px;font-weight:600;color:var(--muted);transition:background .15s,color .15s,box-shadow .15s;}
.tjr .seg button:hover{color:var(--ink);}
.tjr .seg.sm{padding:2px;}
.tjr .seg.sm button{min-width:0;padding:5px 12px;font-size:11.5px;}
.tjr .seg button[aria-pressed="true"]{background:var(--card);color:var(--ink);box-shadow:0 1px 2px rgba(15,23,42,.14),0 0 0 1px var(--line);}
.tjr .g-hr{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:24px;}
.tjr .tj-tm{display:grid;grid-template-columns:minmax(0,1fr) 292px;gap:26px;}
.tjr .tj-exec{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;}
.tjr .tj-lbl{font-size:12px;font-weight:500;color:var(--muted);margin-bottom:7px;}
.tjr .g7{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:16px;}
.tjr .g-eq{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:16px;}
.tjr .g3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;}
.tjr .g-rt{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:16px;}
.tjr .g-sp{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px;}
@media (max-width:820px){.tjr .tj-tm{grid-template-columns:minmax(0,1fr);}.tjr .tj-exec{grid-template-columns:repeat(2,minmax(0,1fr));}}
@media (max-width:1100px){.tjr .g-hr{grid-template-columns:minmax(0,1fr);}.tjr .g7{grid-template-columns:repeat(4,1fr);}.tjr .g3{grid-template-columns:1fr;}.tjr .g-eq,.tjr .g-rt,.tjr .g-sp{grid-template-columns:1fr;}}
@media (max-width:640px){.tjr .g7{grid-template-columns:repeat(2,1fr);}}
.tjr .tj-top{display:flex;align-items:center;justify-content:space-between;padding:14px 20px;gap:12px;}
.tjr .tj-tabs{display:flex;min-width:0;max-width:100%;overflow-x:auto;scrollbar-width:none;}
.tjr .tj-tabs::-webkit-scrollbar{display:none;}
.tjr .tab{white-space:nowrap;flex:none;}
.tjr .tj-main{padding:26px 28px 40px;}
@media (max-width:640px){
  .tjr .tj-top{padding:10px 12px;gap:8px;}
  .tjr .tj-logo,.tjr .tj-sub,.tjr .tj-mkt{display:none!important;}
  .tjr .tj-strip{grid-template-columns:repeat(2,minmax(0,1fr))!important;}
  .tjr .tj-strip>div{border-left:0!important;border-top:1px solid var(--line);}
  .tjr .tj-strip>div:nth-child(-n+2){border-top:0;}
  .tjr .tj-strip>div:nth-child(even){border-left:1px solid var(--line)!important;}
  .tjr .tj-title{font-size:15px!important;}
  .tjr .tj-right{gap:8px!important;}
  .tjr .tj-right .pill{padding:8px;}
  .tjr .tj-bar{padding:0 12px!important;}
  .tjr .tj-actions{width:100%;}
  .tjr .tj-synced{display:none;}
  .tjr .tj-actions .btn{flex:1;justify-content:center;padding:9px 8px;}
  .tjr .tab{padding:14px 12px 12px;}
  .tjr .tj-main{padding:16px 12px 32px;}
}
@media (prefers-reduced-motion:reduce){.tjr *{transition:none!important;}}
`;

/* ------------------------------- icons ----------------------------- */
const Ico = ({ d, size = 18, fill }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={fill || "none"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const I = {
  chevrons: <><path d="M6 17l5-5-5-5" /><path d="M13 17l5-5-5-5" /></>,
  grid: <><rect x="4" y="4" width="6" height="6" rx="1.5" /><rect x="14" y="4" width="6" height="6" rx="1.5" /><rect x="4" y="14" width="6" height="6" rx="1.5" /><rect x="14" y="14" width="6" height="6" rx="1.5" /></>,
  book: <><path d="M3 5h7a2 2 0 0 1 2 2v12a2 2 0 0 0-2-2H3z" /><path d="M21 5h-7a2 2 0 0 0-2 2v12a2 2 0 0 1 2-2h7z" /></>,
  file: <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" /></>,
  calendar: <><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M9 3v4M15 3v4" /></>,
  image: <><rect x="3" y="5" width="18" height="14" rx="2.5" /><circle cx="9" cy="10" r="1.8" /><path d="M21 16l-5-5-8 8" /></>,
  download: <><path d="M12 4v11M7 10l5 5 5-5" /><path d="M5 20h14" /></>,
  upload: <><path d="M12 15V4M7 9l5-5 5 5" /><path d="M5 20h14" /></>,
  alert: <><path d="M12 3l9.5 17h-19z" /><path d="M12 10v4.5M12 17.5h.01" /></>,
  target: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" /></>,
  plus: <><path d="M12 5v14M5 12h14" /></>,
  logout: <><path d="M10 4H5v16h5" /><path d="M15 8l4 4-4 4M19 12H9" /></>,
  moon: <><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5" /></>,
  up: <><path d="M7 17L17 7M9 7h8v8" /></>,
  down: <><path d="M7 7l10 10M17 9v8H9" /></>,
  brain: <><path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 3 5 3 3 0 0 0 5 1V5a2 2 0 0 0-3-1z" /><path d="M15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-3 5 3 3 0 0 1-5 1" /></>,
};

/* ------------------------------ charts ----------------------------- */
const T = (extra) => ({ fill: "var(--faint)", fontSize: 11, ...extra });

function EquityCurve({ closed }) {
  const wrap = useRef(null);
  const [size, setSize] = useState({ w: 760, h: 280 });
  const [hv, setHv] = useState(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.max(240, Math.floor(e.contentRect.width)), h: Math.max(200, Math.floor(e.contentRect.height)) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pts = useMemo(() => {
    let run = 0, peak = 0;
    return closed.map((t, i) => {
      const pnl = pnlOf(t);
      run += pnl;
      peak = Math.max(peak, run);
      return { i, t, pnl, eq: run, dd: peak - run };
    });
  }, [closed]);

  const n = pts.length;
  const final = n ? pts[n - 1].eq : 0;
  const peakEq = Math.max(0, ...pts.map((p) => p.eq));
  const maxDD = Math.max(0, ...pts.map((p) => p.dd));

  const { w: W, h: H } = size;
  const P = { l: 54, r: 18, t: 14, b: 32 };
  const vals = pts.map((p) => p.eq);
  const ticks = n ? niceTicks(Math.min(0, ...vals), Math.max(0, ...vals)) : [0, 1];
  const lo = ticks[0], hi = ticks[ticks.length - 1];
  const x = (i) => (n <= 1 ? (P.l + W - P.r) / 2 : P.l + (i / (n - 1)) * (W - P.l - P.r));
  const y = (v) => P.t + (1 - (v - lo) / (hi - lo || 1)) * (H - P.t - P.b);

  let d = "";
  if (n) {
    d = `M${x(0)},${y(vals[0])}`;
    for (let i = 1; i < n; i++) {
      if (n <= 40) { const m = (x(i - 1) + x(i)) / 2; d += ` C${m},${y(vals[i - 1])} ${m},${y(vals[i])} ${x(i)},${y(vals[i])}`; }
      else d += ` L${x(i)},${y(vals[i])}`;
    }
  }
  const area = n > 1 ? `${d} L${x(n - 1)},${y(0)} L${x(0)},${y(0)} Z` : "";
  const xTicks = n ? [...new Set(Array.from({ length: Math.min(6, n) }, (_, k) => Math.round((k * (n - 1)) / Math.max(1, Math.min(6, n) - 1))))] : [];

  const pick = (clientX) => {
    const r = wrap.current.getBoundingClientRect();
    const px = clientX - r.left;
    const i = n <= 1 ? 0 : Math.round(((px - P.l) / (W - P.l - P.r)) * (n - 1));
    setHv(Math.max(0, Math.min(n - 1, i)));
  };
  const onKey = (e) => {
    if (!n) return;
    if (e.key === "ArrowRight") { e.preventDefault(); setHv((v) => Math.min(n - 1, (v == null ? -1 : v) + 1)); }
    if (e.key === "ArrowLeft") { e.preventDefault(); setHv((v) => Math.max(0, (v == null ? n : v) - 1)); }
  };

  const hp = hv != null ? pts[hv] : null;
  const col = "#3B82F6";
  const TIPW = 214;
  const tipLeft = hp ? (x(hv) + 16 + TIPW > W ? x(hv) - 16 - TIPW : x(hv) + 16) : 0;

  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <div className="ttl">Equity curve</div>
        {n > 0 && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {[["Net", sg(final), pnlColor(final)], ["Peak", sg(peakEq), "var(--ink)"], ["Max drawdown", "-" + inr(maxDD), maxDD ? "var(--red)" : "var(--ink)"]].map(([l, v, c]) => (
              <span key={l} style={{ display: "inline-flex", gap: 6, alignItems: "baseline", fontSize: 12, color: "var(--muted)", padding: "5px 10px", borderRadius: 999, background: "var(--soft)", border: "1px solid var(--line)" }}>
                {l}<b className="mono" style={{ color: c, fontWeight: 600 }}>{v}</b>
              </span>
            ))}
          </div>
        )}
      </div>

      <div
        ref={wrap}
        tabIndex={n ? 0 : -1}
        aria-label="Equity curve. Use the left and right arrow keys to inspect trades."
        onMouseMove={(e) => n && pick(e.clientX)}
        onMouseLeave={() => setHv(null)}
        onTouchMove={(e) => n && pick(e.touches[0].clientX)}
        onTouchEnd={() => setHv(null)}
        onKeyDown={onKey}
        onBlur={() => setHv(null)}
        style={{ position: "relative", flex: 1, minHeight: 260, width: "100%", cursor: n ? "crosshair" : "default", touchAction: "pan-y", outline: "none" }}
      >
        {!n ? (
          <Empty h={260} text="Close a trade to see your equity curve." />
        ) : (
          <svg width={W} height={H} style={{ position: "absolute", inset: 0, display: "block" }} role="img" aria-label="Equity curve">
            <defs>
              <linearGradient id="eqg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#3B82F6" stopOpacity=".24" /><stop offset="100%" stopColor="#3B82F6" stopOpacity="0" /></linearGradient>
            </defs>
            {ticks.map((v) => (
              <g key={v}>
                <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} style={{ stroke: v === 0 ? "var(--faint)" : "var(--line)" }} strokeDasharray={v === 0 ? "0" : "4 4"} />
                <text x={P.l - 10} y={y(v) + 4} textAnchor="end" style={T()}>{kfmt(v)}</text>
              </g>
            ))}
            {xTicks.map((i) => <text key={i} x={x(i)} y={H - 10} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"} style={T()}>{i + 1}</text>)}
            {area && <path d={area} fill="url(#eqg)" />}
            <path d={d} fill="none" stroke={col} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
            {n === 1 && <circle cx={x(0)} cy={y(vals[0])} r="4" fill={col} />}

            {hp && (
              <g pointerEvents="none">
                <line x1={x(hv)} x2={x(hv)} y1={P.t} y2={H - P.b} stroke={col} strokeWidth="1" strokeDasharray="4 4" opacity=".7" />
                <line x1={P.l} x2={W - P.r} y1={y(hp.eq)} y2={y(hp.eq)} stroke={col} strokeWidth="1" strokeDasharray="4 4" opacity=".35" />
                <circle cx={x(hv)} cy={y(hp.eq)} r="9" fill={col} opacity=".18" />
                <circle cx={x(hv)} cy={y(hp.eq)} r="4.5" fill="#fff" stroke={col} strokeWidth="2.2" />
                <rect x={2} y={y(hp.eq) - 10} width={P.l - 8} height={20} rx={10} fill={col} />
                <text x={2 + (P.l - 8) / 2} y={y(hp.eq) + 4} textAnchor="middle" style={{ fill: "#fff", fontSize: 11, fontWeight: 600 }}>{kfmt(hp.eq)}</text>
                <rect x={Math.min(Math.max(x(hv) - 20, 0), W - 40)} y={H - P.b + 6} width={40} height={20} rx={10} fill={col} />
                <text x={Math.min(Math.max(x(hv), 20), W - 20)} y={H - P.b + 20} textAnchor="middle" style={{ fill: "#fff", fontSize: 11, fontWeight: 600 }}>{hp.i + 1}</text>
              </g>
            )}
          </svg>
        )}

        {hp && (
          <div
            style={{
              position: "absolute", left: tipLeft, top: 8, width: TIPW, pointerEvents: "none", zIndex: 5,
              background: "var(--card)", border: "1px solid var(--line)", borderRadius: 14, padding: "10px 12px",
              boxShadow: "0 12px 32px rgba(15,23,42,.16)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "var(--muted)" }}>
              <span>Trade #{hp.i + 1}</span><span className="mono">{fmtDate(dayOf(hp.t))}</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "7px 0 9px" }}>
              <StockBadge name={hp.t.symbol} />
              <span style={{ fontSize: 13, fontWeight: 700, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{hp.t.symbol}</span>
              <span style={{ marginLeft: "auto", fontSize: 10.5, fontWeight: 700, padding: "1px 7px", borderRadius: 999, background: hp.pnl >= 0 ? "var(--greenBg)" : "var(--redBg)", color: hp.pnl >= 0 ? "var(--green)" : "var(--red)" }}>{hp.pnl >= 0 ? "WIN" : "LOSS"}</span>
            </div>
            {[["Trade P&L", sg(hp.pnl), pnlColor(hp.pnl)], ["Equity", sg(hp.eq), pnlColor(hp.eq)], ["Drawdown", hp.dd ? "-" + inr(hp.dd) : "At peak", hp.dd ? "var(--red)" : "var(--green)"]].map(([l, v, c]) => (
              <div key={l} style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", padding: "3px 0", fontSize: 12, color: "var(--muted)" }}>
                {l}<b className="mono" style={{ fontSize: 13, color: c }}>{v}</b>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

const R_BUCKETS = [
  { label: "≤0R", sub: "Loss", test: (r) => r <= 0, c: ["#FB7185", "#E11D48"] },
  { label: "0–1R", sub: "Small win", test: (r) => r > 0 && r <= 1, c: ["#C4B5FD", "#A78BFA"] },
  { label: "1–2R", sub: "", test: (r) => r > 1 && r <= 2, c: ["#A78BFA", "#8B5CF6"] },
  { label: "2–3R", sub: "", test: (r) => r > 2 && r <= 3, c: ["#8B5CF6", "#7C3AED"] },
  { label: "3–4R", sub: "", test: (r) => r > 3 && r <= 4, c: ["#7C3AED", "#6D28D9"] },
  { label: "4R+", sub: "Big win", test: (r) => r > 4, c: ["#6D28D9", "#5B21B6"] },
];

function RDistribution({ closed }) {
  const wrap = useRef(null);
  const [size, setSize] = useState({ w: 420, h: 250 });
  const [hv, setHv] = useState(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.max(240, Math.floor(e.contentRect.width)), h: Math.max(200, Math.floor(e.contentRect.height)) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const rows = useMemo(() => {
    const withR = closed.map((t) => ({ t, r: rrOf(t) })).filter((x) => x.r != null);
    const total = withR.length;
    const buckets = R_BUCKETS.map((b) => {
      const items = withR.filter((x) => b.test(x.r));
      return {
        ...b,
        n: items.length,
        share: total ? (items.length / total) * 100 : 0,
        net: items.reduce((a, x) => a + pnlOf(x.t), 0),
        avgR: items.length ? items.reduce((a, x) => a + x.r, 0) / items.length : 0,
      };
    });
    const sorted = withR.map((x) => x.r).sort((a, b) => a - b);
    const avg = total ? sorted.reduce((a, b) => a + b, 0) / total : 0;
    const median = total ? (total % 2 ? sorted[(total - 1) / 2] : (sorted[total / 2 - 1] + sorted[total / 2]) / 2) : 0;
    const big = total ? (sorted.filter((r) => r >= 2).length / total) * 100 : 0;
    return { total, buckets, avg, median, big };
  }, [closed]);

  const { w: W, h: H } = size;
  const P = { l: 34, r: 6, t: 40, b: 40 };
  const maxN = Math.max(1, ...rows.buckets.map((b) => b.n));
  const ticks = niceTicks(0, maxN, 4);
  const top = ticks[ticks.length - 1] || 1;
  const y = (v) => P.t + (1 - v / top) * (H - P.t - P.b);
  const slot = (W - P.l - P.r) / rows.buckets.length;
  const bw = Math.min(slot * 0.64, 62);
  const cx = (i) => P.l + slot * i + slot / 2;
  const hb = hv != null ? rows.buckets[hv] : null;

  return (
    <>
      <div style={{ display: "flex", gap: 10, justifyContent: "space-between", alignItems: "center", minHeight: 30, marginBottom: 12 }}>
        <div className="ttl">R:R distribution</div>
      </div>
      {rows.total > 0 && (
        <StatStrip active={!!hb} items={hb ? [
          [hb.sub ? `Range · ${hb.sub}` : "Range", hb.label],
          ["Trades", `${hb.n} (${hb.share.toFixed(1)}%)`],
          ["Avg R", hb.n ? hb.avgR.toFixed(2) + "R" : "–"],
          ["Net P&L", hb.n ? sg(hb.net) : "–", hb.n ? pnlColor(hb.net) : "var(--muted)"],
        ] : [
          ["Avg R", rows.avg.toFixed(2) + "R"],
          ["Median R", rows.median.toFixed(2) + "R"],
          ["2R or better", rows.big.toFixed(0) + "%"],
        ]} />
      )}

      <div ref={wrap} onMouseLeave={() => setHv(null)} style={{ position: "relative", flex: 1, minHeight: 250, width: "100%" }}>
        {rows.total === 0 ? (
          <Empty h={250} text="Add a stop-loss to your closed trades to see R multiples." />
        ) : (
          <svg width={W} height={H} style={{ position: "absolute", inset: 0, display: "block" }} role="img" aria-label="Distribution of trades by R multiple">
            <defs>
              {rows.buckets.map((b, i) => (
                <linearGradient key={i} id={`rr${i}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={b.c[0]} /><stop offset="100%" stopColor={b.c[1]} /></linearGradient>
              ))}
            </defs>
            {ticks.map((v) => (
              <g key={v}>
                <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} style={{ stroke: v === 0 ? "var(--faint)" : "var(--line)" }} strokeDasharray={v === 0 ? "0" : "4 4"} />
                <text x={P.l - 8} y={y(v) + 4} textAnchor="end" style={T({ fontSize: 10.5 })}>{v}</text>
              </g>
            ))}
            {rows.buckets.map((b, i) => {
              const bh = b.n ? Math.max(y(0) - y(b.n), 4) : 0;
              const on = hv === i;
              return (
                <g key={b.label} onMouseEnter={() => setHv(i)} onMouseMove={() => setHv(i)} style={{ cursor: "default" }}>
                  <rect x={cx(i) - slot / 2 + 3} y={P.t - 28} width={slot - 6} height={H - P.t - P.b + 28} rx="10" fill="transparent" />
                  {b.n > 0 && <rect x={cx(i) - bw / 2} y={y(0) - bh} width={bw} height={bh} rx="8" ry="8" fill={`url(#rr${i})`} style={{ filter: on ? "brightness(1.07)" : "none" }} />}
                  <text x={cx(i)} y={y(0) - bh - (b.n ? 20 : 8)} textAnchor="middle" style={{ fill: b.n ? "var(--ink)" : "var(--faint)", fontSize: 14, fontWeight: 700 }}>{b.n}</text>
                  {b.n > 0 && <text x={cx(i)} y={y(0) - bh - 6} textAnchor="middle" style={T({ fontSize: 11 })}>{b.share.toFixed(b.share >= 10 ? 0 : 1)}%</text>}
                  <text x={cx(i)} y={H - 20} textAnchor="middle" style={{ fill: on ? "var(--ink)" : "var(--muted)", fontSize: 12, fontWeight: 600 }}>{b.label}</text>
                  <text x={cx(i)} y={H - 6} textAnchor="middle" style={T({ fontSize: 10.5 })}>{b.sub}</text>
                </g>
              );
            })}
          </svg>
        )}

      </div>
    </>
  );
}

function OutcomeTile({ label, count, share, avg, color, bg, border }) {
  return (
    <div style={{ minWidth: 0, padding: "12px 14px 13px", borderRadius: 16, background: bg, border: `1px solid ${border}` }}>
      <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12, fontWeight: 600, color: "var(--muted)" }}>
        <i style={{ width: 8, height: 8, borderRadius: 8, background: color }} />{label}
      </div>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 6, marginTop: 6 }}>
        <span style={{ fontSize: 25, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.1 }}>{count}</span>
        <span className="mono" style={{ fontSize: 12.5, fontWeight: 600, color }}>{share.toFixed(1)}%</span>
      </div>
      <div style={{ height: 5, borderRadius: 5, background: "rgba(100,116,139,.18)", margin: "10px 0 8px", overflow: "hidden" }}>
        <div style={{ height: 5, borderRadius: 5, background: color, width: `${share}%` }} />
      </div>
      <div style={{ fontSize: 11.5, color: "var(--muted)" }}>Avg {label === "Wins" ? "win" : "loss"}</div>
      <div className="mono" style={{ fontSize: 13, fontWeight: 600, color, marginTop: 1 }}>{sg(avg)}</div>
    </div>
  );
}

function Donut({ closed }) {
  const wl = closed.filter((t) => pnlOf(t) > 0);
  const ls = closed.filter((t) => pnlOf(t) < 0);
  const wins = wl.length, losses = ls.length, total = closed.length;
  const avg = (a) => (a.length ? a.reduce((x, t) => x + pnlOf(t), 0) / a.length : 0);
  if (!total) return <Empty h={220} text="Close a trade to see the split." />;

  const avgW = avg(wl), avgL = avg(ls);
  const rate = (wins / total) * 100;
  const payoff = avgW && avgL ? avgW / Math.abs(avgL) : 0;       // average win ÷ average loss
  const breakeven = payoff ? 100 / (1 + payoff) : 0;              // win rate needed to break even at that payoff
  const edge = rate - breakeven;

  const R = 78, SW = 16, C = 2 * Math.PI * R;
  const both = wins > 0 && losses > 0;
  const g = both ? 22 : 0; // gap between the arcs (round caps use about SW of it)
  const wLen = (wins / total) * C, lLen = (losses / total) * C;

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", gap: 18, padding: "4px 0" }}>
      <svg viewBox="0 0 200 200" width="100%" role="img" aria-label={`${wins} wins and ${losses} losses`} style={{ maxWidth: 210, alignSelf: "center", display: "block" }}>
        <defs>
          <linearGradient id="og-win" gradientUnits="userSpaceOnUse" x1="100" y1="0" x2="200" y2="200"><stop offset="0%" stopColor="#34D399" /><stop offset="100%" stopColor="#059669" /></linearGradient>
          <linearGradient id="og-loss" gradientUnits="userSpaceOnUse" x1="100" y1="0" x2="0" y2="200"><stop offset="0%" stopColor="#FB7185" /><stop offset="100%" stopColor="#E11D48" /></linearGradient>
        </defs>
        <circle cx="100" cy="100" r={R - SW / 2 - 5} style={{ fill: "var(--soft)" }} />
        <circle cx="100" cy="100" r={R} fill="none" style={{ stroke: "var(--track)" }} strokeWidth={SW} />
        {wins > 0 && (
          <circle cx="100" cy="100" r={R} fill="none" stroke="url(#og-win)" strokeWidth={SW} strokeLinecap={both ? "round" : "butt"}
            strokeDasharray={`${Math.max(wLen - g, 0.1)} ${C}`} strokeDashoffset={-g / 2} transform="rotate(-90 100 100)" />
        )}
        {losses > 0 && (
          <circle cx="100" cy="100" r={R} fill="none" stroke="url(#og-loss)" strokeWidth={SW} strokeLinecap={both ? "round" : "butt"}
            strokeDasharray={`${Math.max(lLen - g, 0.1)} ${C}`} strokeDashoffset={-(wLen + g / 2)} transform="rotate(-90 100 100)" />
        )}
        <text x="100" y="98" textAnchor="middle" style={{ fill: "var(--ink)", fontSize: 30, fontWeight: 700, letterSpacing: "-0.02em" }}>{rate.toFixed(1)}%</text>
        <text x="100" y="118" textAnchor="middle" style={T({ fontSize: 12 })}>Win rate</text>
        <text x="100" y="136" textAnchor="middle" style={T({ fontSize: 11 })}>{total} trades</text>
      </svg>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
        <OutcomeTile label="Wins" count={wins} share={(wins / total) * 100} avg={avgW} color="#10B981" bg="var(--greenBg)" border="rgba(16,185,129,.28)" />
        <OutcomeTile label="Losses" count={losses} share={(losses / total) * 100} avg={avgL} color="#F43F5E" bg="var(--redBg)" border="rgba(244,63,94,.28)" />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", border: "1px solid var(--line)", borderRadius: 14, background: "var(--soft)" }}>
        {[
          ["Payoff ratio", payoff ? payoff.toFixed(2) : "–", "var(--ink)"],
          ["Breakeven rate", breakeven ? breakeven.toFixed(1) + "%" : "–", "var(--ink)"],
          ["Edge", payoff ? (edge >= 0 ? "+" : "-") + Math.abs(edge).toFixed(1) + " pts" : "–", payoff ? (edge >= 0 ? "var(--green)" : "var(--red)") : "var(--muted)"],
        ].map(([label, value, color], i) => (
          <div key={label} style={{ padding: "10px 12px", borderLeft: i ? "1px solid var(--line)" : "none", minWidth: 0 }}>
            <div style={{ fontSize: 11, color: "var(--muted)", whiteSpace: "nowrap" }}>{label}</div>
            <div className="mono" style={{ fontSize: 14, fontWeight: 700, color, marginTop: 3, whiteSpace: "nowrap" }}>{value}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* measures an element so SVG charts can draw at real pixel size */
function useBox(init) {
  const [size, setSize] = useState(init);
  // a callback ref, so an element that appears later (for example once data has loaded) is still measured
  const [ref] = useState(() => {
    let ro = null;
    const cb = (el) => {
      cb.current = el;
      if (ro) { ro.disconnect(); ro = null; }
      if (el && typeof ResizeObserver !== "undefined") {
        ro = new ResizeObserver(([e]) => setSize((o) => {
          const w = Math.max(240, Math.floor(e.contentRect.width)), h = Math.max(200, Math.floor(e.contentRect.height));
          return o.w === w && o.h === h ? o : { w, h };
        }));
        ro.observe(el);
      }
    };
    cb.current = null;
    return cb;
  });
  return [ref, size];
}

const short = (v) => (v > 0 ? "+" : "") + compact(v);
const longDay = (d) => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/* one aligned row of labelled figures, used under chart titles */
function StatStrip({ items, active }) {
  // each cell gets a share of the width that follows its content, so long values never run into the next cell
  const weight = ([label, value]) => Math.max(String(value).length, String(label).length * 0.8, 4);
  return (
    <div className={items.length > 3 ? "tj-strip" : undefined} style={{ display: "grid", gridTemplateColumns: items.map((it) => `minmax(0, ${weight(it)}fr)`).join(" "), border: `1px solid ${active ? "rgba(99,102,241,.55)" : "var(--line)"}`, borderRadius: 14, background: active ? "rgba(99,102,241,.06)" : "var(--soft)", marginBottom: 12, transition: "border-color .12s, background .12s" }}>
      {items.map(([label, value, color], i) => (
        <div key={label} style={{ padding: "9px 12px", borderLeft: i ? "1px solid var(--line)" : "none", minWidth: 0 }}>
          <div style={{ fontSize: 11, color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{label}</div>
          <div className="mono" title={String(value)} style={{ fontSize: 13, fontWeight: 700, marginTop: 3, color: color || "var(--ink)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{value}</div>
        </div>
      ))}
    </div>
  );
}

function DailyPnl({ closed }) {
  const [ref, { w: W, h: H }] = useBox({ w: 520, h: 260 });
  const [range, setRange] = useState(10);
  const [hv, setHv] = useState(null);

  const all = useMemo(() => {
    const m = {};
    closed.forEach((t) => {
      const day = dayOf(t);
      const d = (m[day] = m[day] || { date: day, pnl: 0, n: 0, w: 0, l: 0 });
      const p = pnlOf(t);
      d.pnl += p; d.n++;
      if (p > 0) d.w++; else if (p < 0) d.l++;
    });
    return Object.values(m).sort((a, b) => a.date.localeCompare(b.date));
  }, [closed]);

  const days = all.slice(-range);
  const n = days.length;
  const best = n ? days.reduce((a, b) => (b.pnl > a.pnl ? b : a)) : null;
  const worst = n ? days.reduce((a, b) => (b.pnl < a.pnl ? b : a)) : null;
  const green = days.filter((d) => d.pnl > 0).length;
  const net = days.reduce((a, d) => a + d.pnl, 0);

  const P = { l: 46, r: 8, t: 26, b: 44 };
  const vals = days.map((d) => d.pnl);
  const ticks = n ? niceTicks(Math.min(0, ...vals), Math.max(0, ...vals), 4) : [0, 1];
  const lo = ticks[0], hi = ticks[ticks.length - 1];
  const y = (v) => P.t + (1 - (v - lo) / (hi - lo || 1)) * (H - P.t - P.b);
  const slot = n ? (W - P.l - P.r) / n : 1;
  const bw = Math.min(slot * 0.62, 46);
  const cx = (i) => P.l + slot * i + slot / 2;
  const showVals = slot >= 42;
  const step = Math.max(1, Math.ceil(46 / slot));
  const hd = hv != null ? days[hv] : null;

  return (
    <>
      <div style={{ display: "flex", gap: 10, justifyContent: "space-between", alignItems: "center", minHeight: 30, marginBottom: 12 }}>
        <div className="ttl">Daily P&amp;L</div>
        <Seg small label="Number of days" value={range} onChange={(v) => { setRange(v); setHv(null); }} options={[{ v: 10, l: "10D" }, { v: 20, l: "20D" }, { v: 30, l: "30D" }]} />
      </div>
      {n > 0 && (
        <StatStrip active={!!hd} items={hd ? [
          ["Day", `${DAYS[dow(hd.date)]}, ${fmtDate(hd.date)}`],
          ["Net P&L", sg(hd.pnl), pnlColor(hd.pnl)],
          ["Trades", `${hd.n} (${hd.w}W ${hd.l}L)`],
          ["Win rate", Math.round((hd.w / hd.n) * 100) + "%"],
        ] : [
          ["Net", sg(net), pnlColor(net)],
          ["Green days", `${green}/${n}`],
          ["Best", sg(best.pnl), "var(--green)"],
          ["Worst", sg(worst.pnl), worst.pnl < 0 ? "var(--red)" : "var(--ink)"],
        ]} />
      )}

      <div ref={ref} onMouseLeave={() => setHv(null)} style={{ position: "relative", flex: 1, minHeight: 250, width: "100%" }}>
        {!n ? <Empty h={250} text="Close a trade to see daily results." /> : (
          <svg width={W} height={H} style={{ position: "absolute", inset: 0, display: "block" }} role="img" aria-label="Daily profit and loss">
            <defs>
              <linearGradient id="dpg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#34D399" /><stop offset="100%" stopColor="#059669" /></linearGradient>
              <linearGradient id="dpr" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#E11D48" /><stop offset="100%" stopColor="#FB7185" /></linearGradient>
            </defs>
            {ticks.map((v) => (
              <g key={v}>
                <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} style={{ stroke: v === 0 ? "var(--faint)" : "var(--line)" }} strokeDasharray={v === 0 ? "0" : "4 4"} />
                <text x={P.l - 8} y={y(v) + 4} textAnchor="end" style={T({ fontSize: 10.5 })}>{kfmt(v)}</text>
              </g>
            ))}
            {days.map((d, i) => {
              const up = d.pnl >= 0;
              const y0 = y(0), y1 = y(d.pnl);
              const h = Math.max(Math.abs(y0 - y1), 3);
              const on = hv === i;
              const labelNow = i % step === 0 || i === n - 1;
              return (
                <g key={d.date} onMouseEnter={() => setHv(i)} onMouseMove={() => setHv(i)}>
                  <rect x={cx(i) - slot / 2 + 2} y={P.t - 18} width={slot - 4} height={H - P.t - P.b + 18} rx="10" fill="transparent" />
                  <rect x={cx(i) - bw / 2} y={up ? y0 - h : y0} width={bw} height={h} rx="7" fill={up ? "url(#dpg)" : "url(#dpr)"} style={{ filter: on ? "brightness(1.07)" : "none" }} />
                  {showVals && <text x={cx(i)} y={up ? y0 - h - 7 : y0 + h + 15} textAnchor="middle" style={{ fill: up ? "var(--green)" : "var(--red)", fontSize: 11, fontWeight: 700 }}>{short(d.pnl)}</text>}
                  {labelNow && <text x={cx(i)} y={H - 24} textAnchor="middle" style={{ fill: on ? "var(--ink)" : "var(--muted)", fontSize: 11, fontWeight: 600 }}>{d.date.slice(8, 10)}/{d.date.slice(5, 7)}</text>}
                  {labelNow && <text x={cx(i)} y={H - 9} textAnchor="middle" style={T({ fontSize: 10.5 })}>{DAYS[dow(d.date)]}</text>}
                </g>
              );
            })}
          </svg>
        )}
      </div>
    </>
  );
}

const FULL = { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday", Sun: "Sunday" };

function WinRateByDay({ closed }) {
  const [ref, { w: W, h: H }] = useBox({ w: 520, h: 260 });
  const [hv, setHv] = useState(null);

  const rows = useMemo(() => {
    const all = DAYS.map((label, i) => {
      const ts = closed.filter((t) => dow(t.date) === i);
      const w = ts.filter((t) => pnlOf(t) > 0).length;
      const l = ts.filter((t) => pnlOf(t) < 0).length;
      return { label, i, n: ts.length, w, l, rate: ts.length ? (w / ts.length) * 100 : 0, net: ts.reduce((a, t) => a + pnlOf(t), 0) };
    });
    // Monday to Friday always; Saturday or Sunday only when there is a trade on them
    return [all[1], all[2], all[3], all[4], all[5], all[6], all[0]].filter((r) => (r.i >= 1 && r.i <= 5) || r.n > 0);
  }, [closed]);

  const traded = rows.filter((r) => r.n > 0);
  const best = traded.length ? traded.reduce((a, b) => (b.rate > a.rate || (b.rate === a.rate && b.n > a.n) ? b : a)) : null;
  const worst = traded.length ? traded.reduce((a, b) => (b.rate < a.rate || (b.rate === a.rate && b.n > a.n) ? b : a)) : null;

  const P = { l: 40, r: 8, t: 12, b: 50 };
  const y = (v) => P.t + (1 - v / 100) * (H - P.t - P.b);
  const slot = (W - P.l - P.r) / rows.length;
  const bw = Math.min(slot * 0.62, 58);
  const cx = (i) => P.l + slot * i + slot / 2;
  const hr = hv != null ? rows[hv] : null;

  return (
    <>
      <div style={{ display: "flex", gap: 10, justifyContent: "space-between", alignItems: "center", minHeight: 30, marginBottom: 12 }}>
        <div className="ttl">Win rate by day</div>
      </div>
      {best && (
        <StatStrip active={!!(hr && hr.n)} items={hr && hr.n ? [
          ["Day", FULL[hr.label]],
          ["Win rate", Math.round(hr.rate * 10) / 10 + "%"],
          ["Trades", `${hr.n} (${hr.w}W ${hr.l}L)`],
          ["Net P&L", sg(hr.net), pnlColor(hr.net)],
        ] : [
          ["Best day", `${best.label} ${Math.round(best.rate)}%`],
          ["Weakest", `${worst.label} ${Math.round(worst.rate)}%`],
        ]} />
      )}

      <div ref={ref} onMouseLeave={() => setHv(null)} style={{ position: "relative", flex: 1, minHeight: 250, width: "100%" }}>
        {!traded.length ? <Empty h={250} text="Close a trade to see win rate by day." /> : (
          <svg width={W} height={H} style={{ position: "absolute", inset: 0, display: "block" }} role="img" aria-label="Win rate by weekday">
            <defs>
              <linearGradient id="wrh" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#818CF8" /><stop offset="100%" stopColor="#4F46E5" /></linearGradient>
              <linearGradient id="wrl" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#C7D2FE" /><stop offset="100%" stopColor="#A5B4FC" /></linearGradient>
            </defs>
            {[0, 25, 50, 75, 100].map((v) => (
              <g key={v}>
                <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} style={{ stroke: v === 0 ? "var(--faint)" : v === 50 ? "#6366F1" : "var(--line)" }} strokeOpacity={v === 50 ? 0.55 : 1} strokeDasharray={v === 0 ? "0" : v === 50 ? "6 4" : "4 4"} />
                <text x={P.l - 8} y={y(v) + 4} textAnchor="end" style={v === 50 ? { fill: "#6366F1", fontSize: 10.5, fontWeight: 700 } : T({ fontSize: 10.5 })}>{v}%</text>
              </g>
            ))}
            {rows.map((r, i) => {
              const bh = r.n ? Math.max(y(0) - y(r.rate), 4) : 0;
              const on = hv === i;
              const strong = r.rate >= 50;
              const isBest = best && r.i === best.i;
              const inside = bh >= 34;
              return (
                <g key={r.label} onMouseEnter={() => setHv(i)} onMouseMove={() => setHv(i)}>
                  <rect x={cx(i) - slot / 2 + 3} y={P.t - 6} width={slot - 6} height={H - P.t - P.b + P.b + 4} rx="12" fill="transparent" />
                  {r.n > 0 && <rect x={cx(i) - bw / 2} y={y(0) - bh} width={bw} height={bh} rx="9" fill={strong ? "url(#wrh)" : "url(#wrl)"} stroke={isBest ? "#312E81" : "none"} strokeWidth={isBest ? 1.5 : 0} style={{ filter: on ? "brightness(1.06)" : "none" }} />}
                  {r.n > 0 && (
                    <text x={cx(i)} y={inside ? y(0) - bh + 22 : y(0) - bh - 7} textAnchor="middle" style={{ fill: inside ? (strong ? "#FFFFFF" : "#312E81") : "var(--ink)", fontSize: 14, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{Math.round(r.rate)}%</text>
                  )}
                  {r.n === 0 && <text x={cx(i)} y={y(0) - 8} textAnchor="middle" style={T({ fontSize: 12 })}>–</text>}
                  <text x={cx(i)} y={H - 26} textAnchor="middle" style={{ fill: on ? "var(--ink)" : "var(--muted)", fontSize: 12.5, fontWeight: 700 }}>{r.label}</text>
                  <text x={cx(i)} y={H - 9} textAnchor="middle" style={T({ fontSize: 11 })}>{r.n ? `${r.n} ${r.n === 1 ? "trade" : "trades"}` : ""}</text>
                </g>
              );
            })}
          </svg>
        )}
      </div>
    </>
  );
}

/* ----------------------- performance by market hour ------------------ */
const HOURS = [
  { label: "9:15–10", phase: "Opening", s: 555, e: 600 },
  { label: "10–11", phase: "Morning", s: 600, e: 660 },
  { label: "11–12", phase: "Late morning", s: 660, e: 720 },
  { label: "12–1", phase: "Midday", s: 720, e: 780 },
  { label: "1–2", phase: "Early afternoon", s: 780, e: 840 },
  { label: "2–3", phase: "Afternoon", s: 840, e: 900 },
  { label: "3–3:30", phase: "Closing", s: 900, e: 931 },
];
const minsOf = (t) => {
  if (!t) return null;
  const [h, m] = t.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
};
const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri"];
const BODY_H = 342; // both panels share this height so they line up

const LEGEND = { display: "inline-flex", alignItems: "center", gap: 16, height: 30, padding: "0 14px", borderRadius: 999, background: "var(--soft)", border: "1px solid var(--line)", fontSize: 11.5, color: "var(--muted)", whiteSpace: "nowrap" };
const LEG_ITEM = { display: "inline-flex", alignItems: "center", gap: 6 };

const TILE_ICONS = {
  star: <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />,
  down: I.down,
  pulse: <path d="M3 12h4l2-6 4 12 2-6h6" />,
  target: I.target,
};

/* seven small bars, one per session window; the tile's own window is highlighted */
function MiniBars({ vals, hi, color }) {
  const w = 7, bw = 9, gap = 4, H = 40;
  const lo = Math.min(0, ...vals), mx = Math.max(0, ...vals);
  const span = mx - lo || 1;
  const y = (v) => ((mx - v) / span) * (H - 4) + 2;
  const y0 = y(0);
  return (
    <svg width={w * bw + (w - 1) * gap} height={H} role="img" aria-label="Comparison across the seven session windows" style={{ display: "block", flex: "none" }}>
      {lo < 0 && <line x1="0" x2={w * bw + (w - 1) * gap} y1={y0} y2={y0} style={{ stroke: "var(--line)" }} />}
      {vals.map((v, i) => {
        const top = Math.min(y(v), y0), h = Math.max(Math.abs(y(v) - y0), 2);
        return <rect key={i} x={i * (bw + gap)} y={top} width={bw} height={h} rx="2.5" fill={color} opacity={i === hi ? 1 : 0.28}><title>{HOURS[i].label}</title></rect>;
      })}
    </svg>
  );
}

function HourTile({ label, color, tint, icon, hour, phase, value, valueColor, sub, vals, hi }) {
  return (
    <div style={{ padding: "14px 16px 12px", borderRadius: 16, border: "1px solid var(--line)", background: `linear-gradient(135deg, ${tint}, var(--soft) 62%)`, minWidth: 0, display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span aria-hidden="true" style={{ width: 26, height: 26, borderRadius: 8, display: "grid", placeItems: "center", background: tint, color }}>
          <Ico d={TILE_ICONS[icon]} size={15} />
        </span>
        <span style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)" }}>{label}</span>
      </div>
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 12, marginTop: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 26, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.05 }}>{hour}</div>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>{phase}</div>
        </div>
        <MiniBars vals={vals} hi={hi} color={color} />
      </div>
      <div style={{ borderTop: "1px solid var(--line)", margin: "12px 0 9px" }} />
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <b className="mono" style={{ fontSize: 15, color: valueColor || "var(--ink)" }}>{value}</b>
        <span style={{ fontSize: 12, color: "var(--muted)" }}>{sub}</span>
      </div>
    </div>
  );
}

function HourPerformance({ closed }) {
  const [metric, setMetric] = useState("net");
  const [hvA, setHvA] = useState(null);
  const [hvH, setHvH] = useState(null);
  const [ref, { w: W, h: H }] = useBox({ w: 520, h: BODY_H });
  const gridRef = useRef(null);

  const data = useMemo(() => {
    const blank = () => ({ n: 0, w: 0, l: 0, net: 0 });
    const cells = HOURS.map(blank);
    const grid = WEEK.map(() => HOURS.map(blank));
    let untimed = 0;
    closed.forEach((t) => {
      const m = minsOf(t.time);
      if (m == null) { untimed++; return; }
      const bi = HOURS.findIndex((b) => m >= b.s && m < b.e);
      if (bi < 0) { untimed++; return; }
      const p = pnlOf(t);
      const add = (c) => { c.n++; c.net += p; if (p > 0) c.w++; else if (p < 0) c.l++; };
      add(cells[bi]);
      const d = dow(t.date);
      if (d >= 1 && d <= 5) add(grid[d - 1][bi]);
    });
    const fin = (c) => ({ ...c, rate: c.n ? (c.w / c.n) * 100 : 0, avg: c.n ? c.net / c.n : 0 });
    const sum = (arr) => fin(arr.reduce((a, c) => ({ n: a.n + c.n, w: a.w + c.w, l: a.l + c.l, net: a.net + c.net }), blank()));
    const g = grid.map((r) => r.map(fin));
    return {
      cells: cells.map(fin),
      grid: g,
      dayTot: g.map((r) => sum(r)),
      hourTot: HOURS.map((_, c) => sum(g.map((r) => r[c]))),
      grand: sum(g.flat()),
      untimed,
    };
  }, [closed]);

  const cells = data.cells;
  const traded = cells.map((c, i) => ({ ...c, i })).filter((c) => c.n > 0);
  const pick = (arr, f) => arr.reduce((a, b) => (f(b) > f(a) ? b : a));
  const best = traded.length ? pick(traded, (c) => c.net) : null;
  const worst = traded.length ? pick(traded, (c) => -c.net) : null;
  const busy = traded.length ? pick(traded, (c) => c.n) : null;
  const solid = traded.filter((c) => c.n >= 3);
  const pool = solid.length ? solid : traded;
  const sharp = pool.length ? pick(pool, (c) => c.rate) : null;

  // ---- bar chart geometry
  const P = { l: 48, r: 8, t: 34, b: 114 };
  const vals = cells.map((c) => c.net);
  const ticks = niceTicks(Math.min(0, ...vals), Math.max(0, ...vals), 5);
  const lo = ticks[0], hi = ticks[ticks.length - 1];
  const y = (v) => P.t + (1 - (v - lo) / (hi - lo || 1)) * (H - P.t - P.b);
  const slot = (W - P.l - P.r) / HOURS.length;
  const bw = Math.min(slot * 0.56, 58);
  const cx = (i) => P.l + slot * i + slot / 2;
  const ha = hvA != null ? cells[hvA] : null;
  const R = 17, CIRC = 2 * Math.PI * R;

  // ---- heatmap colours
  const maxAbs = Math.max(1, ...data.grid.flat().map((c) => Math.abs(c.net)));
  const tint = (c) => {
    if (!c.n) return "var(--soft)";
    if (metric === "net") {
      const a = 0.14 + 0.6 * (Math.abs(c.net) / maxAbs);
      return c.net >= 0 ? `rgba(16,185,129,${a})` : `rgba(244,63,94,${a})`;
    }
    return `rgba(99,102,241,${0.1 + 0.6 * (c.rate / 100)})`;
  };
  const val = (c) => (metric === "net" ? short(c.net) : Math.round(c.rate) + "%");
  const tone = (c) => (metric === "net" ? (c.net >= 0 ? "var(--green)" : "var(--red)") : "var(--ink)");
  const onCell = (e, r, c) => setHvH({ r, c });
  const hc = hvH ? data.grid[hvH.r][hvH.c] : null;

  // figures shown in the strips above each panel: the whole session by default, the hovered item otherwise
  const tot = cells.reduce((a, c) => ({ n: a.n + c.n, w: a.w + c.w, l: a.l + c.l, net: a.net + c.net }), { n: 0, w: 0, l: 0, net: 0 });
  const leftItems = ha && ha.n ? [
    ["Window", `${HOURS[hvA].phase} · ${HOURS[hvA].label}`],
    ["Net P&L", sg(ha.net), pnlColor(ha.net)],
    ["Trades", `${ha.n} (${ha.w}W ${ha.l}L)`],
    ["Win rate", Math.round(ha.rate * 10) / 10 + "%"],
  ] : [
    ["All windows", "Whole session"],
    ["Net P&L", sg(tot.net), pnlColor(tot.net)],
    ["Trades", `${tot.n} (${tot.w}W ${tot.l}L)`],
    ["Win rate", tot.n ? Math.round((tot.w / tot.n) * 1000) / 10 + "%" : "–"],
  ];
  const slots = data.grid.flatMap((row, r) => row.map((c, ci) => ({ ...c, r, ci }))).filter((c) => c.n > 0);
  const slotName = (c) => `${WEEK[c.r]} ${HOURS[c.ci].label}`;
  const sPick = (arr, f) => arr.reduce((a, b) => (f(b) > f(a) ? b : a));
  const sBest = slots.length ? sPick(slots, (c) => c.net) : null;
  const sWorst = slots.length ? sPick(slots, (c) => -c.net) : null;
  const sBusy = slots.length ? sPick(slots, (c) => c.n) : null;
  const sPool = slots.filter((c) => c.n >= 3);
  const sSharp = slots.length ? sPick(sPool.length ? sPool : slots, (c) => c.rate) : null;
  const rightItems = hc && hc.n ? [
    ["Slot", `${WEEK[hvH.r]} · ${HOURS[hvH.c].label}`],
    ["Net P&L", sg(hc.net), pnlColor(hc.net)],
    ["Trades", `${hc.n} (${hc.w}W ${hc.l}L)`],
    ["Win rate", Math.round(hc.rate) + "%"],
  ] : sBest ? [
    ["Best slot", slotName(sBest), "var(--green)"],
    ["Weakest slot", slotName(sWorst), sWorst.net < 0 ? "var(--red)" : "var(--ink)"],
    ["Busiest slot", slotName(sBusy)],
    ["Sharpest slot", slotName(sSharp)],
  ] : [["Slots", "No trades"]];
  const CELL = 48;

  const TotalCell = ({ c, strong }) => (
    <div style={{ height: CELL, borderRadius: 10, border: `1px solid ${strong ? "var(--faint)" : "var(--line)"}`, background: "var(--card)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minWidth: 0 }}>
      {c.n ? (
        <>
          <span className="mono" style={{ fontSize: 12.5, fontWeight: 700, lineHeight: 1.2, color: tone(c) }}>{val(c)}</span>
          <span style={{ fontSize: 10, color: "var(--muted)", lineHeight: 1.2 }}>{c.n}</span>
        </>
      ) : <span style={{ fontSize: 12, color: "var(--faint)" }}>–</span>}
    </div>
  );

  return (
    <>
      <div style={{ display: "flex", gap: 10, justifyContent: "space-between", alignItems: "center", minHeight: 30, marginBottom: 12 }}>
        <div className="ttl">Performance by market hour</div>
      </div>

      {!traded.length ? (
        <Empty h={220} text="Add an entry time to your closed trades to see performance by hour." />
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: 12, marginBottom: 18 }}>
            <HourTile label="Best hour" icon="star" color="#10B981" tint="rgba(16,185,129,.12)" hour={HOURS[best.i].label} phase={HOURS[best.i].phase}
              value={sg(best.net)} valueColor="var(--green)" sub={`${best.n} trades · ${Math.round(best.rate)}% win`} vals={cells.map((c) => c.net)} hi={best.i} />
            <HourTile label="Weakest hour" icon="down" color="#F43F5E" tint="rgba(244,63,94,.12)" hour={HOURS[worst.i].label} phase={HOURS[worst.i].phase}
              value={sg(worst.net)} valueColor={worst.net < 0 ? "var(--red)" : "var(--ink)"} sub={`${worst.n} trades · ${Math.round(worst.rate)}% win`} vals={cells.map((c) => c.net)} hi={worst.i} />
            <HourTile label="Busiest hour" icon="pulse" color="#6366F1" tint="rgba(99,102,241,.12)" hour={HOURS[busy.i].label} phase={HOURS[busy.i].phase}
              value={`${busy.n} trades`} sub={`${Math.round(busy.rate)}% win`} vals={cells.map((c) => c.n)} hi={busy.i} />
            <HourTile label="Sharpest win rate" icon="target" color="#14B8A6" tint="rgba(20,184,166,.12)" hour={HOURS[sharp.i].label} phase={HOURS[sharp.i].phase}
              value={`${Math.round(sharp.rate)}% win`} sub={`${sharp.n} trades`} vals={cells.map((c) => c.rate)} hi={sharp.i} />
          </div>

          <div className="g-hr">
            {/* left: net P&L per hour with win-rate rings */}
            <div style={{ minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", minHeight: 28, marginBottom: 6 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>Net P&amp;L by hour</div>
              </div>
              <StatStrip active={!!(ha && ha.n)} items={leftItems} />
              <div ref={ref} onMouseLeave={() => setHvA(null)} style={{ position: "relative", height: BODY_H, width: "100%" }}>
                <svg width={W} height={H} style={{ position: "absolute", inset: 0, display: "block" }} role="img" aria-label="Net profit and loss and win rate by market hour">
                  <defs>
                    <linearGradient id="hpg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#34D399" /><stop offset="100%" stopColor="#059669" /></linearGradient>
                    <linearGradient id="hpr" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#E11D48" /><stop offset="100%" stopColor="#FB7185" /></linearGradient>
                  </defs>
                  {ticks.map((v) => (
                    <g key={v}>
                      <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} style={{ stroke: v === 0 ? "var(--faint)" : "var(--line)" }} strokeDasharray={v === 0 ? "0" : "4 4"} />
                      <text x={P.l - 8} y={y(v) + 4} textAnchor="end" style={T({ fontSize: 10.5 })}>{kfmt(v)}</text>
                    </g>
                  ))}
                  {cells.map((c, i) => {
                    const up = c.net >= 0;
                    const y0 = y(0), y1 = y(c.net);
                    const bh = c.n ? Math.max(Math.abs(y0 - y1), 4) : 0;
                    const on = hvA === i;
                    const ly = up ? y0 - bh - 7 : y0 + bh + 15;
                    const isBest = best && best.i === i && best.i !== worst.i;
                    const isWorst = worst && worst.i === i && best.i !== worst.i && worst.net < 0;
                    const arc = (c.rate / 100) * CIRC;
                    const isSharp = sharp && sharp.i === i; // the window with the best win rate gets the strongest ring
                    const col = isSharp ? "#4F46E5" : "#818CF8"; // win rate stays neutral; profit and loss colours belong to the bar
                    return (
                      <g key={i} onMouseEnter={() => setHvA(i)} onMouseMove={() => setHvA(i)}>
                        <rect x={cx(i) - slot / 2 + 2} y={P.t - 24} width={slot - 4} height={H - (P.t - 24) - 2} rx="12" fill="transparent" />
                        {c.n > 0 && <rect x={cx(i) - bw / 2} y={up ? y0 - bh : y0} width={bw} height={bh} rx="8" fill={up ? "url(#hpg)" : "url(#hpr)"} style={{ filter: on ? "brightness(1.07)" : "none" }} />}
                        {c.n > 0 && <text x={cx(i)} y={ly} textAnchor="middle" style={{ fill: up ? "var(--green)" : "var(--red)", fontSize: 11.5, fontWeight: 700 }}>{short(c.net)}</text>}
                        {isBest && (
                          <g>
                            <rect x={cx(i) - 18} y={ly - 27} width="36" height="16" rx="8" style={{ fill: "var(--greenBg)" }} />
                            <text x={cx(i)} y={ly - 15.5} textAnchor="middle" style={{ fill: "var(--green)", fontSize: 10, fontWeight: 700 }}>Best</text>
                          </g>
                        )}
                        {isWorst && (
                          <g>
                            <rect x={cx(i) - 25} y={ly + 6} width="50" height="16" rx="8" style={{ fill: "var(--redBg)" }} />
                            <text x={cx(i)} y={ly + 17.5} textAnchor="middle" style={{ fill: "var(--red)", fontSize: 10, fontWeight: 700 }}>Weakest</text>
                          </g>
                        )}
                        <text x={cx(i)} y={H - 60} textAnchor="middle" style={{ fill: "var(--ink)", fontSize: 13, fontWeight: on || isSharp ? 700 : 600 }}>{HOURS[i].label}</text>
                        <g transform={`translate(${cx(i)}, ${H - 28})`}>
                          {isSharp && <circle r={R + 6} style={{ fill: "rgba(99,102,241,.13)" }} />}
                          <circle r={R} fill="none" style={{ stroke: "var(--track)" }} strokeWidth="5" />
                          {c.n > 0 && <circle r={R} fill="none" stroke={col} strokeWidth="5" strokeLinecap="round" strokeDasharray={`${Math.max(arc, 0.1)} ${CIRC}`} transform="rotate(-90)" />}
                          <text y="4" textAnchor="middle" style={{ fill: c.n ? "var(--ink)" : "var(--faint)", fontSize: 11, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{c.n ? Math.round(c.rate) + "%" : "–"}</text>
                        </g>
                      </g>
                    );
                  })}
                </svg>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-start", marginTop: 12 }}>
                <div style={LEGEND}>
                  <span style={LEG_ITEM}><i style={{ width: 10, height: 10, borderRadius: 3, background: "#10B981" }} />Profit</span>
                  <span style={LEG_ITEM}><i style={{ width: 10, height: 10, borderRadius: 3, background: "#F43F5E" }} />Loss</span>
                  <span style={LEG_ITEM}>
                    <svg width="16" height="16" viewBox="-8 -8 16 16" aria-hidden="true"><circle r="6" fill="none" style={{ stroke: "var(--track)" }} strokeWidth="2.5" /><circle r="6" fill="none" stroke="#6366F1" strokeWidth="2.5" strokeLinecap="round" strokeDasharray="22 40" transform="rotate(-90)" /></svg>
                    Win rate
                  </span>
                </div>
              </div>
            </div>

            {/* right: weekday x hour heatmap with totals */}
            <div style={{ minWidth: 0 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", minHeight: 28, marginBottom: 6 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>Weekday and hour</div>
                <Seg small label="Heatmap metric" value={metric} onChange={(v) => { setMetric(v); setHvH(null); }} options={[{ v: "net", l: "Net P&L" }, { v: "rate", l: "Win rate" }]} />
              </div>
              <StatStrip active={!!(hc && hc.n)} items={rightItems} />
              <div ref={gridRef} onMouseLeave={() => setHvH(null)} style={{ position: "relative", height: BODY_H }}>
                <div style={{ display: "grid", gridTemplateColumns: "40px repeat(7, minmax(0, 1fr)) 70px", gridAutoRows: CELL, gridTemplateRows: "24px", gap: 5, alignItems: "stretch" }}>
                  <div />
                  {HOURS.map((h) => <div key={h.label} style={{ display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 600, color: "var(--muted)", whiteSpace: "nowrap" }}>{h.label}</div>)}
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 700, color: "var(--ink)" }}>Day</div>
                  {WEEK.map((d, r) => (
                    <React.Fragment key={d}>
                      <div style={{ display: "flex", alignItems: "center", fontSize: 12, fontWeight: 600, color: "var(--muted)" }}>{d}</div>
                      {data.grid[r].map((c, ci) => {
                        const on = hvH && hvH.r === r && hvH.c === ci;
                        return (
                          <div
                            key={ci}
                            onMouseEnter={(e) => onCell(e, r, ci)}
                            style={{ height: CELL, borderRadius: 10, background: tint(c), display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", boxShadow: on ? "inset 0 0 0 2px var(--ink)" : "none", transition: "box-shadow .1s", minWidth: 0 }}
                          >
                            {c.n ? (
                              <>
                                <span className="mono" style={{ fontSize: 12.5, fontWeight: 700, lineHeight: 1.2 }}>{val(c)}</span>
                                <span style={{ fontSize: 10, color: "var(--muted)", lineHeight: 1.2 }}>{c.n}</span>
                              </>
                            ) : <span style={{ fontSize: 12, color: "var(--faint)" }}>–</span>}
                          </div>
                        );
                      })}
                      <TotalCell c={data.dayTot[r]} />
                    </React.Fragment>
                  ))}
                  <div style={{ display: "flex", alignItems: "center", fontSize: 12, fontWeight: 700, color: "var(--ink)" }}>All</div>
                  {data.hourTot.map((c, i) => <TotalCell key={i} c={c} />)}
                  <TotalCell c={data.grand} strong />
                </div>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
                <div style={LEGEND}>
                  {metric === "net" ? (
                    <>
                      <span>Loss</span>
                      <span aria-hidden="true" style={{ width: 110, height: 8, borderRadius: 8, background: "linear-gradient(90deg, rgba(244,63,94,.75), rgba(244,63,94,.15) 38%, var(--soft) 50%, rgba(16,185,129,.15) 62%, rgba(16,185,129,.75))", border: "1px solid var(--line)" }} />
                      <span>Profit</span>
                    </>
                  ) : (
                    <>
                      <span>0%</span>
                      <span aria-hidden="true" style={{ width: 110, height: 8, borderRadius: 8, background: "linear-gradient(90deg, rgba(99,102,241,.1), rgba(99,102,241,.7))", border: "1px solid var(--line)" }} />
                      <span>100% win rate</span>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
          {data.untimed > 0 && <div style={{ fontSize: 11.5, color: "var(--faint)", marginTop: 12 }}>{data.untimed} {data.untimed === 1 ? "trade has" : "trades have"} no entry time inside market hours and {data.untimed === 1 ? "is" : "are"} not included here.</div>}
        </>
      )}
    </>
  );
}

const Empty = ({ h, text }) => (
  <div style={{ height: h, display: "grid", placeItems: "center", color: "var(--muted)", fontSize: 13 }}>{text}</div>
);

/* ---------------------------- small parts -------------------------- */
const K_ICONS = {
  list: <path d="M4 6h16M4 12h16M4 18h10" />,
  target: I.target,
  bars: <path d="M5 20V10M12 20V4M19 20v-7" />,
  rupee: <path d="M7 5h10M7 10h10M7 5h2a4 4 0 0 1 0 8H7l7 7" />,
  percent: <path d="M19 5L5 19M7.5 7.5h.01M16.5 16.5h.01" />,
  swap: <path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4" />,
  flame: <path d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9z" />,
};

function Spark({ vals, color, w = 88, h = 38, fluid }) {
  const W = fluid ? 100 : w;
  const box = fluid ? { width: "100%", height: h, preserveAspectRatio: "none", viewBox: `0 0 ${W} ${h}` } : { width: w, height: h };
  if (vals.length < 2) return <svg {...box} aria-hidden="true" />;
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const x = (i) => (i / (vals.length - 1)) * W;
  const y = (v) => 3 + (1 - (v - lo) / span) * (h - 6);
  const d = vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(2)},${y(v).toFixed(1)}`).join(" ");
  const id = "sp" + color.replace(/[^a-z0-9]/gi, "");
  return (
    <svg {...box} aria-hidden="true" style={{ display: "block", flex: "none" }}>
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity=".28" /><stop offset="100%" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      <path d={`${d} L${W},${h} L0,${h} Z`} fill={`url(#${id})`} />
      <path d={d} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function MiniColumns({ vals, color, w = 88, h = 38 }) {
  if (!vals.length) return <svg width={w} height={h} aria-hidden="true" />;
  const mx = Math.max(1, ...vals), gap = 3, bw = Math.max(3, (w - gap * (vals.length - 1)) / vals.length);
  return (
    <svg width={w} height={h} aria-hidden="true" style={{ display: "block", flex: "none" }}>
      {vals.map((v, i) => { const bh = Math.max(3, (v / mx) * (h - 2)); return <rect key={i} x={i * (bw + gap)} y={h - bh} width={bw} height={bh} rx="2" fill={color} opacity={i === vals.length - 1 ? 1 : 0.35} />; })}
    </svg>
  );
}

function MiniRing({ pct, color, size = 44 }) {
  const r = size / 2 - 5, c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} aria-hidden="true" style={{ display: "block", flex: "none" }}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" style={{ stroke: "var(--track)" }} strokeWidth="5" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth="5" strokeLinecap="round" strokeDasharray={`${(Math.min(pct, 100) / 100) * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
    </svg>
  );
}

function Kpi({ icon, accent, label, value, color, sub, viz, footer }) {
  return (
    <div className="card" style={{ padding: "16px 18px 15px", display: "flex", flexDirection: "column", minWidth: 0, minHeight: 142 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
        <span aria-hidden="true" style={{ width: 28, height: 28, borderRadius: 9, display: "grid", placeItems: "center", background: `color-mix(in srgb, ${accent} 14%, transparent)`, color: accent, flex: "none" }}>
          <Ico d={K_ICONS[icon]} size={15} />
        </span>
        <span className="ttl" style={{ minWidth: 0, fontSize: 11, letterSpacing: ".03em", lineHeight: 1.25 }}>{label}</span>
      </div>
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 10, marginTop: 14, flex: 1 }}>
        <div className="mono" style={{ fontSize: 22, fontWeight: 700, letterSpacing: "-0.03em", lineHeight: 1.1, color: color || "var(--ink)", minWidth: 0, whiteSpace: "nowrap" }}>{value}</div>
        {viz}
      </div>
      <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 10, minHeight: 16, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>{sub}</div>
      {footer}
    </div>
  );
}

function Pillish({ children, color, bg }) {
  return <span style={{ fontSize: 11, fontWeight: 700, padding: "1px 8px", borderRadius: 999, color, background: bg }}>{children}</span>;
}

function StatusTag({ t }) {
  const p = pnlOf(t);
  const [txt, bg, fg] = p == null ? ["OPEN", "rgba(37,99,235,.12)", "var(--blue)"] : p > 0 ? ["WIN", "var(--greenBg)", "var(--green)"] : p < 0 ? ["LOSS", "var(--redBg)", "var(--red)"] : ["FLAT", "var(--track)", "var(--muted)"];
  return <span className="tag" style={{ background: bg, color: fg }}>{txt}</span>;
}

const pnlColor = (n) => (n == null ? "var(--muted)" : n > 0 ? "var(--green)" : n < 0 ? "var(--red)" : "var(--muted)");

const defaultTime = () => { const t = nowHM(); return t >= "09:15" && t <= "15:30" ? t : "09:30"; };

/* ----------------------------- add / edit trade ----------------------------- */
const MARKETS = ["Option", "Equity", "Futures", "Commodity", "Currency"];
const PILL = { height: 40, width: "100%", minWidth: 0, borderRadius: 999, border: "1px solid var(--line)", background: "var(--soft)", padding: "0 14px", fontSize: 13.5, color: "var(--ink)", colorScheme: "light dark" };
const toNum = (v) => (v === "" || v == null ? null : parseFloat(v));
const flip = (a) => (a === "BUY" ? "SELL" : "BUY");
const blankLeg = (action, dt) => ({ action, dt, qty: "", price: "", fee: "" });
const r4 = (v) => Math.round(v * 10000) / 10000;

/* turn a saved trade (single entry and exit, or a list of legs) into editable leg rows */
function legsFromTrade(t) {
  if (t.legs && t.legs.length) return t.legs.map((l) => ({ action: l.action, dt: `${l.date}T${l.time || "09:30"}`, qty: String(l.qty), price: String(l.price), fee: l.fee ? String(l.fee) : "" }));
  const dt = `${t.date}T${t.time || "09:30"}`;
  const L = [{ action: t.side, dt, qty: String(t.qty), price: String(t.entry), fee: "" }];
  if (t.exit != null) L.push({ action: flip(t.side), dt, qty: String(cqOf(t)), price: String(t.exit), fee: "" });
  return L;
}

/* a leg counts once it has a quantity and a price; only an option can be closed at 0 (it expired worthless) */
const legFilled = (l, side, market) => {
  const q = toNum(l.qty), p = toNum(l.price);
  return q > 0 && (p > 0 || (p === 0 && market === "Option" && l.action !== side));
};
/* average entry and exit price, quantities and fees across all filled legs */
function summarize(legs, side, market) {
  const out = { entryQty: 0, entryCost: 0, exitQty: 0, exitCost: 0, fee: 0 };
  legs.forEach((l) => {
    const q = toNum(l.qty), p = toNum(l.price);
    out.fee += toNum(l.fee) || 0;
    if (!legFilled(l, side, market)) return;
    if (l.action === side) { out.entryQty += q; out.entryCost += q * p; } else { out.exitQty += q; out.exitCost += q * p; }
  });
  out.entryAvg = out.entryQty ? out.entryCost / out.entryQty : 0;
  out.exitAvg = out.exitQty ? out.exitCost / out.exitQty : 0;
  return out;
}

function Chips({ options, value, onChange, tone }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }} role="group">
      {options.map((o) => {
        const on = value === o;
        const bad = tone === "bad" && o !== "None";
        return (
          <button key={o} type="button" aria-pressed={on} onClick={() => onChange(o)}
            style={{ padding: "5px 12px", borderRadius: 999, fontSize: 12.5, fontWeight: 600, transition: "background .12s, border-color .12s",
              border: `1px solid ${on ? (bad ? "var(--red)" : "var(--blue)") : "var(--line)"}`,
              background: on ? (bad ? "var(--redBg)" : "rgba(37,99,235,.12)") : "var(--card)",
              color: on ? (bad ? "var(--red)" : "var(--blue)") : "var(--muted)" }}>
            {o}
          </button>
        );
      })}
    </div>
  );
}

/* label above, one reserved line below (error, else shortcuts, else a hint) so rows stay level */
function Fld({ label, htmlFor, error, hint, below, children }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ minHeight: 22, fontSize: 12.5, fontWeight: 500, color: "var(--muted)" }}><label htmlFor={htmlFor}>{label}</label></div>
      {children}
      <div role={error ? "alert" : undefined} style={{ fontSize: 11.5, lineHeight: "20px", minHeight: 22, color: error ? "var(--red)" : "var(--faint)", display: "flex", alignItems: "center", gap: 5, flexWrap: "nowrap", overflow: "hidden", whiteSpace: "nowrap" }}>
        {error || below || hint || ""}
      </div>
    </div>
  );
}

function TradeModal({ trade, draft, trades, cfg, lookup, onClose, onSave, onDelete, onDuplicate }) {
  const editing = !!trade;
  const src = trade || draft || null;
  const [boxRef, { w: boxW }] = useBox({ w: 860, h: 600 });
  const roomy = boxW >= 720;

  const [f, setF] = useState(() => ({
    symbol: src && src.symbol ? src.symbol : "",
    market: src && src.market ? src.market : "Option",
    stop: src && src.stop != null ? String(src.stop) : "",
    target: src && src.target != null ? String(src.target) : "",
    strategy: src && src.strategy ? src.strategy : cfg.strategies[0] || "",
    emotion: src && src.emotion ? src.emotion : cfg.emotions[0] || "",
    mistake: src && src.mistake ? src.mistake : "None",
    notes: src && src.notes ? src.notes : "",
    images: src && src.images ? src.images : [],
    expiry: src && src.expiry ? src.expiry : "",
  }));
  const [legs, setLegs] = useState(() => {
    let L;
    if (src && src.entry != null) L = legsFromTrade(src);
    else {
      const dt = `${src && src.date ? src.date : todayStr()}T${defaultTime()}`;
      L = [blankLeg(src && src.side ? src.side : "BUY", dt)];
    }
    // closing an open trade: the exit starts at today, not at the entry's date
    const now = `${todayStr()}T${defaultTime()}`, last = L[L.length - 1].dt;
    while (L.length < 2) L = [...L, blankLeg(flip(L[0].action), trade && now > last ? now : last)];
    return L;
  });
  const [tried, setTried] = useState(false);
  const [touched, setTouched] = useState({});
  const [confirm, setConfirm] = useState(false);
  const [dirOpen, setDirOpen] = useState(false);
  const [symOpen, setSymOpen] = useState(false);
  const [symIdx, setSymIdx] = useState(0);
  const [autoCh, setAutoCh] = useState(() => (trade ? !!trade.feeAuto : !cfg.charges || cfg.charges.auto !== false));
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const blur = (k) => () => setTouched((t) => ({ ...t, [k]: true }));
  const setLeg = (i, k, v) => setLegs((L) => L.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const toggleAction = (i) => setLegs((L) => (i === 0 ? L.map((l) => ({ ...l, action: flip(l.action) })) : L.map((l, j) => (j === i ? { ...l, action: flip(l.action) } : l))));
  const addLeg = () => setLegs((L) => [...L, blankLeg(flip(L[L.length - 1].action), L[L.length - 1].dt)]);
  const removeLeg = (i) => setLegs((L) => (L.length > 1 ? L.filter((_, j) => j !== i) : L));

  const side = legs[0] ? legs[0].action : "BUY";
  const buy = side === "BUY";
  const sm = summarize(legs, side, f.market);
  const stop = toNum(f.stop), target = toNum(f.target);
  const entry = sm.entryAvg;

  // estimated charges for the legs filled in so far; typed fees always win
  const usedLegs = legs.filter((l) => legFilled(l, side, f.market)).map((l) => ({ action: l.action, qty: toNum(l.qty), price: toNum(l.price) }));
  const est = usedLegs.length ? estimateCharges({ market: f.market, legs: usedLegs }, cfg.charges) : null;
  const manualFee = sm.fee > 0;
  const feeToSave = manualFee ? Math.round(sm.fee * 100) / 100 : autoCh && est ? Math.round(est.total * 100) / 100 : 0;

  // an option or futures trade that is still open needs its expiry, so the live price is that of the right contract
  const [con, setCon] = useState(null); // what the backend found for the symbol: { key, status, expiries, fixed, expiry }
  const conKey = `${f.market}|${f.symbol.trim().toUpperCase()}`;
  const asksExpiry = !!lookup && (f.market === "Option" || f.market === "Futures") && !(sm.entryQty > 0 && sm.exitQty >= sm.entryQty);
  useEffect(() => {
    if (!asksExpiry || f.symbol.trim().length < 3) return undefined;
    let gone = false;
    const id = setTimeout(() => lookup(f.market, f.symbol.trim()).then((d) => { if (!gone) setCon({ ...d, key: conKey }); }, () => { /* the page asks for the expiry later */ }), 350);
    return () => { gone = true; clearTimeout(id); };
  }, [asksExpiry, lookup, conKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const found = con && con.key === conKey ? con : null;
  const sameSymbol = !!src && src.symbol === f.symbol.trim().toUpperCase() && (src.market || "Option") === f.market;
  const expiry = (() => {
    if (!asksExpiry) return sameSymbol && f.expiry ? f.expiry : "";
    if (!found) return sameSymbol ? f.expiry : "";
    if (found.fixed) return found.expiry; // written in the symbol itself
    const pick = f.expiry.length === 7 ? found.expiries.filter((e) => e.startsWith(f.expiry)).pop() : found.expiries.find((e) => e === f.expiry);
    return pick || (editing ? "" : found.expiries[0] || ""); // a new trade starts at the nearest expiry
  })();

  // daily limits for the day this trade is on
  const riskCfg = cfg.risk || {};
  const legDate = legs[0] && legs[0].dt ? legs[0].dt.slice(0, 10) : todayStr();
  const rest = trade ? trades.filter((t) => t.id !== trade.id) : trades;
  const others = rest.filter((t) => t.date === legDate);
  const dayNet = rest.filter((t) => t.exit != null && dayOf(t) === legDate).reduce((a, t) => a + pnlOf(t), 0);
  const lossHit = riskCfg.maxLoss > 0 && dayNet <= -riskCfg.maxLoss;
  const countHit = riskCfg.maxTrades > 0 && others.length >= riskCfg.maxTrades;

  // validation
  const err = {};
  if (!f.symbol.trim()) err.symbol = "Enter the contract, e.g. HAL 4500 CE";
  const first = legs[0];
  if (!(toNum(first.qty) > 0 && toNum(first.price) > 0)) err.entry = "Fill the first leg: quantity and price";
  else if (legs.some((l) => l.qty !== "" && !Number.isInteger(toNum(l.qty)))) err.entry = "Quantity must be a whole number";
  const legErr = legs.map((l) => {
    const q = toNum(l.qty), p = toNum(l.price), e = {};
    if (!(q == null && p == null)) { if (!(q > 0) || !Number.isInteger(q)) e.qty = true; if (!(p > 0) && !(q > 0 && legFilled(l, side, f.market))) e.price = true; }
    if (!l.dt) e.dt = true;
    return e;
  });
  if (!err.entry && legErr.some((e) => e.qty || e.price || e.dt)) err.legs = "Check the highlighted fields";
  if (sm.exitQty > sm.entryQty) err.exitQty = `Exit quantity (${sm.exitQty}) is more than the entry quantity (${sm.entryQty})`;
  if (stop != null) {
    if (!(stop > 0)) err.stop = "Must be above 0";
    else if (entry > 0 && (buy ? stop >= entry : stop <= entry)) err.stop = buy ? "Below the entry" : "Above the entry";
  }
  if (target != null) {
    if (!(target > 0)) err.target = "Must be above 0";
    else if (entry > 0 && (buy ? target <= entry : target >= entry)) err.target = buy ? "Above the entry" : "Below the entry";
  }
  const typed = { stop: stop != null, target: target != null, exitQty: sm.exitQty > 0 };
  const showErr = (k) => (err[k] && (tried || typed[k]) ? err[k] : null);
  const remaining = Math.max(0, sm.entryQty - sm.exitQty);
  const bad = (k) => (showErr(k) ? { border: "1px solid var(--red)" } : undefined);
  const legBad = (i, k) => ((tried || touched["leg" + i]) && legErr[i][k] ? { border: "1px solid var(--red)" } : undefined);
  const planned = !err.stop && !err.target && stop > 0 && target > 0 && entry > 0 && Math.abs(entry - stop) > 0 ? Math.abs(target - entry) / Math.abs(entry - stop) : null;

  const symList = useMemo(() => {
    const seen = new Set(), out = [];
    [...trades].sort((a, b) => (b.date + (b.time || "")).localeCompare(a.date + (a.time || "")) || b.id - a.id).forEach((t) => { if (!seen.has(t.symbol)) { seen.add(t.symbol); out.push(t.symbol); } });
    return out;
  }, [trades]);
  const [logoFor, setLogoFor] = useState(f.symbol);
  useEffect(() => { const id = setTimeout(() => setLogoFor(f.symbol), 300); return () => clearTimeout(id); }, [f.symbol]);
  const symLogo = f.symbol.trim().length > 1 && logoFor.trim().length > 1 ? logoFor : "";
  const symQuery = f.symbol.trim().toLowerCase();
  const suggestions = symList.filter((x) => (!symQuery || x.toLowerCase().includes(symQuery)) && x.toLowerCase() !== symQuery).slice(0, 6);
  const pickSymbol = (x) => { set("symbol", x); setSymOpen(false); };
  const setStopPct = (q) => set("stop", String(Math.round((buy ? entry * (1 - q / 100) : entry * (1 + q / 100)) * 20) / 20));

  const submit = (again) => {
    if (Object.keys(err).length) { setTried(true); return; }
    const used = legs.filter((l) => legFilled(l, side, f.market));
    const e0 = legs[0];
    onSave({
      date: e0.dt.slice(0, 10), time: e0.dt.slice(11, 16) || null,
      symbol: f.symbol.trim().toUpperCase(), market: f.market, side,
      qty: sm.entryQty, cq: sm.exitQty > 0 && sm.exitQty !== sm.entryQty ? sm.exitQty : null,
      entry: r4(sm.entryAvg), exit: sm.exitQty > 0 ? r4(sm.exitAvg) : null,
      stop, target, fee: feeToSave, feeAuto: !manualFee && autoCh && !!est,
      legs: used.map((l) => ({ action: l.action, date: l.dt.slice(0, 10), time: l.dt.slice(11, 16), qty: toNum(l.qty), price: toNum(l.price), fee: toNum(l.fee) || 0 })),
      strategy: f.strategy, emotion: f.emotion, mistake: f.mistake, notes: f.notes, images: f.images || [], expiry: expiry || null,
    }, again);
  };
  useEffect(() => {
    const h = (e) => {
      if (e.key === "Escape") { if (dirOpen) setDirOpen(false); else if (symOpen) setSymOpen(false); else onClose(); }
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(false); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  const quick = { border: "1px solid var(--line)", background: "var(--card)", borderRadius: 999, padding: "0 8px", fontSize: 11.5, fontWeight: 600, color: "var(--muted)", lineHeight: "18px", whiteSpace: "nowrap", flex: "none" };
  const LEG = "30px 84px minmax(190px, 1.7fr) minmax(64px, .6fr) minmax(80px, .8fr) minmax(64px, .7fr)";
  const ctxRow = (label, node) => (
    <div style={{ display: "grid", gridTemplateColumns: "72px minmax(0,1fr)", gap: 10, alignItems: "start" }}>
      <span style={{ fontSize: 12, fontWeight: 500, color: "var(--muted)", paddingTop: 6 }}>{label}</span>
      {node}
    </div>
  );

  const CARD = { border: "1px solid var(--line)", borderRadius: 16, padding: "14px 16px", background: "var(--card)" };
  const cap = { fontSize: 11, fontWeight: 700, letterSpacing: ".07em", textTransform: "uppercase", color: "var(--faint)" };
  const tag = { display: "inline-flex", alignItems: "baseline", gap: 6, padding: "3px 11px", borderRadius: 999, background: "var(--soft)", border: "1px solid var(--line)", fontSize: 12, color: "var(--muted)", whiteSpace: "nowrap" };
  const legMsg = showErr("entry") || showErr("exitQty") || (tried && err.legs) || null;

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 60, display: "grid", placeItems: "center", padding: 16 }}>
      <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(15,23,42,.45)" }} />
      <div ref={boxRef} role="dialog" aria-label={editing ? "Edit trade" : "New trade"} className="card" style={{ position: "relative", width: "min(900px, 100%)", maxHeight: "94vh", display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "14px 24px", borderBottom: "1px solid var(--line)", flex: "none" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ fontSize: 18, fontWeight: 700, letterSpacing: "-0.01em" }}>{editing ? `Edit trade #${trade.id}` : "New trade"}</div>
            {/* tap the tag to open the direction menu: LONG and SHORT */}
            <div style={{ position: "relative" }}>
              <button type="button" aria-haspopup="menu" aria-expanded={dirOpen} onClick={() => setDirOpen((o) => !o)}
                style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11.5, fontWeight: 700, letterSpacing: ".04em", padding: "4px 10px 4px 13px", borderRadius: 999, border: 0, color: "#fff", background: buy ? "#10B981" : "#F43F5E" }}>
                {buy ? "LONG" : "SHORT"}
                <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" style={{ transform: dirOpen ? "rotate(180deg)" : "none", transition: "transform .15s" }}><path d="M2 3.5l3 3 3-3" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </button>
              {dirOpen && (
                <>
                  <div onClick={() => setDirOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 5 }} />
                  <div role="menu" aria-label="Trade direction" style={{ position: "absolute", top: "calc(100% + 8px)", left: 0, zIndex: 6, minWidth: 140, padding: 5, borderRadius: 14, background: "var(--card)", border: "1px solid var(--line)", boxShadow: "0 12px 32px rgba(15,23,42,.18)" }}>
                    {[["BUY", "LONG", "#10B981"], ["SELL", "SHORT", "#F43F5E"]].map(([act, name, col]) => {
                      const on = side === act;
                      return (
                        <button key={act} type="button" role="menuitemradio" aria-checked={on} autoFocus={on}
                          onClick={() => { if (!on) toggleAction(0); setDirOpen(false); }}
                          style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", textAlign: "left", border: 0, borderRadius: 10, padding: "10px 12px", background: on ? "var(--soft)" : "transparent", color: "var(--ink)" }}>
                          <span style={{ width: 10, height: 10, borderRadius: 10, background: col, flex: "none" }} />
                          <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 700, letterSpacing: ".03em" }}>{name}</span>
                          {on && <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2.5 7.5l3 3 6-7" fill="none" stroke={col} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </div>
          <button className="iconbtn" aria-label="Close" onClick={onClose} style={{ width: 34, height: 34, borderRadius: 10, boxShadow: "none" }}><Ico d={<path d="M6 6l12 12M18 6L6 18" />} size={16} /></button>
        </div>

        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "16px 24px 10px", display: "grid", gap: 14, alignContent: "start" }}>
          {!editing && (lossHit || countHit) && (
            <div role="alert" style={{ display: "flex", gap: 10, alignItems: "center", padding: "11px 14px", borderRadius: 14, background: "var(--redBg)", border: "1px solid rgba(244,63,94,.35)", color: "var(--red)", fontSize: 13, fontWeight: 600, lineHeight: 1.45 }}>
              <Ico d={I.alert} size={18} />
              <span>{lossHit ? `Daily loss limit already hit on this day (${sg(dayNet)} of ${inr(riskCfg.maxLoss)}).` : `${others.length} of ${riskCfg.maxTrades} trades already taken on this day.`} Your rule says stop. Log it only if it already happened.</span>
            </div>
          )}

          {/* 1. what is traded */}
          <section style={CARD}>
            <div style={{ ...cap, marginBottom: 10 }}>Trade</div>
            <div style={{ display: "grid", gridTemplateColumns: roomy ? (asksExpiry ? "112px minmax(0, 1fr) 132px 100px 174px" : "150px minmax(0, 1.6fr) minmax(0, .8fr) minmax(0, .8fr)") : "repeat(2, minmax(0, 1fr))", gap: 12, alignItems: "start" }}>
              <Fld label="Market" htmlFor="f-mkt">
                <Pick label="Market" height={40} value={f.market} onChange={(v) => set("market", v)} style={{ width: "100%", background: "var(--soft)" }} options={MARKETS.map((m) => ({ v: m, l: m }))} />
              </Fld>
              <Fld label="Symbol" htmlFor="f-sym" error={showErr("symbol")}>
                <div style={{ position: "relative" }}>
                  <input id="f-sym" maxLength={64} role="combobox" aria-expanded={symOpen && suggestions.length > 0} aria-autocomplete="list" autoComplete="off" autoFocus={!editing}
                    value={f.symbol} placeholder="e.g. HAL 4500 CE" style={{ ...PILL, ...bad("symbol"), ...(symLogo ? { paddingLeft: 42 } : {}) }}
                    onChange={(e) => { set("symbol", e.target.value); setSymOpen(true); setSymIdx(0); }}
                    onFocus={() => setSymOpen(true)}
                    onBlur={() => setTimeout(() => setSymOpen(false), 120)}
                    onKeyDown={(e) => {
                      if (!symOpen || !suggestions.length) return;
                      if (e.key === "ArrowDown") { e.preventDefault(); setSymIdx((i) => (i + 1) % suggestions.length); }
                      else if (e.key === "ArrowUp") { e.preventDefault(); setSymIdx((i) => (i - 1 + suggestions.length) % suggestions.length); }
                      else if (e.key === "Enter" && !(e.ctrlKey || e.metaKey)) { e.preventDefault(); pickSymbol(suggestions[Math.min(symIdx, suggestions.length - 1)]); }
                    }} />
                  {symLogo && <span style={{ position: "absolute", left: 9, top: 0, height: 40, display: "inline-flex", alignItems: "center", pointerEvents: "none" }}><StockBadge name={symLogo} /></span>}
                  {symOpen && suggestions.length > 0 && (
                    <div role="listbox" aria-label="Symbols you have traded" style={{ position: "absolute", top: "calc(100% + 6px)", left: 0, right: 0, zIndex: 20, padding: 5, borderRadius: 16, background: "var(--card)", border: "1px solid var(--line)", boxShadow: "0 12px 32px rgba(15,23,42,.18)" }}>
                      <div style={{ padding: "4px 10px 6px", fontSize: 10.5, fontWeight: 700, letterSpacing: ".07em", textTransform: "uppercase", color: "var(--faint)" }}>{symQuery ? "Matches" : "Recent"}</div>
                      {suggestions.map((x, i) => {
                        const [nm, ...rest] = x.split(/\s+/);
                        return (
                          <div key={x} role="option" aria-selected={i === symIdx} onMouseDown={(e) => { e.preventDefault(); pickSymbol(x); }} onMouseEnter={() => setSymIdx(i)}
                            style={{ display: "flex", alignItems: "center", gap: 9, padding: "7px 10px", borderRadius: 11, cursor: "pointer", background: i === symIdx ? "var(--soft)" : "transparent" }}>
                            <StockBadge name={x} />
                            <span style={{ fontSize: 13, fontWeight: 700 }}>{nm}</span>
                            <span style={{ fontSize: 12, color: "var(--muted)" }}>{rest.join(" ")}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </Fld>
              {asksExpiry && (
                <Fld label="Expiry" htmlFor="f-exp">
                  <Pick label="Expiry" height={40} value={expiry} onChange={(v) => set("expiry", v)} style={{ width: "100%", background: "var(--soft)" }}
                    options={found && found.fixed ? [{ v: expiry, l: fmtExpiry(expiry) }]
                      : [{ v: "", l: !found || found.expiries.length ? (f.symbol.trim().length < 3 ? "–" : found ? "Choose" : "Checking…") : found.status === "unavailable" ? "–" : "Not found" }, ...(found ? found.expiries : expiry ? [expiry] : []).map((e) => ({ v: e, l: fmtExpiry(e) }))]} />
                </Fld>
              )}
              <Fld label="Target" htmlFor="f-tgt" error={showErr("target")} hint={planned != null ? `Planned ${planned.toFixed(2)}R` : ""}>
                <input id="f-tgt" type="number" inputMode="decimal" step="any" value={f.target} onChange={(e) => set("target", e.target.value)} style={{ ...PILL, ...bad("target") }} />
              </Fld>
              <Fld label="Stop-Loss" htmlFor="f-stop" error={showErr("stop")}
                below={entry > 0 ? [10, 20, 30].map((q) => <button key={q} type="button" style={quick} onClick={() => setStopPct(q)} title={`Stop ${q}% ${buy ? "below" : "above"} the average entry`}>{buy ? "−" : "+"}{q}%</button>) : null}>
                <input id="f-stop" type="number" inputMode="decimal" step="any" value={f.stop} onChange={(e) => set("stop", e.target.value)} style={{ ...PILL, ...bad("stop") }} />
              </Fld>
            </div>
          </section>

          {/* 2. executions */}
          <section style={CARD}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 10, flexWrap: "wrap" }}>
              <div style={cap}>Executions · {legs.length} {legs.length === 1 ? "leg" : "legs"}</div>
              <span style={{ fontSize: 11.5, color: "var(--faint)" }}>The first leg sets the direction. Add legs to scale in or out.</span>
            </div>
            <div style={{ overflowX: "auto", paddingBottom: 2 }}>
              <div style={{ minWidth: 640 }}>
                <div role="row" style={{ display: "grid", gridTemplateColumns: LEG, gap: 10, alignItems: "center", height: 36, borderRadius: 999, background: "var(--soft)", border: "1px solid var(--line)", fontSize: 12, fontWeight: 600, color: "var(--muted)" }}>
                  <span /><span style={{ textAlign: "center" }}>Action</span><span style={{ paddingLeft: 14 }}>Date / Time</span><span style={{ paddingLeft: 14 }}>Quantity</span><span style={{ paddingLeft: 14 }}>Price</span><span style={{ paddingLeft: 14 }}>Fee</span>
                </div>
                <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
                  {legs.map((l, i) => {
                    const exitLeg = l.action !== side;
                    return (
                      <div key={i} role="row" style={{ display: "grid", gridTemplateColumns: LEG, gap: 10, alignItems: "center" }}>
                        <button type="button" aria-label={`Remove leg ${i + 1}`} disabled={legs.length < 2} onClick={() => removeLeg(i)}
                          style={{ width: 30, height: 30, borderRadius: 15, border: 0, background: "#F43F5E", color: "#fff", display: "grid", placeItems: "center", opacity: legs.length < 2 ? 0.35 : 1 }}>
                          <Ico d={<path d="M7 7l10 10M17 7L7 17" />} size={13} />
                        </button>
                        <button type="button" onClick={() => toggleAction(i)}
                          aria-label={i === 0 ? `Direction: ${l.action === "BUY" ? "long, buy first" : "short, sell first"}. Click to switch to ${l.action === "BUY" ? "short" : "long"}` : `Leg ${i + 1} action: ${l.action}. Click to switch`}
                          title={i === 0 ? "First leg: switches the whole trade between LONG and SHORT" : "Switch between BUY and SELL"}
                          style={{ height: 38, borderRadius: 999, border: 0, fontWeight: 700, fontSize: 13.5, color: "#fff", background: l.action === "BUY" ? "#10B981" : "#F43F5E" }}>{l.action}</button>
                        <input aria-label={`Date and time of leg ${i + 1}`} type="datetime-local" value={l.dt} onChange={(e) => setLeg(i, "dt", e.target.value)} onBlur={blur("leg" + i)} style={{ ...PILL, height: 38, ...legBad(i, "dt") }} />
                        <input aria-label={`Quantity of leg ${i + 1}`} type="number" inputMode="numeric" min="1" value={l.qty} placeholder={exitLeg && remaining > 0 ? String(remaining) : ""}
                          onFocus={(e) => { if (exitLeg && l.qty === "" && remaining > 0) { setLeg(i, "qty", String(remaining)); const el = e.target; setTimeout(() => el.select && el.select(), 0); } }}
                          onChange={(e) => setLeg(i, "qty", e.target.value)} onBlur={blur("leg" + i)} style={{ ...PILL, height: 38, ...legBad(i, "qty") }} />
                        <input aria-label={`Price of leg ${i + 1}`} type="number" inputMode="decimal" step="any" min="0" title={exitLeg && f.market === "Option" ? "Type 0 if the option expired worthless" : undefined} value={l.price} onChange={(e) => setLeg(i, "price", e.target.value)} onBlur={blur("leg" + i)} style={{ ...PILL, height: 38, ...legBad(i, "price") }} />
                        <input aria-label={`Fee of leg ${i + 1}`} type="number" inputMode="decimal" step="any" min="0" value={l.fee} onChange={(e) => setLeg(i, "fee", e.target.value)} style={{ ...PILL, height: 38 }} />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
              <button type="button" className="btn" onClick={addLeg} style={{ height: 34, padding: "0 14px" }}><Ico d={<path d="M12 5v14M5 12h14" />} size={14} />Add leg</button>
              {legMsg ? (
                <span role="alert" style={{ fontSize: 12.5, color: "var(--red)" }}>{legMsg}</span>
              ) : sm.entryQty > 0 ? (
                <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
                  <span style={tag}>Qty <b className="mono" style={{ color: "var(--ink)" }}>{sm.entryQty}</b></span>
                  <span style={tag}>Avg {buy ? "buy" : "sell"} <b className="mono" style={{ color: "var(--ink)" }}>{r4(sm.entryAvg)}</b></span>
                  {sm.exitQty > 0 && <span style={tag}>Avg {buy ? "sell" : "buy"} <b className="mono" style={{ color: "var(--ink)" }}>{r4(sm.exitAvg)}</b></span>}
                  {sm.exitQty > 0 && remaining > 0 && <span style={{ ...tag, color: "var(--blue)", border: "1px solid rgba(37,99,235,.35)" }}><b>{remaining}</b> still open</span>}
                  {sm.fee > 0 && <span style={tag}>Fees <b className="mono" style={{ color: "var(--ink)" }}>{inr(sm.fee)}</b></span>}
                </div>
              ) : null}
            </div>
            {est && !manualFee && (
              <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 12, color: "var(--muted)" }}>
                <Toggle on={autoCh} onChange={setAutoCh} label="Add estimated charges" />
                <span>Add estimated charges <b className="mono" style={{ color: autoCh ? "var(--ink)" : "var(--faint)", textDecoration: autoCh ? "none" : "line-through" }}>{inr2(est.total)}</b></span>
                <span style={{ color: "var(--faint)" }}>{chargeLines(est).filter(([, v]) => v >= 0.005).map(([l, v]) => `${l} ${inr2(v)}`).join(" · ")}</span>
              </div>
            )}
            {manualFee && <div style={{ marginTop: 10, fontSize: 12, color: "var(--faint)" }}>Using the fees you typed. Clear them to use estimated charges instead.</div>}
          </section>

          {/* 3. journal details */}
          <section style={{ ...CARD, display: "grid", gap: 10 }}>
            <div style={cap}>Journal</div>
            {ctxRow("Strategy", <Chips options={cfg.strategies} value={f.strategy} onChange={(v) => set("strategy", v)} />)}
            {ctxRow("Emotion", <Chips options={cfg.emotions} value={f.emotion} onChange={(v) => set("emotion", v)} />)}
            {ctxRow("Mistake", <Chips tone="bad" options={cfg.mistakes} value={f.mistake} onChange={(v) => set("mistake", v)} />)}
            <div className="field" style={{ marginTop: 2 }}>
              <textarea id="f-notes" aria-label="Notes" rows={2} maxLength={10000} value={f.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Notes: why this trade, what you saw, what you would repeat or change" style={{ lineHeight: 1.5 }} />
            </div>
            {ctxRow("Screenshots", <ImageStrip ids={f.images} onChange={(v) => set("images", v)} h={60} />)}
          </section>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between", padding: "12px 24px", borderTop: "1px solid var(--line)", background: "var(--soft)", flex: "none" }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            {editing && (confirm ? (
              <>
                <span style={{ fontSize: 12.5, color: "var(--muted)" }}>Delete this trade?</span>
                <button className="btn danger" onClick={() => onDelete(trade.id)}>Yes, delete</button>
                <button className="btn" onClick={() => setConfirm(false)}>Keep</button>
              </>
            ) : (
              <>
                <button className="btn danger" style={{ background: "#F43F5E", borderColor: "#F43F5E", color: "#fff" }} onClick={() => setConfirm(true)}>Delete</button>
                <button className="btn" onClick={() => onDuplicate(trade)}>Duplicate</button>
              </>
            ))}
            {tried && Object.keys(err).length > 0 && <span role="alert" style={{ fontSize: 12.5, color: "var(--red)" }}>Fix the highlighted {Object.keys(err).length === 1 ? "field" : "fields"} to save.</span>}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn" onClick={onClose}>Cancel</button>
            {!editing && <button className="btn" onClick={() => submit(true)}>Save &amp; add another</button>}
            <button className="btn primary" onClick={() => submit(false)}>{editing ? "Save" : "Save trade"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ----------------------------------- setup ----------------------------------- */
/* one editable list: chips with a remove button, and an input that adds on Enter */
function ListEditor({ title, noun, hint, items, onChange, usage, accent, locked, minOne }) {
  const [v, setV] = useState("");
  const [dup, setDup] = useState(false);
  const add = () => {
    const x = v.trim();
    if (!x) return;
    if ([...items, ...(locked || [])].some((i) => i.toLowerCase() === x.toLowerCase())) { setDup(true); return; }
    onChange([...items, x]);
    setV("");
  };
  return (
    <section style={{ border: "1px solid var(--line)", borderRadius: 16, padding: "14px 16px", background: "var(--card)", display: "flex", flexDirection: "column", minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <i aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 8, background: accent }} />
          <span style={{ fontSize: 14, fontWeight: 700 }}>{title}</span>
        </div>
        <span className="mono" style={{ fontSize: 11.5, fontWeight: 700, padding: "1px 9px", borderRadius: 999, background: "var(--soft)", border: "1px solid var(--line)", color: "var(--muted)" }}>{items.length + (locked ? locked.length : 0)}</span>
      </div>
      <div style={{ fontSize: 12, color: "var(--muted)", margin: "4px 0 12px", lineHeight: 1.45 }}>{hint}</div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 7, alignContent: "flex-start", minHeight: 96, flex: 1 }}>
        {(locked || []).map((x) => (
          <span key={x} title="Always available" style={{ display: "inline-flex", alignItems: "center", gap: 6, height: 30, padding: "0 12px", borderRadius: 999, border: "1px dashed var(--line)", fontSize: 12.5, fontWeight: 600, color: "var(--faint)" }}>
            <Ico d={<path d="M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z" />} size={12} />{x}
          </span>
        ))}
        {items.map((x) => {
          const n = usage[x] || 0;
          return (
            <span key={x} style={{ display: "inline-flex", alignItems: "center", gap: 7, minHeight: 30, padding: "4px 5px 4px 12px", lineHeight: 1.3, borderRadius: 999, border: `1px solid color-mix(in srgb, ${accent} 35%, var(--line))`, background: `color-mix(in srgb, ${accent} 10%, transparent)`, fontSize: 12.5, fontWeight: 600 }}>
              {x}
              {n > 0 && <span className="mono" title={`Used by ${n} ${n === 1 ? "trade" : "trades"}`} style={{ fontSize: 11, color: "var(--muted)", fontWeight: 600 }}>{n}</span>}
              <button type="button" aria-label={`Remove ${x}`} title={n > 0 ? `Remove (your ${n} existing ${n === 1 ? "trade keeps" : "trades keep"} this label)` : "Remove"}
                disabled={minOne && items.length <= 1} onClick={() => onChange(items.filter((i) => i !== x))}
                style={{ width: 20, height: 20, borderRadius: 10, border: 0, background: "transparent", color: "var(--muted)", display: "grid", placeItems: "center", opacity: minOne && items.length <= 1 ? 0.3 : 1 }}>
                <Ico d={<path d="M7 7l10 10M17 7L7 17" />} size={12} />
              </button>
            </span>
          );
        })}
        {!items.length && !(locked && locked.length) && <span style={{ fontSize: 12.5, color: "var(--faint)", alignSelf: "center" }}>Nothing yet</span>}
      </div>

      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <input aria-label={`Add ${noun}`} placeholder={`Add ${noun}`} maxLength={noun === "emotion" ? 32 : 60} value={v} onChange={(e) => { setV(e.target.value); setDup(false); }}
          onKeyDown={(e) => { if (e.key === "Enter" && !(e.ctrlKey || e.metaKey)) { e.preventDefault(); add(); } }}
          style={{ flex: 1, minWidth: 0, height: 36, borderRadius: 999, border: `1px solid ${dup ? "var(--red)" : "var(--line)"}`, background: "var(--soft)", padding: "0 14px", fontSize: 13, color: "var(--ink)" }} />
        <button type="button" className="btn" onClick={add} disabled={!v.trim()} style={{ height: 36, padding: "0 14px", opacity: v.trim() ? 1 : 0.5 }}>Add</button>
      </div>
      <div role={dup ? "alert" : undefined} style={{ fontSize: 11.5, minHeight: 18, marginTop: 4, color: "var(--red)" }}>{dup ? "Already in the list" : ""}</div>
    </section>
  );
}

function SetupModal({ cfg, trades, onClose, onSave, onApplyCharges }) {
  const initLists = () => ({ strategies: cfg.strategies, emotions: cfg.emotions, mistakes: cfg.mistakes.filter((m) => m !== "None"), rules: cfg.rules || [], dayTags: cfg.dayTags || [] });
  const [lists, setLists] = useState(initLists);
  const initRisk = () => ({ ...DEFAULT_CFG.risk, ...(cfg.risk || {}) });
  const [risk, setRisk] = useState(initRisk);
  const [charges, setCharges] = useState(() => normCfg(cfg).charges);
  const [applyAsk, setApplyAsk] = useState(false);
  const [applied, setApplied] = useState("");
  const setSeg = (mk, k, v) => setCharges((c) => ({ ...c, seg: { ...c.seg, [mk]: { ...c.seg[mk], [k]: v } } }));
  const noFee = trades.filter((t) => t.exit != null && !(t.fee > 0)).length;
  const sample = estimateCharges({ market: "Option", legs: [{ action: "BUY", qty: 75, price: 100 }, { action: "SELL", qty: 75, price: 120 }] }, charges);
  const set = (k) => (v) => setLists((o) => ({ ...o, [k]: v }));
  const usage = useMemo(() => {
    const u = { strategy: {}, emotion: {}, mistake: {} };
    trades.forEach((t) => { [["strategy", t.strategy], ["emotion", t.emotion], ["mistake", t.mistake]].forEach(([k, val]) => { if (val) u[k][val] = (u[k][val] || 0) + 1; }); });
    return u;
  }, [trades]);
  const valid = lists.strategies.length > 0 && lists.emotions.length > 0;
  const changed = JSON.stringify({ lists, risk, charges }) !== JSON.stringify({ lists: initLists(), risk: initRisk(), charges: normCfg(cfg).charges });
  const save = () => { if (valid) onSave({ ...cfg, strategies: lists.strategies, emotions: lists.emotions, mistakes: ["None", ...lists.mistakes], rules: lists.rules, dayTags: lists.dayTags, risk, charges }); };
  const reset = () => {
    setLists({ strategies: DEFAULT_CFG.strategies, emotions: DEFAULT_CFG.emotions, mistakes: DEFAULT_CFG.mistakes.filter((m) => m !== "None"), rules: DEFAULT_CFG.rules, dayTags: DEFAULT_CFG.dayTags });
    setRisk(DEFAULT_CFG.risk); setCharges(DEFAULT_CHARGES);
  };
  const SEC = { border: "1px solid var(--line)", borderRadius: 16, padding: "14px 16px", background: "var(--card)", minWidth: 0 };
  const FL = { display: "flex", flexDirection: "column", gap: 5, fontSize: 12, fontWeight: 500, color: "var(--muted)" };
  useEffect(() => {
    const h = (e) => { if (e.key === "Escape") onClose(); if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 60, display: "grid", placeItems: "center", padding: 16 }}>
      <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(15,23,42,.45)" }} />
      <div role="dialog" aria-label="Setup" className="card" style={{ position: "relative", width: "min(1120px, 100%)", maxHeight: "94vh", display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "14px 24px", borderBottom: "1px solid var(--line)", flex: "none" }}>
          <div>
            <div style={{ fontSize: 18, fontWeight: 700, letterSpacing: "-0.01em" }}>Setup</div>
            <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>Your own lists for the New trade form, the charts and the daily journal</div>
          </div>
          <button className="iconbtn" aria-label="Close" onClick={onClose} style={{ width: 34, height: 34, borderRadius: 10, boxShadow: "none" }}><Ico d={<path d="M6 6l12 12M18 6L6 18" />} size={16} /></button>
        </div>

        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "18px 24px 10px" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 14 }}>
            <ListEditor title="Strategies" noun="strategy" hint="The setups you trade." accent="#6366F1" items={lists.strategies} onChange={set("strategies")} usage={usage.strategy} minOne />
            <ListEditor title="Emotions" noun="emotion" hint="How you felt when you entered." accent="#14B8A6" items={lists.emotions} onChange={set("emotions")} usage={usage.emotion} minOne />
            <ListEditor title="Mistakes" noun="mistake" hint="What went wrong, to spot patterns." accent="#F43F5E" items={lists.mistakes} onChange={set("mistakes")} usage={usage.mistake} locked={["None"]} />
            <ListEditor title="Rules" noun="rule" hint="Your trading rules, ticked off each day in the Journal." accent="#10B981" items={lists.rules} onChange={set("rules")} usage={{}} />
            <ListEditor title="Day types" noun="day type" hint="Tags for the kind of day, to compare P&L by day type." accent="#8B5CF6" items={lists.dayTags} onChange={set("dayTags")} usage={{}} />
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 14, marginTop: 14, alignItems: "flex-start" }}>
            <section style={{ ...SEC, flex: "1 1 280px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}><i aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 8, background: "#F59E0B" }} /><span style={{ fontSize: 14, fontWeight: 700 }}>Daily risk limits</span></div>
              <div style={{ fontSize: 12, color: "var(--muted)", margin: "4px 0 14px", lineHeight: 1.45 }}>Set 0 to switch a limit off. When today reaches a limit you see a warning on every tab and in the New trade form, and the Journal shows whether you stopped.</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 12 }}>
                <label style={FL}>Max loss per day (₹)<NumIn label="Max loss per day" value={risk.maxLoss} step="500" onChange={(v) => setRisk((r) => ({ ...r, maxLoss: v }))} /></label>
                <label style={FL}>Max trades per day<NumIn label="Max trades per day" value={risk.maxTrades} step="1" onChange={(v) => setRisk((r) => ({ ...r, maxTrades: Math.round(v) }))} /></label>
              </div>
            </section>

            <section style={{ ...SEC, flex: "2 1 520px" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}><i aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 8, background: "#2563EB" }} /><span style={{ fontSize: 14, fontWeight: 700 }}>Charges</span></div>
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "var(--ink)", fontWeight: 500 }}>
                  <Toggle on={charges.auto !== false} onChange={(v) => setCharges((c) => ({ ...c, auto: v }))} label="Estimate charges on new and imported trades" />Estimate on new and imported trades
                </label>
              </div>
              <div style={{ fontSize: 12, color: "var(--muted)", margin: "4px 0 12px", lineHeight: 1.45 }}>Defaults are Zerodha's published rates, with F&amp;O STT as revised on 1 April 2026. Compare with a contract note from your broker and edit any rate. Equity uses intraday rates.</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 12, marginBottom: 12 }}>
                <label style={FL}>Brokerage per order (₹)<NumIn label="Brokerage per order" value={charges.brokerage} onChange={(v) => setCharges((c) => ({ ...c, brokerage: v }))} /></label>
                <label style={FL}>GST (%)<NumIn label="GST percent" value={charges.gst} onChange={(v) => setCharges((c) => ({ ...c, gst: v }))} /></label>
                <label style={FL}>SEBI fee (%)<NumIn label="SEBI fee percent" value={charges.sebi} onChange={(v) => setCharges((c) => ({ ...c, sebi: v }))} /></label>
              </div>
              <div style={{ overflowX: "auto" }}>
                <div style={{ display: "grid", gridTemplateColumns: "110px repeat(3, minmax(90px, 1fr))", gap: 8, alignItems: "center", minWidth: 420 }}>
                  {["Segment", "STT % (sell)", "Exchange %", "Stamp % (buy)"].map((h) => <div key={h} style={{ fontSize: 11, fontWeight: 600, letterSpacing: ".04em", textTransform: "uppercase", color: "var(--faint)" }}>{h}</div>)}
                  {MARKETS.map((mk) => (
                    <React.Fragment key={mk}>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>{mk}</div>
                      <NumIn label={`${mk} STT`} value={charges.seg[mk].stt} onChange={(v) => setSeg(mk, "stt", v)} />
                      <NumIn label={`${mk} exchange charge`} value={charges.seg[mk].txn} onChange={(v) => setSeg(mk, "txn", v)} />
                      <NumIn label={`${mk} stamp duty`} value={charges.seg[mk].stamp} onChange={(v) => setSeg(mk, "stamp", v)} />
                    </React.Fragment>
                  ))}
                </div>
              </div>
              {sample && <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 12, lineHeight: 1.5 }}>Example: option bought 75 @ ₹100 and sold @ ₹120 → charges about <b className="mono" style={{ color: "var(--ink)" }}>{inr2(sample.total)}</b> ({chargeLines(sample).filter(([, v]) => v >= 0.005).map(([l, v]) => `${l} ${inr2(v)}`).join(", ")}).</div>}
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--line)" }}>
                {applied ? <span role="status" style={{ fontSize: 12.5, color: "var(--green)", fontWeight: 600 }}>{applied}</span>
                  : noFee === 0 ? <span style={{ fontSize: 12.5, color: "var(--muted)" }}>Every closed trade already has charges.</span>
                  : applyAsk ? (
                    <>
                      <span style={{ fontSize: 12.5, color: "var(--muted)" }}>Add estimated charges to {noFee} closed {noFee === 1 ? "trade" : "trades"} with none? Their net P&amp;L will go down.</span>
                      <button className="btn primary" style={{ height: 32 }} onClick={() => { onApplyCharges(charges); setApplied(`Charges added to ${noFee} ${noFee === 1 ? "trade" : "trades"}.`); setApplyAsk(false); }}>Yes, add</button>
                      <button className="btn" style={{ height: 32 }} onClick={() => setApplyAsk(false)}>Cancel</button>
                    </>
                  ) : (
                    <>
                      <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{noFee} closed {noFee === 1 ? "trade has" : "trades have"} no charges.</span>
                      <button className="btn" style={{ height: 32 }} onClick={() => setApplyAsk(true)}>Add estimated charges to them</button>
                    </>
                  )}
              </div>
            </section>
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between", padding: "12px 24px", borderTop: "1px solid var(--line)", background: "var(--soft)", flex: "none" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <button className="link" onClick={reset} style={{ color: "var(--muted)", fontWeight: 600 }}>Reset to defaults</button>
            {!valid && <span role="alert" style={{ fontSize: 12.5, color: "var(--red)" }}>Keep at least one strategy and one emotion.</span>}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn" onClick={onClose}>Cancel</button>
            <button className="btn primary" onClick={save} disabled={!valid || !changed} style={{ opacity: valid && changed ? 1 : 0.5 }}>Save setup</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------- stock mirror chart ---------------------- */
/* Fixed rows, top to bottom, so every label sits on the same line:
   name + trades | pill zone | win plot | 0% axis | loss plot | pill zone | name + trades */
const HEAD = 42;   // name + trade count band
const PILLZ = 14;  // zone above/below the plot where the % pill sits at the bar tip
const HALF = 136;  // height of each side (0% to the top of the scale)
const COLW = 124;   // minimum column width, so every stock name stays readable
const BAR = 58;    // bar width

function Seg({ value, options, onChange, label, small }) {
  return (
    <div className={"seg" + (small ? " sm" : "")} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.v)} aria-pressed={value === o.v} onClick={() => onChange(o.v)}>{o.l}</button>
      ))}
    </div>
  );
}

const TRADE_RANGES = [
  { v: "1-5", l: "1 – 5", min: 1, max: 5 },
  { v: "6-10", l: "6 – 10", min: 6, max: 10 },
  { v: "10+", l: "10+", min: 11, max: Infinity },
];

const pctText = (v) => (Number.isInteger(v) ? v : Math.round(v * 10) / 10) + "%";

/* symbols whose logo file has another name: written without the dash or &, or renamed on the exchange */
const LOGO_FILE = { BAJAJAUTO: "BAJAJ-AUTO", MM: "M&M", GVTD: "GVT&D", NAMINDIA: "NAM-INDIA", TATAMOTORS: "TMPV", ZOMATO: "ETERNAL", LTIM: "LTM" };
/* No company logo to show: indices have none. */
const NO_LOGO = /^(NIFTY|BANK$|BANKNIFTY|FINNIFTY|FIN$|MIDCP|MIDCAP|SENSEX|BANKEX)/;
/* "HAL 4500 CE", "HAL-EQ", "HAL26DEC4500CE" -> "HAL"; "" when there is no logo */
function logoOf(symbol) {
  const bare = (w) => (w || "").replace(/[^A-Z0-9]/g, "");
  const words = String(symbol || "").trim().toUpperCase().split(/\s+/);
  const m = words[0].match(/^(360ONE|[A-Z&-]+?)\d{2}(?:[A-Z]{3}|[1-9OND]\d{2}).*(?:CE|PE|FUT)$/);
  const one = m ? m[1] : words[0].replace(/-(EQ|BE)$/, "");
  const name = LOGO_FILE[bare(one) + bare(words[1])] || LOGO_FILE[bare(one)] || one;
  return name.length < 2 || NO_LOGO.test(name) ? "" : name;
}

/* The company's original logo (the same files as on the other pages); initials in the stock's own tint without one.
   `name` can be the whole symbol, e.g. "HAL 4500 CE". */
function StockBadge({ name, small }) {
  const logo = logoOf(name), stock = stockOf(name || "") || "?", px = small ? 20 : 26;
  let h = 0;
  for (let i = 0; i < stock.length; i++) h = (h * 31 + stock.charCodeAt(i)) % 360;
  const letters = (stock.replace(/[^A-Z]/g, "") || stock).slice(0, 2);
  const initials = (
    <span
      aria-hidden="true"
      style={{
        width: px, height: px, borderRadius: px, flex: "none", display: "grid", placeItems: "center",
        fontSize: small ? 8.5 : 10, fontWeight: 700, letterSpacing: ".01em",
        background: `hsl(${h} 70% 92%)`, color: `hsl(${h} 55% 28%)`, border: `1px solid hsl(${h} 55% 80%)`,
      }}
    >
      {letters}
    </span>
  );
  // the name is always written next to it, so screen readers skip the picture
  return logo ? <span aria-hidden="true" style={{ display: "inline-flex", flex: "none" }}><StockLogo key={logo} symbol={logo} className={small ? "w-5 h-5" : "w-[26px] h-[26px]"} fallback={initials} /></span> : initials;
}
/* logo and symbol on one line, inside running text or a table cell */
const WithLogo = ({ symbol, children }) => (
  <span style={{ display: "inline-flex", alignItems: "center", gap: 7, minWidth: 0, maxWidth: "100%", verticalAlign: "middle" }}>
    <StockBadge name={symbol} small /><span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{children || symbol}</span>
  </span>
);

function NameBlock({ it, top }) {
  return (
    <div
      title={`${it.name} · ${it.n} ${it.n === 1 ? "trade" : "trades"}`}
      style={{
        position: "absolute", left: 0, right: 0, height: HEAD, textAlign: "center", padding: top ? "0 4px 8px" : "8px 4px 0",
        display: "flex", flexDirection: "column", justifyContent: top ? "flex-end" : "flex-start", alignItems: "center", gap: 5,
        ...(top ? { top: 0 } : { bottom: 0 }),
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, maxWidth: "100%" }}>
        <StockBadge name={it.name} small />
        <span style={{ fontSize: 13, fontWeight: 700, lineHeight: "21px", letterSpacing: "-0.005em", minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{it.name}</span>
      </div>
    </div>
  );
}

function PctInBar({ win, pct, style }) {
  return (
    <div
      style={{
        position: "absolute", left: "50%", marginLeft: -BAR / 2, width: BAR, textAlign: "center", zIndex: 2, pointerEvents: "none",
        fontSize: 13, fontWeight: 700, lineHeight: "16px", letterSpacing: "0.01em", fontVariantNumeric: "tabular-nums",
        color: "#FFFFFF", textShadow: "0 1px 2px rgba(0,0,0,.28)", ...style,
      }}
    >
      {(win ? "+" : "-") + pctText(pct)}
    </div>
  );
}

function Pill({ win, pct, style }) {
  return (
    <div style={{ position: "absolute", left: 0, right: 0, textAlign: "center", zIndex: 3, ...style }}>
      <span style={{ display: "inline-block", fontSize: 13.5, fontWeight: 700, lineHeight: "24px", padding: "0 10px", borderRadius: 999, background: win ? "var(--greenBg)" : "var(--redBg)", color: win ? "var(--green)" : "var(--red)" }}>
        {(win ? "+" : "-") + pctText(pct)}
      </span>
    </div>
  );
}

function Stat({ label, value, color, mono }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <span style={{ fontSize: 11, lineHeight: 1.1, color: "var(--muted)", whiteSpace: "nowrap" }}>{label}</span>
      <span className={mono ? "mono" : undefined} style={{ fontSize: 14, fontWeight: 700, lineHeight: 1.15, color: color || "var(--ink)", whiteSpace: "nowrap" }}>{value}</span>
    </div>
  );
}

function Detail({ it, win }) {
  const rate = win ? it.winRate : it.lossRate;
  const accent = win ? "var(--green)" : "var(--red)";
  return (
    <div
      style={{
        display: "inline-flex", alignItems: "center", gap: 18, height: 48, padding: "0 20px 0 10px", borderRadius: 14,
        background: win ? "var(--greenBg)" : "var(--redBg)", border: `1px solid ${win ? "rgba(16,185,129,.32)" : "rgba(244,63,94,.32)"}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <StockBadge name={it.name} />
        <span style={{ fontSize: 14, fontWeight: 700, whiteSpace: "nowrap" }}>{it.name}</span>
      </div>
      <i aria-hidden="true" style={{ width: 1, height: 26, background: win ? "rgba(16,185,129,.35)" : "rgba(244,63,94,.35)" }} />
      <Stat label="Trades" value={it.n} />
      <Stat label="Wins" value={it.w} color="var(--green)" />
      <Stat label="Losses" value={it.l} color="var(--red)" />
      <Stat label={win ? "Win rate" : "Loss rate"} value={pctText(rate)} color={accent} />
      <Stat label="Net P&L" value={sg(it.net)} color={it.net > 0 ? "var(--green)" : it.net < 0 ? "var(--red)" : "var(--muted)"} mono />
    </div>
  );
}

function StockMirror({ winners, losers, controls }) {
  const [hv, setHv] = useState(null);
  const cols = Math.max(winners.length, losers.length);
  const PLOTTOP = HEAD + PILLZ;
  const AX = PLOTTOP + HALF;
  const H = (HEAD + PILLZ + HALF) * 2;
  const peak = Math.max(0, ...winners.map((s) => s.winRate), ...losers.map((s) => s.lossRate));
  const max = Math.min(100, Math.max(25, Math.ceil(peak / 25) * 25));
  const ticks = [1, 2, 3, 4].map((i) => (max / 4) * i);
  const up = (v) => AX - HALF * (v / max);
  const down = (v) => AX + HALF * (v / max);
  const tick = (v) => Math.round(v * 10) / 10 + "%";
  // hover is tracked per half: the top half shows only the winner, the bottom half only the loser
  const hw = hv && hv.side === "win" ? winners[hv.i] : null;
  const hl = hv && hv.side === "loss" ? losers[hv.i] : null;
  const hover = (i, side) => setHv((p) => (p && p.i === i && p.side === side ? p : { i, side }));

  return (
    <section className="card" style={{ padding: "16px 20px 14px", minWidth: 0, maxWidth: "100%", overflow: "hidden" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-start", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, height: 30, alignSelf: "flex-start" }}>
          <span aria-hidden="true" style={{ width: 30, height: 30, borderRadius: 9, background: "var(--soft)", border: "1px solid var(--line)", display: "grid", placeItems: "center" }}>
            <svg width="16" height="16" viewBox="0 0 16 16">
              <rect x="2" y="2" width="4" height="6" rx="1.2" fill="#10B981" />
              <rect x="9" y="4" width="4" height="4" rx="1.2" fill="#10B981" />
              <rect x="2" y="9" width="4" height="3" rx="1.2" fill="#F43F5E" />
              <rect x="9" y="9" width="4" height="5" rx="1.2" fill="#F43F5E" />
            </svg>
          </span>
          <span style={{ fontSize: 17, fontWeight: 700, letterSpacing: "-0.01em", whiteSpace: "nowrap" }}>Stock win and loss rates</span>
        </div>
        <div style={{ flex: "1 1 auto", minWidth: 0, display: "flex", justifyContent: "center", minHeight: 48 }} aria-live="polite">
          {hw && <Detail it={hw} win />}
          {hl && <Detail it={hl} win={false} />}
        </div>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center", minHeight: 48 }}>{controls}</div>
      </div>

      {cols === 0 ? (
        <Empty h={140} text="No stocks have this many trades. Try another range." />
      ) : (
        <div style={{ display: "flex", marginTop: 6, minWidth: 0 }}>
          <div style={{ width: 58, position: "relative", height: H, flex: "none" }} aria-hidden="true">
            {ticks.map((v) => (
              <React.Fragment key={v}>
                <span style={{ position: "absolute", right: 8, top: up(v), transform: "translateY(-50%)", fontSize: 12, color: "var(--faint)" }}>+{tick(v)}</span>
                <span style={{ position: "absolute", right: 8, top: down(v), transform: "translateY(-50%)", fontSize: 12, color: "var(--faint)" }}>-{tick(v)}</span>
              </React.Fragment>
            ))}
            <span style={{ position: "absolute", right: 6, top: AX, transform: "translateY(-50%)", background: "var(--ink)", color: "var(--card)", fontSize: 12, fontWeight: 700, padding: "3px 10px", borderRadius: 999 }}>0%</span>
          </div>

          <div className="hs" style={{ flex: "1 1 0", minWidth: 0, overflowX: "auto", overflowY: "hidden" }} onMouseLeave={() => setHv(null)}>
            <div style={{ position: "relative", height: H, minWidth: cols * COLW, display: "flex" }}>
              <div style={{ position: "absolute", left: 0, right: 0, top: PLOTTOP, height: HALF, background: "linear-gradient(180deg, rgba(16,185,129,.09), rgba(16,185,129,0))" }} />
              <div style={{ position: "absolute", left: 0, right: 0, top: AX, height: HALF, background: "linear-gradient(180deg, rgba(244,63,94,0), rgba(244,63,94,.09))" }} />
              {ticks.map((v) => (
                <React.Fragment key={v}>
                  <div style={{ position: "absolute", left: 0, right: 0, top: up(v), borderTop: "1px dashed var(--line)" }} />
                  <div style={{ position: "absolute", left: 0, right: 0, top: down(v), borderTop: "1px dashed var(--line)" }} />
                </React.Fragment>
              ))}
              <div style={{ position: "absolute", left: 0, right: 0, top: AX - 1, height: 2, background: "var(--ink)", opacity: 0.85, zIndex: 4 }} />

              {Array.from({ length: cols }, (_, i) => {
                const w = winners[i], l = losers[i];
                const wh = w ? Math.max((HALF * w.winRate) / max, 6) : 0;
                const lh = l ? Math.max((HALF * l.lossRate) / max, 6) : 0;
                const bar = { position: "absolute", left: "50%", marginLeft: -BAR / 2, width: BAR, zIndex: 1, transition: "filter .12s" };
                const onW = hv && hv.i === i && hv.side === "win";
                const onL = hv && hv.i === i && hv.side === "loss";
                                return (
                  <div
                    key={i}
                    tabIndex={0}
                    onMouseMove={(e) => hover(i, e.clientY - e.currentTarget.getBoundingClientRect().top < AX ? "win" : "loss")}
                    onFocus={() => hover(i, "win")}
                    onBlur={() => setHv(null)}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowDown") { e.preventDefault(); hover(i, "loss"); }
                      if (e.key === "ArrowUp") { e.preventDefault(); hover(i, "win"); }
                    }}
                    aria-label={[w && `${w.name} wins ${pctText(w.winRate)} of ${w.n} trades`, l && `${l.name} loses ${pctText(l.lossRate)} of ${l.n} trades`].filter(Boolean).join("; ")}
                    style={{ position: "relative", height: H, flex: `1 0 ${COLW}px` }}
                  >
                    {w && (
                      <div>
                        <NameBlock it={w} top />
                        <div style={{ ...bar, top: AX - wh, height: wh, borderRadius: "12px 12px 0 0", background: "linear-gradient(180deg,#14B87C,#058A5E)", filter: onW ? "brightness(1.05) saturate(1.08)" : "none" }} />
                        {wh >= 34 ? <PctInBar win pct={w.winRate} style={{ top: AX - wh + 9 }} /> : <Pill win pct={w.winRate} style={{ bottom: H - (AX - wh) + 6 }} />}
                      </div>
                    )}
                    {l && (
                      <div>
                        <NameBlock it={l} top={false} />
                        <div style={{ ...bar, top: AX, height: lh, borderRadius: "0 0 12px 12px", background: "linear-gradient(180deg,#E8284F,#F4506E)", filter: onL ? "brightness(1.05) saturate(1.08)" : "none" }} />
                        {lh >= 34 ? <PctInBar win={false} pct={l.lossRate} style={{ top: AX + lh - 25 }} /> : <Pill win={false} pct={l.lossRate} style={{ top: AX + lh + 6 }} />}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

/* --------------------- strategy performance (advanced) --------------- */
const S_COLORS = ["#6366F1", "#10B981", "#F59E0B", "#EC4899", "#14B8A6", "#8B5CF6", "#F43F5E"];

function StrategyPerformance({ st }) {
  const rows = useMemo(() => {
    const m = {};
    st.closed.forEach((t) => {
      const g = (m[t.strategy] = m[t.strategy] || { name: t.strategy, n: 0, w: 0, pnl: 0, gw: 0, gl: 0, rr: [] });
      const p = pnlOf(t);
      g.n++; g.pnl += p;
      if (p > 0) { g.w++; g.gw += p; } else if (p < 0) g.gl += -p;
      const r = rrOf(t); if (r != null) g.rr.push(r);
    });
    return Object.values(m).map((g, i) => ({
      ...g,
      rate: g.n ? (g.w / g.n) * 100 : 0,
      pf: g.gl ? g.gw / g.gl : g.gw ? Infinity : 0,
      avgR: g.rr.length ? g.rr.reduce((a, b) => a + b, 0) / g.rr.length : null,
      exp: g.n ? g.pnl / g.n : 0,
    })).sort((a, b) => b.pnl - a.pnl).map((g, i) => ({ ...g, color: S_COLORS[i % S_COLORS.length] }));
  }, [st.closed]);

  const total = st.count;
  const maxAbs = Math.max(1, ...rows.map((r) => Math.abs(r.pnl)));
  const topPnl = rows[0];
  const topRate = rows.length ? rows.reduce((a, b) => (b.rate > a.rate ? b : a)) : null;
  const topExp = rows.length ? rows.reduce((a, b) => (b.exp > a.exp ? b : a)) : null;
  const pfText = (v) => (v === Infinity ? "∞" : v ? v.toFixed(2) : "–");
  const pfColor = (v) => (v >= 1.5 ? "var(--green)" : v >= 1 ? "var(--ink)" : "var(--red)");

  // measured width decides which columns fit, so nothing is ever clipped or needs sideways scrolling
  const showN = true, showPR = true; // every column is always shown; a very narrow card scrolls sideways instead
  const cols = "minmax(120px, 1fr) 52px 128px 132px 56px 60px";
  const rowS = { display: "grid", gridTemplateColumns: cols, columnGap: 20, alignItems: "center", padding: "0 22px" };
  const R = { textAlign: "right" };

  return (
    <section className="card" style={{ overflow: "hidden", minWidth: 0, display: "flex", flexDirection: "column" }}>
      <div style={{ padding: "18px 22px 14px" }}>
        <div className="ttl">Strategy performance</div>
      </div>

      {rows.length > 0 && (
        <div style={{ padding: "0 22px" }}>
          <StatStrip items={[
            ["Most profitable", `${topPnl.name} ${sg(topPnl.pnl)}`, "var(--green)"],
            ["Highest win rate", `${topRate.name} ${Math.round(topRate.rate)}%`],
            ["Best expectancy", `${topExp.name} ${sg(topExp.exp)}`, pnlColor(topExp.exp)],
          ]} />
        </div>
      )}

      <div style={{ flex: 1, overflowX: "auto" }}>
        <div role="table" aria-label="Strategy performance" style={{ minWidth: 700 }}>
          <div role="row" style={{ ...rowS, height: THEAD, background: "var(--soft)", borderTop: "1px solid var(--line)", borderBottom: "1px solid var(--line)", fontSize: 11, fontWeight: 600, letterSpacing: ".06em", textTransform: "uppercase", color: "var(--muted)", whiteSpace: "nowrap" }}>
            <div>Strategy</div>
            {showN && <div style={R}>Trades</div>}
            <div>Win rate</div>
            <div>P&amp;L</div>
            {showPR && <div style={R}>PF</div>}
            {showPR && <div style={R}>Avg R</div>}
          </div>

          {rows.map((r) => (
            <div key={r.name} role="row" style={{ ...rowS, height: 66, borderBottom: "1px solid var(--line)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                <span aria-hidden="true" style={{ width: 4, height: 34, borderRadius: 4, background: r.color, flex: "none" }} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r.name}</div>
                  <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2, whiteSpace: "nowrap" }}>{total ? Math.round((r.n / total) * 100) : 0}% of trades{!showN ? ` · ${r.n}` : ""}</div>
                </div>
              </div>
              {showN && <div className="mono" style={{ ...R, fontSize: 13, color: "var(--muted)" }}>{r.n}</div>}
              <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0 }}>
                <div style={{ flex: 1, height: 6, borderRadius: 6, background: "var(--track)" }}><div style={{ height: 6, borderRadius: 6, background: "#6366F1", width: `${r.rate}%` }} /></div>
                <b className="mono" style={{ fontSize: 12.5, width: 34, textAlign: "right" }}>{Math.round(r.rate)}%</b>
              </div>
              <div style={{ minWidth: 0 }}>
                <div className="mono" style={{ fontSize: 14, fontWeight: 700, color: pnlColor(r.pnl), fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{sg(r.pnl)}</div>
                <div style={{ height: 4, borderRadius: 4, background: "var(--track)", marginTop: 6 }}>
                  <div style={{ height: 4, borderRadius: 4, width: `${(Math.abs(r.pnl) / maxAbs) * 100}%`, background: r.pnl >= 0 ? "#10B981" : "#F43F5E" }} />
                </div>
              </div>
              {showPR && <div className="mono" style={{ ...R, fontSize: 13, fontWeight: 700, color: pfColor(r.pf) }}>{pfText(r.pf)}</div>}
              {showPR && <div className="mono" style={{ ...R, fontSize: 13 }}>{r.avgR == null ? "–" : r.avgR.toFixed(2)}</div>}
            </div>
          ))}

          {rows.length > 0 && (
            <div role="row" style={{ ...rowS, height: 52, background: "var(--soft)", fontWeight: 700 }}>
              <div style={{ fontSize: 12.5, color: "var(--muted)" }}>All strategies</div>
              {showN && <div className="mono" style={{ ...R, fontSize: 13 }}>{st.count}</div>}
              <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0 }}>
                <div style={{ flex: 1, height: 6, borderRadius: 6, background: "var(--track)" }}><div style={{ height: 6, borderRadius: 6, background: "#6366F1", width: `${st.winRate}%` }} /></div>
                <b className="mono" style={{ fontSize: 12.5, width: 34, textAlign: "right" }}>{Math.round(st.winRate)}%</b>
              </div>
              <div className="mono" style={{ fontSize: 14, color: pnlColor(st.net), whiteSpace: "nowrap" }}>{sg(st.net)}</div>
              {showPR && <div className="mono" style={{ ...R, fontSize: 13, color: pfColor(st.pf) }}>{pfText(st.pf)}</div>}
              {showPR && <div className="mono" style={{ ...R, fontSize: 13 }}>{st.avgRR.toFixed(2)}</div>}
            </div>
          )}
          {!rows.length && <div style={{ textAlign: "center", color: "var(--muted)", padding: 40, fontSize: 13 }}>No closed trades yet.</div>}
        </div>
      </div>
    </section>
  );
}

/* ------------------ psychology and mistakes (advanced) --------------- */
function PsychologyCard({ closed }) {
  const total = closed.length;
  const { emo, mis, cost } = useMemo(() => {
    const e = {}, m = {};
    closed.forEach((t) => {
      const p = pnlOf(t);
      const g = (e[t.emotion] = e[t.emotion] || { name: t.emotion, n: 0, w: 0, pnl: 0 });
      g.n++; g.pnl += p; if (p > 0) g.w++;
      if (t.mistake && t.mistake !== "None") {
        const k = (m[t.mistake] = m[t.mistake] || { name: t.mistake, n: 0, w: 0, pnl: 0 });
        k.n++; k.pnl += p; if (p > 0) k.w++;
      }
    });
    const mis = Object.values(m).sort((a, b) => b.n - a.n);
    return { emo: Object.values(e).sort((a, b) => b.n - a.n), mis, cost: mis.reduce((a, x) => a + x.pnl, 0) };
  }, [closed]);
  const maxMis = Math.max(1, ...mis.map((x) => x.n));

  // one grid for both lists, so names, bars and numbers line up from top to bottom
  const GRID = "112px minmax(60px, 1fr) 48px 52px 100px";
  const hd = { fontSize: 10.5, fontWeight: 600, letterSpacing: ".05em", textTransform: "uppercase", color: "var(--faint)" };
  const num = { fontFamily: "inherit", fontSize: 12.5, fontWeight: 600, fontVariantNumeric: "tabular-nums", textAlign: "right", color: "var(--ink)" };

  const Head = ({ first, third }) => (
    <div style={{ display: "grid", gridTemplateColumns: GRID, gap: 14, paddingBottom: 6 }}>
      <span style={hd}>{first}</span><span />
      <span style={{ ...hd, textAlign: "right" }}>{third}</span>
      <span style={{ ...hd, textAlign: "right" }}>Win</span>
      <span style={{ ...hd, textAlign: "right" }}>P&amp;L</span>
    </div>
  );
  const Row = ({ name, frac, third, win, pnl }) => (
    <div style={{ display: "grid", gridTemplateColumns: GRID, gap: 14, alignItems: "center", height: 40, borderTop: "1px solid var(--line)" }}>
      <span style={{ fontSize: 13, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{name}</span>
      <div style={{ height: 6, borderRadius: 6, background: "var(--track)" }}><div style={{ height: 6, borderRadius: 6, background: "linear-gradient(90deg,#818CF8,#6366F1)", width: `${Math.max(frac * 100, 2)}%` }} /></div>
      <span style={num}>{third}</span>
      <span style={num}>{win}</span>
      <span style={{ ...num, color: pnlColor(pnl) }}>{sg(pnl)}</span>
    </div>
  );
  // header summaries: same pill size, spacing and number style in both sections
  const Side = ({ label, value, color }) => (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, height: 28, padding: "0 12px", borderRadius: 999, background: "var(--soft)", border: "1px solid var(--line)", fontSize: 12, color: "var(--muted)", whiteSpace: "nowrap" }}>
      {label}<b style={{ fontVariantNumeric: "tabular-nums", fontWeight: 700, color: color || "var(--ink)" }}>{value}</b>
    </span>
  );

  return (
    <section className="card" style={{ padding: "18px 22px 14px", minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", minHeight: 30, marginBottom: 8 }}>
        <div className="ttl">Psychology</div>
        {emo.length > 0 && <Side label="Net result" value={sg(emo.reduce((a, x) => a + x.pnl, 0))} color={pnlColor(emo.reduce((a, x) => a + x.pnl, 0))} />}
      </div>
      <div className="hs" style={{ overflowX: "auto" }}><div style={{ minWidth: 420 }}>
      <Head first="Emotion" third="Share" />
      {emo.map((x) => <Row key={x.name} name={x.name} frac={x.n / total} third={Math.round((x.n / total) * 100) + "%"} win={Math.round((x.w / x.n) * 100) + "%"} pnl={x.pnl} />)}
      </div></div>
      {!emo.length && <div style={{ fontSize: 13, color: "var(--muted)", padding: "10px 0" }}>Nothing logged yet.</div>}

      <div style={{ borderTop: "1px solid var(--line)", margin: "14px 0 14px" }} />

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", minHeight: 30, marginBottom: 8 }}>
        <div className="ttl">Mistake frequency</div>
        {mis.length > 0 && <Side label="Net result" value={sg(cost)} color={pnlColor(cost)} />}
      </div>
      <div className="hs" style={{ overflowX: "auto" }}><div style={{ minWidth: 420 }}>
      <Head first="Mistake" third="Count" />
      {mis.map((x) => <Row key={x.name} name={x.name} frac={x.n / maxMis} third={x.n} win={Math.round((x.w / x.n) * 100) + "%"} pnl={x.pnl} />)}
      </div></div>
      {!mis.length && <div style={{ fontSize: 13, color: "var(--muted)", padding: "10px 0" }}>No mistakes logged. Clean run.</div>}
    </section>
  );
}

/* ------------------------- recent trades (advanced) ------------------ */
const THEAD = 42; // table header row height
const ROW = 58;   // every trade row has the same height so the count can be calculated
const sortRecent = (a, b) => (b.date + (b.time || "")).localeCompare(a.date + (a.time || "")) || b.id - a.id;

function RecentTrades({ trades, onOpen, onViewAll }) {
  const [boxRef, { h: boxH }] = useBox({ w: 640, h: 520 });
  const sorted = useMemo(() => [...trades].sort(sortRecent), [trades]);
  // fit as many whole rows as the card has room for (header row + fixed row height)
  const count = Math.max(3, Math.floor((boxH - THEAD) / ROW));
  const rows = sorted.slice(0, count);
  const form = useMemo(() => [...trades].filter((t) => t.exit != null).sort(sortRecent).slice(0, 10), [trades]);

  // fixed content widths; the free space is shared equally between the gaps (space-between)
  const CW = { date: 84, symbol: 176, strategy: 96, side: 78, r: 74, pnl: 96 };
  const rowStyle = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "0 22px 0 19px", minWidth: 720 };
  const cell = (w, extra) => ({ width: w, flex: "none", minWidth: 0, ...extra });

  return (
    <section className="card" style={{ position: "relative", overflow: "hidden", minWidth: 0, minHeight: 560 }}>
      <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between", padding: "18px 22px 14px", flex: "none" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <div className="ttl">Recent trades</div>
            {form.length > 0 && (
              <div style={{ display: "flex", alignItems: "center", gap: 6 }} aria-label="Result of the last ten closed trades, newest first">
                <span style={{ fontSize: 11.5, color: "var(--muted)", marginRight: 2 }}>Form</span>
                {form.map((t) => <i key={t.id} title={`${t.symbol}: ${sg(pnlOf(t))}`} style={{ width: 9, height: 9, borderRadius: 9, background: pnlOf(t) > 0 ? "#10B981" : pnlOf(t) < 0 ? "#F43F5E" : "var(--faint)" }} />)}
              </div>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>Showing <b className="mono" style={{ color: "var(--ink)" }}>{rows.length}</b> of {sorted.length}</span>
            <button className="link" onClick={onViewAll} style={{ whiteSpace: "nowrap" }}>View all →</button>
          </div>
        </div>

        <div ref={boxRef} style={{ flex: 1, minHeight: 0, overflowX: "auto", overflowY: "hidden" }}>
          <div role="table" aria-label="Recent trades" style={{ minWidth: 720 }}>
            <div role="row" style={{ ...rowStyle, height: THEAD, background: "var(--soft)", borderTop: "1px solid var(--line)", borderBottom: "1px solid var(--line)", borderLeft: "3px solid transparent", fontSize: 11, fontWeight: 600, letterSpacing: ".06em", textTransform: "uppercase", color: "var(--muted)" }}>
              <div style={cell(CW.date)}>Date</div>
              <div style={cell(CW.symbol)}>Symbol</div>
              <div style={cell(CW.strategy)}>Strategy</div>
              <div style={cell(CW.side)}>Side</div>
              <div style={cell(CW.r, { textAlign: "center" })}>R</div>
              <div style={cell(CW.pnl, { textAlign: "right" })}>P&amp;L</div>
            </div>

            {rows.map((t) => {
              const p = pnlOf(t), pc = pctOf(t), rr = rrOf(t);
              const [name, ...rest] = t.symbol.split(/\s+/);
              const accent = p == null ? "var(--blue)" : p > 0 ? "#10B981" : p < 0 ? "#F43F5E" : "var(--faint)";
              return (
                <div key={t.id} role="row" className="rt-row" tabIndex={0} onClick={() => onOpen(t)} onKeyDown={(e) => e.key === "Enter" && onOpen(t)}
                  style={{ ...rowStyle, height: ROW, borderBottom: "1px solid var(--line)", borderLeft: `3px solid ${accent}`, cursor: "pointer" }}>
                  <div style={cell(CW.date)}>
                    <div className="mono" style={{ fontSize: 12.5, fontWeight: 500 }}>{fmtDate(t.date)}</div>
                    <div className="mono" style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2 }}>{t.time || "–"}</div>
                  </div>
                  <div style={cell(CW.symbol, { display: "flex", alignItems: "center", gap: 9 })}>
                    <StockBadge name={t.symbol} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 13, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{name}</div>
                      <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 1, whiteSpace: "nowrap" }}>{rest.join(" ") || "–"}</div>
                    </div>
                  </div>
                  <div style={cell(CW.strategy)}>
                    <span style={{ display: "inline-block", maxWidth: "100%", fontSize: 11.5, fontWeight: 600, lineHeight: "20px", padding: "0 9px", borderRadius: 7, background: "var(--soft)", border: "1px solid var(--line)", color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.strategy}</span>
                  </div>
                  <div style={cell(CW.side)}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11.5, fontWeight: 700, lineHeight: "20px", padding: "0 10px 0 8px", borderRadius: 999, background: t.side === "BUY" ? "var(--greenBg)" : "var(--redBg)", color: t.side === "BUY" ? "var(--green)" : "var(--red)" }}>
                      <Ico d={t.side === "BUY" ? I.up : I.down} size={12} />{t.side === "BUY" ? "Long" : "Short"}
                    </span>
                  </div>
                  <div style={cell(CW.r, { textAlign: "center" })}>
                    <span className="mono" style={{ display: "inline-block", width: CW.r, textAlign: "center", fontSize: 12, fontWeight: 600, lineHeight: "22px", borderRadius: 8, background: "var(--soft)", border: "1px solid var(--line)", color: rr == null ? "var(--faint)" : "var(--ink)", fontVariantNumeric: "tabular-nums" }}>
                      {rr == null ? "–" : (rr >= 0 ? "+" : "-") + Math.abs(rr).toFixed(2) + "R"}
                    </span>
                  </div>
                  <div style={cell(CW.pnl, { textAlign: "right", whiteSpace: "nowrap" })}>
                    {p == null ? <RunningPnl t={t} /> : (
                      <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                        <span className="mono" style={{ fontSize: 14, fontWeight: 700, lineHeight: 1.1, color: pnlColor(p), fontVariantNumeric: "tabular-nums" }}>{sg(p)}</span>
                        <span className="mono" style={{ fontSize: 11.5, fontWeight: 600, lineHeight: "16px", padding: "0 7px", borderRadius: 6, color: pnlColor(pc), background: pc >= 0 ? "var(--greenBg)" : "var(--redBg)", fontVariantNumeric: "tabular-nums" }}>
                          {(pc >= 0 ? "+" : "-") + Math.abs(pc).toFixed(2)}%
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {!rows.length && <div style={{ textAlign: "center", color: "var(--muted)", padding: 40, fontSize: 13 }}>No trades yet. Use New trade to log your first one.</div>}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ----------------------------- open positions ----------------------------- */
/* Live prices and running P&L come ready-made from the backend. They travel in a context, so a new price
   redraws only the few places that show it and not the whole page. */
const LiveCtx = createContext({ data: null, late: false, setExpiry: null });
/* the backend's row of a trade; ignored while it still describes the trade as it was before an edit */
const useLiveRow = (t) => {
  const { data } = useContext(LiveCtx);
  const r = data && data.trades[t.id];
  return r && r.qty === openQtyOf(t) && Math.abs(r.entry - t.entry) < 0.001 ? r : null;
};
const LiveDot = () => <i aria-hidden="true" style={{ display: "inline-block", width: 6, height: 6, borderRadius: 6, background: "var(--blue)", marginRight: 5, verticalAlign: "middle" }} />;
const pctSigned = (v) => (v >= 0 ? "+" : "-") + Math.abs(v).toFixed(2) + "%";

/* P&L cell of an open trade in Recent trades */
function RunningPnl({ t }) {
  const r = useLiveRow(t);
  if (!r || r.pnl == null) return <span className="tag" style={{ background: "rgba(37,99,235,.12)", color: "var(--blue)" }}>OPEN</span>;
  return (
    <div title={`Still open. Price now ${r.price}, before charges`} style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
      <span className="mono" style={{ fontSize: 14, fontWeight: 700, lineHeight: 1.1, color: pnlColor(r.pnl), fontVariantNumeric: "tabular-nums" }}>{sg(r.pnl)}</span>
      <span className="mono" style={{ fontSize: 11.5, fontWeight: 600, lineHeight: "16px", color: "var(--blue)", fontVariantNumeric: "tabular-nums" }}><LiveDot />{pctSigned(r.pct)}</span>
    </div>
  );
}
/* the same in one table cell of Trade history */
function RunningCell({ t, pct }) {
  const r = useLiveRow(t);
  if (!r || r.pnl == null) return "–";
  return <span title={`Still open. Price now ${r.price}, before charges`} style={{ color: pnlColor(r.pnl) }}>{pct ? pctSigned(r.pct) : <><LiveDot />{sg(r.pnl)}</>}</span>;
}

/* when the price was traded, shown only when that is not "just now" */
function priceTime(at, marketOpen) {
  if (!at) return "";
  const d = new Date(at);
  const ist = new Date(d.getTime() + 330 * 6e4).toISOString();
  const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
  if (ist.slice(0, 10) !== todayStr()) return `${fmtShort(ist.slice(0, 10))}, ${time}`;
  return marketOpen && Date.now() - d.getTime() < 120000 ? "" : `at ${time}`;
}

function PositionRow({ t, wide, onOpen }) {
  const { data, setExpiry } = useContext(LiveCtx);
  const r = useLiveRow(t);
  const [name, ...rest] = t.symbol.split(/\s+/);
  const expiry = (r && r.expiry) || t.expiry;
  const qty = openQtyOf(t), partial = t.exit != null;
  const sub = [rest.join(" "), expiry && t.market !== "Equity" ? (wide ? fmtExpiry(expiry) : fmtExpiry(expiry).replace(/ 20(\d\d)$/, " '$1")) : ""].filter(Boolean).join(" · ") || t.market;
  const when = r ? priceTime(r.at, data.marketOpen) : "";
  const note = !r ? (data ? "Updating…" : "Loading…")
    : r.status === "expired" ? `${expiry ? "Expired. " : ""}Add the exit price`
    : r.status === "unknown" ? "Not found on NSE / BSE. Check the symbol"
    : r.status === "unsupported" ? `No live price for ${t.market.toLowerCase()} yet`
    : r.status === "unavailable" ? "Live prices are starting up"
    : r.price == null && r.status !== "needs_expiry" ? "No price received yet" : "";
  const zone = r && r.zone === "stop" ? ["Stop-loss hit", "var(--redBg)", "var(--red)"] : r && r.zone === "target" ? ["Target reached", "var(--greenBg)", "var(--green)"] : null;
  const small = { fontSize: 11.5, color: "var(--muted)", marginTop: 2 };
  const cell = { minWidth: 0, textAlign: "right" };

  const who = (
    <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
      <StockBadge name={t.symbol} />
      <div style={{ minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
          <span style={{ fontWeight: 700, fontSize: 13, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{name}</span>
          <span style={{ display: "inline-flex", color: t.side === "BUY" ? "var(--green)" : "var(--red)", fontSize: 11, fontWeight: 700 }}>{t.side === "BUY" ? "Long" : "Short"}</span>
        </div>
        <div style={{ ...small, marginTop: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{sub}</div>
      </div>
    </div>
  );
  const pnl = r && r.pnl != null ? (
    <div style={cell}>
      <div className="mono" style={{ fontSize: 14.5, fontWeight: 700, color: pnlColor(r.pnl), fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{sg(r.pnl)}</div>
      <div className="mono" style={{ ...small, color: pnlColor(r.pct), fontVariantNumeric: "tabular-nums" }}>{pctSigned(r.pct)}</div>
    </div>
  ) : r && r.status === "needs_expiry" ? (
    // several expiries carry this name, and a price of the wrong one would be a wrong P&L
    <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} style={{ textAlign: "right" }}>
      <Pick label={`Expiry of ${t.symbol}`} height={32} align="right" value="" onChange={(v) => v && setExpiry && setExpiry(t.id, v)}
        options={[{ v: "", l: "Choose expiry" }, ...(r.expiries || []).map((e) => ({ v: e, l: fmtExpiry(e) }))]} />
    </div>
  ) : <div style={{ ...cell, fontSize: 12, color: "var(--muted)", lineHeight: 1.4 }}>{note}</div>;

  return (
    <div role="row" className="rt-row" tabIndex={0} onClick={() => onOpen(t)} onKeyDown={(e) => e.key === "Enter" && onOpen(t)}
      style={{ display: "grid", gridTemplateColumns: wide ? POS_COLS : "minmax(0, 1fr) minmax(0, 1fr)", gap: wide ? 14 : "8px 14px", alignItems: "center", minHeight: 58, padding: wide ? "0 22px" : "12px 16px", borderTop: "1px solid var(--line)", cursor: "pointer" }}>
      {who}
      {!wide && pnl}
      {wide ? (
        <>
          <div className="mono" style={{ ...cell, fontSize: 13 }}>{qty}{partial && <div style={small}>of {t.qty}</div>}</div>
          <div className="mono" style={{ ...cell, fontSize: 13 }}>{t.entry}</div>
          <div className="mono" style={{ ...cell, fontSize: 13, fontWeight: 700 }}>{r && r.price != null ? r.price : "–"}{when && <div style={{ ...small, fontWeight: 500, whiteSpace: "nowrap" }}>{when}</div>}</div>
          <div style={{ ...cell, fontSize: 12, color: "var(--muted)" }}>
            {zone ? <span className="tag" style={{ background: zone[1], color: zone[2] }}>{zone[0]}</span>
              : <span className="mono">{t.stop != null ? t.stop : "–"} / {t.target != null ? t.target : "–"}</span>}
          </div>
          {pnl}
        </>
      ) : (
        <div className="mono" style={{ gridColumn: "1 / -1", display: "flex", justifyContent: "space-between", gap: 10, fontSize: 12, color: "var(--muted)" }}>
          <span>{qty}{partial ? ` of ${t.qty}` : ""} × {t.entry}</span>
          {zone && <span style={{ color: zone[2], fontWeight: 700 }}>{zone[0]}</span>}
          <span>{r && r.price != null ? <>Now <b style={{ color: "var(--ink)" }}>{r.price}</b> {when}</> : ""}</span>
        </div>
      )}
    </div>
  );
}
const POS_COLS = "minmax(170px, 1.7fr) minmax(56px, .5fr) minmax(74px, .7fr) minmax(92px, .8fr) minmax(110px, .9fr) minmax(130px, 1fr)";

function OpenPositions({ trades, onOpen }) {
  const { data, late } = useContext(LiveCtx);
  const [boxRef, { w }] = useBox({ w: 1100, h: 200 });
  const [all, setAll] = useState(false);
  const open = useMemo(() => trades.filter((t) => openQtyOf(t) > 0).sort(sortRecent), [trades]);
  if (!open.length) return null;
  const wide = w >= 760;
  const rows = all ? open : open.slice(0, 8);
  const state = late ? ["Live prices delayed", "#F59E0B"] : !data ? ["Connecting…", "var(--faint)"] : data.marketOpen ? ["Live", "#10B981"] : ["Market closed · last prices", "var(--faint)"];
  const hd = { textAlign: "right" };
  return (
    <section ref={boxRef} className="card" aria-label="Open positions" style={{ minWidth: 0 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between", padding: wide ? "16px 22px 14px" : "14px 16px 12px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div className="ttl">Open positions · {open.length}</div>
          <span role="status" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11.5, fontWeight: 600, color: "var(--muted)", padding: "3px 10px", borderRadius: 999, background: "var(--soft)", border: "1px solid var(--line)" }}>
            <i aria-hidden="true" style={{ width: 7, height: 7, borderRadius: 7, background: state[1] }} />{state[0]}
          </span>
        </div>
        {data && data.total != null && (
          <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>{data.priced < data.open ? `${data.priced} of ${data.open} priced` : "Running P&L"}, before charges</span>
            <b className="mono" style={{ fontSize: 19, letterSpacing: "-0.02em", color: pnlColor(data.total), fontVariantNumeric: "tabular-nums" }}>{sg(data.total)}</b>
          </div>
        )}
      </div>
      <div role="table" aria-label="Open positions with live price">
        {wide && (
          <div role="row" style={{ display: "grid", gridTemplateColumns: POS_COLS, gap: 14, alignItems: "center", height: 36, padding: "0 22px", background: "var(--soft)", borderTop: "1px solid var(--line)", fontSize: 11, fontWeight: 600, letterSpacing: ".06em", textTransform: "uppercase", color: "var(--muted)" }}>
            <span>Symbol</span><span style={hd}>Open qty</span><span style={hd}>Avg entry</span><span style={hd}>Price now</span><span style={hd}>Stop / Target</span><span style={hd}>P&amp;L</span>
          </div>
        )}
        {rows.map((t) => <PositionRow key={t.id} t={t} wide={wide} onOpen={onOpen} />)}
      </div>
      {open.length > 8 && <div style={{ padding: "10px 22px 14px", borderTop: "1px solid var(--line)" }}><button className="link" style={{ fontSize: 12.5 }} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${open.length}`}</button></div>}
    </section>
  );
}

/* ----------------------------- scorecard ---------------------------------- */
function Scorecard({ st }) {
  const clean = st.closed.filter((t) => !t.mistake || t.mistake === "None").length;
  const greenDays = st.days.filter(([, v]) => v > 0).length;
  const M = [
    { k: "Win rate", v: st.winRate, note: `${st.wins}W · ${st.losses}L`, c: "#10B981" },
    { k: "Risk:Reward", v: clamp((st.avgRR / 3) * 100, 0, 100), note: `${st.avgRR.toFixed(2)}R average`, c: "#8B5CF6" },
    { k: "Discipline", v: st.discipline, note: `${clean} of ${st.count} clean trades`, c: "#F59E0B" },
    { k: "Consistency", v: st.consistency, note: `${greenDays} of ${st.days.length} green days`, c: "#2563EB" },
    { k: "Profit factor", v: st.pf === Infinity ? 100 : clamp((st.pf / 3) * 100, 0, 100), note: st.pf === Infinity ? "No losses" : `${st.pf.toFixed(2)} gross win ÷ loss`, c: "#14B8A6" },
  ];
  const score = Math.round(M.reduce((a, m) => a + m.v, 0) / M.length);
  const grade = score >= 75 ? ["Elite", "var(--green)", "var(--greenBg)"] : score >= 60 ? ["Strong", "var(--green)", "var(--greenBg)"] : score >= 45 ? ["Developing", "#B45309", "rgba(245,158,11,.16)"] : ["Needs work", "var(--red)", "var(--redBg)"];

  const W = 320, H = 236, cx = 160, cy = 122, R = 80;
  const ang = (i) => ((-90 + i * 72) * Math.PI) / 180;
  const pt = (i, r) => [cx + r * Math.cos(ang(i)), cy + r * Math.sin(ang(i))];
  const poly = (f) => M.map((_, i) => pt(i, R * f(i)).join(",")).join(" ");

  return (
    <section className="card" style={{ padding: "18px 22px 20px", minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, minHeight: 30 }}>
        <div className="ttl">Trader scorecard</div>
        {st.count > 0 && (
          <span style={{ display: "inline-flex", alignItems: "baseline", gap: 6, padding: "3px 11px", borderRadius: 999, background: grade[2], color: grade[1], fontSize: 12, fontWeight: 700 }}>
            <span className="mono" style={{ fontSize: 14 }}>{score}</span>/100 · {grade[0]}
          </span>
        )}
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Trader scorecard radar" style={{ display: "block", maxWidth: 340, margin: "4px auto 6px" }}>
        <defs><linearGradient id="rdg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor="#818CF8" stopOpacity=".42" /><stop offset="100%" stopColor="#6366F1" stopOpacity=".14" /></linearGradient></defs>
        {[0.25, 0.5, 0.75, 1].map((l) => <polygon key={l} points={poly(() => l)} fill="none" style={{ stroke: "var(--line)" }} strokeDasharray={l === 1 ? "0" : "3 3"} />)}
        {M.map((_, i) => { const [x2, y2] = pt(i, R); return <line key={i} x1={cx} y1={cy} x2={x2} y2={y2} style={{ stroke: "var(--line)" }} />; })}
        <polygon points={poly((i) => M[i].v / 100)} fill="url(#rdg)" stroke="#6366F1" strokeWidth="1.8" strokeLinejoin="round" />
        {M.map((m, i) => { const [x, y] = pt(i, (R * m.v) / 100); return <circle key={i} cx={x} cy={y} r="4" fill="#fff" stroke={m.c} strokeWidth="2.2" />; })}
        {M.map((m, i) => {
          const [lx, ly] = pt(i, R + 18);
          const cos = Math.cos(ang(i));
          return <text key={m.k} x={lx} y={ly + (Math.sin(ang(i)) > 0.5 ? 10 : Math.sin(ang(i)) < -0.5 ? -2 : 4)} textAnchor={cos > 0.3 ? "start" : cos < -0.3 ? "end" : "middle"} style={{ fill: "var(--muted)", fontSize: 11.5, fontWeight: 600 }}>{m.k}</text>;
        })}
      </svg>

      <div style={{ display: "grid", gap: 11, marginTop: 4 }}>
        {M.map((m) => (
          <div key={m.k} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(70px, 0.9fr) 36px", gap: 12, alignItems: "center" }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, fontWeight: 600 }}><i style={{ width: 8, height: 8, borderRadius: 8, background: m.c, flex: "none" }} />{m.k}</div>
              <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2, marginLeft: 15, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{m.note}</div>
            </div>
            <div style={{ height: 6, borderRadius: 6, background: "var(--track)" }}><div style={{ height: 6, borderRadius: 6, background: m.c, width: `${m.v}%` }} /></div>
            <b className="mono" style={{ fontSize: 13, textAlign: "right" }}>{Math.round(m.v)}</b>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ------------------------------- today ------------------------------------ */
function TodayCard({ st, today, bestDay, topStrat }) {
  const todays = st.closed.filter((t) => dayOf(t) === today);
  const tPnl = todays.reduce((a, t) => a + pnlOf(t), 0);
  const tW = todays.filter((t) => pnlOf(t) > 0).length, tL = todays.filter((t) => pnlOf(t) < 0).length;
  const lastDay = st.days.length ? st.days[st.days.length - 1] : null;
  const lastTrades = lastDay ? st.closed.filter((t) => dayOf(t) === lastDay[0]).length : 0;

  const mis = {};
  st.closed.forEach((t) => { if (t.mistake && t.mistake !== "None") { const m = (mis[t.mistake] = mis[t.mistake] || { n: 0, pnl: 0 }); m.n++; m.pnl += pnlOf(t); } });
  const costly = Object.entries(mis).sort((a, b) => a[1].pnl - b[1].pnl)[0];
  const clean = st.closed.filter((t) => !t.mistake || t.mistake === "None").length;
  const dColor = st.discipline >= 70 ? "#10B981" : st.discipline >= 50 ? "#F59E0B" : "#F43F5E";
  const dateChip = new Date(today + "T00:00:00Z").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

  const KV = ({ label, value, sub, color }) => (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "10px 0", borderTop: "1px solid var(--line)" }}>
      <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{label}</span>
      <span style={{ textAlign: "right", minWidth: 0 }}>
        <b style={{ fontSize: 13, color: color || "var(--ink)" }}>{value}</b>
        {sub && <span className="mono" style={{ fontSize: 11.5, color: "var(--muted)", marginLeft: 8 }}>{sub}</span>}
      </span>
    </div>
  );

  return (
    <section className="card" style={{ padding: "18px 22px 12px", minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", minHeight: 30 }}>
        <div className="ttl">Today</div>
        <span style={{ fontSize: 11.5, color: "var(--muted)", padding: "3px 10px", borderRadius: 999, background: "var(--soft)", border: "1px solid var(--line)" }}>{dateChip}</span>
      </div>

      <div style={{ marginTop: 10 }}>
        <div style={{ fontSize: 11.5, color: "var(--muted)" }}>Today's P&amp;L</div>
        <div className="mono" style={{ fontSize: 28, fontWeight: 700, letterSpacing: "-0.03em", marginTop: 4, color: todays.length ? pnlColor(tPnl) : "var(--faint)" }}>{todays.length ? sg(tPnl) : "No trades yet"}</div>
        {todays.length > 0 && (
          <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
            <Pillish color="var(--ink)" bg="var(--soft)">{todays.length} {todays.length === 1 ? "trade" : "trades"}</Pillish>
            <Pillish color="var(--green)" bg="var(--greenBg)">{tW} wins</Pillish>
            <Pillish color="var(--red)" bg="var(--redBg)">{tL} losses</Pillish>
          </div>
        )}
      </div>

      {!todays.length && lastDay && (
        <div style={{ marginTop: 12, padding: "10px 14px", borderRadius: 14, background: "var(--soft)", border: "1px solid var(--line)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
          <div>
            <div style={{ fontSize: 11.5, color: "var(--muted)" }}>Last session</div>
            <div style={{ fontSize: 13, fontWeight: 600, marginTop: 2 }}>{fmtDate(lastDay[0])} · {lastTrades} {lastTrades === 1 ? "trade" : "trades"}</div>
          </div>
          <b className="mono" style={{ fontSize: 15, color: pnlColor(lastDay[1]) }}>{sg(lastDay[1])}</b>
        </div>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 14, margin: "16px 0 12px" }}>
        <MiniRing pct={st.discipline} color={dColor} size={54} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 600 }}>Discipline score</div>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>{clean} of {st.count} trades followed the plan</div>
        </div>
        <b style={{ fontSize: 22, letterSpacing: "-0.02em" }}>{st.count ? Math.round(st.discipline) + "%" : "–"}</b>
      </div>

      <KV label="Best day" value={bestDay ? bestDay.label : "–"} sub={bestDay ? `${Math.round(bestDay.rate)}% win` : ""} />
      <KV label="Top strategy" value={topStrat ? topStrat.name : "–"} sub={topStrat ? sg(topStrat.pnl) : ""} />
      <KV label="Costliest mistake" value={costly ? costly[0] : "None"} sub={costly ? `${sg(costly[1].pnl)} · ${costly[1].n}×` : ""} color={costly ? "var(--red)" : "var(--green)"} />
    </section>
  );
}

/* ------------------------------- tabs ------------------------------ */
function Overview({ trades, st, cfg, today, onOpen, onClear, onHistory }) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [range, setRange] = useState("1-5");
  const [limit, setLimit] = useState(10);

  const bestDay = [...st.dowRows].filter((r) => r.n).sort((a, b) => b.rate - a.rate || b.n - a.n)[0];
  const topStrat = st.strategies[0];

  const rg = TRADE_RANGES.find((r) => r.v === range) || TRADE_RANGES[0];
  const eligible = st.stocks.filter((s) => s.n >= rg.min && s.n <= rg.max);
  const rank = (key) => [...eligible].filter((s) => s[key] > 0).sort((a, b) => b[key] - a[key] || b.n - a.n || b.net - a.net).slice(0, limit);
  const winners = rank("winRate");
  const losers = rank("lossRate");

  // figures for the KPI cards
  const perDay = (() => { const m = {}; st.closed.forEach((t) => { m[t.date] = (m[t.date] || 0) + 1; }); return Object.keys(m).sort().map((d) => m[d]); })();
  const eqSeries = (() => { let r = 0; return st.days.map(([, v]) => (r += v)); })();
  const winsList = st.closed.filter((t) => pnlOf(t) > 0), lossList = st.closed.filter((t) => pnlOf(t) < 0);
  const avgWinV = winsList.length ? winsList.reduce((a, t) => a + pnlOf(t), 0) / winsList.length : 0;
  const avgLossV = lossList.length ? Math.abs(lossList.reduce((a, t) => a + pnlOf(t), 0) / lossList.length) : 0;
  const medianR = (() => { const r = [...st.rrs].sort((a, b) => a - b), n = r.length; return n ? (n % 2 ? r[(n - 1) / 2] : (r[n / 2 - 1] + r[n / 2]) / 2) : 0; })();
  const curStreak = (() => {
    const kind = (t) => (pnlOf(t) > 0 ? "W" : pnlOf(t) < 0 ? "L" : "B");
    const c = st.closed;
    if (!c.length) return { n: 0, type: "" };
    const type = kind(c[c.length - 1]);
    let n = 0;
    for (let i = c.length - 1; i >= 0 && kind(c[i]) === type; i--) n++;
    return { n, type };
  })();
  const worstLoss = (() => { let best = 0, run = 0; st.closed.forEach((t) => { run = pnlOf(t) < 0 ? run + 1 : 0; best = Math.max(best, run); }); return best; })();
  const pfTone = st.pf >= 2 ? ["#10B981", "var(--greenBg)", "Strong"] : st.pf >= 1.5 ? ["#10B981", "var(--greenBg)", "Good"] : st.pf >= 1 ? ["#F59E0B", "rgba(245,158,11,.16)", "Fair"] : ["#F43F5E", "var(--redBg)", "Weak"];
  const pfFill = st.pf === Infinity ? 100 : Math.min(st.pf / 3, 1) * 100;


  return (
    <div style={{ display: "grid", gap: 16, gridTemplateColumns: "minmax(0, 1fr)" }}>
      <div className="g7">
        <Kpi icon="list" accent="#2563EB" label="Total trades" value={st.total}
          sub={`${st.count} closed · ${st.open} open`} viz={<MiniColumns vals={perDay.slice(-12)} color="#2563EB" />} />
        <Kpi icon="target" accent="#10B981" label="Win rate" value={st.winRate.toFixed(1) + "%"} color="var(--green)"
          sub={<><b style={{ color: "var(--green)" }}>{st.wins}W</b><span>·</span><b style={{ color: "var(--red)" }}>{st.losses}L</b></>}
          viz={<MiniRing pct={st.winRate} color="#10B981" />} />
        <Kpi icon="bars" accent="#6366F1" label="Profit factor" value={st.pf === Infinity ? "∞" : st.pf.toFixed(2)}
          sub={<Pillish color={pfTone[0]} bg={pfTone[1]}>{pfTone[2]}</Pillish>}
          footer={
            <div aria-hidden="true" style={{ position: "relative", height: 5, borderRadius: 5, background: "var(--track)", marginTop: 10 }}>
              <div style={{ height: 5, borderRadius: 5, width: `${pfFill}%`, background: pfTone[0] }} />
              <i style={{ position: "absolute", left: `${(1 / 3) * 100}%`, top: -3, width: 2, height: 11, borderRadius: 2, background: "var(--faint)" }} />
            </div>
          } />
        <Kpi icon="rupee" accent={st.net >= 0 ? "#10B981" : "#F43F5E"} label="Total P&L" value={sg(st.net)} color={pnlColor(st.net)}
          sub={<span>Avg <b className="mono" style={{ color: pnlColor(st.expectancy) }}>{sg(st.expectancy)}</b> per trade</span>}
          footer={<div style={{ marginTop: 8 }}><Spark fluid h={26} vals={eqSeries} color={st.net >= 0 ? "#10B981" : "#F43F5E"} /></div>} />
        <Kpi icon="percent" accent="#14B8A6" label="Expectancy" value={sg(st.expectancy)} color={pnlColor(st.expectancy)}
          sub={<span>Win <b className="mono" style={{ color: "var(--green)" }}>{inr(avgWinV)}</b> · Loss <b className="mono" style={{ color: "var(--red)" }}>{inr(avgLossV)}</b></span>} />
        <Kpi icon="swap" accent="#8B5CF6" label="Avg R:R" value={st.rrs.length ? st.avgRR.toFixed(2) : "–"}
          sub={st.rrs.length ? <span>Median <b className="mono" style={{ color: "var(--ink)" }}>{medianR.toFixed(2)}R</b></span> : <span>Add a stop-loss to see it</span>} />
        <Kpi icon="flame" accent="#F59E0B" label="Best streak" value={st.bestStreak + "W"} color="var(--blue)"
          sub={<span>Now <b style={{ color: curStreak.type === "W" ? "var(--green)" : curStreak.type === "L" ? "var(--red)" : "var(--ink)" }}>{curStreak.n}{curStreak.type}</b> · Worst <b style={{ color: "var(--red)" }}>{worstLoss}L</b></span>} />
      </div>

      <OpenPositions trades={trades} onOpen={onOpen} />

      <div className="g-eq">
        <section className="card" style={{ padding: 22, display: "flex", flexDirection: "column", minWidth: 0 }}><EquityCurve closed={st.closed} /></section>
        <section className="card" style={{ padding: 22, display: "flex", flexDirection: "column" }}><div className="ttl" style={{ marginBottom: 6 }}>Outcome split</div><Donut closed={st.closed} /></section>
      </div>

      <div className="g3">
        <section className="card" style={{ padding: 22, display: "flex", flexDirection: "column", minWidth: 0 }}><DailyPnl closed={st.closed} /></section>
        <section className="card" style={{ padding: 22, display: "flex", flexDirection: "column", minWidth: 0 }}><WinRateByDay closed={st.closed} /></section>
        <section className="card" style={{ padding: 22, display: "flex", flexDirection: "column", minWidth: 0 }}><RDistribution closed={st.closed} /></section>
      </div>

      <section className="card" style={{ padding: 22, minWidth: 0 }}><HourPerformance closed={st.closed} /></section>

      <StockMirror
        winners={winners}
        losers={losers}
        controls={
          <>
            <div style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, color: "var(--muted)", fontWeight: 500 }}>Trades per stock
              <Seg label="Number of trades per stock" value={range} onChange={setRange} options={TRADE_RANGES} />
            </div>
            <span aria-hidden="true" style={{ width: 1, height: 22, background: "var(--line)" }} />
            <Seg label="Number of stocks to show" value={limit} onChange={setLimit} options={[{ v: 10, l: "Top 10" }, { v: 20, l: "Top 20" }, { v: 999, l: "All" }]} />
          </>
        }
      />

      <div className="g-rt">
        <RecentTrades trades={trades} onOpen={onOpen} onViewAll={onHistory} />
        <div style={{ display: "grid", gap: 16, alignContent: "start", minWidth: 0 }}>
          <Scorecard st={st} />
          <TodayCard st={st} today={today} bestDay={bestDay} topStrat={topStrat} />
        </div>
      </div>

      <div className="g-sp">
        <StrategyPerformance st={st} />
        <PsychologyCard closed={st.closed} />
      </div>

      <div style={{ borderTop: "1px solid var(--line)", marginTop: 8, paddingTop: 18, display: "flex", justifyContent: "flex-end", gap: 8 }}>
        {confirmClear
          ? <><span style={{ fontSize: 13, alignSelf: "center", color: "var(--muted)" }}>Delete all {trades.length} trades?</span><button className="btn danger" onClick={() => { onClear(); setConfirmClear(false); }}>Yes, clear</button><button className="btn" onClick={() => setConfirmClear(false)}>Cancel</button></>
          : <button className="link" style={{ color: "var(--muted)", fontWeight: 500 }} onClick={() => setConfirmClear(true)}>Clear all trades</button>}
      </div>
    </div>
  );
}

/* ------------------------------ trade history ------------------------------ */
const HIST_W = ["5%", "13%", "17%", "8%", "6.5%", "4%", "5%", "6%", "6%", "8%", "7%", "5.5%", "9%"];

function MeterBar({ frac, color, marker }) {
  return (
    <div aria-hidden="true" style={{ position: "relative", height: 5, borderRadius: 5, background: "var(--track)" }}>
      <div style={{ width: `${clamp(frac * 100, 0, 100)}%`, height: 5, borderRadius: 5, background: color }} />
      {marker != null && <i style={{ position: "absolute", left: `${marker * 100}%`, top: -3, width: 2, height: 11, borderRadius: 2, background: "var(--faint)" }} />}
    </div>
  );
}

function MiniCols({ vals, color, h = 22 }) {
  const mx = Math.max(1, ...vals);
  return (
    <div aria-hidden="true" style={{ display: "flex", alignItems: "flex-end", gap: 3, height: h }}>
      {vals.map((v, i) => <i key={i} style={{ flex: 1, height: Math.round(h * 0.3 + (v / mx) * h * 0.7), borderRadius: 3, background: color, opacity: i === vals.length - 1 ? 1 : 0.4 }} />)}
    </div>
  );
}

function HistTile({ icon, accent, label, value, color, sub, extra }) {
  // a tile without a description line gives that space to its visual, so every tile keeps the same height
  const hasSub = sub != null && sub !== false && sub !== "";
  const visH = hasSub ? 22 : 49;
  return (
    <div style={{ padding: "12px 14px 13px", borderRadius: 14, border: "1px solid var(--line)", background: `linear-gradient(135deg, color-mix(in srgb, ${accent} 10%, transparent), var(--soft) 68%)`, minWidth: 0, display: "flex", flexDirection: "column" }}>
      {/* icon and label on the left, the main figure in the top-right corner */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, minHeight: 28 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <span aria-hidden="true" style={{ width: 24, height: 24, borderRadius: 8, display: "grid", placeItems: "center", background: `color-mix(in srgb, ${accent} 16%, transparent)`, color: accent, flex: "none" }}>{icon}</span>
          <span style={{ fontSize: 11.5, fontWeight: 600, color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{label}</span>
        </div>
        <div className="mono" style={{ fontSize: 19, fontWeight: 700, letterSpacing: "-0.03em", lineHeight: 1.1, color: color || "var(--ink)", whiteSpace: "nowrap", flex: "none" }}>{value}</div>
      </div>
      <div style={{ marginTop: 12, height: visH, display: "flex", alignItems: "center" }}>
        <div style={{ width: "100%" }}>{typeof extra === "function" ? extra(visH) : extra}</div>
      </div>
      {hasSub && <div style={{ fontSize: 12.5, fontWeight: 500, color: "var(--muted)", marginTop: 10, minHeight: 17, letterSpacing: "0.005em", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{sub}</div>}
    </div>
  );
}

const HTD = (extra, edge) => ({ padding: edge === "l" ? "0 12px 0 22px" : edge === "r" ? "0 22px 0 12px" : "0 12px", height: 52, fontSize: 13, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", ...extra });
const HNUM = { textAlign: "right", fontVariantNumeric: "tabular-nums" };

/* one memoised row: it only re-renders when its own trade changes, so filtering and typing stay quick */
const HistRow = memo(function HistRow({ t, n, onOpen }) {
  const p = pnlOf(t), pc = pctOf(t), rr = rrOf(t);
              const hasM = t.mistake && t.mistake !== "None";
              return (
                <tr key={t.id} className="row" tabIndex={0} onClick={() => onOpen(t)} onKeyDown={(e) => e.key === "Enter" && onOpen(t)}>
                  <td className="mono" style={HTD({ color: "var(--muted)", fontWeight: 600, overflow: "visible", textOverflow: "clip" }, "l")}>#{n}</td>
                  <td className="mono" style={HTD({ color: "var(--muted)" })} title={dayOf(t) !== t.date ? `Closed on ${fmtDate(dayOf(t))}` : undefined}>{fmtDate(t.date)} {t.time || ""}</td>
                  <td style={HTD({})}><WithLogo symbol={t.symbol}><span className="link">{t.symbol}</span></WithLogo>{(t.images || []).length > 0 && <span title={`${t.images.length} screenshots`} style={{ marginLeft: 6, color: "var(--faint)", verticalAlign: "-2px" }}><Ico d={I.image} size={13} /></span>}</td>
                  <td style={HTD({})}>{t.strategy}</td>
                  <td style={HTD({})}>
                    {p == null ? <span className="tag" style={{ background: "rgba(37,99,235,.12)", color: "var(--blue)" }}>OPEN</span>
                      : <span className="tag" style={{ background: p > 0 ? "var(--greenBg)" : p < 0 ? "var(--redBg)" : "var(--track)", color: pnlColor(p) }}>{p > 0 ? "WIN" : p < 0 ? "LOSS" : "FLAT"}</span>}
                  </td>
                  <td style={HTD({ color: t.side === "BUY" ? "var(--green)" : "var(--red)" })} aria-label={t.side === "BUY" ? "Long" : "Short"} title={t.side === "BUY" ? "Long" : "Short"}><Ico d={t.side === "BUY" ? I.up : I.down} size={15} /></td>
                  <td className="mono" style={HTD(HNUM)}>{t.qty}</td>
                  <td className="mono" style={HTD(HNUM)}>{t.entry}</td>
                  <td className="mono" style={HTD(HNUM)}>{t.exit == null ? "–" : t.exit}</td>
                  <td className="mono" style={HTD({ ...HNUM, fontWeight: 700, color: pnlColor(p) })}>{p == null ? <RunningCell t={t} /> : sg(p)}</td>
                  <td className="mono" style={HTD({ ...HNUM, color: pnlColor(pc) })}>{pc == null ? <RunningCell t={t} pct /> : (pc >= 0 ? "+" : "-") + Math.abs(pc).toFixed(2) + "%"}</td>
                  <td className="mono" style={HTD({ ...HNUM, color: pnlColor(rr) })}>{rr == null ? "–" : (rr >= 0 ? "+" : "-") + Math.abs(rr).toFixed(2)}</td>
                  <td style={HTD({ color: hasM ? "var(--ink)" : "var(--faint)" }, "r")}>{hasM ? t.mistake : "–"}</td>
                </tr>
              );
});

function History({ trades, cfg, today, onOpen }) {
  const [q, setQ] = useState("");
  const dq = useDeferredValue(q); // typing stays instant, the long list follows a moment later
  const [res, setRes] = useState("all");
  const [strat, setStrat] = useState("All");
  const [mis, setMis] = useState("All");
  const [period, setPeriod] = useState("all");
  const [sort, setSort] = useState({ k: "date", dir: "asc" }); // oldest first, so the list starts at #1
  const [boxRef, { w: boxW }] = useBox({ w: 1400, h: 600 });
  const narrow = boxW < 1180; // below this the table scrolls sideways instead of squeezing

  // permanent trade numbers: oldest trade is #1, whatever the sort or filter
  const numById = useMemo(() => {
    const m = {};
    [...trades].sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")) || a.id - b.id).forEach((t, i) => { m[t.id] = i + 1; });
    return m;
  }, [trades]);

  const cutoff = useMemo(() => {
    if (period === "all") return null;
    if (period === "month") return today.slice(0, 8) + "01";
    return shiftDay(today, period === "7" ? -6 : -29); // today is one of the 7 or 30 days
  }, [period, today]);

  const rows = useMemo(() => {
    const list = trades.filter((t) => {
      if (dq && !t.symbol.toLowerCase().includes(dq.trim().toLowerCase())) return false;
      if (strat !== "All" && t.strategy !== strat) return false;
      const hasMis = !!t.mistake && t.mistake !== "None";
      if (mis === "None" ? hasMis : mis === "Any" ? !hasMis : mis !== "All" && t.mistake !== mis) return false;
      if (cutoff && dayOf(t) < cutoff) return false; // by the day it was closed, like the P&L
      const p = pnlOf(t);
      if (res === "win" && !(p > 0)) return false;
      if (res === "loss" && !(p < 0)) return false;
      if (res === "open" && p != null) return false;
      return true;
    });
    const val = {
      date: (t) => t.date + (t.time || ""),
      pnl: (t) => (pnlOf(t) == null ? -Infinity : pnlOf(t)),
      r: (t) => (rrOf(t) == null ? -Infinity : rrOf(t)),
      qty: (t) => t.qty,
    }[sort.k];
    const dir = sort.dir === "asc" ? 1 : -1;
    return list.sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : a.id - b.id) * dir; });
  }, [trades, dq, res, strat, mis, cutoff, sort]);

  // summary of whatever is currently listed
  const fs = useMemo(() => computeStats(rows), [rows]);
  const closedRows = useMemo(() => rows.filter((t) => t.exit != null), [rows]);
  const bestT = useMemo(() => closedRows.reduce((a, t) => (!a || pnlOf(t) > pnlOf(a) ? t : a), null), [closedRows]);
  const worstT = useMemo(() => closedRows.reduce((a, t) => (!a || pnlOf(t) < pnlOf(a) ? t : a), null), [closedRows]);
  const perDay = useMemo(() => { const m = {}; closedRows.forEach((t) => { m[t.date] = (m[t.date] || 0) + 1; }); return Object.keys(m).sort().map((d) => m[d]).slice(-24); }, [closedRows]);
  const eqSeries = useMemo(() => { let r = 0; return [...closedRows].sort(byBooked).map((t) => (r += pnlOf(t))); }, [closedRows]);

  // Only the rows near the screen are built (the rest is empty space of the same height),
  // so opening the tab and scrolling cost the same whether there are 300 trades or 30,000.
  const tbodyRef = useRef(null);
  const [rowH, setRowH] = useState(53);
  const [range, setRange] = useState({ a: 0, b: 40 });
  const OVERSCAN = 10;
  const update = useCallback(() => {
    const el = tbodyRef.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    const first = Math.max(0, Math.floor(-top / rowH) - OVERSCAN);
    const last = Math.min(rows.length, Math.ceil((window.innerHeight - top) / rowH) + OVERSCAN);
    setRange((r) => (r.a === first && r.b === last ? r : { a: first, b: last }));
  }, [rows.length, rowH]);
  useEffect(() => {
    let raf = 0;
    const onScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(update); };
    update();
    // capture listens to the page and to any scrolling box this page is placed in (for example a dashboard layout)
    document.addEventListener("scroll", onScroll, { passive: true, capture: true });
    window.addEventListener("resize", onScroll);
    return () => { cancelAnimationFrame(raf); document.removeEventListener("scroll", onScroll, { capture: true }); window.removeEventListener("resize", onScroll); };
  }, [update, boxW]);
  useEffect(() => {
    const r = tbodyRef.current && tbodyRef.current.querySelector("tr.row");
    if (r) { const h = r.getBoundingClientRect().height; if (h > 0 && Math.abs(h - rowH) > 0.5) setRowH(h); }
  });

  const active = q || res !== "all" || strat !== "All" || mis !== "All" || period !== "all";
  const toggleSort = (k) => setSort((o) => (o.k === k ? { k, dir: o.dir === "desc" ? "asc" : "desc" } : { k, dir: "desc" }));
  const ctl = { height: 38, borderRadius: 999, border: "1px solid var(--line)", background: "var(--card)", padding: "0 16px", fontSize: 13, fontWeight: 600, color: "var(--ink)" };

  const Th = ({ label, k, align, edge }) => {
    const on = k && sort.k === k;
    return (
      <th style={{ textAlign: align || "left", padding: edge === "l" ? "0 12px 0 22px" : edge === "r" ? "0 22px 0 12px" : "0 12px", height: 44, position: "sticky", top: 0, zIndex: 2, background: "var(--soft)", whiteSpace: "nowrap", borderBottom: "1px solid var(--line)", borderTop: "1px solid var(--line)" }}>
        {k ? (
          <button onClick={() => toggleSort(k)} aria-label={`Sort by ${label}`} style={{ border: 0, background: "none", padding: 0, font: "inherit", letterSpacing: "inherit", textTransform: "inherit", color: on ? "var(--ink)" : "inherit", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4 }}>
            {label}<span aria-hidden="true" style={{ fontSize: 9, opacity: on ? 1 : 0.3 }}>{on ? (sort.dir === "desc" ? "▼" : "▲") : "▼"}</span>
          </button>
        ) : label}
      </th>
    );
  };

  return (
    <section ref={boxRef} className="card" style={{ overflow: "clip", minWidth: 0 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between", padding: "20px 22px 18px" }}>
        <div className="ttl">Trade history · {active ? `${rows.length} of ${trades.length}` : trades.length}</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
          {active && <button className="link" onClick={() => { setQ(""); setRes("all"); setStrat("All"); setMis("All"); setPeriod("all"); }}>Clear filters</button>}
          <div style={{ position: "relative" }}>
            <span aria-hidden="true" style={{ position: "absolute", left: 14, top: 10, color: "var(--faint)" }}><Ico d={<><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4-4" /></>} size={16} /></span>
            <input aria-label="Search symbol" placeholder="Search symbol" value={q} onChange={(e) => setQ(e.target.value)} style={{ ...ctl, paddingLeft: 38, width: 240, fontWeight: 500 }} />
          </div>
          <Pick label="Result" height={38} value={res} onChange={setRes} options={[{ v: "all", l: "All results" }, { v: "win", l: "Wins", color: "#10B981" }, { v: "loss", l: "Losses", color: "#F43F5E" }, { v: "open", l: "Open", color: "#2563EB" }]} />
          <Pick label="Period" height={38} value={period} onChange={setPeriod} options={[{ v: "all", l: "All time" }, { v: "7", l: "Last 7 days" }, { v: "30", l: "Last 30 days" }, { v: "month", l: "This month" }]} />
          <Pick label="Strategy" height={38} value={strat} onChange={setStrat} options={[{ v: "All", l: "All strategies" }, ...cfg.strategies.map((x) => ({ v: x, l: x }))]} />
          <Pick label="Mistake" height={38} align="right" value={mis} onChange={setMis} options={[{ v: "All", l: "All mistakes" }, { v: "Any", l: "Any mistake" }, { v: "None", l: "No mistake" }, ...cfg.mistakes.filter((m) => m !== "None").map((x) => ({ v: x, l: x }))]} />
        </div>
      </div>

      <div style={{ padding: "0 22px 16px", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12 }}>
        <HistTile icon={<Ico d={K_ICONS.list} size={14} />} accent="#2563EB" label="Trades" value={fs.total}
          sub={fs.open ? `${fs.open} still open` : null}
          extra={(h) => <div style={{ height: h, display: "flex", alignItems: "flex-end" }}><div style={{ width: "100%" }}><MiniCols vals={perDay} color="#2563EB" h={30} /></div></div>} />
        <HistTile icon={<Ico d={K_ICONS.rupee} size={14} />} accent={fs.net >= 0 ? "#10B981" : "#F43F5E"} label="Net P&L" value={sg(fs.net)} color={pnlColor(fs.net)}
          sub={fs.count ? <>Avg <b className="mono" style={{ color: pnlColor(fs.expectancy), fontWeight: 600 }}>{sg(fs.expectancy)}</b> per trade</> : "–"}
          extra={<Spark fluid h={22} vals={eqSeries} color={fs.net >= 0 ? "#10B981" : "#F43F5E"} />} />
        <HistTile icon={<Ico d={K_ICONS.target} size={14} />} accent="#6366F1" label="Win rate" value={fs.count ? fs.winRate.toFixed(1) + "%" : "–"}
          sub={fs.count ? <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><b style={{ color: "var(--green)" }}>{fs.wins}W</b><b style={{ color: "var(--red)" }}>{fs.losses}L</b></div> : "–"}
          extra={fs.count ? (
            <div aria-hidden="true" style={{ display: "flex", height: 5, borderRadius: 5, overflow: "hidden", background: "var(--track)" }}>
              <div style={{ width: `${(fs.wins / fs.count) * 100}%`, background: "#10B981" }} />
              <div style={{ width: `${(fs.losses / fs.count) * 100}%`, background: "#F43F5E" }} />
            </div>
          ) : null} />
        <HistTile icon={<Ico d={K_ICONS.swap} size={14} />} accent="#8B5CF6" label="Avg R:R" value={fs.rrs.length ? fs.avgRR.toFixed(2) + "R" : "–"}
          sub={fs.rrs.length ? <>Across <b style={{ color: "var(--ink)", fontWeight: 600 }}>{fs.rrs.length}</b> trades with a stop</> : "No stop-loss set"}
          extra={fs.rrs.length ? <MeterBar frac={fs.avgRR / 2} color="#8B5CF6" marker={0.5} /> : null} />
        <HistTile icon={<Ico d={I.up} size={14} />} accent="#10B981" label="Best trade" value={bestT ? sg(pnlOf(bestT)) : "–"} color="var(--green)"
          sub={bestT ? <><b style={{ color: "var(--ink)", fontWeight: 600 }}><WithLogo symbol={bestT.symbol} /></b><span style={{ color: "var(--faint)", margin: "0 7px" }}>·</span><span className="mono" title={fmtDate(bestT.date)} style={{ fontSize: 12 }}>{fmtDate(bestT.date).slice(0, 5)}</span></> : "–"}
          extra={bestT ? <MeterBar frac={Math.abs(pnlOf(bestT)) / Math.max(Math.abs(pnlOf(bestT)), Math.abs(pnlOf(worstT)) || 1)} color="#10B981" /> : null} />
        <HistTile icon={<Ico d={I.down} size={14} />} accent="#F43F5E" label="Worst trade" value={worstT ? sg(pnlOf(worstT)) : "–"} color={worstT && pnlOf(worstT) < 0 ? "var(--red)" : "var(--ink)"}
          sub={worstT ? <><b style={{ color: "var(--ink)", fontWeight: 600 }}><WithLogo symbol={worstT.symbol} /></b><span style={{ color: "var(--faint)", margin: "0 7px" }}>·</span><span className="mono" title={fmtDate(worstT.date)} style={{ fontSize: 12 }}>{fmtDate(worstT.date).slice(0, 5)}</span></> : "–"}
          extra={worstT ? <MeterBar frac={Math.abs(pnlOf(worstT)) / Math.max(Math.abs(pnlOf(bestT)) || 1, Math.abs(pnlOf(worstT)))} color="#F43F5E" /> : null} />
      </div>

      <div style={narrow ? { overflowX: "auto" } : undefined}>
        <table style={{ tableLayout: "fixed", minWidth: narrow ? 1180 : undefined }}>
          <colgroup>{HIST_W.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
          <thead>
            <tr style={{ fontSize: 11, fontWeight: 600, letterSpacing: ".06em", textTransform: "uppercase", color: "var(--muted)" }}>
              <Th label="No." k="date" edge="l" /><Th label="Date" k="date" /><Th label="Symbol" /><Th label="Strategy" /><Th label="Status" /><Th label="Side" />
              <Th label="Qty" k="qty" align="right" /><Th label="Entry" align="right" /><Th label="Exit" align="right" />
              <Th label="Return" k="pnl" align="right" /><Th label="%" align="right" /><Th label="R:R" k="r" align="right" /><Th label="Mistake" edge="r" />
            </tr>
          </thead>
          <tbody ref={tbodyRef}>
            {range.a > 0 && <tr aria-hidden="true" style={{ height: range.a * rowH }}><td colSpan={13} style={{ padding: 0, border: 0 }} /></tr>}
            {rows.slice(range.a, range.b).map((t) => <HistRow key={t.id} t={t} n={numById[t.id]} onOpen={onOpen} />)}
            {range.b < rows.length && <tr aria-hidden="true" style={{ height: (rows.length - range.b) * rowH }}><td colSpan={13} style={{ padding: 0, border: 0 }} /></tr>}
            {!rows.length && <tr><td colSpan={13} style={{ textAlign: "center", color: "var(--muted)", padding: 56, fontSize: 13 }}>{trades.length ? "No trades match these filters." : "No trades yet. Use New trade to log your first one."}</td></tr>}
          </tbody>
        </table>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between", padding: "12px 22px", borderTop: "1px solid var(--line)", background: "var(--soft)" }}>
        <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{rows.length ? <>All <b className="mono" style={{ color: "var(--ink)" }}>{rows.length}</b> {rows.length === 1 ? "trade" : "trades"} shown</> : "No trades to show"}</span>
        {rows.length > 12 && <button className="btn" onClick={() => boxRef.current && boxRef.current.scrollIntoView({ behavior: "smooth", block: "start" })} style={{ height: 32, padding: "0 14px" }}>↑ Back to top</button>}
      </div>
    </section>
  );
}

/* styled replacement for the browser's <select>: a pill button that opens a rounded menu */
function Pick({ label, value, options, onChange, searchable, height = 36, menuWidth, style, align = "left", limit }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const cur = options.find((o) => o.v === value) || options[0];
  const k = q.trim().toLowerCase();
  const found = searchable && k ? options.filter((o) => `${o.l} ${o.hint || ""}`.toLowerCase().includes(k)) : options;
  const list = limit ? found.slice(0, k ? Math.max(limit, 100) : limit) : found;
  const close = () => { setOpen(false); setQ(""); };
  const move = (e, dir) => {
    e.preventDefault();
    const items = [...e.currentTarget.closest("[role=listbox]").querySelectorAll("[role=option]")];
    const i = items.indexOf(document.activeElement);
    const n = items[(i + dir + items.length) % items.length];
    if (n) n.focus();
  };
  return (
    <div style={{ position: "relative", display: "inline-block", minWidth: 0, ...(style && style.width ? { width: style.width } : null) }}
      onKeyDown={(e) => { if (e.key === "Escape" && open) { e.stopPropagation(); close(); } }}>
      <button type="button" aria-haspopup="listbox" aria-expanded={open} aria-label={label} onClick={() => setOpen((o) => !o)}
        style={{ height, width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, borderRadius: 999, border: `1px solid ${open ? "var(--blue)" : "var(--line)"}`, background: "var(--card)", padding: "0 12px 0 14px", fontSize: 13, fontWeight: 600, color: "var(--ink)", whiteSpace: "nowrap", ...style }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          {cur && cur.symbol && <StockBadge name={cur.symbol} small />}
          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{cur ? cur.l : ""}</span>
        </span>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" style={{ flex: "none", color: "var(--muted)", transform: open ? "rotate(180deg)" : "none", transition: "transform .15s" }}><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <>
          <div onClick={close} style={{ position: "fixed", inset: 0, zIndex: 30 }} />
          <div role="listbox" aria-label={label} style={{ position: "absolute", top: "calc(100% + 6px)", [align]: 0, zIndex: 31, minWidth: "100%", width: menuWidth || "max-content", maxWidth: "min(92vw, 420px)", padding: 5, borderRadius: 16, background: "var(--card)", border: "1px solid var(--line)", boxShadow: "0 12px 32px rgba(15,23,42,.18)" }}>
            {searchable && (
              <input autoFocus aria-label="Search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); const f = e.currentTarget.parentElement.querySelector("[role=option]"); if (f) f.focus(); } }}
                style={{ width: "100%", height: 34, borderRadius: 999, border: "1px solid var(--line)", background: "var(--soft)", padding: "0 12px", fontSize: 13, marginBottom: 4, color: "var(--ink)" }} />
            )}
            <div style={{ maxHeight: 264, overflowY: "auto" }}>
              {list.map((o) => {
                const on = o.v === value;
                return (
                  <button key={String(o.v)} type="button" role="option" aria-selected={on} autoFocus={!searchable && on}
                    onClick={() => { onChange(o.v); close(); }}
                    onKeyDown={(e) => { if (e.key === "ArrowDown") move(e, 1); else if (e.key === "ArrowUp") move(e, -1); }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = "var(--soft)"; }} onMouseLeave={(e) => { e.currentTarget.style.background = on ? "var(--soft)" : "transparent"; }}
                    onFocus={(e) => { e.currentTarget.style.background = "var(--soft)"; }} onBlur={(e) => { e.currentTarget.style.background = on ? "var(--soft)" : "transparent"; }}
                    style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", textAlign: "left", border: 0, borderRadius: 10, padding: "8px 11px", background: on ? "var(--soft)" : "transparent", color: "var(--ink)", fontSize: 13 }}>
                    {o.color && <i style={{ width: 8, height: 8, borderRadius: 8, background: o.color, flex: "none" }} />}
                    {o.symbol && <StockBadge name={o.symbol} />}
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: "block", fontWeight: on ? 700 : 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{o.l}</span>
                      {o.hint && <span className="mono" style={{ display: "block", fontSize: 11.5, color: "var(--muted)", marginTop: 1 }}>{o.hint}</span>}
                    </span>
                    {on && <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" style={{ flex: "none", color: "var(--blue)" }}><path d="M2.5 7.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>}
                  </button>
                );
              })}
              {!list.length && <div style={{ padding: "12px 11px", fontSize: 12.5, color: "var(--muted)" }}>Nothing found</div>}
              {list.length < found.length && <div style={{ padding: "8px 11px 4px", fontSize: 11.5, color: "var(--faint)" }}>Showing {list.length} of {found.length}. Type to search all.</div>}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/* ----------------------------------- notes ----------------------------------- */
const NOTE_TAGS = [
  { k: "Market view", c: "#2563EB" },
  { k: "Lesson", c: "#F59E0B" },
  { k: "Rule", c: "#8B5CF6" },
  { k: "Idea", c: "#14B8A6" },
  { k: "Review", c: "#EC4899" },
];
const tagColor = (k) => (NOTE_TAGS.find((t) => t.k === k) || { c: "#64748B" }).c;
const NOTE_TEMPLATES = [
  { name: "Pre-market plan", hint: "View, levels, setups, rules", tag: "Market view", text: "Market view:\n\nLevels to watch:\n\nSetups I will take:\n\nRules for today:\n" },
  { name: "Post-trade review", hint: "What worked, what to fix", tag: "Review", text: "What I did:\n\nWhat went well:\n\nWhat to fix:\n\nLesson:\n" },
  { name: "Weekly review", hint: "Best and worst, patterns", tag: "Review", text: "Best trade:\n\nWorst trade:\n\nPattern I noticed:\n\nOne change for next week:\n" },
];
const NOTE_ICONS = {
  pin: <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />,
  edit: <path d="M4 20h4l10.5-10.5-4-4L4 16v4zM13.5 6.5l4 4" />,
  trash: <path d="M5 7h14M10 11v6M14 11v6M6 7l1 12h10l1-12M9 7V4h6v3" />,
};

/* type picker: five small pills that always fit on one line */
function TagPicker({ value, onChange }) {
  return (
    <div role="group" aria-label="Note type" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {NOTE_TAGS.map((t) => {
        const on = value === t.k;
        return (
          <button key={t.k} type="button" aria-pressed={on} onClick={() => onChange(t.k)}
            style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 10px", borderRadius: 999, fontSize: 12, fontWeight: 600, whiteSpace: "nowrap",
              border: `1px solid ${on ? t.c : "var(--line)"}`, background: on ? `color-mix(in srgb, ${t.c} 14%, transparent)` : "var(--card)", color: on ? t.c : "var(--muted)" }}>
            <i style={{ width: 7, height: 7, borderRadius: 7, background: t.c }} />{t.k}
          </button>
        );
      })}
    </div>
  );
}

function NoteForm({ init, trades, numById, onSave, onCancel, compact }) {
  const [v, setV] = useState({ title: "", tag: "Market view", text: "", tradeId: "", pinned: false, ...init });
  const ref = useRef(null);
  const set = (k, x) => setV((o) => ({ ...o, [k]: x }));
  const options = useMemo(() => [...trades].sort((a, b) => (b.date + (b.time || "")).localeCompare(a.date + (a.time || "")) || b.id - a.id), [trades]);
  const save = () => { if (!v.text.trim() && !v.title.trim()) { ref.current && ref.current.focus(); return; } onSave({ ...v, title: v.title.trim(), text: v.text.trim(), tradeId: v.tradeId === "" ? null : Number(v.tradeId) }); };
  const ctl = { height: 38, borderRadius: 999, border: "1px solid var(--line)", background: "var(--soft)", padding: "0 14px", fontSize: 13, color: "var(--ink)", width: "100%", minWidth: 0 };

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 8 }}>
        <input aria-label="Title" placeholder="Title (optional)" maxLength={120} value={v.title} onChange={(e) => set("title", e.target.value)} style={{ ...ctl, fontWeight: 600 }} />
        <button type="button" aria-pressed={v.pinned} aria-label={v.pinned ? "Unpin note" : "Pin note to the top"} title={v.pinned ? "Pinned" : "Pin to top"} onClick={() => set("pinned", !v.pinned)}
          style={{ width: 38, height: 38, borderRadius: 19, display: "grid", placeItems: "center", border: `1px solid ${v.pinned ? "rgba(245,158,11,.55)" : "var(--line)"}`, background: v.pinned ? "rgba(245,158,11,.16)" : "var(--soft)", color: v.pinned ? "#D97706" : "var(--muted)" }}>
          <Ico d={NOTE_ICONS.pin} size={16} fill={v.pinned ? "currentColor" : "none"} />
        </button>
      </div>
      <TagPicker value={v.tag} onChange={(x) => set("tag", x)} />
      <div className="field">
        <textarea ref={ref} aria-label="Note" rows={compact ? 5 : 8} maxLength={10000} value={v.text} onChange={(e) => set("text", e.target.value)} autoFocus={compact}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } }}
          placeholder="Market view, lessons from today, rules to follow tomorrow…" style={{ lineHeight: 1.55, resize: "vertical" }} />
      </div>
      <Pick label="Link to a trade" searchable limit={40} height={38} menuWidth={340} value={v.tradeId} onChange={(x) => set("tradeId", x)} style={{ width: "100%", background: "var(--soft)" }}
        options={[{ v: "", l: "No linked trade" }, ...options.map((t) => ({ v: String(t.id), symbol: t.symbol, l: `#${numById[t.id]}  ${t.symbol}`, hint: `${fmtDate(t.date)}${pnlOf(t) != null ? "  ·  " + sg(pnlOf(t)) : ""}` }))]} />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", paddingTop: 2 }}>
        <span style={{ fontSize: 11.5, color: "var(--faint)" }}>{onCancel ? "Ctrl + Enter saves" : `${v.text.length} characters · Ctrl + Enter saves`}</span>
        <div style={{ display: "flex", gap: 8 }}>
          {onCancel && <button className="btn" onClick={onCancel}>Cancel</button>}
          <button className="btn primary" onClick={save}>{onCancel ? "Save changes" : "Save note"}</button>
        </div>
      </div>
    </div>
  );
}

function NoteCard({ n, trade, num, onEdit, onPin, onDelete, example }) {
  const [more, setMore] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const long = n.text.length > 280 || n.text.split("\n").length > 6;
  const icon = { width: 30, height: 30, borderRadius: 9, border: "1px solid var(--line)", background: "var(--card)", color: "var(--muted)", display: "grid", placeItems: "center" };
  const col = tagColor(n.tag);
  const p = trade ? pnlOf(trade) : null;
  const words = n.text.trim() ? n.text.trim().split(/\s+/).length : 0;
  return (
    <article className="card" style={{ padding: "16px 18px 14px 24px", position: "relative", overflow: "hidden", ...(example ? { borderStyle: "dashed" } : null) }}>
      {/* coloured edge for the note type, clipped by the rounded corners */}
      <span aria-hidden="true" style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 5, background: col }} />
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontSize: 11, fontWeight: 700, padding: "2px 9px", borderRadius: 999, color: col, background: `color-mix(in srgb, ${col} 14%, transparent)` }}>{n.tag || "Note"}</span>
            {n.pinned && <span title="Pinned" style={{ color: "#F59E0B", display: "inline-flex" }}><Ico d={NOTE_ICONS.pin} size={14} fill="currentColor" /></span>}
            <span className="mono" style={{ fontSize: 11.5, color: "var(--muted)" }}>{fmtDate(n.date)}{n.time ? ` · ${n.time}` : ""}</span>
          </div>
          {n.title && <h3 style={{ margin: "9px 0 0", fontSize: 15.5, fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.3 }}>{n.title}</h3>}
        </div>
        {example ? (
          <span style={{ flex: "none", fontSize: 10.5, fontWeight: 700, letterSpacing: ".07em", textTransform: "uppercase", padding: "3px 10px", borderRadius: 999, background: "var(--track)", color: "var(--muted)" }}>Example</span>
        ) : (
          <div style={{ display: "flex", gap: 6, flex: "none" }}>
            {confirm ? (
              <>
                <button className="btn danger" style={{ height: 30, padding: "0 12px", fontSize: 12 }} onClick={onDelete}>Delete</button>
                <button className="btn" style={{ height: 30, padding: "0 12px", fontSize: 12 }} onClick={() => setConfirm(false)}>Keep</button>
              </>
            ) : (
              <>
                <button aria-label={n.pinned ? "Unpin note" : "Pin note"} title={n.pinned ? "Unpin" : "Pin to top"} onClick={onPin} style={{ ...icon, color: n.pinned ? "#F59E0B" : icon.color }}><Ico d={NOTE_ICONS.pin} size={14} fill={n.pinned ? "currentColor" : "none"} /></button>
                <button aria-label="Edit note" title="Edit" onClick={onEdit} style={icon}><Ico d={NOTE_ICONS.edit} size={14} /></button>
                <button aria-label="Delete note" title="Delete" onClick={() => setConfirm(true)} style={icon}><Ico d={NOTE_ICONS.trash} size={14} /></button>
              </>
            )}
          </div>
        )}
      </div>

      <div style={{ marginTop: 10, fontSize: 13.5, lineHeight: 1.65, whiteSpace: "pre-wrap", color: "var(--ink)", ...(long && !more ? { display: "-webkit-box", WebkitLineClamp: 6, WebkitBoxOrient: "vertical", overflow: "hidden" } : null) }}>{n.text}</div>
      {long && <button className="link" onClick={() => setMore(!more)} style={{ marginTop: 6, fontSize: 12.5 }}>{more ? "Show less" : "Show more"}</button>}

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginTop: 12, paddingTop: 10, borderTop: "1px solid var(--line)" }}>
        {trade ? (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "4px 12px 4px 5px", borderRadius: 999, background: "var(--soft)", border: "1px solid var(--line)", fontSize: 12 }}>
            <StockBadge name={trade.symbol} small />
            <b>#{num}</b><span>{trade.symbol}</span>
            {p != null && <b className="mono" style={{ color: pnlColor(p) }}>{sg(p)}</b>}
          </span>
        ) : <span style={{ fontSize: 12, color: "var(--faint)" }}>No linked trade</span>}
        <span style={{ fontSize: 11.5, color: "var(--faint)" }}>{words} {words === 1 ? "word" : "words"}</span>
      </div>
    </article>
  );
}

function Notes({ notes, setNotes, trades }) {
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("All");
  const [sort, setSort] = useState("new");
  const [editId, setEditId] = useState(null);
  const [draft, setDraft] = useState(null); // template chosen for the composer
  const [formKey, setFormKey] = useState(0);
  const [tplOpen, setTplOpen] = useState(false);
  const [boxRef, { w: boxW }] = useBox({ w: 1200, h: 600 });
  const split = boxW >= 940;

  const numById = useMemo(() => {
    const m = {};
    [...trades].sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")) || a.id - b.id).forEach((t, i) => { m[t.id] = i + 1; });
    return m;
  }, [trades]);
  const tradeById = useMemo(() => { const m = {}; trades.forEach((t) => { m[t.id] = t; }); return m; }, [trades]);

  const add = (v) => {
    setNotes([{ id: Date.now(), date: todayStr(), time: nowHM(), title: v.title, tag: v.tag, text: v.text, tradeId: v.tradeId, pinned: v.pinned }, ...notes]);
    setDraft(null); setFormKey((k) => k + 1);
  };
  const update = (id, v) => { setNotes(notes.map((n) => (n.id === id ? { ...n, title: v.title, tag: v.tag, text: v.text, tradeId: v.tradeId, pinned: v.pinned } : n))); setEditId(null); };
  const togglePin = (id) => setNotes(notes.map((n) => (n.id === id ? { ...n, pinned: !n.pinned } : n)));
  const remove = (id) => setNotes(notes.filter((n) => n.id !== id));

  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    return notes
      .filter((n) => (tag === "All" || (n.tag || "Note") === tag) && (!k || (n.title || "").toLowerCase().includes(k) || n.text.toLowerCase().includes(k)))
      .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (sort === "new" ? b.id - a.id : a.id - b.id));
  }, [notes, q, tag, sort]);

  const week = notes.filter((n) => n.date >= istISO(6).slice(0, 10)).length;
  const counts = useMemo(() => { const m = {}; notes.forEach((n) => { const t = n.tag || "Note"; m[t] = (m[t] || 0) + 1; }); return m; }, [notes]);
  const ctl = { height: 36, borderRadius: 999, border: "1px solid var(--line)", background: "var(--card)", padding: "0 14px", fontSize: 13, color: "var(--ink)" };

  return (
    <div ref={boxRef} style={{ display: "grid", gridTemplateColumns: split ? "minmax(340px, 400px) minmax(0, 1fr)" : "minmax(0, 1fr)", gap: 20, alignItems: "start" }}>
      {/* composer */}
      <section className="card" style={{ padding: "18px 20px", position: split ? "sticky" : "static", top: 16 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 14 }}>
          <div className="ttl">New note</div>
          <div style={{ position: "relative" }}>
            <button type="button" aria-haspopup="menu" aria-expanded={tplOpen} onClick={() => setTplOpen((o) => !o)} className="btn"
              style={{ height: 32, padding: "0 12px 0 10px", fontSize: 12.5, gap: 7, color: "var(--muted)" }}>
              <Ico d={<path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6" />} size={14} />Templates
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" style={{ transform: tplOpen ? "rotate(180deg)" : "none", transition: "transform .15s" }}><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            {tplOpen && (
              <>
                <div onClick={() => setTplOpen(false)} onKeyDown={() => {}} style={{ position: "fixed", inset: 0, zIndex: 5 }} />
                <div role="menu" aria-label="Note templates" onKeyDown={(e) => { if (e.key === "Escape") setTplOpen(false); }}
                  style={{ position: "absolute", top: "calc(100% + 8px)", right: 0, zIndex: 6, width: 270, padding: 6, borderRadius: 16, background: "var(--card)", border: "1px solid var(--line)", boxShadow: "0 12px 32px rgba(15,23,42,.18)" }}>
                  {[{ name: "Blank note", hint: "Start with an empty page", tag: null }, ...NOTE_TEMPLATES].map((t) => (
                    <button key={t.name} type="button" role="menuitem" autoFocus={t.tag === null}
                      onClick={() => { setDraft(t.tag ? { tag: t.tag, text: t.text, title: t.name } : null); setFormKey((k) => k + 1); setTplOpen(false); }}
                      style={{ display: "flex", alignItems: "center", gap: 11, width: "100%", textAlign: "left", border: 0, borderRadius: 11, padding: "9px 10px", background: "transparent", color: "var(--ink)" }}
                      onMouseEnter={(e) => { e.currentTarget.style.background = "var(--soft)"; }} onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
                      onFocus={(e) => { e.currentTarget.style.background = "var(--soft)"; }} onBlur={(e) => { e.currentTarget.style.background = "transparent"; }}>
                      <span aria-hidden="true" style={{ width: 30, height: 30, borderRadius: 9, flex: "none", display: "grid", placeItems: "center", background: `color-mix(in srgb, ${t.tag ? tagColor(t.tag) : "#64748B"} 14%, transparent)`, color: t.tag ? tagColor(t.tag) : "#64748B" }}>
                        <Ico d={t.tag ? <path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h4" /> : <path d="M12 5v14M5 12h14" />} size={15} />
                      </span>
                      <span style={{ minWidth: 0 }}>
                        <span style={{ display: "block", fontSize: 13, fontWeight: 700 }}>{t.name}</span>
                        <span style={{ display: "block", fontSize: 11.5, color: "var(--muted)", marginTop: 1 }}>{t.hint}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
        <NoteForm key={formKey} init={draft || undefined} trades={trades} numById={numById} onSave={add} />
      </section>

      {/* list */}
      <div style={{ display: "grid", gap: 14, minWidth: 0 }}>
        <div className="card" style={{ padding: "12px 16px", display: "grid", gap: 12 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            <div style={{ position: "relative", flex: "1 1 220px", maxWidth: 320 }}>
              <span aria-hidden="true" style={{ position: "absolute", left: 12, top: 9, color: "var(--faint)" }}><Ico d={<><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4-4" /></>} size={16} /></span>
              <input aria-label="Search notes" placeholder="Search notes" value={q} onChange={(e) => setQ(e.target.value)} style={{ ...ctl, paddingLeft: 36, width: "100%" }} />
            </div>
            <Seg small label="Sort notes" value={sort} onChange={setSort} options={[{ v: "new", l: "Newest" }, { v: "old", l: "Oldest" }]} />
            <div style={{ marginLeft: "auto", display: "flex", gap: 14, fontSize: 12.5, color: "var(--muted)", flexWrap: "wrap" }}>
              <span><b className="mono" style={{ color: "var(--ink)" }}>{notes.length}</b> {notes.length === 1 ? "note" : "notes"}</span>
              <span><b className="mono" style={{ color: "var(--ink)" }}>{week}</b> this week</span>
              <span><b className="mono" style={{ color: "var(--ink)" }}>{notes.filter((n) => n.pinned).length}</b> pinned</span>
            </div>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }} role="group" aria-label="Filter by type">
            {["All", ...NOTE_TAGS.map((t) => t.k)].map((k) => {
              const on = tag === k, c = k === "All" ? "#2563EB" : tagColor(k), n = k === "All" ? notes.length : counts[k] || 0;
              return (
                <button key={k} type="button" aria-pressed={on} onClick={() => setTag(k)}
                  style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 11px", borderRadius: 999, fontSize: 12.5, fontWeight: 600, border: `1px solid ${on ? c : "var(--line)"}`, background: on ? `color-mix(in srgb, ${c} 14%, transparent)` : "var(--card)", color: on ? c : "var(--muted)" }}>
                  {k !== "All" && <i style={{ width: 7, height: 7, borderRadius: 7, background: c }} />}{k}
                  <span className="mono" style={{ fontSize: 11, padding: "0 6px", borderRadius: 999, background: on ? `color-mix(in srgb, ${c} 18%, transparent)` : "var(--soft)" }}>{n}</span>
                </button>
              );
            })}
          </div>
        </div>

        {shown.map((n) =>
          editId != null && (editId === n.id || editId === n.was) ? (
            <section key={n.was || n.id} className="card" style={{ padding: "18px 20px 18px 25px", position: "relative", overflow: "hidden" }}>
              <span aria-hidden="true" style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 5, background: tagColor(n.tag) }} />
              <div className="ttl" style={{ marginBottom: 12 }}>Edit note</div>
              <NoteForm compact init={{ title: n.title || "", tag: n.tag || "Market view", text: n.text, tradeId: n.tradeId == null ? "" : String(n.tradeId), pinned: !!n.pinned }} trades={trades} numById={numById} onSave={(v) => update(n.id, v)} onCancel={() => setEditId(null)} />
            </section>
          ) : (
            <NoteCard key={n.was || n.id} n={n} trade={n.tradeId != null ? tradeById[n.tradeId] : null} num={n.tradeId != null ? numById[n.tradeId] : null} onEdit={() => setEditId(n.id)} onPin={() => togglePin(n.id)} onDelete={() => remove(n.id)} />
          )
        )}

        {!shown.length && (
          notes.length ? (
            <div className="card" style={{ padding: "36px 24px", textAlign: "center" }}>
              <div style={{ fontSize: 15, fontWeight: 700 }}>No notes match</div>
              <div style={{ fontSize: 13, color: "var(--muted)", margin: "6px auto 0", maxWidth: 360, lineHeight: 1.55 }}>Try a different word or clear the type filter.</div>
              <button className="btn" style={{ marginTop: 14 }} onClick={() => { setQ(""); setTag("All"); }}>Clear filters</button>
            </div>
          ) : (
            <div style={{ display: "grid", gap: 14 }}>
              <div style={{ padding: "6px 4px 0" }}>
                <div style={{ fontSize: 15, fontWeight: 700 }}>No notes yet</div>
              </div>
              <div aria-hidden="true" style={{ pointerEvents: "none" }}>
                <NoteCard example n={{ id: 0, tag: "Lesson", title: "Wait for the first 15 minutes", date: todayStr(), time: "15:40", pinned: true, text: "I entered at 9:20 on a gap and got stopped out twice.\nRule for tomorrow: no entries before 9:30 unless the setup is clean." }} trade={null} num={null} onEdit={() => {}} onPin={() => {}} onDelete={() => {}} />
              </div>
            </div>
          )
        )}
      </div>
    </div>
  );
}

/* ------------------------------ charges ------------------------------ */
/* Estimated Indian charges for one trade: brokerage, STT, exchange, SEBI, stamp duty and GST.
   Works from the legs when there are any, otherwise from entry and exit. */
function estimateCharges(t, ch) {
  if (!ch || !ch.seg) return null;
  const mk = t.market || "Option";
  const r = ch.seg[mk];
  if (!r) return null;
  const fills = t.legs && t.legs.length
    ? t.legs.map((l) => ({ buy: l.action === "BUY", v: l.qty * l.price }))
    : [{ buy: t.side === "BUY", v: t.qty * t.entry }, ...(t.exit != null ? [{ buy: t.side !== "BUY", v: cqOf(t) * t.exit }] : [])];
  const o = { brokerage: 0, stt: 0, txn: 0, sebi: 0, stamp: 0, gst: 0 };
  fills.forEach((f) => {
    if (!(f.v > 0)) return;
    o.brokerage += mk === "Option" ? ch.brokerage : Math.min(ch.brokerage, f.v * 0.0003);
    if (!f.buy) o.stt += (f.v * r.stt) / 100;
    o.txn += (f.v * r.txn) / 100;
    o.sebi += (f.v * ch.sebi) / 100;
    if (f.buy) o.stamp += (f.v * r.stamp) / 100;
  });
  o.gst = ((o.brokerage + o.txn + o.sebi) * ch.gst) / 100;
  o.total = o.brokerage + o.stt + o.txn + o.sebi + o.stamp + o.gst;
  return o;
}
const chargeLines = (e) => [["Brokerage", e.brokerage], ["STT", e.stt], ["Exchange", e.txn], ["SEBI", e.sebi], ["Stamp duty", e.stamp], ["GST", e.gst]];
const inr2 = (n) => "₹" + (Math.round(n * 100) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* number box that keeps what you type ("0.0", "1.") and reports a number */
function NumIn({ value, onChange, label, width = "100%", step = "any", min = "0", style }) {
  const [s, setS] = useState(String(value));
  useEffect(() => { if (parseFloat(s) !== value && !(s === "" && value === 0)) setS(String(value)); }, [value]); // eslint-disable-line
  return (
    <input type="number" inputMode="decimal" step={step} min={min} aria-label={label} value={s}
      onChange={(e) => { setS(e.target.value); const n = parseFloat(e.target.value); onChange(Number.isFinite(n) ? n : 0); }}
      style={{ height: 36, width, minWidth: 0, borderRadius: 999, border: "1px solid var(--line)", background: "var(--soft)", padding: "0 12px", fontSize: 13, color: "var(--ink)", ...style }} />
  );
}

/* --------------------------- screenshots store --------------------------- */
/* Images live in IndexedDB, which has room for hundreds of screenshots; entries and trades keep only the ids. */
const IMG_DB = "trade-journal-pro-images";
let imgDbP = null;
function imgDb() {
  if (!imgDbP) imgDbP = new Promise((res, rej) => {
    if (typeof indexedDB === "undefined") { rej(new Error("IndexedDB unavailable")); return; }
    const r = indexedDB.open(IMG_DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("img");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return imgDbP;
}
function imgReq(mode, fn) {
  return imgDb().then((db) => new Promise((res, rej) => {
    const tx = db.transaction("img", mode);
    const req = fn(tx.objectStore("img"));
    tx.oncomplete = () => res(req ? req.result : undefined);
    tx.onerror = () => rej(tx.error);
  }));
}
const imgPut = (id, data) => imgReq("readwrite", (s) => s.put(data, id));
const imgGet = (id) => imgReq("readonly", (s) => s.get(id));
const imgDel = (id) => imgReq("readwrite", (s) => s.delete(id));
function imgAll() {
  return imgDb().then((db) => new Promise((res, rej) => {
    const out = {};
    const tx = db.transaction("img", "readonly");
    tx.objectStore("img").openCursor().onsuccess = (e) => { const c = e.target.result; if (c) { out[c.key] = c.value; c.continue(); } };
    tx.oncomplete = () => res(out);
    tx.onerror = () => rej(tx.error);
  }));
}
const imgCache = new Map();
const newImgId = () => "img_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* shrink to at most 1600px on the long side and save as JPEG, so a chart screenshot is about 150–300 KB */
function compressImage(file, max = 1600, q = 0.82) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      const k = Math.min(1, max / Math.max(im.width, im.height));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(im.width * k));
      c.height = Math.max(1, Math.round(im.height * k));
      const g = c.getContext("2d");
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      res(c.toDataURL("image/jpeg", q));
    };
    im.onerror = () => { URL.revokeObjectURL(url); rej(new Error("Not an image")); };
    im.src = url;
  });
}

/* Set by the page when it keeps images on a server: ids that start with "srv:" are fetched through it. */
const IMG_IO = { load: null };
function loadImageData(id) {
  if (imgCache.has(id)) return Promise.resolve(imgCache.get(id));
  const p = String(id).startsWith("srv:") ? (IMG_IO.load ? IMG_IO.load(id) : Promise.resolve(null)) : imgGet(id);
  return p.then((d) => { if (d) imgCache.set(id, d); return d || null; });
}
function useImg(id) {
  const [src, setSrc] = useState(() => imgCache.get(id) || null);
  useEffect(() => {
    let live = true;
    if (imgCache.has(id)) { setSrc(imgCache.get(id)); return undefined; }
    setSrc(null);
    loadImageData(id).then((d) => { if (live) setSrc(d || ""); }).catch(() => { if (live) setSrc(""); });
    return () => { live = false; };
  }, [id]);
  return src;
}

function Thumb({ id, onOpen, onRemove, h = 78 }) {
  const src = useImg(id);
  return (
    <div style={{ position: "relative", width: Math.round(h * 1.5), height: h, borderRadius: 12, overflow: "hidden", border: "1px solid var(--line)", background: "var(--soft)", flex: "none" }}>
      {src ? (
        <button type="button" onClick={onOpen} aria-label="Open screenshot" style={{ border: 0, padding: 0, width: "100%", height: "100%", background: "none", display: "block", cursor: "zoom-in" }}>
          <img src={src} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
        </button>
      ) : <div style={{ display: "grid", placeItems: "center", height: "100%", fontSize: 11, color: "var(--faint)" }}>{src === "" ? "Missing" : "Loading…"}</div>}
      {onRemove && (
        <button type="button" aria-label="Remove screenshot" title="Remove" onClick={onRemove}
          style={{ position: "absolute", top: 5, right: 5, width: 22, height: 22, borderRadius: 11, border: 0, background: "rgba(15,23,42,.72)", color: "#fff", display: "grid", placeItems: "center" }}>
          <Ico d={<path d="M7 7l10 10M17 7L7 17" />} size={12} />
        </button>
      )}
    </div>
  );
}

function Lightbox({ ids, index, onClose }) {
  const [i, setI] = useState(index);
  const src = useImg(ids[i]);
  useEffect(() => {
    // capture phase, so Escape closes only the picture and not the form behind it
    const h = (e) => {
      if (e.key === "Escape") { e.stopImmediatePropagation(); e.stopPropagation(); onClose(); }
      else if (e.key === "ArrowRight" && ids.length > 1) { e.stopPropagation(); setI((v) => (v + 1) % ids.length); }
      else if (e.key === "ArrowLeft" && ids.length > 1) { e.stopPropagation(); setI((v) => (v - 1 + ids.length) % ids.length); }
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [ids.length, onClose]);
  const nav = { position: "absolute", top: "50%", transform: "translateY(-50%)", width: 44, height: 44, borderRadius: 22, border: 0, background: "rgba(255,255,255,.14)", color: "#fff", display: "grid", placeItems: "center" };
  return (
    <div role="dialog" aria-label="Screenshot" style={{ position: "fixed", inset: 0, zIndex: 120, background: "rgba(5,8,18,.88)", display: "grid", placeItems: "center", padding: 24 }} onClick={onClose}>
      {src ? <img src={src} alt="" onClick={(e) => e.stopPropagation()} style={{ maxWidth: "94vw", maxHeight: "88vh", borderRadius: 12, boxShadow: "0 20px 60px rgba(0,0,0,.5)", display: "block" }} />
        : <div style={{ color: "#fff" }}>Loading…</div>}
      <button type="button" aria-label="Close" onClick={onClose} style={{ ...nav, top: 20, right: 20, transform: "none" }}><Ico d={<path d="M6 6l12 12M18 6L6 18" />} size={18} /></button>
      {ids.length > 1 && (
        <>
          <button type="button" aria-label="Previous screenshot" onClick={(e) => { e.stopPropagation(); setI((v) => (v - 1 + ids.length) % ids.length); }} style={{ ...nav, left: 20 }}><Ico d={<path d="M15 6l-6 6 6 6" />} size={20} /></button>
          <button type="button" aria-label="Next screenshot" onClick={(e) => { e.stopPropagation(); setI((v) => (v + 1) % ids.length); }} style={{ ...nav, right: 20 }}><Ico d={<path d="M9 6l6 6-6 6" />} size={20} /></button>
          <div style={{ position: "absolute", bottom: 18, left: 0, right: 0, textAlign: "center", color: "rgba(255,255,255,.75)", fontSize: 12.5 }}>{i + 1} / {ids.length}</div>
        </>
      )}
    </div>
  );
}

/* thumbnails plus an add tile; also takes pasted (Ctrl+V) and dropped images */
function ImageStrip({ ids, onChange, h = 78 }) {
  const list = ids || [];
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [view, setView] = useState(null);
  const [over, setOver] = useState(false);
  const [focus, setFocus] = useState(false);
  const inputRef = useRef(null);
  const latest = useRef(list);
  latest.current = list;

  const add = async (files) => {
    const imgs = [...(files || [])].filter((f) => f.type && f.type.startsWith("image/"));
    if (!imgs.length) return;
    setBusy(true); setErr("");
    const added = [];
    for (const f of imgs) {
      try {
        const data = await compressImage(f);
        const id = newImgId();
        await imgPut(id, data);
        imgCache.set(id, data);
        added.push(id);
      } catch (e) { setErr("One image could not be added."); }
    }
    setBusy(false);
    if (added.length) onChange([...latest.current, ...added]);
  };

  return (
    <div tabIndex={0} aria-label="Screenshots. Paste an image with Control V or drop files here."
      onPaste={(e) => { if (e.clipboardData && e.clipboardData.files.length) { e.preventDefault(); add(e.clipboardData.files); } }}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
      onFocus={(e) => { if (e.target === e.currentTarget) setFocus(true); }} onBlur={(e) => { if (e.target === e.currentTarget) setFocus(false); }}
      style={{ borderRadius: 14, padding: 8, border: `1.5px ${focus ? "solid" : "dashed"} ${over || focus ? "var(--blue)" : "var(--line)"}`, background: over ? "rgba(37,99,235,.06)" : "transparent", outline: "none" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        {list.map((id, i) => <Thumb key={id} id={id} h={h} onOpen={() => setView(i)} onRemove={() => onChange(list.filter((x) => x !== id))} />)}
        <button type="button" onClick={() => inputRef.current && inputRef.current.click()} disabled={busy}
          style={{ width: Math.round(h * 1.5), height: h, borderRadius: 12, border: "1px solid var(--line)", background: "var(--soft)", color: "var(--muted)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 4, fontSize: 12, fontWeight: 600 }}>
          <Ico d={I.image} size={18} />{busy ? "Adding…" : "Add"}
        </button>
        <span style={{ fontSize: 11.5, color: "var(--faint)", lineHeight: 1.4, maxWidth: 170 }}>Paste a screenshot (Ctrl + V) or drop images here</span>
      </div>
      <input ref={inputRef} type="file" accept="image/*" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
      {err && <div role="alert" style={{ fontSize: 12, color: "var(--red)", marginTop: 6 }}>{err}</div>}
      {view != null && list.length > 0 && <Lightbox ids={list} index={Math.min(view, list.length - 1)} onClose={() => setView(null)} />}
    </div>
  );
}

/* ------------------------------- files ------------------------------- */
function downloadFile(name, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
const csvCell = (v) => {
  let s = v == null ? "" : String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s) && !/^[+-]?\d/.test(s)) s = "'" + s; // stops Excel running text as a formula
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (rows) => "﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n"); // BOM so Excel shows ₹ correctly
function parseCsv(text) {
  const src = text.replace(/^﻿/, "");
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"') q = true;
    else if (c === "," || c === "\t") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && src[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => String(x).trim() !== ""));
}

function Toggle({ on, onChange, label }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
      style={{ width: 36, height: 21, borderRadius: 999, border: 0, padding: 2, background: on ? "#10B981" : "var(--track)", display: "flex", justifyContent: on ? "flex-end" : "flex-start", flex: "none", transition: "background .15s" }}>
      <i style={{ width: 17, height: 17, borderRadius: 9, background: "#fff", boxShadow: "0 1px 2px rgba(0,0,0,.25)" }} />
    </button>
  );
}

/* ---------------------------------- journal ---------------------------------- */
/* Day view: plan, review, mood, energy, day type, rules, plan check, screenshots and a grade, next to the day's trades.
   Week and month views: totals, highlights, lessons and a written review for the period. */
const MOODS = [
  { k: "Calm", c: "#14B8A6" },
  { k: "Focused", c: "#2563EB" },
  { k: "Confident", c: "#10B981" },
  { k: "Tired", c: "#94A3B8" },
  { k: "Anxious", c: "#F59E0B" },
  { k: "Frustrated", c: "#F43F5E" },
];
const moodColor = (k) => (MOODS.find((m) => m.k === k) || { c: "#64748B" }).c;
const GRADES = [
  { k: "A", c: "#10B981", v: 4, hint: "Followed the plan, clean execution" },
  { k: "B", c: "#14B8A6", v: 3, hint: "Mostly to plan, small slips" },
  { k: "C", c: "#F59E0B", v: 2, hint: "Mixed: some good, some sloppy" },
  { k: "D", c: "#FB923C", v: 1, hint: "Broke rules more than once" },
  { k: "F", c: "#F43F5E", v: 0, hint: "Off-plan day, step back" },
];
const gradeColor = (k) => (GRADES.find((g) => g.k === k) || { c: "var(--blue)" }).c;
const BLANK_ENTRY = { plan: "", review: "", lesson: "", mood: "", energy: 0, grade: "", rules: {}, tags: [], planned: "", images: [] };
const entryEmpty = (e) =>
  !e || (!(e.plan || "").trim() && !(e.review || "").trim() && !(e.lesson || "").trim() && !e.mood && !e.energy && !e.grade &&
    !Object.values(e.rules || {}).some(Boolean) && !(e.tags || []).length && !e.planned && !(e.images || []).length);
const reviewEmpty = (r) => !r || (!(r.well || "").trim() && !(r.improve || "").trim() && !(r.focus || "").trim() && !r.rating);
const shiftDay = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const stepWeekday = (d, dir) => { let x = shiftDay(d, dir); while (dow(x) === 0 || dow(x) === 6) x = shiftDay(x, dir); return x; };
const weekStart = (d) => shiftDay(d, -((dow(d) + 6) % 7));
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const fmtShort = (d) => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const CHEV_L = <path d="M15 6l-6 6 6 6" />;
const CHEV_R = <path d="M9 6l6 6-6 6" />;

function periodOf(mode, sel) {
  if (mode === "week") {
    const a = weekStart(sel), b = shiftDay(a, 6);
    return { key: "week:" + a, a, b, title: `Week of ${fmtShort(a)} – ${fmtShort(b)} ${b.slice(0, 4)}`, prev: shiftDay(a, -7), next: shiftDay(a, 7), noun: "week", prevKey: "week:" + shiftDay(a, -7) };
  }
  const [y, m] = sel.split("-").map(Number);
  const a = `${y}-${pad(m)}-01`;
  const b = `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
  const prev = shiftDay(a, -1).slice(0, 7) + "-01";
  return { key: "month:" + a.slice(0, 7), a, b, title: `${MONTHS[m - 1]} ${y}`, prev, next: shiftDay(b, 1), noun: "month", prevKey: "month:" + prev.slice(0, 7) };
}

/* the day's risk picture: loss booked, trades taken, and how many trades were closed after the loss limit was hit */
function riskOfDay(day, dayTrades, risk) {
  if (!risk || !(risk.maxLoss > 0 || risk.maxTrades > 0)) return null;
  const closed = dayTrades.filter((t) => t.exit != null && dayOf(t) === day).sort(byBooked);
  const taken = dayTrades.filter((t) => t.date === day).length;
  let run = 0, hitAt = -1;
  closed.forEach((t, i) => { run += pnlOf(t); if (hitAt < 0 && risk.maxLoss > 0 && run <= -risk.maxLoss) hitAt = i; });
  const net = run;
  const after = hitAt >= 0 ? closed.length - 1 - hitAt : 0;
  const over = risk.maxTrades > 0 ? Math.max(0, taken - risk.maxTrades) : 0;
  return { net, used: Math.max(0, -net), n: taken, hit: hitAt >= 0, after, over, risk };
}

function RiskMeter({ r }) {
  const tone = (f) => (f >= 1 ? "#F43F5E" : f >= 0.8 ? "#F59E0B" : "#10B981");
  const ok = !r.hit && !r.over;
  const box = { flex: "1 1 180px", minWidth: 0, padding: "10px 12px", borderRadius: 12, border: "1px solid var(--line)", background: "var(--soft)" };
  const Bar = ({ f }) => (
    <div style={{ height: 6, borderRadius: 6, background: "var(--track)", marginTop: 7, overflow: "hidden" }}>
      <div style={{ height: 6, borderRadius: 6, width: `${clamp(f * 100, 0, 100)}%`, background: tone(f) }} />
    </div>
  );
  return (
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
      {r.risk.maxLoss > 0 && (
        <div style={box}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "var(--muted)" }}><span>Daily loss limit</span><b className="mono" style={{ color: "var(--ink)" }}>{inr(r.used)} / {inr(r.risk.maxLoss)}</b></div>
          <Bar f={r.used / r.risk.maxLoss} />
        </div>
      )}
      {r.risk.maxTrades > 0 && (
        <div style={box}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "var(--muted)" }}><span>Trade limit</span><b className="mono" style={{ color: "var(--ink)" }}>{r.n} / {r.risk.maxTrades}</b></div>
          <Bar f={r.n / r.risk.maxTrades} />
        </div>
      )}
      <div style={{ ...box, flex: "1 1 200px", display: "flex", alignItems: "center", gap: 9, background: ok ? "var(--greenBg)" : "var(--redBg)", border: `1px solid ${ok ? "rgba(16,185,129,.35)" : "rgba(244,63,94,.35)"}` }}>
        <Ico d={ok ? <path d="M5 12.5l4.5 4.5L19 7.5" /> : I.alert} size={17} />
        <span style={{ fontSize: 12.5, fontWeight: 600, color: ok ? "var(--green)" : "var(--red)", lineHeight: 1.35 }}>
          {ok ? "Within your limits" : [r.hit && (r.after ? `Loss limit hit, ${r.after} more ${r.after === 1 ? "trade" : "trades"} after it` : "Loss limit hit, stopped right after"), r.over && `${r.over} over the trade limit`].filter(Boolean).join(" · ")}
        </span>
      </div>
    </div>
  );
}

function JournalCalendar({ view, setView, sel, today, onPick, dayInfo, journal, range }) {
  const [y, m] = view.split("-").map(Number);
  const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (dow(`${view}-01`) + 6) % 7; // weeks start on Monday
  const dates = Array.from({ length: daysIn }, (_, i) => `${view}-${pad(i + 1)}`);
  const cells = [...Array(lead).fill(null), ...dates];
  const traded = dates.filter((d) => dayInfo[d]);
  const maxAbs = Math.max(1, ...traded.map((d) => Math.abs(dayInfo[d].pnl)));
  const net = traded.reduce((a, d) => a + dayInfo[d].pnl, 0);
  const green = traded.filter((d) => dayInfo[d].pnl > 0).length;
  const written = dates.filter((d) => journal[d]).length;
  const shift = (n) => { const dt = new Date(Date.UTC(y, m - 1 + n, 1)); setView(`${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}`); };
  const nav = { width: 32, height: 32, borderRadius: 10, boxShadow: "none" };

  return (
    <section className="card" style={{ padding: "18px 20px 16px", minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 12 }}>
        <button className="iconbtn" style={nav} aria-label="Previous month" onClick={() => shift(-1)}><Ico d={CHEV_L} size={16} /></button>
        <div style={{ fontSize: 15, fontWeight: 700, letterSpacing: "-0.01em" }}>{MONTHS[m - 1]} {y}</div>
        <button className="iconbtn" style={nav} aria-label="Next month" onClick={() => shift(1)}><Ico d={CHEV_R} size={16} /></button>
      </div>

      <StatStrip items={[
        ["Net", traded.length ? sg(net) : "–", traded.length ? pnlColor(net) : "var(--muted)"],
        ["Green days", traded.length ? `${green}/${traded.length}` : "–"],
        ["Journaled", `${written} ${written === 1 ? "day" : "days"}`],
      ]} />

      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 5 }}>
        {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => (
          <div key={d} style={{ textAlign: "center", fontSize: 10.5, fontWeight: 700, letterSpacing: ".05em", color: "var(--faint)", paddingBottom: 2 }}>{d}</div>
        ))}
        {cells.map((d, i) => {
          if (!d) return <div key={"x" + i} />;
          const info = dayInfo[d], e = journal[d], on = d === sel, isToday = d === today;
          const inRange = range && d >= range.a && d <= range.b;
          const a = info ? 0.12 + 0.55 * (Math.abs(info.pnl) / maxAbs) : 0;
          const bg = info ? (info.pnl >= 0 ? `rgba(16,185,129,${a})` : `rgba(244,63,94,${a})`) : "var(--soft)";
          const ring = range ? (inRange ? "inset 0 0 0 2px var(--blue)" : "none") : on ? "inset 0 0 0 2px var(--ink)" : isToday ? "inset 0 0 0 1.5px var(--blue)" : "none";
          return (
            <button key={d} type="button" aria-pressed={range ? inRange : on} onClick={() => onPick(d)}
              aria-label={`${longDay(d)}${info ? `, ${sg(info.pnl)}, ${info.n} ${info.n === 1 ? "trade" : "trades"}` : ""}${e ? ", journal written" : ""}`}
              style={{ position: "relative", height: 50, borderRadius: 10, border: 0, background: bg, padding: "5px 6px", textAlign: "left", display: "flex", flexDirection: "column", justifyContent: "space-between", color: "var(--ink)", minWidth: 0, overflow: "hidden", boxShadow: ring, opacity: range && !inRange ? 0.55 : 1 }}>
              <span style={{ fontSize: 12, fontWeight: on || isToday ? 800 : 600, color: info || on ? "var(--ink)" : "var(--muted)" }}>{Number(d.slice(8))}</span>
              {info && <span className="mono" style={{ fontSize: 9.5, fontWeight: 700, whiteSpace: "nowrap", color: info.pnl >= 0 ? "var(--green)" : "var(--red)" }}>{short(info.pnl)}</span>}
              {e && <i aria-hidden="true" style={{ position: "absolute", top: 6, right: 6, width: 7, height: 7, borderRadius: 7, background: e.grade ? gradeColor(e.grade) : "var(--blue)", boxShadow: "0 0 0 2px var(--card)" }} />}
            </button>
          );
        })}
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 12, fontSize: 11.5, color: "var(--muted)" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><i style={{ width: 7, height: 7, borderRadius: 7, background: "var(--blue)" }} />Journal written</span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          Loss<span aria-hidden="true" style={{ width: 70, height: 7, borderRadius: 7, background: "linear-gradient(90deg, rgba(244,63,94,.67), rgba(244,63,94,.12) 45%, rgba(16,185,129,.12) 55%, rgba(16,185,129,.67))" }} />Profit
        </span>
      </div>
      {today.slice(0, 7) !== view && (
        <button className="link" style={{ marginTop: 10, fontSize: 12.5 }} onClick={() => { setView(today.slice(0, 7)); onPick(today); }}>Back to today</button>
      )}
    </section>
  );
}

function InsightHead({ children }) {
  return <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: ".05em", textTransform: "uppercase", color: "var(--faint)", margin: "12px 0 2px" }}>{children}</div>;
}

function JournalInsights({ journal, dayInfo, rules, today }) {
  const dates = Object.keys(journal);
  const data = useMemo(() => {
    const all = { n: 0, pnl: 0 }, missed = { n: 0, pnl: 0 }, mood = {}, tag = {}, grade = {};
    const plan = { yes: { n: 0, pnl: 0 }, no: { n: 0, pnl: 0 } };
    Object.keys(journal).forEach((d) => {
      const info = dayInfo[d], e = journal[d];
      if (!info) return;
      const r = e.rules || {};
      if (rules.length && Object.keys(r).length) {
        const b = rules.every((x) => r[x]) ? all : missed;
        b.n++; b.pnl += info.pnl;
      }
      if (e.mood) {
        const g = (mood[e.mood] = mood[e.mood] || { k: e.mood, n: 0, pnl: 0, green: 0 });
        g.n++; g.pnl += info.pnl; if (info.pnl > 0) g.green++;
      }
      (e.tags || []).forEach((k) => { const g = (tag[k] = tag[k] || { k, n: 0, pnl: 0 }); g.n++; g.pnl += info.pnl; });
      if (e.planned === "yes" || e.planned === "no") { plan[e.planned].n++; plan[e.planned].pnl += info.pnl; }
      if (e.grade) { const g = (grade[e.grade] = grade[e.grade] || { n: 0, pnl: 0 }); g.n++; g.pnl += info.pnl; }
    });
    const byAvg = (a, b) => b.pnl / b.n - a.pnl / a.n;
    return { all, missed, plan, mood: Object.values(mood).sort(byAvg), tag: Object.values(tag).sort(byAvg), grade };
  }, [journal, dayInfo, rules]);

  // consecutive weekdays with an entry, counting back from today (or yesterday if today is still blank)
  let d = dow(today) === 0 || dow(today) === 6 ? stepWeekday(today, -1) : today;
  if (!journal[d]) d = stepWeekday(d, -1);
  let streak = 0;
  while (journal[d] && streak < 999) { streak++; d = stepWeekday(d, -1); }
  const month = dates.filter((x) => x.slice(0, 7) === today.slice(0, 7)).length;
  const avg = (b) => (b.n ? sg(b.pnl / b.n) : "–");
  const row = { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "8px 0", borderTop: "1px solid var(--line)", fontSize: 12.5 };
  const gRows = GRADES.filter((g) => data.grade[g.k]);
  const gMax = Math.max(1, ...gRows.map((g) => Math.abs(data.grade[g.k].pnl / data.grade[g.k].n)));
  const nothing = data.all.n + data.missed.n === 0 && !data.mood.length && !data.tag.length && !gRows.length && data.plan.yes.n + data.plan.no.n === 0;

  return (
    <section className="card" style={{ padding: "18px 20px 12px", minWidth: 0 }}>
      <div className="ttl" style={{ marginBottom: 12 }}>Journal insights</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
        {[["Entries", dates.length], ["Streak", `${streak} ${streak === 1 ? "day" : "days"}`], ["This month", month]].map(([l, v]) => (
          <div key={l} style={{ padding: "9px 11px", borderRadius: 12, background: "var(--soft)", border: "1px solid var(--line)", minWidth: 0 }}>
            <div style={{ fontSize: 11, color: "var(--muted)" }}>{l}</div>
            <div className="mono" style={{ fontSize: 15, fontWeight: 700, marginTop: 2, whiteSpace: "nowrap" }}>{v}</div>
          </div>
        ))}
      </div>

      {nothing ? (
        <div style={{ fontSize: 12.5, color: "var(--muted)", lineHeight: 1.55, padding: "14px 0 8px" }}>
          Journal a few trading days, with mood, rules, day type and a grade, to see how they line up with your P&amp;L.
        </div>
      ) : (
        <>
          {gRows.length > 0 && (
            <>
              <InsightHead>Avg day P&amp;L by grade</InsightHead>
              {gRows.map((g) => {
                const s = data.grade[g.k], v = s.pnl / s.n, w = (Math.abs(v) / gMax) * 50;
                return (
                  <div key={g.k} style={{ display: "grid", gridTemplateColumns: "22px minmax(0, 1fr) auto", gap: 10, alignItems: "center", padding: "6px 0", borderTop: "1px solid var(--line)" }}>
                    <span style={{ width: 20, height: 20, borderRadius: 10, display: "grid", placeItems: "center", fontSize: 10.5, fontWeight: 800, color: "#fff", background: g.c }}>{g.k}</span>
                    <div style={{ position: "relative", height: 8, borderRadius: 8, background: "var(--track)" }} title={`${s.n} ${s.n === 1 ? "day" : "days"}`}>
                      <i style={{ position: "absolute", left: "50%", top: -3, width: 1.5, height: 14, background: "var(--faint)" }} />
                      <div style={{ position: "absolute", top: 0, height: 8, borderRadius: 8, width: `${w}%`, ...(v >= 0 ? { left: "50%" } : { right: "50%" }), background: v >= 0 ? "#10B981" : "#F43F5E" }} />
                    </div>
                    <b className="mono" style={{ fontSize: 12.5, textAlign: "right", whiteSpace: "nowrap", color: pnlColor(v) }}>{sg(v)}<span style={{ color: "var(--faint)", fontWeight: 500 }}> · {s.n}d</span></b>
                  </div>
                );
              })}
            </>
          )}
          {data.all.n + data.missed.n > 0 && (
            <>
              <InsightHead>Avg day P&amp;L by rules</InsightHead>
              <div style={row}><span>All rules followed <span style={{ color: "var(--faint)" }}>· {data.all.n}d</span></span><b className="mono" style={{ color: data.all.n ? pnlColor(data.all.pnl) : "var(--muted)" }}>{avg(data.all)}</b></div>
              <div style={row}><span>Missed a rule <span style={{ color: "var(--faint)" }}>· {data.missed.n}d</span></span><b className="mono" style={{ color: data.missed.n ? pnlColor(data.missed.pnl) : "var(--muted)" }}>{avg(data.missed)}</b></div>
            </>
          )}
          {data.plan.yes.n + data.plan.no.n > 0 && (
            <>
              <InsightHead>Avg day P&amp;L by plan</InsightHead>
              <div style={row}><span>Only planned setups <span style={{ color: "var(--faint)" }}>· {data.plan.yes.n}d</span></span><b className="mono" style={{ color: data.plan.yes.n ? pnlColor(data.plan.yes.pnl) : "var(--muted)" }}>{avg(data.plan.yes)}</b></div>
              <div style={row}><span>Took unplanned trades <span style={{ color: "var(--faint)" }}>· {data.plan.no.n}d</span></span><b className="mono" style={{ color: data.plan.no.n ? pnlColor(data.plan.no.pnl) : "var(--muted)" }}>{avg(data.plan.no)}</b></div>
            </>
          )}
          {data.tag.length > 0 && (
            <>
              <InsightHead>Avg day P&amp;L by day type</InsightHead>
              {data.tag.map((g) => (
                <div key={g.k} style={row}><span>{g.k} <span style={{ color: "var(--faint)" }}>· {g.n}d</span></span><b className="mono" style={{ color: pnlColor(g.pnl) }}>{sg(g.pnl / g.n)}</b></div>
              ))}
            </>
          )}
          {data.mood.length > 0 && (
            <>
              <InsightHead>Avg day P&amp;L by mood</InsightHead>
              {data.mood.map((g) => (
                <div key={g.k} style={row}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}><i style={{ width: 8, height: 8, borderRadius: 8, background: moodColor(g.k) }} />{g.k} <span style={{ color: "var(--faint)" }}>· {g.n}d · {Math.round((g.green / g.n) * 100)}% green</span></span>
                  <b className="mono" style={{ color: pnlColor(g.pnl) }}>{sg(g.pnl / g.n)}</b>
                </div>
              ))}
            </>
          )}
        </>
      )}
    </section>
  );
}

function Hi({ text, k }) {
  if (!k) return text;
  const i = text.toLowerCase().indexOf(k);
  if (i < 0) return text;
  return <>{text.slice(0, i)}<mark style={{ background: "rgba(245,158,11,.35)", color: "inherit", borderRadius: 3, padding: "0 1px" }}>{text.slice(i, i + k.length)}</mark>{text.slice(i + k.length)}</>;
}

function JournalEntries({ journal, dayInfo, sel, onPick }) {
  const [q, setQ] = useState("");
  const k = q.trim().toLowerCase();
  const all = useMemo(() => Object.keys(journal).sort().reverse(), [journal]);
  const hay = (d, e) => [longDay(d), e.plan, e.review, e.lesson, e.mood, ...(e.tags || [])].join("\n").toLowerCase();
  const found = k ? all.filter((d) => hay(d, journal[d]).includes(k)) : all;
  const list = k ? found.slice(0, 20) : found.slice(0, 6);
  const snippet = (e) => {
    const fields = [e.lesson, e.review, e.plan].filter(Boolean);
    if (k) {
      const f = fields.find((x) => x.toLowerCase().includes(k));
      if (f) {
        const i = f.toLowerCase().indexOf(k), s = Math.max(0, i - 40);
        return (s > 0 ? "…" : "") + f.slice(s, i + 90).replace(/\s*\n\s*/g, " · ");
      }
    }
    return (fields[0] || "").trim().split("\n")[0];
  };

  return (
    <section className="card" style={{ padding: "18px 20px 10px", minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 10 }}>
        <div className="ttl">{k ? "Search results" : "Recent entries"}</div>
        <span style={{ fontSize: 11.5, color: "var(--muted)" }}>{k ? `${found.length} found` : `${all.length} total`}</span>
      </div>
      <div style={{ position: "relative", marginBottom: 6 }}>
        <span aria-hidden="true" style={{ position: "absolute", left: 12, top: 10, color: "var(--faint)" }}><Ico d={<><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4-4" /></>} size={15} /></span>
        <input aria-label="Search journal" placeholder="Search plans, reviews, lessons…" value={q} onChange={(e) => setQ(e.target.value)}
          style={{ width: "100%", height: 36, borderRadius: 999, border: "1px solid var(--line)", background: "var(--soft)", padding: "0 14px 0 34px", fontSize: 13, color: "var(--ink)" }} />
      </div>
      {!list.length && <div style={{ fontSize: 12.5, color: "var(--muted)", padding: "10px 0 10px" }}>{k ? "No entries contain that." : "Your entries will appear here."}</div>}
      {list.map((d) => {
        const e = journal[d], info = dayInfo[d], snip = snippet(e);
        return (
          <button key={d} type="button" onClick={() => onPick(d)} aria-current={d === sel ? "date" : undefined}
            style={{ display: "block", width: "100%", textAlign: "left", border: 0, borderTop: "1px solid var(--line)", background: d === sel ? "var(--soft)" : "transparent", padding: "10px 6px", color: "var(--ink)", borderRadius: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {e.grade
                ? <span style={{ width: 20, height: 20, borderRadius: 10, flex: "none", display: "grid", placeItems: "center", fontSize: 10.5, fontWeight: 800, color: "#fff", background: gradeColor(e.grade) }}>{e.grade}</span>
                : <span style={{ width: 20, height: 20, borderRadius: 10, flex: "none", border: "1.5px dashed var(--line)" }} />}
              <span style={{ fontSize: 12.5, fontWeight: 700 }}>{DAYS[dow(d)]}, {fmtDate(d)}</span>
              {e.mood && <span style={{ fontSize: 11.5, color: moodColor(e.mood), fontWeight: 600 }}>{e.mood}</span>}
              {(e.images || []).length > 0 && <span title={`${e.images.length} screenshots`} style={{ display: "inline-flex", color: "var(--faint)" }}><Ico d={I.image} size={13} /></span>}
              <b className="mono" style={{ marginLeft: "auto", fontSize: 12.5, color: info ? pnlColor(info.pnl) : "var(--faint)" }}>{info ? sg(info.pnl) : "No trades"}</b>
            </div>
            {snip && <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4, marginLeft: 28, ...(k ? { lineHeight: 1.45 } : { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }) }}><Hi text={snip} k={k} /></div>}
          </button>
        );
      })}
    </section>
  );
}

/* period review form: saves itself half a second after you stop typing */
function ReviewForm({ init, onSave, noun, lastFocus }) {
  const [v, setV] = useState(() => ({ well: "", improve: "", focus: "", rating: 0, ...(init || {}) }));
  const [dirty, setDirty] = useState(false);
  const pend = useRef(null);
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  useEffect(() => {
    if (!dirty) return undefined;
    const id = setTimeout(() => { if (pend.current) { saveRef.current(pend.current); pend.current = null; } setDirty(false); }, 450);
    return () => clearTimeout(id);
  }, [v, dirty]);
  useEffect(() => () => { if (pend.current) saveRef.current(pend.current); }, []);
  const edit = (k, x) => { setV((o) => { const n = { ...o, [k]: x }; pend.current = n; return n; }); setDirty(true); };
  const area = { width: "100%", border: "1px solid var(--line)", borderRadius: 14, background: "var(--soft)", padding: "11px 13px", fontSize: 13.5, lineHeight: 1.55, resize: "vertical", color: "var(--ink)", display: "block" };
  const lab = { fontSize: 12.5, fontWeight: 600, color: "var(--muted)", marginBottom: 7, display: "block" };

  return (
    <section className="card" style={{ padding: "18px 22px 20px", minWidth: 0, display: "grid", gap: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <div className="ttl">{noun === "week" ? "Weekly" : "Monthly"} review</div>
        <span style={{ fontSize: 12, color: "var(--muted)" }} aria-live="polite">{dirty ? "Saving…" : reviewEmpty(v) ? "Not written yet" : "Saved"}</span>
      </div>
      {lastFocus && (
        <div style={{ padding: "10px 14px", borderRadius: 12, background: "rgba(37,99,235,.08)", border: "1px solid rgba(37,99,235,.25)", fontSize: 12.5, lineHeight: 1.5 }}>
          <b style={{ color: "var(--blue)" }}>Last {noun}'s focus:</b> {lastFocus}
        </div>
      )}
      <div><label style={lab} htmlFor="rv-well">What went well</label><textarea id="rv-well" rows={3} value={v.well} onChange={(e) => edit("well", e.target.value)} style={area} placeholder="Setups that worked, rules you kept…" /></div>
      <div><label style={lab} htmlFor="rv-imp">What to improve</label><textarea id="rv-imp" rows={3} value={v.improve} onChange={(e) => edit("improve", e.target.value)} style={area} placeholder="Repeated mistakes, costly habits…" /></div>
      <div><label style={lab} htmlFor="rv-focus">Focus for next {noun}</label><input id="rv-focus" value={v.focus} onChange={(e) => edit("focus", e.target.value)} style={{ ...area, height: 40, borderRadius: 999, padding: "0 14px" }} placeholder="One thing to work on" /></div>
      <div>
        <span style={lab}>How was this {noun}?</span>
        <div role="group" aria-label={`Rate this ${noun}`} style={{ display: "flex", gap: 4 }}>
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" aria-label={`${n} out of 5`} aria-pressed={v.rating === n} onClick={() => edit("rating", v.rating === n ? 0 : n)}
              style={{ border: 0, background: "none", padding: 2, color: n <= v.rating ? "#F59E0B" : "var(--line)" }}>
              <Ico d={<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />} size={26} fill="currentColor" />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

function PeriodView({ mode, sel, setSel, trades, st, journal, reviews, rules, onSaveReview, onOpenDay, onOpen }) {
  const p = periodOf(mode, sel);
  const list = useMemo(() => trades.filter((t) => dayOf(t) >= p.a && dayOf(t) <= p.b), [trades, p.a, p.b]);
  const ps = useMemo(() => computeStats(list), [list]);
  const entries = Object.keys(journal).filter((d) => d >= p.a && d <= p.b).sort();
  const days = ps.days;
  const green = days.filter(([, v]) => v > 0).length, red = days.filter(([, v]) => v < 0).length;
  const graded = entries.filter((d) => GRADES.some((g) => g.k === journal[d].grade));
  const gAvg = graded.length ? graded.reduce((a, d) => a + GRADES.find((g) => g.k === journal[d].grade).v, 0) / graded.length : null;
  const gLetter = gAvg == null ? null : GRADES.find((g) => g.v === Math.round(gAvg)).k;
  const ruleDays = entries.filter((d) => Object.keys(journal[d].rules || {}).length);
  const ruleKept = rules.length && ruleDays.length ? (ruleDays.reduce((a, d) => a + rules.filter((r) => journal[d].rules[r]).length, 0) / (ruleDays.length * rules.length)) * 100 : null;
  const bestDay = days.length ? days.reduce((a, b) => (b[1] > a[1] ? b : a)) : null;
  const worstDay = days.length ? days.reduce((a, b) => (b[1] < a[1] ? b : a)) : null;
  const bestT = ps.closed.reduce((a, t) => (!a || pnlOf(t) > pnlOf(a) ? t : a), null);
  const worstT = ps.closed.reduce((a, t) => (!a || pnlOf(t) < pnlOf(a) ? t : a), null);
  const mis = {};
  ps.closed.forEach((t) => { if (t.mistake && t.mistake !== "None") { const m = (mis[t.mistake] = mis[t.mistake] || { n: 0, pnl: 0 }); m.n++; m.pnl += pnlOf(t); } });
  const topMis = Object.entries(mis).sort((a, b) => b[1].n - a[1].n)[0];
  const moods = {};
  entries.forEach((d) => { const m = journal[d].mood; if (m) moods[m] = (moods[m] || 0) + 1; });
  const topMood = Object.entries(moods).sort((a, b) => b[1] - a[1])[0];
  const lessons = entries.filter((d) => (journal[d].lesson || journal[d].review || "").trim());
  const lastFocus = reviews[p.prevKey] && (reviews[p.prevKey].focus || "").trim();

  // daily bars: every weekday of a week, or every trading day of a month
  const bars = mode === "week"
    ? Array.from({ length: 7 }, (_, i) => shiftDay(p.a, i)).filter((d) => (dow(d) >= 1 && dow(d) <= 5) || days.some(([x]) => x === d))
    : days.map(([d]) => d);
  const dayPnl = Object.fromEntries(days);
  const maxAbs = Math.max(1, ...bars.map((d) => Math.abs(dayPnl[d] || 0)));
  const hasUp = bars.some((d) => dayPnl[d] > 0), hasDown = bars.some((d) => dayPnl[d] < 0);
  const BH = hasUp && hasDown ? 64 : 96; // one-sided periods use the full height for the side that has bars
  const UPH = hasUp || !hasDown ? BH : 0, DNH = hasDown ? BH : 0;

  const KV = ({ label, value, sub, color, onClick }) => (
    <div onClick={onClick} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "10px 0", borderTop: "1px solid var(--line)", cursor: onClick ? "pointer" : "default" }}>
      <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{label}</span>
      <span style={{ textAlign: "right", minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        <b style={{ fontSize: 13, color: color || "var(--ink)" }}>{value}</b>
        {sub && <span className="mono" style={{ fontSize: 11.5, color: "var(--muted)", marginLeft: 8 }}>{sub}</span>}
      </span>
    </div>
  );

  return (
    <div style={{ display: "grid", gap: 16, minWidth: 0 }}>
      <section className="card" style={{ padding: "18px 22px 18px", minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <button className="iconbtn" aria-label={`Previous ${p.noun}`} onClick={() => setSel(p.prev)} style={{ width: 36, height: 36, boxShadow: "none" }}><Ico d={CHEV_L} size={16} /></button>
          <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: "-0.02em" }}>{p.title}</div>
          <button className="iconbtn" aria-label={`Next ${p.noun}`} onClick={() => setSel(p.next)} style={{ width: 36, height: 36, boxShadow: "none" }}><Ico d={CHEV_R} size={16} /></button>
        </div>
        <div style={{ marginTop: 16 }}>
          <StatStrip items={[
            ["Net P&L", ps.count ? sg(ps.net) : "–", ps.count ? pnlColor(ps.net) : "var(--muted)"],
            ["Trading days", days.length ? `${days.length} (${green}G ${red}R)` : "–"],
            ["Trades", ps.count ? `${ps.count} · ${Math.round(ps.winRate)}% win` : "–"],
            ["Profit factor", ps.count ? (ps.pf === Infinity ? "∞" : ps.pf.toFixed(2)) : "–"],
            ["Avg grade", gLetter || "–", gLetter ? gradeColor(gLetter) : "var(--muted)"],
            ["Rules kept", ruleKept == null ? "–" : Math.round(ruleKept) + "%"],
            ["Journaled", `${entries.length}${days.length ? "/" + days.length : ""}`],
          ]} />
        </div>
        {bars.length > 0 ? (
          <div style={{ overflowX: "auto" }}>
            <div style={{ display: "flex", gap: 6, alignItems: "stretch", minWidth: bars.length * 34, paddingTop: 4 }}>
              {bars.map((d) => {
                const v = dayPnl[d], e = journal[d];
                const h = v ? Math.max(3, (Math.abs(v) / maxAbs) * BH) : 0;
                return (
                  <button key={d} type="button" onClick={() => onOpenDay(d)} title={`${longDay(d)}${v != null ? " · " + sg(v) : ""}`}
                    style={{ flex: "1 1 0", minWidth: 28, border: 0, background: "transparent", padding: "4px 0", borderRadius: 10, display: "flex", flexDirection: "column", alignItems: "center", color: "var(--ink)" }}
                    onMouseEnter={(ev) => { ev.currentTarget.style.background = "var(--soft)"; }} onMouseLeave={(ev) => { ev.currentTarget.style.background = "transparent"; }}>
                    <div style={{ height: UPH, width: "100%", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
                      {v > 0 && <div style={{ width: "62%", maxWidth: 34, height: h, borderRadius: "6px 6px 0 0", background: "linear-gradient(180deg,#34D399,#059669)" }} />}
                    </div>
                    <div style={{ height: 1.5, width: "100%", background: "var(--faint)" }} />
                    <div style={{ height: DNH, width: "100%", display: "flex", alignItems: "flex-start", justifyContent: "center" }}>
                      {v < 0 && <div style={{ width: "62%", maxWidth: 34, height: h, borderRadius: "0 0 6px 6px", background: "linear-gradient(180deg,#E11D48,#FB7185)" }} />}
                    </div>
                    <span style={{ fontSize: 11, fontWeight: 600, color: "var(--muted)", marginTop: 4 }}>{mode === "week" ? DAYS[dow(d)] : Number(d.slice(8))}</span>
                    <i aria-hidden="true" style={{ width: 6, height: 6, borderRadius: 6, marginTop: 3, background: e ? (e.grade ? gradeColor(e.grade) : "var(--blue)") : "transparent" }} />
                  </button>
                );
              })}
            </div>
          </div>
        ) : <div style={{ fontSize: 13, color: "var(--muted)", padding: "6px 0" }}>No trades in this {p.noun}.</div>}
      </section>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(340px, 100%), 1fr))", gap: 16, alignItems: "start" }}>
        <section className="card" style={{ padding: "18px 22px 10px", minWidth: 0 }}>
          <div className="ttl" style={{ marginBottom: 6 }}>Highlights</div>
          <KV label="Best day" value={bestDay ? `${DAYS[dow(bestDay[0])]}, ${fmtShort(bestDay[0])}` : "–"} sub={bestDay ? sg(bestDay[1]) : ""} onClick={bestDay ? () => onOpenDay(bestDay[0]) : undefined} />
          <KV label="Worst day" value={worstDay ? `${DAYS[dow(worstDay[0])]}, ${fmtShort(worstDay[0])}` : "–"} sub={worstDay ? sg(worstDay[1]) : ""} onClick={worstDay ? () => onOpenDay(worstDay[0]) : undefined} />
          <KV label="Best trade" value={bestT ? <WithLogo symbol={bestT.symbol} /> : "–"} sub={bestT ? sg(pnlOf(bestT)) : ""} onClick={bestT ? () => onOpen(bestT) : undefined} />
          <KV label="Worst trade" value={worstT ? <WithLogo symbol={worstT.symbol} /> : "–"} sub={worstT ? sg(pnlOf(worstT)) : ""} onClick={worstT ? () => onOpen(worstT) : undefined} />
          <KV label="Top strategy" value={ps.strategies[0] ? ps.strategies[0].name : "–"} sub={ps.strategies[0] ? sg(ps.strategies[0].pnl) : ""} />
          <KV label="Most common mistake" value={topMis ? topMis[0] : "None"} sub={topMis ? `${topMis[1].n}× · ${sg(topMis[1].pnl)}` : ""} color={topMis ? "var(--red)" : "var(--green)"} />
          <KV label="Most common mood" value={topMood ? topMood[0] : "–"} sub={topMood ? `${topMood[1]}d` : ""} color={topMood ? moodColor(topMood[0]) : undefined} />
        </section>

        <section className="card" style={{ padding: "18px 22px 10px", minWidth: 0 }}>
          <div className="ttl" style={{ marginBottom: 6 }}>Lessons from this {p.noun}</div>
          {!lessons.length && <div style={{ fontSize: 12.5, color: "var(--muted)", padding: "8px 0 12px", lineHeight: 1.5 }}>No lessons written yet. Add one in the Day view.</div>}
          {lessons.map((d) => {
            const e = journal[d];
            return (
              <button key={d} type="button" onClick={() => onOpenDay(d)} style={{ display: "flex", gap: 10, width: "100%", textAlign: "left", border: 0, borderTop: "1px solid var(--line)", background: "transparent", padding: "10px 0", color: "var(--ink)" }}>
                {e.grade ? <span style={{ width: 20, height: 20, borderRadius: 10, flex: "none", display: "grid", placeItems: "center", fontSize: 10.5, fontWeight: 800, color: "#fff", background: gradeColor(e.grade) }}>{e.grade}</span>
                  : <span style={{ width: 20, height: 20, borderRadius: 10, flex: "none", border: "1.5px dashed var(--line)" }} />}
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: "block", fontSize: 12, fontWeight: 700, color: "var(--muted)" }}>{DAYS[dow(d)]}, {fmtShort(d)}</span>
                  <span style={{ display: "block", fontSize: 13, marginTop: 2, lineHeight: 1.45 }}>{(e.lesson || e.review).trim().split("\n")[0]}</span>
                </span>
              </button>
            );
          })}
        </section>
      </div>

      <ReviewForm key={p.key} init={reviews[p.key]} noun={p.noun} lastFocus={lastFocus} onSave={(v) => onSaveReview(p.key, v)} />
    </div>
  );
}

function Journal({ trades, st, journal, reviews, cfg, today, onSaveEntry, onSaveReview, onOpen, onNewTrade }) {
  const [mode, setMode] = useState("day");
  const [sel, setSel] = useState(today);
  const [view, setView] = useState(today.slice(0, 7));
  const [draft, setDraft] = useState(() => ({ ...BLANK_ENTRY, ...(journal[today] || {}) }));
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const pending = useRef(null);
  const [boxRef, { w: boxW }] = useBox({ w: 1200, h: 600 });
  const split = boxW >= 1000;
  const rules = cfg.rules || [];
  const dayTags = cfg.dayTags || [];

  // typing saves on its own: changes are written half a second after the last keystroke
  const flush = useCallback(() => {
    const p = pending.current;
    if (p) { pending.current = null; onSaveEntry(p.date, p.entry); }
  }, [onSaveEntry]);
  useEffect(() => {
    if (!dirty) return undefined;
    const id = setTimeout(() => { flush(); setDirty(false); }, 450);
    return () => clearTimeout(id);
  }, [draft, dirty, flush]);
  useEffect(() => () => flush(), [flush]);
  useEffect(() => {
    // the entry changed on another device: show it, unless something is being typed here
    if (!dirty && !pending.current) setDraft({ ...BLANK_ENTRY, ...(journal[sel] || {}) });
  }, [journal, sel, dirty]);

  const edit = (k, v) => {
    setDraft((d) => { const n = { ...d, [k]: v }; pending.current = { date: sel, entry: n }; return n; });
    setDirty(true);
  };
  const pick = (d) => {
    if (d === sel) return;
    flush(); setDirty(false); setConfirm(false);
    setSel(d); setView(d.slice(0, 7));
    setDraft({ ...BLANK_ENTRY, ...(journal[d] || {}) });
  };
  const openDay = (d) => { setMode("day"); pick(d); };
  const clearDay = () => { pending.current = null; setDirty(false); setConfirm(false); setDraft({ ...BLANK_ENTRY }); onSaveEntry(sel, BLANK_ENTRY); };

  const dayInfo = useMemo(() => {
    const m = {};
    st.closed.forEach((t) => {
      const day = dayOf(t);
      const d = (m[day] = m[day] || { pnl: 0, n: 0, w: 0, l: 0 });
      const p = pnlOf(t);
      d.pnl += p; d.n++;
      if (p > 0) d.w++; else if (p < 0) d.l++;
    });
    return m;
  }, [st.closed]);
  const numById = useMemo(() => {
    const m = {};
    [...trades].sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")) || a.id - b.id).forEach((t, i) => { m[t.id] = i + 1; });
    return m;
  }, [trades]);
  // trades taken on this day, plus older ones that were closed on it
  const dayTrades = useMemo(() => trades.filter((t) => t.date === sel || dayOf(t) === sel).sort((a, b) => (a.time || "").localeCompare(b.time || "") || a.id - b.id), [trades, sel]);
  const info = dayInfo[sel];
  const risk = riskOfDay(sel, dayTrades, cfg.risk);
  const closedToday = dayTrades.filter((t) => t.exit != null && dayOf(t) === sel);
  const openCount = dayTrades.length - closedToday.length; // still open when this day ended
  const lastTradingDay = st.days.length ? st.days[st.days.length - 1][0] : null;
  const best = closedToday.reduce((a, t) => (!a || pnlOf(t) > pnlOf(a) ? t : a), null);
  const worst = closedToday.reduce((a, t) => (!a || pnlOf(t) < pnlOf(a) ? t : a), null);
  const fees = closedToday.reduce((a, t) => a + (t.fee || 0), 0);
  const done = rules.filter((r) => (draft.rules || {})[r]).length;
  const saved = !!journal[sel];
  const status = dirty ? ["Saving…", "var(--faint)"] : saved ? ["Saved", "#10B981"] : ["No entry yet", "var(--faint)"];
  const rel = sel === today ? "Today" : sel === shiftDay(today, -1) ? "Yesterday" : sel > today ? "Upcoming" : `${Math.round((Date.parse(today) - Date.parse(sel)) / 864e5)} days ago`;
  const range = mode === "day" ? null : periodOf(mode, sel);

  const addSummary = () => {
    const lines = dayTrades.map((t) => {
      const p = pnlOf(t);
      return `#${numById[t.id]} ${t.symbol} · ${t.strategy} · ${p == null ? "open" : dayOf(t) !== sel ? `closed ${fmtDate(dayOf(t))}` : sg(p)}${t.mistake && t.mistake !== "None" ? " · " + t.mistake : ""}`;
    });
    const base = (draft.review || "").replace(/\s*$/, "");
    edit("review", (base ? base + "\n\n" : "") + lines.join("\n") + "\n");
  };
  const toggleTag = (k) => { const cur = draft.tags || []; edit("tags", cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]); };

  const area = { width: "100%", border: "1px solid var(--line)", borderRadius: 14, background: "var(--soft)", padding: "11px 13px", fontSize: 13.5, lineHeight: 1.55, resize: "vertical", color: "var(--ink)", display: "block" };
  const lab = { fontSize: 12.5, fontWeight: 600, color: "var(--muted)", marginBottom: 7, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, minHeight: 20 };
  const cap = { fontSize: 11, fontWeight: 700, letterSpacing: ".07em", textTransform: "uppercase", color: "var(--faint)" };
  const ROWG = "54px minmax(0, 1.7fr) minmax(0, 1fr) 62px minmax(90px, auto)";
  const gradeHint = (GRADES.find((g) => g.k === draft.grade) || {}).hint || "Grade how you traded, not how much you made";
  const chip = (on, c) => ({ display: "inline-flex", alignItems: "center", gap: 6, padding: "5px 12px", borderRadius: 999, fontSize: 12.5, fontWeight: 600, border: `1px solid ${on ? c : "var(--line)"}`, background: on ? `color-mix(in srgb, ${c} 14%, transparent)` : "var(--card)", color: on ? c : "var(--muted)" });

  return (
    <div ref={boxRef} style={{ display: "grid", gridTemplateColumns: split ? "minmax(320px, 380px) minmax(0, 1fr)" : "minmax(0, 1fr)", gap: 20, alignItems: "start" }}>
      {/* left: calendar, insights, entries */}
      <div style={{ display: "grid", gap: 16, minWidth: 0, order: split ? 0 : 1 }}>
        <JournalCalendar view={view} setView={setView} sel={sel} today={today} onPick={pick} dayInfo={dayInfo} journal={journal} range={range} />
        <JournalInsights journal={journal} dayInfo={dayInfo} rules={rules} today={today} />
        <JournalEntries journal={journal} dayInfo={dayInfo} sel={sel} onPick={openDay} />
      </div>

      <div style={{ display: "grid", gap: 16, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
          <Seg label="Journal view" value={mode} onChange={(m) => { flush(); setDirty(false); setMode(m); }} options={[{ v: "day", l: "Day" }, { v: "week", l: "Week" }, { v: "month", l: "Month" }]} />
          <span style={{ fontSize: 12, color: "var(--muted)" }}>{mode === "day" ? "Plan before the open, review after the close" : `Pick any day in the calendar to change the ${mode}`}</span>
        </div>

        {mode !== "day" ? (
          <PeriodView mode={mode} sel={sel} setSel={pick} trades={trades} st={st} journal={journal} reviews={reviews} rules={rules}
            onSaveReview={onSaveReview} onOpenDay={openDay} onOpen={onOpen} />
        ) : (
          <>
            <section className="card" style={{ padding: "18px 22px 8px", minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                  <button className="iconbtn" aria-label="Previous trading day" onClick={() => pick(stepWeekday(sel, -1))} style={{ width: 36, height: 36, boxShadow: "none" }}><Ico d={CHEV_L} size={16} /></button>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: "-0.02em", whiteSpace: "nowrap" }}>{longDay(sel)}</div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12.5, color: "var(--muted)", marginTop: 2 }}>
                      <span>{rel}</span>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }} aria-live="polite"><i style={{ width: 6, height: 6, borderRadius: 6, background: status[1] }} />{status[0]}</span>
                    </div>
                  </div>
                  <button className="iconbtn" aria-label="Next trading day" onClick={() => pick(stepWeekday(sel, 1))} style={{ width: 36, height: 36, boxShadow: "none" }}><Ico d={CHEV_R} size={16} /></button>
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {sel !== today && <button className="btn" onClick={() => pick(today)}>Today</button>}
                  {lastTradingDay && lastTradingDay !== sel && lastTradingDay !== today && <button className="btn" onClick={() => pick(lastTradingDay)}>Last trading day</button>}
                  <button className="btn primary" onClick={() => onNewTrade(sel)}><Ico d={I.plus} size={15} />Trade on this day</button>
                </div>
              </div>

              <div style={{ marginTop: 16 }}>
                {info && (
                  <StatStrip items={[
                    ["Net P&L", sg(info.pnl), pnlColor(info.pnl)],
                    ["Trades", `${info.n} (${info.w}W ${info.l}L)${openCount ? ` · ${openCount} open` : ""}`],
                    ["Win rate", Math.round((info.w / info.n) * 100) + "%"],
                    ["Best", best ? sg(pnlOf(best)) : "–", best && pnlOf(best) > 0 ? "var(--green)" : "var(--ink)"],
                    ["Worst", worst ? sg(pnlOf(worst)) : "–", worst && pnlOf(worst) < 0 ? "var(--red)" : "var(--ink)"],
                    ["Charges", fees ? "-" + inr(fees) : "–", fees ? "var(--muted)" : "var(--faint)"],
                  ]} />
                )}
                {risk && dayTrades.length > 0 && <RiskMeter r={risk} />}
              </div>

              {dayTrades.length > 0 ? (
                <div style={{ overflowX: "auto", margin: "0 -22px" }}>
                  <div role="table" aria-label="Trades on this day" style={{ minWidth: 560 }}>
                    {dayTrades.map((t) => {
                      const p = pnlOf(t);
                      const hasM = t.mistake && t.mistake !== "None";
                      return (
                        <div key={t.id} role="row" className="rt-row" tabIndex={0} onClick={() => onOpen(t)} onKeyDown={(e) => e.key === "Enter" && onOpen(t)}
                          style={{ display: "grid", gridTemplateColumns: ROWG, gap: 12, alignItems: "center", height: 50, padding: "0 22px", borderTop: "1px solid var(--line)", cursor: "pointer" }}>
                          <span className="mono" title={t.date !== sel ? `Entered on ${fmtDate(t.date)}` : undefined} style={{ fontSize: 12, color: "var(--muted)" }}>{t.date !== sel ? fmtDate(t.date).slice(0, 5) : t.time || "–"}</span>
                          <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                            <StockBadge name={t.symbol} />
                            <span style={{ fontSize: 13, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.symbol}</span>
                            <span className="mono" style={{ fontSize: 11, color: "var(--faint)" }}>#{numById[t.id]}</span>
                            {(t.images || []).length > 0 && <span title={`${t.images.length} screenshots`} style={{ display: "inline-flex", color: "var(--faint)" }}><Ico d={I.image} size={13} /></span>}
                          </span>
                          <span style={{ fontSize: 12, color: hasM ? "var(--red)" : "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.strategy}{hasM ? ` · ${t.mistake}` : ""}</span>
                          <StatusTag t={t} />
                          {p != null && dayOf(t) !== sel
                            ? <span className="mono" title={`${sg(p)}, counted on the day it was closed`} style={{ fontSize: 12, textAlign: "right", color: "var(--muted)" }}>on {fmtDate(dayOf(t))}</span>
                            : <b className="mono" style={{ fontSize: 13.5, textAlign: "right", color: pnlColor(p) }}>{p == null ? "–" : sg(p)}</b>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div style={{ padding: "14px 0 18px", fontSize: 13, color: "var(--muted)", borderTop: info ? "1px solid var(--line)" : "none" }}>
                  No trades logged on this day. You can still write your plan and review.
                </div>
              )}
            </section>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(360px, 100%), 1fr))", gap: 16, alignItems: "start" }}>
              {/* before the open */}
              <section className="card" style={{ padding: "18px 22px 20px", minWidth: 0, display: "grid", gap: 16 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span aria-hidden="true" style={{ width: 26, height: 26, borderRadius: 8, display: "grid", placeItems: "center", background: "rgba(37,99,235,.12)", color: "var(--blue)" }}><Ico d={I.sun} size={15} /></span>
                  <span style={cap}>Before the open</span>
                </div>
                <div>
                  <div style={lab}><label htmlFor="j-plan">Pre-market plan</label></div>
                  <textarea id="j-plan" rows={7} value={draft.plan} onChange={(e) => edit("plan", e.target.value)} style={area}
                    placeholder={"Market view: gap up, Nifty above 24,500…\nLevels to watch:\nSetups I will take:\nMax loss for today:"} />
                </div>
                <div>
                  <div style={lab}><span>Mood</span></div>
                  <div role="group" aria-label="Mood" style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
                    {MOODS.map((m) => {
                      const on = draft.mood === m.k;
                      return <button key={m.k} type="button" aria-pressed={on} onClick={() => edit("mood", on ? "" : m.k)} style={chip(on, m.c)}><i style={{ width: 7, height: 7, borderRadius: 7, background: m.c }} />{m.k}</button>;
                    })}
                  </div>
                </div>
                <div>
                  <div style={lab}><span>Energy</span><span style={{ fontSize: 11.5, fontWeight: 500, color: "var(--faint)" }}>1 low · 5 high</span></div>
                  <Seg small label="Energy level" value={draft.energy} onChange={(v) => edit("energy", draft.energy === v ? 0 : v)} options={[1, 2, 3, 4, 5].map((v) => ({ v, l: String(v) }))} />
                </div>
                <div>
                  <div style={lab}><span>Day type</span><span style={{ fontSize: 11.5, fontWeight: 500, color: "var(--faint)" }}>Pick any that fit</span></div>
                  {dayTags.length ? (
                    <div role="group" aria-label="Day type" style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
                      {dayTags.map((k) => { const on = (draft.tags || []).includes(k); return <button key={k} type="button" aria-pressed={on} onClick={() => toggleTag(k)} style={chip(on, "#8B5CF6")}>{k}</button>; })}
                    </div>
                  ) : <div style={{ fontSize: 12.5, color: "var(--muted)" }}>Add day types in Setup.</div>}
                </div>
              </section>

              {/* after the close */}
              <section className="card" style={{ padding: "18px 22px 18px", minWidth: 0, display: "grid", gap: 16 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span aria-hidden="true" style={{ width: 26, height: 26, borderRadius: 8, display: "grid", placeItems: "center", background: "rgba(99,102,241,.12)", color: "#6366F1" }}><Ico d={I.moon} size={15} /></span>
                  <span style={cap}>After the close</span>
                </div>
                <div>
                  <div style={lab}>
                    <span>Rules</span>
                    {rules.length > 0 && <span className="mono" style={{ fontSize: 11.5, fontWeight: 700, padding: "1px 9px", borderRadius: 999, background: done === rules.length ? "var(--greenBg)" : "var(--soft)", color: done === rules.length ? "var(--green)" : "var(--muted)", border: "1px solid var(--line)" }}>{done}/{rules.length}</span>}
                  </div>
                  {rules.length ? (
                    <div style={{ display: "grid", gap: 6 }}>
                      {rules.map((r) => {
                        const on = !!(draft.rules || {})[r];
                        return (
                          <button key={r} type="button" role="checkbox" aria-checked={on} onClick={() => edit("rules", { ...(draft.rules || {}), [r]: !on })}
                            style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", textAlign: "left", padding: "8px 12px", borderRadius: 12, fontSize: 13, fontWeight: 500, color: "var(--ink)",
                              border: `1px solid ${on ? "rgba(16,185,129,.4)" : "var(--line)"}`, background: on ? "var(--greenBg)" : "var(--card)" }}>
                            <span aria-hidden="true" style={{ width: 18, height: 18, borderRadius: 6, flex: "none", display: "grid", placeItems: "center", background: on ? "#10B981" : "transparent", border: on ? "0" : "1.5px solid var(--faint)" }}>
                              {on && <svg width="11" height="11" viewBox="0 0 14 14"><path d="M2.5 7.5l3 3 6-7" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>}
                            </span>
                            {r}
                          </button>
                        );
                      })}
                    </div>
                  ) : <div style={{ fontSize: 12.5, color: "var(--muted)" }}>Add your trading rules in Setup to tick them off here.</div>}
                  {risk && risk.hit && risk.after > 0 && (
                    <div style={{ fontSize: 12, color: "var(--red)", marginTop: 8, display: "flex", gap: 6, alignItems: "center" }}><Ico d={I.alert} size={14} />{risk.after} {risk.after === 1 ? "trade was" : "trades were"} taken after your daily loss limit.</div>
                  )}
                </div>
                <div>
                  <div style={lab}><span>Took only planned setups?</span></div>
                  <div role="group" aria-label="Took only planned setups" style={{ display: "flex", gap: 7 }}>
                    {[["yes", "Yes, only planned", "#10B981"], ["no", "No, some unplanned", "#F43F5E"]].map(([v, l, c]) => {
                      const on = draft.planned === v;
                      return <button key={v} type="button" aria-pressed={on} onClick={() => edit("planned", on ? "" : v)} style={chip(on, c)}>{l}</button>;
                    })}
                  </div>
                </div>
                <div>
                  <div style={lab}>
                    <label htmlFor="j-review">Review</label>
                    {dayTrades.length > 0 && <button className="link" style={{ fontSize: 12 }} onClick={addSummary}>+ Add trade summary</button>}
                  </div>
                  <textarea id="j-review" rows={6} value={draft.review} onChange={(e) => edit("review", e.target.value)} style={area}
                    placeholder="What happened, what went well, what to fix…" />
                </div>
                <div>
                  <div style={lab}><label htmlFor="j-lesson">Lesson of the day</label></div>
                  <input id="j-lesson" value={draft.lesson} onChange={(e) => edit("lesson", e.target.value)} placeholder="One line you want to remember"
                    style={{ ...area, height: 40, padding: "0 14px", borderRadius: 999, resize: "none" }} />
                </div>
                <div>
                  <div style={lab}><span>Screenshots</span><span style={{ fontSize: 11.5, fontWeight: 500, color: "var(--faint)" }}>{(draft.images || []).length || ""}</span></div>
                  <ImageStrip ids={draft.images} onChange={(ids) => edit("images", ids)} />
                </div>
                <div>
                  <div style={lab}><span>Day grade</span></div>
                  <div role="group" aria-label="Day grade" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    {GRADES.map((g) => {
                      const on = draft.grade === g.k;
                      return (
                        <button key={g.k} type="button" aria-pressed={on} title={g.hint} onClick={() => edit("grade", on ? "" : g.k)}
                          style={{ width: 38, height: 38, borderRadius: 19, fontWeight: 800, fontSize: 14, border: `1.5px solid ${on ? g.c : "var(--line)"}`, background: on ? g.c : "var(--card)", color: on ? "#fff" : "var(--muted)" }}>{g.k}</button>
                      );
                    })}
                    <span style={{ fontSize: 12, color: "var(--muted)", marginLeft: 4 }}>{gradeHint}</span>
                  </div>
                </div>
                {saved && (
                  <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 8, paddingTop: 12, borderTop: "1px solid var(--line)" }}>
                    {confirm ? (
                      <>
                        <span style={{ fontSize: 12.5, color: "var(--muted)" }}>Clear this day's entry?</span>
                        <button className="btn danger" style={{ height: 32 }} onClick={clearDay}>Yes, clear</button>
                        <button className="btn" style={{ height: 32 }} onClick={() => setConfirm(false)}>Keep</button>
                      </>
                    ) : <button className="link" style={{ color: "var(--muted)", fontWeight: 500, fontSize: 12.5 }} onClick={() => setConfirm(true)}>Clear entry</button>}
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ------------------------------ backup & import ------------------------------ */
const BROKER_FIELDS = [
  { k: "date", l: "Date", req: true, alias: ["trade_date", "trade date", "date", "order date", "tradedate", "trade_date_time", "datetime", "date time", "exchange_timestamp"] },
  { k: "time", l: "Time", alias: ["order_execution_time", "trade_time", "trade time", "time", "order time", "execution time", "exchange time", "exec time", "order_time"] },
  { k: "symbol", l: "Symbol", req: true, alias: ["symbol", "tradingsymbol", "trading symbol", "scrip", "scrip name", "scrip_name", "instrument", "contract", "stock", "security"] },
  { k: "side", l: "Buy / Sell", req: true, alias: ["trade_type", "side", "buy/sell", "transaction type", "transaction_type", "trans type", "b/s", "buy_sell", "action", "type"] },
  { k: "qty", l: "Quantity", req: true, alias: ["quantity", "qty", "filled qty", "traded qty", "filled_quantity", "trade qty", "trade_qty"] },
  { k: "price", l: "Price", req: true, alias: ["price", "trade price", "trade_price", "traded price", "avg price", "avg_price", "average price", "rate", "net rate"] },
  { k: "segment", l: "Segment", alias: ["segment", "exchange segment", "instrument type", "instrument_type", "product type"] },
  { k: "order", l: "Order ID", alias: ["order_id", "order id", "order no", "order no.", "order number", "orderid", "order_no"] },
];
const normH = (h) => String(h || "").trim().toLowerCase().replace(/\s+/g, " ");
function autoMap(headers) {
  const H = headers.map(normH), out = {}, used = new Set();
  BROKER_FIELDS.forEach((f) => {
    let i = H.findIndex((h, j) => !used.has(j) && f.alias.includes(h));
    if (i < 0) i = H.findIndex((h, j) => !used.has(j) && f.alias.some((a) => a.length > 3 && h.includes(a)));
    if (i >= 0) { out[f.k] = i; used.add(i); }
  });
  return out;
}
const MON3 = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function parseDateTime(ds, ts) {
  const s = String(ds || "").trim();
  let d = null, t = "", m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2}))?/))) { d = `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`; if (m[4]) t = `${pad(+m[4])}:${m[5]}`; }
  else if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:\s+(\d{1,2}):(\d{2}))?/))) { const y = m[3].length === 2 ? "20" + m[3] : m[3]; d = `${y}-${pad(+m[2])}-${pad(+m[1])}`; if (m[4]) t = `${pad(+m[4])}:${m[5]}`; }
  else if ((m = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*[-\s,]+(\d{2,4})(?:\s+(\d{1,2}):(\d{2}))?/)) && MON3[m[2].toLowerCase()]) { const y = m[3].length === 2 ? "20" + m[3] : m[3]; d = `${y}-${pad(MON3[m[2].toLowerCase()])}-${pad(+m[1])}`; if (m[4]) t = `${pad(+m[4])}:${m[5]}`; }
  const tt = String(ts || "").trim();
  const mm = tt.match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?/i);
  if (mm) {
    let h = +mm[1];
    if (mm[3]) { const pm = mm[3].toUpperCase() === "PM"; if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
    t = `${pad(h)}:${mm[2]}`;
  }
  return d && !Number.isNaN(Date.parse(d)) ? { date: d, time: t || null } : null;
}
/* Zerodha style contract names become the app's "NAME STRIKE CE" form; the full name is still used to keep expiries apart */
function prettySymbol(raw) {
  const s = String(raw || "").trim().toUpperCase();
  let m = s.match(/^([A-Z&-]+)(\d{2}(?:[A-Z]{3}|[1-9OND]\d{2}))(\d+(?:\.\d+)?)(CE|PE)$/);
  if (m) return `${m[1]} ${m[3]} ${m[4]}`;
  m = s.match(/^([A-Z&-]+)\d{2}[A-Z]{3}FUT$/);
  if (m) return `${m[1]} FUT`;
  return s.replace(/-(EQ|BE)$/, "");
}
/* the expiry inside a Zerodha contract name: "2026-12-29" for a weekly, "2026-12" for a monthly contract */
function expiryOf(raw) {
  const s = String(raw || "").trim().toUpperCase();
  let m = s.match(/^[A-Z&-]+(\d{2})([A-Z]{3})(?:\d+(?:\.\d+)?(?:CE|PE)|FUT)$/);
  if (m && MON3[m[2].toLowerCase()]) return `20${m[1]}-${pad(MON3[m[2].toLowerCase()])}`;
  m = s.match(/^[A-Z&-]+(\d{2})([1-9OND])(\d{2})\d+(?:\.\d+)?(?:CE|PE)$/);
  if (m) return `20${m[1]}-${pad({ O: 10, N: 11, D: 12 }[m[2]] || Number(m[2]))}-${m[3]}`;
  return null;
}
function marketGuess(raw, seg) {
  const r = String(raw || "").toUpperCase().trim(), s = (r + " " + String(seg || "")).toUpperCase();
  if (/\d(CE|PE)$/.test(r) || /\d\s+(CE|PE)$/.test(r) || /OPT/.test(s)) return "Option";
  if (/FUT/.test(s)) return "Futures";
  if (/MCX|COM/.test(s)) return "Commodity";
  if (/CDS|CUR/.test(s)) return "Currency";
  return "Equity";
}
/* fills of the same contract, in time order, become round trips: a trade opens when the position leaves zero and closes when it returns */
function buildTrades(fills, cfg) {
  const groups = {};
  fills.forEach((f) => { (groups[f.raw] = groups[f.raw] || []).push(f); });
  const out = [];
  let open = 0;
  const finish = (cur) => {
    const ent = cur.legs.filter((l) => l.side === cur.side), ext = cur.legs.filter((l) => l.side !== cur.side);
    const eq = ent.reduce((a, l) => a + l.qty, 0), ec = ent.reduce((a, l) => a + l.qty * l.price, 0);
    const xq = ext.reduce((a, l) => a + l.qty, 0), xc = ext.reduce((a, l) => a + l.qty * l.price, 0);
    const first = cur.legs[0];
    const t = {
      date: first.date, time: first.time, symbol: prettySymbol(cur.raw), market: marketGuess(cur.raw, cur.seg), side: cur.side,
      qty: eq, cq: xq > 0 && xq !== eq ? xq : null, entry: r4(ec / eq), exit: xq > 0 ? r4(xc / xq) : null, stop: null, target: null,
      legs: cur.legs.map((l) => ({ action: l.side, date: l.date, time: l.time || "", qty: l.qty, price: l.price, fee: 0 })),
      strategy: (cfg.strategies || [])[0] || "", emotion: (cfg.emotions || [])[0] || "", mistake: "None", notes: "", images: [], expiry: expiryOf(cur.raw), source: "import",
    };
    const est = cfg.charges && cfg.charges.auto !== false ? estimateCharges(t, cfg.charges) : null;
    t.fee = est ? Math.round(est.total * 100) / 100 : 0;
    t.feeAuto = !!est;
    out.push(t);
  };
  Object.values(groups).forEach((list) => {
    list.sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")) || a.i - b.i);
    let cur = null, pos = 0;
    list.forEach((f) => {
      const signed = f.side === "BUY" ? f.qty : -f.qty;
      if (!cur) cur = { side: f.side, legs: [], raw: f.raw, seg: f.seg };
      if (pos !== 0 && Math.sign(pos + signed) !== Math.sign(pos) && pos + signed !== 0) {
        // this fill closes the position and opens one the other way: split it in two
        const closing = Math.abs(pos), rest = Math.abs(signed) - closing;
        cur.legs.push({ ...f, qty: closing });
        finish(cur);
        cur = { side: f.side, legs: [{ ...f, qty: rest }], raw: f.raw, seg: f.seg };
        pos = f.side === "BUY" ? rest : -rest;
        return;
      }
      cur.legs.push(f);
      pos += signed;
      if (pos === 0) { finish(cur); cur = null; }
    });
    if (cur) { finish(cur); open++; }
  });
  out.sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
  return { trades: out, open };
}
const tradeKey = (t) => [t.symbol, t.date, t.time || "", t.qty, t.entry].join("|");

function BrokerPane({ cfg, trades, onImport }) {
  const [file, setFile] = useState(null); // { name, headers, rows }
  const [map, setMap] = useState({});
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");
  const inputRef = useRef(null);

  const load = async (f) => {
    setErr(""); setDone(""); setFile(null);
    if (!f) return;
    if (/\.xlsx?$/i.test(f.name)) { setErr("This is an Excel file. Open it in Excel or Google Sheets and save it as CSV, then choose the CSV here."); return; }
    try {
      const rows = parseCsv(await f.text());
      // some brokers put a few title lines above the real header: use the first row that maps at least 4 fields
      let hi = rows.findIndex((r) => Object.keys(autoMap(r)).length >= 4);
      if (hi < 0) hi = 0;
      const headers = rows[hi] || [];
      if (!headers.length || rows.length - hi < 2) throw new Error("empty");
      setFile({ name: f.name, headers, rows: rows.slice(hi + 1) });
      setMap(autoMap(headers));
    } catch (e) { setErr("Could not read this file. Choose a CSV tradebook export."); }
  };

  const result = useMemo(() => {
    if (!file) return null;
    const missing = BROKER_FIELDS.filter((f) => f.req && map[f.k] == null).map((f) => f.l);
    if (missing.length) return { missing };
    const fills = [];
    let skipped = 0;
    const cell = (r, k) => (map[k] == null ? "" : r[map[k]]);
    const num = (v) => parseFloat(String(v || "").replace(/[,₹\s]/g, ""));
    file.rows.forEach((r, i) => {
      const dt = parseDateTime(cell(r, "date"), map.time != null ? cell(r, "time") : "");
      const sideRaw = String(cell(r, "side")).trim().toUpperCase();
      const side = sideRaw.startsWith("B") ? "BUY" : sideRaw.startsWith("S") ? "SELL" : null;
      const qty = Math.abs(num(cell(r, "qty"))), price = num(cell(r, "price"));
      const raw = String(cell(r, "symbol")).trim();
      if (!dt || !side || !(qty > 0) || !(price > 0) || !raw) { skipped++; return; }
      fills.push({ i, raw, seg: cell(r, "segment"), order: String(cell(r, "order") || "").trim(), side, qty, price, date: dt.date, time: dt.time });
    });
    // one order filled in several parts is one execution: combine them at the average price
    const merged = [];
    const byOrder = new Map();
    fills.forEach((f) => {
      if (!f.order) { merged.push(f); return; }
      const k = `${f.raw}|${f.side}|${f.order}`;
      const x = byOrder.get(k);
      if (!x) { const n = { ...f }; byOrder.set(k, n); merged.push(n); return; }
      const q = x.qty + f.qty;
      x.price = r4((x.price * x.qty + f.price * f.qty) / q);
      x.qty = q;
      if (f.date + (f.time || "") < x.date + (x.time || "")) { x.date = f.date; x.time = f.time; }
    });
    const built = buildTrades(merged, cfg);
    const have = new Set(trades.map(tradeKey));
    const rows = built.trades.map((t) => ({ t, dup: have.has(tradeKey(t)) }));
    return { fills: fills.length, orders: merged.length, skipped, open: built.open, rows, fresh: rows.filter((x) => !x.dup).map((x) => x.t) };
  }, [file, map, cfg, trades]);

  const doImport = () => {
    if (!result || !result.fresh || !result.fresh.length) return;
    onImport(result.fresh);
    setDone(`Imported ${result.fresh.length} ${result.fresh.length === 1 ? "trade" : "trades"}. Open them in Trade history to add strategy, stop-loss and notes.`);
    setFile(null);
  };

  const step = { display: "flex", gap: 12, alignItems: "flex-start" };
  const num = (n) => <span style={{ width: 24, height: 24, borderRadius: 12, flex: "none", display: "grid", placeItems: "center", fontSize: 12, fontWeight: 800, background: "rgba(37,99,235,.12)", color: "var(--blue)" }}>{n}</span>;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div style={step}>
        {num(1)}
        <div style={{ fontSize: 13, lineHeight: 1.6, color: "var(--ink)" }}>
          Download your <b>tradebook as CSV</b> from your broker. Zerodha: Console → Reports → Tradebook → Download CSV. Upstox, Angel One, Dhan, Groww and Fyers have a similar tradebook or trade history export.
          Any CSV with date, symbol, buy/sell, quantity and price columns works.
        </div>
      </div>
      <div style={step}>
        {num(2)}
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <button className="btn primary" onClick={() => inputRef.current && inputRef.current.click()}><Ico d={I.upload} size={15} />Choose CSV file</button>
          {file && <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{file.name} · {file.rows.length} rows</span>}
          <input ref={inputRef} type="file" accept=".csv,.txt,.tsv,text/csv" hidden onChange={(e) => { load(e.target.files[0]); e.target.value = ""; }} />
        </div>
      </div>
      {err && <div role="alert" style={{ fontSize: 12.5, color: "var(--red)", marginLeft: 36 }}>{err}</div>}
      {done && <div role="status" style={{ fontSize: 13, color: "var(--green)", marginLeft: 36, fontWeight: 600 }}>{done}</div>}

      {file && (
        <>
          <div style={step}>
            {num(3)}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>Check the columns</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 10 }}>
                {BROKER_FIELDS.map((f) => (
                  <div key={f.k} style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 11.5, color: "var(--muted)", marginBottom: 4 }}>{f.l}{f.req ? " *" : ""}</div>
                    <Pick label={f.l} height={34} value={map[f.k] == null ? "" : String(map[f.k])} style={{ width: "100%", background: map[f.k] == null && f.req ? "var(--redBg)" : "var(--soft)" }}
                      onChange={(v) => setMap((m) => ({ ...m, [f.k]: v === "" ? null : Number(v) }))}
                      options={[{ v: "", l: f.req ? "Choose column" : "Not in file" }, ...file.headers.map((h, i) => ({ v: String(i), l: h || `Column ${i + 1}`, hint: file.rows[0] ? String(file.rows[0][i] || "").slice(0, 28) : "" }))]} />
                  </div>
                ))}
              </div>
            </div>
          </div>

          {result && result.missing ? (
            <div role="alert" style={{ fontSize: 12.5, color: "var(--red)", marginLeft: 36 }}>Choose a column for: {result.missing.join(", ")}.</div>
          ) : result && (
            <div style={step}>
              {num(4)}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>Preview</div>
                <StatStrip items={[
                  ["Fills read", result.orders !== result.fills ? `${result.fills} (${result.orders} orders)` : result.fills],
                  ["Trades built", result.rows.length],
                  ["New", result.fresh.length, "var(--green)"],
                  ["Already logged", result.rows.length - result.fresh.length],
                  ["Still open", result.open],
                  ["Rows skipped", result.skipped, result.skipped ? "var(--red)" : "var(--ink)"],
                ]} />
                <div style={{ border: "1px solid var(--line)", borderRadius: 14, overflow: "auto", maxHeight: 280 }}>
                  <table style={{ minWidth: 640 }}>
                    <thead><tr><th>Date</th><th>Symbol</th><th>Side</th><th style={{ textAlign: "right" }}>Qty</th><th style={{ textAlign: "right" }}>Entry</th><th style={{ textAlign: "right" }}>Exit</th><th style={{ textAlign: "right" }}>Net P&amp;L</th><th /></tr></thead>
                    <tbody>
                      {result.rows.slice(0, 60).map(({ t, dup }, i) => {
                        const p = pnlOf(t);
                        return (
                          <tr key={i} style={{ opacity: dup ? 0.45 : 1 }}>
                            <td className="mono" style={{ padding: "9px 14px", color: "var(--muted)" }}>{fmtDate(t.date)} {t.time || ""}</td>
                            <td style={{ padding: "9px 14px", fontWeight: 600 }}><WithLogo symbol={t.symbol} /></td>
                            <td style={{ padding: "9px 14px", color: t.side === "BUY" ? "var(--green)" : "var(--red)" }}>{t.side === "BUY" ? "Long" : "Short"}</td>
                            <td className="mono" style={{ padding: "9px 14px", textAlign: "right" }}>{t.qty}</td>
                            <td className="mono" style={{ padding: "9px 14px", textAlign: "right" }}>{t.entry}</td>
                            <td className="mono" style={{ padding: "9px 14px", textAlign: "right" }}>{t.exit == null ? "–" : t.exit}</td>
                            <td className="mono" style={{ padding: "9px 14px", textAlign: "right", fontWeight: 700, color: pnlColor(p) }}>{p == null ? "Open" : sg(p)}</td>
                            <td style={{ padding: "9px 14px", fontSize: 11.5, color: "var(--muted)" }}>{dup ? "Already logged" : "New"}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {result.rows.length > 60 && <div style={{ fontSize: 11.5, color: "var(--faint)", marginTop: 6 }}>Showing the first 60 of {result.rows.length}.</div>}
                <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 12, flexWrap: "wrap" }}>
                  <button className="btn primary" disabled={!result.fresh.length} onClick={doImport} style={{ opacity: result.fresh.length ? 1 : 0.5 }}>Import {result.fresh.length} {result.fresh.length === 1 ? "trade" : "trades"}</button>
                  <span style={{ fontSize: 12, color: "var(--muted)" }}>{cfg.charges && cfg.charges.auto !== false ? "Estimated charges are added to each trade." : "Charges are not added (switched off in Setup)."} Trades already in your journal are skipped.</span>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function BackupPane({ state, onRestore, onBackedUp }) {
  const { trades, notes, journal, reviews, cfg, lastBackup } = state;
  const [imgCount, setImgCount] = useState(null);
  const [busy, setBusy] = useState(false);
  const [incoming, setIncoming] = useState(null);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");
  const inputRef = useRef(null);
  useEffect(() => { imgAll().then((m) => setImgCount(Object.keys(m).length)).catch(() => setImgCount(0)); }, [done]);
  const stamp = todayStr();
  const ago = lastBackup ? Math.floor((Date.now() - lastBackup) / 864e5) : null;

  const fullBackup = async () => {
    setBusy(true); setDone(""); setErr("");
    const images = {};
    const ids = new Set();
    trades.forEach((t) => (t.images || []).forEach((id) => ids.add(id)));
    Object.values(journal).forEach((e) => (e.images || []).forEach((id) => ids.add(id)));
    for (const id of ids) { try { const d = await loadImageData(id); if (d) images[id] = d; } catch (e) { /* skip one image */ } }
    const payload = { app: "trade-journal-pro", version: 1, exportedAt: new Date().toISOString(), data: { trades, notes, journal, reviews, cfg }, images };
    downloadFile(`trade-journal-backup-${stamp}.json`, JSON.stringify(payload), "application/json");
    setBusy(false); onBackedUp(); setDone("Backup downloaded. Keep it in Google Drive, email or a pen drive.");
  };
  const tradesCsv = () => {
    const num = {};
    [...trades].sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")) || a.id - b.id).forEach((t, i) => { num[t.id] = i + 1; });
    const rows = [["No", "Date", "Time", "Symbol", "Market", "Side", "Qty", "Closed qty", "Entry", "Exit", "Stop", "Target", "Charges", "Net P&L", "Return %", "R multiple", "Strategy", "Emotion", "Mistake", "Notes", "Closed on"]];
    [...trades].sort((a, b) => num[a.id] - num[b.id]).forEach((t) => {
      const p = pnlOf(t), pc = pctOf(t), rr = rrOf(t);
      rows.push([num[t.id], t.date, t.time || "", t.symbol, t.market || "", t.side === "BUY" ? "Long" : "Short", t.qty, cqOf(t), t.entry, t.exit == null ? "" : t.exit, t.stop == null ? "" : t.stop, t.target == null ? "" : t.target,
        t.fee || 0, p == null ? "" : Math.round(p * 100) / 100, pc == null ? "" : pc.toFixed(2), rr == null ? "" : rr.toFixed(2), t.strategy || "", t.emotion || "", t.mistake || "", t.notes || "", t.exit == null ? "" : dayOf(t)]);
    });
    downloadFile(`trades-${stamp}.csv`, toCsv(rows), "text/csv;charset=utf-8");
  };
  const journalCsv = () => {
    const day = {};
    trades.forEach((t) => { if (t.exit == null) return; const k = dayOf(t), d = (day[k] = day[k] || { pnl: 0, n: 0 }); d.pnl += pnlOf(t); d.n++; });
    const rules = cfg.rules || [];
    const rows = [["Date", "Net P&L", "Trades", "Grade", "Mood", "Energy", "Day type", "Rules followed", "Only planned setups", "Plan", "Review", "Lesson", "Screenshots"]];
    Object.keys(journal).sort().forEach((d) => {
      const e = journal[d], i = day[d];
      rows.push([d, i ? Math.round(i.pnl * 100) / 100 : "", i ? i.n : 0, e.grade || "", e.mood || "", e.energy || "", (e.tags || []).join("; "),
        rules.length ? `${rules.filter((r) => (e.rules || {})[r]).length}/${rules.length}` : "", e.planned === "yes" ? "Yes" : e.planned === "no" ? "No" : "", e.plan || "", e.review || "", e.lesson || "", (e.images || []).length]);
    });
    downloadFile(`journal-${stamp}.csv`, toCsv(rows), "text/csv;charset=utf-8");
  };
  const pickFile = async (f) => {
    setErr(""); setDone(""); setIncoming(null);
    if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      const data = j && j.data ? j.data : j; // also accepts the raw saved state of either file
      if (!data || !Array.isArray(data.trades)) throw new Error("bad");
      const c = cleanData(data);
      const images = j.images && typeof j.images === "object" ? Object.fromEntries(Object.entries(j.images).filter(([, v]) => typeof v === "string" && v.startsWith("data:image/"))) : {};
      setIncoming({ name: f.name, data: { ...data, trades: c.trades, notes: c.notes, journal: c.journal, reviews: c.reviews }, bad: c.bad.length, images, at: j.exportedAt || null });
    } catch (e) { setErr("This file is not a Trade Journal backup."); }
  };
  const restore = async (mode) => {
    setBusy(true);
    await onRestore(incoming, mode);
    setBusy(false); setIncoming(null);
    setDone(mode === "replace" ? "Backup restored. Everything now matches the file." : "Backup merged. New trades, entries and notes were added; nothing here was removed.");
  };

  const tile = { padding: "14px 16px", borderRadius: 16, border: "1px solid var(--line)", background: "var(--card)", display: "flex", flexDirection: "column", gap: 10, minWidth: 0 };
  const warn = !lastBackup || ago >= 7;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", borderRadius: 14, background: warn ? "rgba(245,158,11,.12)" : "var(--greenBg)", border: `1px solid ${warn ? "rgba(245,158,11,.4)" : "rgba(16,185,129,.35)"}` }}>
        <span style={{ color: warn ? "#D97706" : "var(--green)", display: "inline-flex" }}><Ico d={warn ? I.alert : <path d="M5 12.5l4.5 4.5L19 7.5" />} size={20} /></span>
        <div style={{ fontSize: 13, lineHeight: 1.5 }}>
          <b>{!lastBackup ? "No backup yet." : ago === 0 ? "Backed up today." : `Last backup ${ago} ${ago === 1 ? "day" : "days"} ago.`}</b>{" "}
          Your journal is saved only in this browser. Clearing browser data or changing computer removes it, so download a backup every week.
        </div>
      </div>

      <StatStrip items={[["Trades", trades.length], ["Journal days", Object.keys(journal).length], ["Reviews", Object.keys(reviews).length], ["Notes", notes.length], ["Screenshots", imgCount == null ? "…" : imgCount]]} />

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12 }}>
        <div style={tile}>
          <div style={{ fontSize: 14, fontWeight: 700 }}>Full backup</div>
          <div style={{ fontSize: 12.5, color: "var(--muted)", lineHeight: 1.5, flex: 1 }}>Everything in one .json file: trades, journal, reviews, notes, setup and screenshots. Use it to restore or move to another computer.</div>
          <button className="btn primary" onClick={fullBackup} disabled={busy}><Ico d={I.download} size={15} />{busy ? "Preparing…" : "Download backup"}</button>
        </div>
        <div style={tile}>
          <div style={{ fontSize: 14, fontWeight: 700 }}>Spreadsheet exports</div>
          <div style={{ fontSize: 12.5, color: "var(--muted)", lineHeight: 1.5, flex: 1 }}>.csv files that open in Excel or Google Sheets, for your CA, tax filing or your own analysis.</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn" onClick={tradesCsv}><Ico d={I.download} size={15} />Trades</button>
            <button className="btn" onClick={journalCsv} disabled={!Object.keys(journal).length}><Ico d={I.download} size={15} />Journal</button>
          </div>
        </div>
        <div style={tile}>
          <div style={{ fontSize: 14, fontWeight: 700 }}>Restore</div>
          <div style={{ fontSize: 12.5, color: "var(--muted)", lineHeight: 1.5, flex: 1 }}>Open a backup file. You will choose whether it replaces what is here or is merged in.</div>
          <button className="btn" onClick={() => inputRef.current && inputRef.current.click()} disabled={busy}><Ico d={I.upload} size={15} />Open backup file</button>
          <input ref={inputRef} type="file" accept=".json,application/json" hidden onChange={(e) => { pickFile(e.target.files[0]); e.target.value = ""; }} />
        </div>
      </div>

      {err && <div role="alert" style={{ fontSize: 12.5, color: "var(--red)" }}>{err}</div>}
      {done && <div role="status" style={{ fontSize: 13, color: "var(--green)", fontWeight: 600 }}>{done}</div>}

      {incoming && (
        <div style={{ padding: "14px 16px", borderRadius: 16, border: "1px solid rgba(37,99,235,.35)", background: "rgba(37,99,235,.06)", display: "grid", gap: 12 }}>
          <div style={{ fontSize: 13.5 }}>
            <b>{incoming.name}</b>{incoming.at ? <span style={{ color: "var(--muted)" }}> · saved {new Date(incoming.at).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span> : null}
          </div>
          <StatStrip items={[["Trades", incoming.data.trades.length], ["Journal days", Object.keys(incoming.data.journal || {}).length], ["Reviews", Object.keys(incoming.data.reviews || {}).length], ["Notes", (incoming.data.notes || []).length], ["Screenshots", Object.keys(incoming.images || {}).length]]} />
          {incoming.bad > 0 && <div role="alert" style={{ fontSize: 12.5, color: "#B45309" }}>{incoming.bad} damaged {incoming.bad === 1 ? "trade" : "trades"} in this file (missing symbol, date or price) will be skipped.</div>}
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <button className="btn primary" disabled={busy} onClick={() => restore("merge")}>Merge into my journal</button>
            <button className="btn danger" disabled={busy} onClick={() => restore("replace")}>Replace everything</button>
            <button className="btn" disabled={busy} onClick={() => setIncoming(null)}>Cancel</button>
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.5 }}>Merge keeps everything here and adds what is new (same trades are skipped; for a day written in both, yours is kept). Replace makes this journal an exact copy of the file.</div>
        </div>
      )}
    </div>
  );
}

function BackupModal({ state, onClose, onRestore, onBackedUp, onImportTrades }) {
  const [tab, setTab] = useState("backup");
  useEffect(() => {
    const h = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 60, display: "grid", placeItems: "center", padding: 16 }}>
      <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(15,23,42,.45)" }} />
      <div role="dialog" aria-label="Backup and import" className="card" style={{ position: "relative", width: "min(980px, 100%)", maxHeight: "94vh", display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "14px 24px", borderBottom: "1px solid var(--line)", flex: "none", flexWrap: "wrap" }}>
          <div>
            <div style={{ fontSize: 18, fontWeight: 700, letterSpacing: "-0.01em" }}>Backup &amp; import</div>
            <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>Keep a copy of your journal, or bring trades in from your broker</div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <Seg label="Section" value={tab} onChange={setTab} options={[{ v: "backup", l: "Backup & restore" }, { v: "broker", l: "Broker import" }]} />
            <button className="iconbtn" aria-label="Close" onClick={onClose} style={{ width: 34, height: 34, borderRadius: 10, boxShadow: "none" }}><Ico d={<path d="M6 6l12 12M18 6L6 18" />} size={16} /></button>
          </div>
        </div>
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "18px 24px 22px" }}>
          {tab === "backup"
            ? <BackupPane state={state} onRestore={onRestore} onBackedUp={onBackedUp} />
            : <BrokerPane cfg={state.cfg} trades={state.trades} onImport={onImportTrades} />}
        </div>
      </div>
    </div>
  );
}

/* ---------------------------- safety net ---------------------------- */
/* If one section hits an unexpected error, only that section shows this card; the rest of the page and the data stay as they are. */
class Boundary extends React.Component {
  constructor(props) { super(props); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err, info) { console.error("Trade Journal: a section failed to render.", err, info && info.componentStack); }
  render() {
    if (!this.state.err) return this.props.children;
    const card = (
      <div className="card" role="alert" style={{ position: "relative", padding: "28px 24px", textAlign: "center", maxWidth: 560, margin: "0 auto" }}>
        <div style={{ fontSize: 15, fontWeight: 700 }}>{this.props.label || "This section"} could not be shown</div>
        <div style={{ fontSize: 13, color: "var(--muted)", margin: "6px auto 14px", maxWidth: 440, lineHeight: 1.55 }}>Your data is safe. Try again, or open Backup and download a backup before changing anything.</div>
        <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
          <button className="btn" onClick={() => this.setState({ err: null })}>Try again</button>
          {this.props.onClose && <button className="btn" onClick={() => { this.setState({ err: null }); this.props.onClose(); }}>Close</button>}
        </div>
        <div className="mono" style={{ fontSize: 11.5, color: "var(--faint)", marginTop: 12, wordBreak: "break-word" }}>{String((this.state.err && this.state.err.message) || this.state.err)}</div>
      </div>
    );
    if (!this.props.overlay) return card;
    return (
      <div style={{ position: "fixed", inset: 0, zIndex: 60, display: "grid", placeItems: "center", padding: 16 }}>
        <div style={{ position: "absolute", inset: 0, background: "rgba(15,23,42,.45)" }} />
        {card}
      </div>
    );
  }
}

/* ------------------------------- page ------------------------------ */
const THEME_KEY = "trade-journal-pro-theme";
const OverviewM = memo(Overview);
const HistoryM = memo(History);
const NotesM = memo(Notes);
const JournalM = memo(Journal);

const BACKUP_KEY = "trade-journal-pro-last-backup";
const EMPTY_REMOTE = () => ({ trades: [], notes: [], journal: {}, reviews: {}, cfg: normCfg(null), lastBackup: null });
let tempIdSeq = 0;
const REFRESH_MS = 60000; // how often the open page asks the server for changes made elsewhere
/* content of a record, whatever order its fields are in; "updated" and "was" exist only on this page */
const sameRecord = (a, b) => {
  const text = (v) => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).filter(([f]) => f !== "updated" && f !== "was").sort(([p], [q]) => (p < q ? -1 : 1))) : x));
  return a === b || text(a) === text(b);
};
/* what the server is known to have, record by record */
const serverCopy = (s) => ({ trades: new Map(s.trades.map((t) => [t.id, t])), notes: new Map(s.notes.map((n) => [n.id, n])), journal: { ...s.journal }, reviews: { ...s.reviews }, cfg: s.cfg });

/* Props:
   io            optional server adapter; when given, data is loaded from and saved to it instead of this browser
   embedded      true when the page sits inside a site layout that has its own header
   theme         "light" | "dark" to follow the site's theme
   onToggleSidebar, onLogout   used by the standalone header */
export default function TradingPro({ onToggleSidebar, onLogout, io, embedded, theme }) {
  const remote = !!io;
  const [state, setState] = useState(() => (remote ? EMPTY_REMOTE() : loadState()));
  const stateRef = useRef(state);
  const [phase, setPhase] = useState(remote ? "loading" : "ready"); // loading | ready | error
  const [loadErr, setLoadErr] = useState("");
  const [saving, setSaving] = useState(false);
  const [syncErr, setSyncErr] = useState(null); // { message, temporary }
  const [syncedAt, setSyncedAt] = useState(null); // last time this page and the server agreed
  const [today, setToday] = useState(todayStr);
  const onServer = useRef(null); // see serverCopy
  const syncing = useRef(false);
  const failing = useRef(null);  // same as syncErr, readable from timers
  const changeNo = useRef(0);    // counts changes made on this page, to notice one made while saving or refreshing
  const idMap = useRef({});
  const resolveId = (id) => (idMap.current[id] != null ? idMap.current[id] : id);

  // apply a change made by this page itself (no server write)
  const internal = useCallback((fn) => {
    const next = typeof fn === "function" ? fn(stateRef.current) : fn;
    stateRef.current = next;
    setState(next);
  }, []);

  // Write every record that differs between this page and the server. A record is ticked off only after the server
  // accepted it, so a failed save stays due and trying again never creates a second copy of the ones that went through.
  const syncPass = useCallback(async () => {
    const have = onServer.current, want = stateRef.current;
    let failed = null;
    const step = async (work) => {
      try { await work(); } catch (e) {
        failed = failed || e;
        // server not reachable or overloaded: stop here. Anything else concerns this record only.
        if (!e || !e.status || [401, 429, 502, 503, 504].includes(e.status)) throw e;
      }
    };
    const wantT = new Set(want.trades.map((t) => t.id)), wantN = new Set(want.notes.map((n) => n.id));
    const gone = [...have.trades.values()].filter((t) => !wantT.has(t.id));
    if (gone.length > 1 && gone.length === have.trades.size) await step(async () => { await io.clearTrades(); have.trades.clear(); });
    else for (const t of gone) await step(async () => { await io.deleteTrade(t); have.trades.delete(t.id); });
    for (const t of want.trades) {
      const old = have.trades.get(t.id);
      if (old === t) continue;
      await step(async () => {
        const saved = await io.saveTrade(t, old || null);
        have.trades.delete(t.id);
        have.trades.set(saved.id, saved);
        if (saved.id !== t.id) idMap.current[t.id] = saved.id;
        // an edit made while this was being saved stays on screen and is sent in the next pass
        internal((s) => ({ ...s, trades: s.trades.map((x) => (x === t ? saved : x.id === t.id ? { ...x, id: saved.id, _srv: saved._srv } : x)) }));
      });
    }
    for (const n of [...have.notes.values()]) if (!wantN.has(n.id)) await step(async () => { await io.deleteNote(n); have.notes.delete(n.id); });
    for (const n of want.notes) {
      const old = have.notes.get(n.id);
      if (old === n) continue;
      const tradeId = n.tradeId == null ? null : resolveId(n.tradeId);
      if (tradeId < 0 && wantT.has(tradeId)) continue; // its trade is not saved yet, so the note waits for it
      await step(async () => {
        const saved = { ...(await io.saveNote({ ...n, tradeId }, old || null)) };
        if (saved.id !== n.id) saved.was = n.id;
        have.notes.delete(n.id);
        have.notes.set(saved.id, saved);
        internal((s) => ({ ...s, notes: s.notes.map((x) => (x === n ? saved : x.id === n.id ? { ...x, id: saved.id, was: saved.was } : x)) }));
      });
    }
    for (const [field, put] of [["journal", io.putDay], ["reviews", io.putReview]]) {
      const a = have[field], b = want[field] || {};
      for (const k of Object.keys(a)) if (!(k in b)) await step(async () => { await put(k, null, a[k]); delete a[k]; });
      for (const k of Object.keys(b)) if (a[k] !== b[k]) await step(async () => { await put(k, b[k], a[k] || null); a[k] = b[k]; });
    }
    if (have.cfg !== want.cfg) await step(async () => { await io.saveSettings(want.cfg, have.cfg); have.cfg = want.cfg; });
    return failed;
  }, [io, internal]);

  const sync = useCallback(async () => {
    if (syncing.current || !onServer.current) return; // a running save picks up newer changes itself
    syncing.current = true;
    setSaving(true);
    let failed = null, seen;
    try {
      do { seen = changeNo.current; failed = await syncPass(); } while (seen !== changeNo.current);
    } catch (e) { failed = e; }
    syncing.current = false;
    failing.current = failed ? { message: (failed && failed.message) || "Network error", temporary: !failed.status || failed.status >= 500 || failed.status === 429 } : null;
    setSyncErr(failing.current);
    setSaving(false);
    if (!failed) setSyncedAt(Date.now());
  }, [syncPass]);

  // apply a change made by the user; in server mode it is also written to the server
  const update = useCallback((fn) => {
    const prev = stateRef.current;
    const next = fn(prev);
    if (next === prev) return;
    stateRef.current = next;
    setState(next);
    if (remote) { changeNo.current += 1; sync(); }
  }, [remote, sync]);
  const newTradeId = (s) => (remote ? -(Date.now() * 100 + (++tempIdSeq % 100)) : Math.max(0, ...s.trades.map((t) => t.id)) + 1);

  const load = useCallback(() => {
    if (!remote) return;
    setPhase("loading"); setLoadErr("");
    IMG_IO.load = io.loadImage || null;
    io.load().then((d) => {
      let lastBackup = null;
      try { lastBackup = Number(window.localStorage.getItem(BACKUP_KEY)) || null; } catch (e) { /* storage unavailable */ }
      const next = { trades: d.trades || [], notes: d.notes || [], journal: d.journal || {}, reviews: d.reviews || {}, cfg: normCfg(d.cfg), lastBackup };
      idMap.current = {};
      onServer.current = serverCopy(next);
      failing.current = null;
      setSyncErr(null);
      setSyncedAt(Date.now());
      stateRef.current = next;
      setState(next);
      setDataVer((v) => v + 1);
      setPhase("ready");
    }, (e) => {
      setLoadErr((e && e.status === 401) ? "Your session has expired. Please log in again." : "Could not load your journal from the server. Check your connection and try again.");
      setPhase("error");
    });
  }, [remote, io]);
  useEffect(() => { load(); }, [load]);

  // Quietly pick up changes made on another device or tab. Records that did not change keep their identity, so nothing
  // is redrawn for them, and the result is dropped when something was changed here in the meantime.
  const refreshing = useRef(false);
  const refresh = useCallback(async () => {
    if (syncing.current || refreshing.current || failing.current || !onServer.current) return;
    refreshing.current = true;
    const at = changeNo.current;
    try {
      const d = await io.load();
      if (syncing.current || at !== changeNo.current) return;
      const cur = stateRef.current;
      const list = (now, fresh) => {
        const byId = new Map(now.map((x) => [x.id, x]));
        const out = fresh.map((x) => { const o = byId.get(x.id); return !o ? x : sameRecord(o, x) ? o : o.was ? { ...x, was: o.was } : x; });
        return out.length === now.length && out.every((x) => byId.get(x.id) === x) ? now : out;
      };
      const dict = (now, fresh) => {
        const out = Object.fromEntries(Object.entries(fresh).map(([k, v]) => [k, k in now && sameRecord(now[k], v) ? now[k] : v]));
        const keys = Object.keys(out);
        return keys.length === Object.keys(now).length && keys.every((k) => now[k] === out[k]) ? now : out;
      };
      const cfg = normCfg(d.cfg);
      const next = { ...cur, trades: list(cur.trades, d.trades), notes: list(cur.notes, d.notes), journal: dict(cur.journal, d.journal), reviews: dict(cur.reviews, d.reviews), cfg: sameRecord(cur.cfg, cfg) ? cur.cfg : cfg };
      onServer.current = serverCopy(next);
      if (["trades", "notes", "journal", "reviews", "cfg"].some((k) => next[k] !== cur[k])) internal(next);
      setSyncedAt(Date.now());
    } catch (e) { /* keep what is on screen; the next try is a minute away */ } finally { refreshing.current = false; }
  }, [io, internal]);
  useEffect(() => {
    // runs while the page is visible: new day at midnight, unsaved changes again after a dropped connection, fresh data
    let last = Date.now();
    const tick = (age) => {
      setToday(todayStr());
      if (!remote || document.visibilityState !== "visible" || Date.now() - last < age) return;
      last = Date.now();
      if (failing.current) { if (failing.current.temporary) sync(); } else refresh();
    };
    const id = setInterval(() => tick(REFRESH_MS), 5000);
    const back = () => tick(5000);
    window.addEventListener("focus", back);
    window.addEventListener("online", back);
    document.addEventListener("visibilitychange", back);
    return () => { clearInterval(id); window.removeEventListener("focus", back); window.removeEventListener("online", back); document.removeEventListener("visibilitychange", back); };
  }, [remote, sync, refresh]);
  useEffect(() => {
    if (!remote || !(saving || syncErr)) return undefined;
    // warn before leaving while a change is not on the server yet
    const h = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [remote, saving, syncErr]);
  const [tab, setTab] = useState("overview");
  const [mounted, setMounted] = useState({ overview: true });
  const [, startTransition] = useTransition();
  const [darkOwn, setDark] = useState(() => { try { return window.localStorage.getItem(THEME_KEY) === "dark"; } catch (e) { return false; } });
  useEffect(() => { if (theme == null) { try { window.localStorage.setItem(THEME_KEY, darkOwn ? "dark" : "light"); } catch (e) { /* storage unavailable */ } } }, [darkOwn, theme]);
  const dark = theme != null ? theme === "dark" : darkOwn;
  const [dataVer, setDataVer] = useState(0); // bumps when data is replaced from outside (restore, another tab) so open drafts reload
  const [loadNote, setLoadNote] = useState(() => ({ ...LOAD_INFO }));
  const [modal, setModal] = useState(null); // {type:'trade', trade?} | {type:'setup'}
  const market = useMarketOpen();
  const marketOpen = market.open;

  const [storageErr, setStorageErr] = useState(false);
  useEffect(() => {
    if (remote) return;
    try { window.localStorage.setItem(STORE_KEY, JSON.stringify(state)); setStorageErr(false); } catch (e) { setStorageErr(true); }
  }, [state, remote]);
  useEffect(() => {
    // the same journal open in another browser tab: take its saved changes instead of overwriting them
    if (remote) return undefined;
    const onStorage = (e) => {
      if (e.key !== STORE_KEY || !e.newValue) return;
      try {
        const s = JSON.parse(e.newValue);
        if (!s || !Array.isArray(s.trades)) return;
        const c = cleanData(s);
        internal({ trades: c.trades, notes: c.notes, journal: c.journal, reviews: c.reviews, cfg: normCfg(s.cfg), lastBackup: Number.isFinite(s.lastBackup) ? s.lastBackup : null });
        setDataVer((v) => v + 1);
      } catch (err) { /* ignore a half-written value */ }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [remote, internal]);
  useEffect(() => {
    // remove screenshots that no trade or journal day uses any more (runs once, before anything new is added)
    if (remote) return;
    const used = new Set();
    state.trades.forEach((t) => (t.images || []).forEach((id) => used.add(id)));
    Object.values(state.journal || {}).forEach((e) => (e.images || []).forEach((id) => used.add(id)));
    imgAll().then((m) => Object.keys(m).forEach((id) => { if (!used.has(id)) imgDel(id).catch(() => {}); })).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const { trades, notes, cfg } = state;
  const journal = state.journal || {};
  const reviews = state.reviews || {};
  const st = useMemo(() => computeStats(trades), [trades]);

  // Live price and running P&L of open positions. The backend says when to ask again: every few seconds while the
  // market is open, rarely when it is closed. Asked at once after an open trade was changed and saved.
  const [live, setLive] = useState(null);
  const [liveLate, setLiveLate] = useState(false);
  const lastAsk = useRef({ sig: "", at: 0 });
  const openSig = useMemo(() => trades.filter((t) => t.id > 0 && openQtyOf(t) > 0).map((t) => [t.id, t.market, t.symbol, t.side, openQtyOf(t), t.entry, t.stop, t.target, t.expiry].join("|")).join(","), [trades]);
  useEffect(() => {
    if (!remote || !io.live || phase !== "ready" || saving || !openSig) return undefined;
    let timer = 0, gone = false, busy = false, fails = 0;
    async function ask() {
      clearTimeout(timer);
      if (busy || document.visibilityState !== "visible") return; // asked again as soon as the page is looked at
      busy = true;
      lastAsk.current = { sig: openSig, at: Date.now() };
      let wait = 5;
      try {
        const d = await io.live();
        if (gone) return;
        fails = 0; wait = d.nextPoll || 5;
        setLive(d); setLiveLate(false);
      } catch (e) {
        if (gone) return;
        fails += 1; wait = Math.min(60, 5 * 2 ** fails);
        if (fails > 1) setLiveLate(true);
      } finally { busy = false; }
      timer = setTimeout(ask, wait * 1000);
    }
    const since = Date.now() - lastAsk.current.at;
    if (lastAsk.current.sig === openSig && since < 5000) timer = setTimeout(ask, 5000 - since); else ask();
    const back = () => { if (Date.now() - lastAsk.current.at > 2000) ask(); };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    return () => { gone = true; clearTimeout(timer); document.removeEventListener("visibilitychange", back); window.removeEventListener("online", back); };
  }, [remote, io, phase, saving, openSig]);
  const setExpiry = useCallback((id, expiry) => update((s0) => ({ ...s0, trades: s0.trades.map((t) => (t.id === id ? { ...t, expiry } : t)) })), [update]);
  const liveCtx = useMemo(() => ({ data: live, late: liveLate, setExpiry }), [live, liveLate, setExpiry]);

  // switching tabs: the tab highlights at once, panels stay mounted after their first visit so a switch is only a show/hide
  const go = useCallback((k) => {
    setTab(k);
    startTransition(() => setMounted((m) => (m[k] ? m : { ...m, [k]: true })));
  }, []);
  useEffect(() => {
    // after the first paint, prepare the other tabs in the background
    const id = setTimeout(() => startTransition(() => setMounted({ overview: true, history: true, journal: true, notes: true })), 500);
    return () => clearTimeout(id);
  }, []);
  const openTrade = useCallback((t) => setModal({ type: "trade", trade: t }), []);
  const clearTrades = useCallback(() => update((s0) => ({ ...s0, trades: [] })), [update]);
  const goHistory = useCallback(() => go("history"), [go]);
  const setNotes = useCallback((n) => update((s0) => ({ ...s0, notes: n })), [update]);
  const saveEntry = useCallback((date, entry) => update((s0) => {
    const j = { ...(s0.journal || {}) };
    if (entryEmpty(entry)) { if (!(date in j)) return s0; delete j[date]; } else j[date] = { ...entry, updated: Date.now() };
    return { ...s0, journal: j };
  }), [update]);
  const newTradeOn = useCallback((date) => setModal({ type: "trade", k: Date.now(), draft: { date } }), []);
  const saveReview = useCallback((key, v) => update((s0) => {
    const r = { ...(s0.reviews || {}) };
    if (reviewEmpty(v)) { if (!(key in r)) return s0; delete r[key]; } else r[key] = { ...v, updated: Date.now() };
    return { ...s0, reviews: r };
  }), [update]);
  const importTrades = useCallback((list) => update((s0) => {
    const base = Math.max(0, ...s0.trades.map((t) => t.id));
    return { ...s0, trades: [...s0.trades, ...list.map((t, i) => ({ ...t, id: remote ? newTradeId(s0) - i : base + i + 1 }))] };
  }), [update, remote]); // eslint-disable-line react-hooks/exhaustive-deps
  const applyCharges = useCallback((ch) => update((s0) => ({
    ...s0,
    trades: s0.trades.map((t) => {
      if (t.exit == null || t.fee > 0) return t;
      const e = estimateCharges(t, ch);
      return e ? { ...t, fee: Math.round(e.total * 100) / 100, feeAuto: true } : t;
    }),
  })), [update]);
  const markBackedUp = useCallback(() => {
    const at = Date.now();
    try { window.localStorage.setItem(BACKUP_KEY, String(at)); } catch (e) { /* storage unavailable */ }
    internal((s0) => ({ ...s0, lastBackup: at }));
  }, [internal]);
  const restoreBackup = useCallback(async (inc, mode) => {
    // images from the file are saved in this browser under new ids; in server mode they are uploaded when their trade or day is saved
    const imgs = inc.images || {};
    const remap = {};
    for (const id of Object.keys(imgs)) {
      try { const nid = newImgId(); await imgPut(nid, imgs[id]); imgCache.set(nid, imgs[id]); remap[id] = nid; } catch (e) { /* skip this image */ }
    }
    const mapImgs = (list) => (Array.isArray(list) ? list.map((id) => remap[id]).filter(Boolean) : list);
    const data = {
      ...inc.data,
      trades: inc.data.trades.map((t) => (t.images ? { ...t, images: mapImgs(t.images) } : t)),
      journal: Object.fromEntries(Object.entries(inc.data.journal || {}).map(([k, e]) => [k, e.images ? { ...e, images: mapImgs(e.images) } : e])),
    };
    inc = { ...inc, data };
    update((s0) => {
      const d = inc.data;
      if (mode === "replace") {
        // in server mode every record gets a fresh id, so the server creates them as new
        if (remote) {
          const tmap = {};
          const ts = d.trades.map((t, i) => { const id = newTradeId(s0) - i; tmap[t.id] = id; return { ...t, id }; });
          const ns = (d.notes || []).map((n, i) => ({ ...n, id: Date.now() * 10 + i, tradeId: n.tradeId != null && tmap[n.tradeId] != null ? tmap[n.tradeId] : null }));
          return { ...s0, trades: ts, notes: ns, journal: d.journal || {}, reviews: d.reviews || {}, cfg: normCfg(d.cfg || s0.cfg) };
        }
        return { ...s0, trades: d.trades, notes: d.notes || [], journal: d.journal || {}, reviews: d.reviews || {}, cfg: normCfg(d.cfg || s0.cfg) };
      }
      // merge: keep everything here, add what is new, and point imported notes at the right trades
      const byKey = {};
      s0.trades.forEach((t) => { byKey[tradeKey(t)] = t.id; });
      let next = Math.max(0, ...s0.trades.map((t) => t.id));
      const idMap = {}, add = [];
      d.trades.forEach((t) => {
        const k = tradeKey(t);
        if (byKey[k] != null) idMap[t.id] = byKey[k];
        else { const id = remote ? newTradeId(s0) - add.length : ++next; idMap[t.id] = id; byKey[k] = id; add.push({ ...t, id }); }
      });
      const noteIds = new Set(s0.notes.map((n) => n.id));
      const addNotes = (d.notes || []).filter((n) => !noteIds.has(n.id)).map((n) => ({ ...n, tradeId: n.tradeId != null && idMap[n.tradeId] != null ? idMap[n.tradeId] : null }));
      return { ...s0, trades: [...s0.trades, ...add], notes: [...s0.notes, ...addNotes], journal: { ...(d.journal || {}), ...(s0.journal || {}) }, reviews: { ...(d.reviews || {}), ...(s0.reviews || {}) } };
    });
    setDataVer((v) => v + 1);
  }, [update, remote]); // eslint-disable-line react-hooks/exhaustive-deps

  const needsBackup = trades.length > 0 && (!state.lastBackup || Date.now() - state.lastBackup > 7 * 864e5);
  const todayRisk = useMemo(() => {
    const r = cfg.risk || {};
    if (!(r.maxLoss > 0 || r.maxTrades > 0)) return null;
    const ts = trades.filter((t) => t.date === today); // trades taken today; the loss counts everything closed today
    const net = trades.filter((t) => t.exit != null && dayOf(t) === today).reduce((a, t) => a + pnlOf(t), 0);
    const lossHit = r.maxLoss > 0 && net <= -r.maxLoss;
    const countHit = r.maxTrades > 0 && ts.length >= r.maxTrades;
    const near = !lossHit && !countHit && r.maxLoss > 0 && net <= -0.8 * r.maxLoss;
    return lossHit || countHit || near ? { net, n: ts.length, lossHit, countHit, near, r } : null;
  }, [trades, cfg.risk, today]);

  const saveTrade = (data, formId, again) => {
    const id = formId && resolveId(formId); // the trade may have received its server id while the form was open
    update((s) => id
      ? { ...s, trades: s.trades.map((t) => (t.id === id ? { ...t, ...data } : t)) }
      : { ...s, trades: [...s.trades, { ...data, id: newTradeId(s) }] });
    // "Save & add another" reopens a fresh form that keeps the date, side, strategy and emotion
    setModal(again ? { type: "trade", k: Date.now(), draft: { date: data.date, side: data.side, strategy: data.strategy, emotion: data.emotion } } : null);
  };
  const duplicateTrade = (t) => setModal({ type: "trade", k: Date.now(), draft: { ...t, exit: null, cq: null, fee: 0, feeAuto: false, legs: undefined, notes: "", mistake: "None", images: [] } });
  const delTrade = (id) => { update((s) => ({ ...s, trades: s.trades.filter((t) => t.id !== resolveId(id)) })); setModal(null); };

  const tabs = [["overview", "Overview", I.grid], ["history", "Trade history", I.book], ["journal", "Journal", I.calendar], ["notes", "Notes", I.file]];

  return (
    <div className={"tjr" + (dark ? " dark" : "")}>
      <style>{CSS}</style>

      <header style={{ background: "var(--card)", boxShadow: "var(--shadow)", borderBottom: "1px solid var(--line)" }}>
        {!embedded && <div className="tj-top">
          <div style={{ display: "flex", alignItems: "center", gap: 14, minWidth: 0 }}>
            <button className="iconbtn" aria-label="Toggle sidebar" onClick={onToggleSidebar}><Ico d={I.chevrons} /></button>
            <div className="tj-logo" style={{ width: 32, height: 32, borderRadius: 16, background: "#059669", color: "#fff", display: "grid", placeItems: "center", fontWeight: 700, fontSize: 14, flex: "none" }} aria-hidden="true">J</div>
            <div style={{ minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <div className="tj-title" style={{ fontSize: 19, fontWeight: 800, letterSpacing: "-0.02em", textTransform: "uppercase", whiteSpace: "nowrap" }}>Trade Journal</div>
                <span style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: ".08em", padding: "2px 8px", borderRadius: 999, color: "#fff", background: "linear-gradient(135deg,#6366F1,#2563EB)" }}>PRO</span>
              </div>
              <div className="tj-sub" style={{ fontSize: 12.5, color: "var(--muted)" }}>Track · Analyze · Improve</div>
            </div>
          </div>
          <div className="tj-right" style={{ display: "flex", alignItems: "center", gap: 12, flex: "none" }}>
            <span className="pill" role="status" aria-label={marketOpen ? "Market open" : market.holiday ? "Market holiday" : "Market closed"} title={marketOpen ? "Market open" : market.holiday ? "NSE holiday" : "Market closed"} style={{ background: marketOpen ? "var(--greenBg)" : "var(--track)", color: marketOpen ? "var(--green)" : "var(--muted)" }}>
              <i style={{ width: 6, height: 6, borderRadius: 6, background: marketOpen ? "#10B981" : "var(--faint)" }} /><span className="tj-mkt">{marketOpen ? "MARKET OPEN" : market.holiday ? "MARKET HOLIDAY" : "MARKET CLOSED"}</span>
            </span>
            <button className="iconbtn" aria-label="Log out" onClick={onLogout}><Ico d={I.logout} /></button>
            {theme == null && <button className="iconbtn" aria-label={dark ? "Switch to light theme" : "Switch to dark theme"} onClick={() => setDark(!dark)}><Ico d={dark ? I.sun : I.moon} /></button>}
          </div>
        </div>}
        <div className="tj-bar" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 20px", borderTop: embedded ? "0" : "1px solid var(--line)", flexWrap: "wrap", columnGap: 12 }}>
          <div role="tablist" aria-label="Journal sections" className="tj-tabs">
            {tabs.map(([k, label, ic]) => (
              <button key={k} role="tab" id={`tab-${k}`} aria-controls={`panel-${k}`} className="tab" aria-selected={tab === k} tabIndex={tab === k ? 0 : -1} onClick={() => go(k)}
                onKeyDown={(e) => {
                  const keys = tabs.map((t) => t[0]);
                  const i = keys.indexOf(k);
                  const next = e.key === "ArrowRight" ? keys[(i + 1) % keys.length] : e.key === "ArrowLeft" ? keys[(i - 1 + keys.length) % keys.length] : e.key === "Home" ? keys[0] : e.key === "End" ? keys[keys.length - 1] : null;
                  if (next) { e.preventDefault(); go(next); const el = document.getElementById(`tab-${next}`); if (el) el.focus(); }
                }}><Ico d={ic} size={16} />{label}</button>
            ))}
          </div>
          <div className="tj-actions" style={{ display: "flex", gap: 10, padding: "8px 0", alignItems: "center" }}>
            {remote && phase === "ready" && (
              <span role="status" className={saving || syncErr ? undefined : "tj-synced"} title="Changes made on another device appear here within a minute" style={{ fontSize: 12, fontWeight: 600, color: syncErr ? "var(--red)" : "var(--muted)", whiteSpace: "nowrap" }}>
                {saving ? "Saving…" : syncErr ? "Not saved" : syncedAt ? `Updated ${new Date(syncedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}` : ""}
              </span>
            )}
            <button className="btn" onClick={() => setModal({ type: "setup" })}><Ico d={I.target} size={16} />Setup</button>
            <button className="btn" onClick={() => setModal({ type: "backup" })} style={{ position: "relative" }} title={needsBackup ? "No backup in the last 7 days" : "Backup and import"}>
              <Ico d={I.download} size={16} />Backup
              {needsBackup && <i aria-label="Backup due" style={{ position: "absolute", top: 3, right: 5, width: 9, height: 9, borderRadius: 9, background: "#F59E0B", boxShadow: "0 0 0 2px var(--soft)" }} />}
            </button>
            <button className="btn primary" disabled={phase !== "ready"} onClick={() => setModal({ type: "trade" })}><Ico d={I.plus} size={16} />New trade</button>
          </div>
        </div>
      </header>

      <main className="tj-main" style={{ maxWidth: 1920, margin: "0 auto", minWidth: 0 }}>
        {remote && phase !== "ready" && (
          <div className="card" role={phase === "error" ? "alert" : "status"} style={{ padding: "48px 24px", textAlign: "center", marginBottom: 18 }}>
            <div style={{ fontSize: 15, fontWeight: 700 }}>{phase === "loading" ? "Loading your journal…" : loadErr}</div>
            {phase === "loading"
              ? <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 6 }}>The first load can take up to a minute while the server wakes up.</div>
              : <button className="btn primary" style={{ marginTop: 14 }} onClick={load}>Try again</button>}
          </div>
        )}
        {remote && syncErr && (
          <div role="alert" style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 18px", borderRadius: 16, marginBottom: 18, background: "var(--redBg)", border: "1px solid rgba(244,63,94,.4)", color: "var(--red)", fontSize: 13.5, fontWeight: 600, flexWrap: "wrap" }}>
            <Ico d={I.alert} size={20} />
            <span style={{ flex: "1 1 260px", lineHeight: 1.45 }}>A change could not be saved to the server ({syncErr.message}). It is still shown here.</span>
            <button className="btn" style={{ height: 32 }} disabled={saving} onClick={sync}>Try again</button>
            <button className="btn" style={{ height: 32 }} disabled={saving} onClick={load}>Reload from server</button>
          </div>
        )}
        {(loadNote.damaged > 0 || loadNote.rescued) && (
          <div role="alert" style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 18px", borderRadius: 16, marginBottom: 18, background: "rgba(245,158,11,.12)", border: "1px solid rgba(245,158,11,.4)", color: "#B45309", fontSize: 13.5, fontWeight: 600, flexWrap: "wrap" }}>
            <Ico d={I.alert} size={20} />
            <span style={{ flex: "1 1 260px", lineHeight: 1.45 }}>
              {loadNote.rescued ? "Saved data in this browser could not be read, so it was copied aside untouched instead of being overwritten. " : ""}
              {loadNote.damaged > 0 ? `${loadNote.damaged} damaged ${loadNote.damaged === 1 ? "trade" : "trades"} (missing symbol, date or price) ${loadNote.damaged === 1 ? "was" : "were"} set aside so the page keeps working. Nothing was deleted.` : ""}
            </span>
            <button className="btn" style={{ height: 32 }} onClick={() => setLoadNote({ damaged: 0, rescued: false })}>Dismiss</button>
          </div>
        )}
        {storageErr && (
          <div role="alert" style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 18px", borderRadius: 16, marginBottom: 18, background: "var(--redBg)", border: "1px solid rgba(244,63,94,.4)", color: "var(--red)", fontSize: 13.5, fontWeight: 600 }}>
            <Ico d={I.alert} size={20} />Your latest changes could not be saved in this browser. Open Backup and download a backup now.
          </div>
        )}
        {todayRisk && (
          <div role="alert" style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 18px", borderRadius: 16, marginBottom: 18, background: todayRisk.near ? "rgba(245,158,11,.12)" : "var(--redBg)", border: `1px solid ${todayRisk.near ? "rgba(245,158,11,.4)" : "rgba(244,63,94,.4)"}`, color: todayRisk.near ? "#B45309" : "var(--red)" }}>
            <Ico d={I.alert} size={20} />
            <div style={{ fontSize: 13.5, fontWeight: 600, lineHeight: 1.45 }}>
              {todayRisk.lossHit ? `Daily loss limit reached: ${sg(todayRisk.net)} of ${inr(todayRisk.r.maxLoss)}. Your rule says stop trading for today.`
                : todayRisk.countHit ? `Trade limit reached: ${todayRisk.n} of ${todayRisk.r.maxTrades} trades today. Your rule says stop.`
                : `Close to your daily loss limit: ${sg(todayRisk.net)} of ${inr(todayRisk.r.maxLoss)}.`}
            </div>
          </div>
        )}
        {[
          ["overview", <OverviewM key="o" trades={trades} st={st} cfg={cfg} today={today} onOpen={openTrade} onClear={clearTrades} onHistory={goHistory} />],
          ["history", <HistoryM key="h" trades={trades} cfg={cfg} today={today} onOpen={openTrade} />],
          ["journal", <JournalM key={"j" + dataVer} trades={trades} st={st} journal={journal} reviews={reviews} cfg={cfg} today={today} onSaveEntry={saveEntry} onSaveReview={saveReview} onOpen={openTrade} onNewTrade={newTradeOn} />],
          ["notes", <NotesM key="n" notes={notes} setNotes={setNotes} trades={trades} />],
        ].map(([k, node]) => (
          <div key={k} id={`panel-${k}`} role="tabpanel" aria-labelledby={`tab-${k}`} hidden={tab !== k} style={{ display: tab === k && phase === "ready" ? "block" : "none" }}>
            {mounted[k] ? <LiveCtx.Provider value={liveCtx}><Boundary label={tabs.find((t) => t[0] === k)[1]}>{node}</Boundary></LiveCtx.Provider> : tab === k ? <div className="card" style={{ height: 320, display: "grid", placeItems: "center", color: "var(--muted)", fontSize: 13 }}>Loading…</div> : null}
          </div>
        ))}
      </main>

      {modal && modal.type === "trade" && (
        <Boundary overlay label="The trade form" onClose={() => setModal(null)}><TradeModal key={modal.trade ? modal.trade.id : "new" + (modal.k || 0)} trade={modal.trade} draft={modal.draft} trades={trades} cfg={cfg} lookup={remote ? io.contract : undefined} onClose={() => setModal(null)}
          onSave={(d, again) => saveTrade(d, modal.trade && modal.trade.id, again)} onDelete={delTrade} onDuplicate={duplicateTrade} /></Boundary>
      )}
      {modal && modal.type === "setup" && (
        <Boundary overlay label="Setup" onClose={() => setModal(null)}><SetupModal cfg={cfg} trades={trades} onApplyCharges={applyCharges} onClose={() => setModal(null)} onSave={(c) => { update((s) => ({ ...s, cfg: c })); setModal(null); }} /></Boundary>
      )}
      {modal && modal.type === "backup" && (
        <Boundary overlay label="Backup" onClose={() => setModal(null)}><BackupModal state={state} onClose={() => setModal(null)} onRestore={restoreBackup} onBackedUp={markBackedUp} onImportTrades={importTrades} /></Boundary>
      )}
    </div>
  );
}

/* lets a page read an image kept in this browser (used when uploading it to a server) */
export { loadImageData as getJournalImage };
