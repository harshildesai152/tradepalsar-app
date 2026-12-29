"use client";

/**
 * TRADE PULSAR: AP app, client app and verification review                v8
 * ------------------------------------------------------------------
 *  <TradePulsar />                                  demo, saved in this browser only; with onSignOut it shows "Sign out"
 *  <TradePulsar app="ap" | "client" | "review" user backend feed start parts onSignOut />   real accounts
 *
 *  Sections: 1 icons · 2 market calendar · 3 instruments · 4 price engine
 *            5 rules + store · 6 shared UI · 7 AP app · 8 client app · 9 reviewer · 10 root · 11 styles
 *
 *  backend: see src/lib/desk.js, which talks to the FastAPI service. The server repeats every check in
 *    `run()` and sends each person only their own records. Hiding something in this file is not security.
 *
 *  feed = { delayed?: boolean, connect({ onStatus, onQuotes }): { subscribe(keys), close() } }
 *    onStatus("connected" | "closed"), onQuotes([{ key, ltp, bid, ask, prevClose, at }]). Keys come from keyOf().
 *    Use only a licensed provider whose contract allows showing prices to your clients.
 *    Without a feed the AP records entry, targets and stop loss, and the app says so.
 *
 *  user = { id, name, owner, mayPublish, choices }: `choices` are small display settings, kept with backend.keepChoice(name, value).
 *  start = { page, tradeId, channelId, clientId }: where a notification or a link leads.
 *  parts = { Security, Team, InviteByEmail, Support, Push }: screens that need a real account, see Account.jsx.
 *  pages = { SectorScope, Watchlist, Journal, News }: pages of the Trade Pulsar website, only where its server can be asked: see apps/mobile/apk/web/site.
 *  backend.isConnected() / watchConnection(fn) are optional: they drive the "Updates may be late" sign.
 *  load() and later updates may carry `market`: { instruments, holidays, openDays }, see configureMarket().
 *
 *  Dependencies: react only. CSS classes are prefixed `tp-`.
 */
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

/* ================= 1. ICONS (Lucide, ISC licence) ================= */
const ICONS = {
  home: [["rect",{"width":"7","height":"9","x":"3","y":"3","rx":"1"}],["rect",{"width":"7","height":"5","x":"14","y":"3","rx":"1"}],["rect",{"width":"7","height":"9","x":"14","y":"12","rx":"1"}],["rect",{"width":"7","height":"5","x":"3","y":"16","rx":"1"}]],
  channels: [["path",{"d":"M4.9 16.1C1 12.2 1 5.8 4.9 1.9"}],["path",{"d":"M7.8 4.7a6.14 6.14 0 0 0-.8 7.5"}],["circle",{"cx":"12","cy":"9","r":"2"}],["path",{"d":"M16.2 4.8c2 2 2.26 5.11.8 7.47"}],["path",{"d":"M19.1 1.9a9.96 9.96 0 0 1 0 14.1"}],["path",{"d":"M9.5 18h5"}],["path",{"d":"m8 22 4-11 4 11"}]],
  publish: [["path",{"d":"M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"}],["path",{"d":"M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z"}]],
  active: [["path",{"d":"M15.914 4a1.5 1.5 0 0 0-2.474-1.561l-9 9A1.5 1.5 0 0 0 5.5 14h4.002a.5.5 0 0 1 .471.666L8.086 20a1.5 1.5 0 0 0 2.475 1.56l9-9A1.5 1.5 0 0 0 18.5 10h-3.997a.5.5 0 0 1-.472-.667z"}]],
  history: [["path",{"d":"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"}],["path",{"d":"M3 3v5h5"}],["path",{"d":"M12 7v5l4 2"}]],
  clients: [["path",{"d":"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"}],["path",{"d":"M16 3.128a4 4 0 0 1 0 7.744"}],["path",{"d":"M22 21v-2a4 4 0 0 0-3-3.87"}],["circle",{"cx":"9","cy":"7","r":"4"}]],
  inbox: [["path",{"d":"M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"}],["path",{"d":"M20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1"}]],
  sectors: [["path",{"d":"M21 12c.552 0 1.005-.449.95-.998a10 10 0 0 0-8.953-8.951c-.55-.055-.998.398-.998.95v8a1 1 0 0 0 1 1z"}],["path",{"d":"M21.21 15.89A10 10 0 1 1 8 2.83"}]],
  journal: [["path",{"d":"M13.4 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.4"}],["path",{"d":"M2 6h4"}],["path",{"d":"M2 10h4"}],["path",{"d":"M2 14h4"}],["path",{"d":"M2 18h4"}],["path",{"d":"M21.378 5.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z"}]],
  news: [["path",{"d":"M15 18h-5"}],["path",{"d":"M18 14h-8"}],["path",{"d":"M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-4 0v-9a2 2 0 0 1 2-2h2"}],["rect",{"width":"8","height":"4","x":"10","y":"6","rx":"1"}]],
  market: [["path",{"d":"M3 3v16a2 2 0 0 0 2 2h16"}],["path",{"d":"m19 9-5 5-4-4-3 3"}]],
  bell: [["path",{"d":"M10.268 21a2 2 0 0 0 3.464 0"}],["path",{"d":"M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"}]],
  analytics: [["path",{"d":"M3 3v16a2 2 0 0 0 2 2h16"}],["path",{"d":"M18 17V9"}],["path",{"d":"M13 17V5"}],["path",{"d":"M8 17v-3"}]],
  shield: [["path",{"d":"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"}],["path",{"d":"m9 12 2 2 4-4"}]],
  settings: [["path",{"d":"M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"}],["circle",{"cx":"12","cy":"12","r":"3"}]],
  search: [["path",{"d":"m21 21-4.34-4.34"}],["circle",{"cx":"11","cy":"11","r":"8"}]],
  x: [["path",{"d":"M18 6 6 18"}],["path",{"d":"m6 6 12 12"}]],
  plus: [["path",{"d":"M5 12h14"}],["path",{"d":"M12 5v14"}]],
  send: [["path",{"d":"M22 12H6"}],["path",{"d":"M3.1 5.43a1 1 0 0 1 1.28-1.35l17 7a1 1 0 0 1 0 1.84l-17 7a1 1 0 0 1-1.28-1.35l2.5-5.28a3 3 0 0 0 0-2.58z"}]],
  image: [["rect",{"width":"18","height":"18","x":"3","y":"3","rx":"2","ry":"2"}],["circle",{"cx":"9","cy":"9","r":"2"}],["path",{"d":"m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"}]],
  pin: [["path",{"d":"M12 17v5"}],["path",{"d":"M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"}]],
  check: [["path",{"d":"M20 6 9 17l-5-5"}]],
  checks: [["path",{"d":"M18 6 7 17l-5-5"}],["path",{"d":"m22 10-7.5 7.5L13 16"}]],
  clock: [["circle",{"cx":"12","cy":"12","r":"10"}],["path",{"d":"M12 6v6l4 2"}]],
  alert: [["path",{"d":"m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"}],["path",{"d":"M12 9v4"}],["path",{"d":"M12 17h.01"}]],
  up: [["path",{"d":"M7 7h10v10"}],["path",{"d":"M7 17 17 7"}]],
  down: [["path",{"d":"m7 7 10 10"}],["path",{"d":"M17 7v10H7"}]],
  back: [["path",{"d":"m12 19-7-7 7-7"}],["path",{"d":"M19 12H5"}]],
  menu: [["path",{"d":"M4 5h16"}],["path",{"d":"M4 12h16"}],["path",{"d":"M4 19h16"}]],
  star: [["path",{"d":"M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.12 2.12 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.12 2.12 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.12 2.12 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.12 2.12 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.12 2.12 0 0 0 1.597-1.16z"}]],
  copy: [["rect",{"width":"14","height":"14","x":"8","y":"8","rx":"2","ry":"2"}],["path",{"d":"M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"}]],
  archive: [["rect",{"width":"20","height":"5","x":"2","y":"3","rx":"1"}],["path",{"d":"M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"}],["path",{"d":"M10 12h4"}]],
  inbox0: [["polyline",{"points":"22 12 16 12 14 15 10 15 8 12 2 12"}],["path",{"d":"M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11"}]],
  user: [["circle",{"cx":"12","cy":"8","r":"5"}],["path",{"d":"M20 21a8 8 0 0 0-16 0"}]],
  wifi: [["path",{"d":"M12 20h.01"}],["path",{"d":"M2 8.82a15 15 0 0 1 20 0"}],["path",{"d":"M5 12.859a10 10 0 0 1 14 0"}],["path",{"d":"M8.5 16.429a5 5 0 0 1 7 0"}]],
  wifiOff: [["path",{"d":"M12 20h.01"}],["path",{"d":"M8.5 16.429a5 5 0 0 1 7 0"}],["path",{"d":"M5 12.859a10 10 0 0 1 5.17-2.69"}],["path",{"d":"M19 12.859a10 10 0 0 0-2.007-1.523"}],["path",{"d":"M2 8.82a15 15 0 0 1 4.177-2.643"}],["path",{"d":"M22 8.82a15 15 0 0 0-11.288-3.764"}],["path",{"d":"m2 2 20 20"}]],
  megaphone: [["path",{"d":"M11 6a13 13 0 0 0 8.4-2.8A1 1 0 0 1 21 4v12a1 1 0 0 1-1.6.8A13 13 0 0 0 11 14H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z"}],["path",{"d":"M6 14a12 12 0 0 0 2.4 7.2 2 2 0 0 0 3.2-2.4A8 8 0 0 1 10 14"}],["path",{"d":"M8 6v8"}]],
  target: [["circle",{"cx":"12","cy":"12","r":"10"}],["circle",{"cx":"12","cy":"12","r":"6"}],["circle",{"cx":"12","cy":"12","r":"2"}]],
  ban: [["circle",{"cx":"12","cy":"12","r":"10"}],["path",{"d":"M4.929 4.929 19.07 19.071"}]],
  lock: [["rect",{"width":"18","height":"11","x":"3","y":"11","rx":"2","ry":"2"}],["path",{"d":"M7 11V7a5 5 0 0 1 10 0v4"}]],
  reset: [["path",{"d":"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"}],["path",{"d":"M21 3v5h-5"}],["path",{"d":"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"}],["path",{"d":"M8 16H3v5"}]],
  reply: [["path",{"d":"M20 18v-2a4 4 0 0 0-4-4H4"}],["path",{"d":"m9 17-5-5 5-5"}]],
  chevron: [["path",{"d":"m6 9 6 6 6-6"}]],
  edit: [["path",{"d":"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"}],["path",{"d":"m15 5 4 4"}]],
  upload: [["path",{"d":"M12 3v12"}],["path",{"d":"m17 8-5-5-5 5"}],["path",{"d":"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"}]],
  download: [["path",{"d":"M12 15V3"}],["path",{"d":"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"}],["path",{"d":"m7 10 5 5 5-5"}]],
  flag: [["path",{"d":"M4 22V4a1 1 0 0 1 .4-.8A6 6 0 0 1 8 2c3 0 5 2 7.333 2q2 0 3.067-.8A1 1 0 0 1 20 4v10a1 1 0 0 1-.4.8A6 6 0 0 1 16 16c-3 0-5-2-8-2a6 6 0 0 0-4 1.528"}]],
};
/* ================= 2. MARKET CALENDAR ================= */

const MARKET = {
  open: 9 * 60 + 15, // 09:15
  close: 15 * 60 + 30, // 15:30
  end: 15 * 60 + 40, // 15:40 end of closing session
  // Weekdays without trading, from the NSE circulars for 2026 and 2027. Real accounts read the calendar from the server.
  holidays: new Set(["2026-12-25", "2027-01-26", "2027-03-10", "2027-03-22", "2027-03-26", "2027-04-14", "2027-04-15", "2027-04-19", "2027-05-17", "2027-06-16", "2027-10-29"]),
  openDays: new Set(), // weekend days with normal trading
  listed: false, // true once the exchange's instrument list is loaded
  simulate: false, // true only in the demo
};
/** The demo day starts now if the market is open with time left, otherwise at 13:15. */
const DEMO_START = 13 * 60 + 15;
const DEMO_LATEST = 15 * 60;

/** The real calendar and instrument list. Any part may be missing. */
function configureMarket({ instruments, holidays, openDays }) {
  if (instruments?.length) {
    // [{ symbol, name, kind: "index" | "stock", exchanges, fno: the exchange of its F&O or null,
    //    contracts: { "2026-12-29": { lot, fut: has a future, strikes: [[first, last, step]] } } }], the most used first
    UNDERLYINGS = instruments;
    BY_SYMBOL = Object.fromEntries(UNDERLYINGS.map((u) => [u.symbol, u]));
    MARKET.listed = true;
  }
  if (holidays) MARKET.holidays = new Set(holidays);
  if (openDays) MARKET.openDays = new Set(openDays);
}

/* All times are real timestamps (ms). IST is applied only when reading or showing them. */
const MIN = 60000;
const DAY = 86400000;
const IST_OFFSET = 330 * MIN;
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const istMidnight = (ms) => Math.floor((ms + IST_OFFSET) / DAY) * DAY - IST_OFFSET;
const istMins = (ms) => Math.floor((ms - istMidnight(ms)) / MIN);
const istDate = (ms) => new Date(ms + IST_OFFSET).toISOString().slice(0, 10);
const dateMs = (key) => Date.parse(`${key}T00:00:00+05:30`);
const isTradingDay = (ms) => {
  const day = new Date(ms + IST_OFFSET).getUTCDay();
  return ((day !== 0 && day !== 6) || MARKET.openDays.has(istDate(ms))) && !MARKET.holidays.has(istDate(ms));
};

let demoClock = null; // { real, market }: `market` was the demo time at the real time `real`
const startDemoClock = (saved = 0) => {
  const real = Date.now();
  const mins = istMins(real);
  const today = isTradingDay(real) && mins >= MARKET.open && mins < DEMO_LATEST ? real : istMidnight(real) + DEMO_START * MIN;
  demoClock = { real, market: Math.max(saved, today) };
};
/** Current market time. The demo clock only moves forward: after the session it goes to the next trading day. */
const marketNow = () => {
  if (!MARKET.simulate) return Date.now();
  if (!demoClock) startDemoClock();
  let day = istMidnight(demoClock.market);
  let at = demoClock.market - day + Date.now() - demoClock.real;
  while (at >= MARKET.end * MIN) {
    at -= (MARKET.end - MARKET.open) * MIN;
    day = nextTradingDay(day);
  }
  return day + at;
};

const marketPhase = (ms) => {
  const mins = istMins(ms);
  if (!(MARKET.simulate || isTradingDay(ms)) || mins < MARKET.open || mins >= MARKET.end) return "closed";
  return mins >= MARKET.close ? "closing" : "open";
};
const fmtTime = (ms) =>
  new Date(ms).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
/** 29 DEC, and with the year for contracts that end more than ten months from now: 28 DEC 27 */
const fmtExpiry = (key) => `${key.slice(8, 10)} ${MONTHS[Number(key.slice(5, 7)) - 1]}${daysTo(key) > 300 ? ` ${key.slice(2, 4)}` : ""}`;
const daysTo = (key) => Math.max(0, Math.round((dateMs(key) - istMidnight(marketNow())) / DAY));

const earlierIfHoliday = (d) => {
  while (!isTradingDay(d)) d -= DAY;
  return istDate(d);
};
/** Last given weekday of the month (2 = Tuesday), moved earlier when it is a holiday */
const monthlyExpiry = (y, m, weekday) => {
  let d = Date.UTC(y, m + 1, 0) - IST_OFFSET;
  while (new Date(d + IST_OFFSET).getUTCDay() !== weekday) d -= DAY;
  return earlierIfHoliday(d);
};
const expiryClose = (key) => dateMs(key) + MARKET.close * MIN;
/** Coming expiries. Without the exchange's list: three monthly ones, plus four weekly ones for index options that have them. */
const getExpiries = (u, segment) => {
  const now = marketNow();
  if (u.contracts) return Object.keys(u.contracts).filter((k) => (segment === "FUT" ? u.contracts[k].fut : u.contracts[k].strikes.length) && expiryClose(k) > now).sort();
  const weekday = u.expiryDay ?? 2;
  const [y, m] = istDate(now).split("-").map(Number);
  const list = [0, 1, 2, 3].map((i) => monthlyExpiry(y, m - 1 + i, weekday)).filter((k) => expiryClose(k) > now).slice(0, 3);
  if (u.weekly && segment === "OPT") {
    let d = istMidnight(now);
    while (new Date(d + IST_OFFSET).getUTCDay() !== weekday) d += DAY;
    for (let i = 0; i < 4; i++) list.push(earlierIfHoliday(d + i * 7 * DAY));
  }
  return [...new Set(list)].filter((k) => expiryClose(k) > now).sort();
};
const nextTradingDay = (midnight) => {
  let d = midnight + DAY;
  while (!isTradingDay(d)) d += DAY;
  return d;
};
export const fmtDay = (ms) => { const k = istDate(ms); return `${k.slice(8)} ${MONTHS[Number(k.slice(5, 7)) - 1]}`; };
export const fmtWhen = (ms) => (istDate(ms) === istDate(marketNow()) ? fmtTime(ms) : `${fmtDay(ms)}, ${fmtTime(ms)}`);
const fmtSeconds = (ms) => new Date(ms).toLocaleTimeString("en-IN", { hour12: false, timeZone: "Asia/Kolkata" });

/* ================= 3. INSTRUMENTS ================= */

// Sample list for the demo. Real accounts get the exchange's own list from the server, renewed every morning.
// `lotFrom`: a lot size that changes with the contracts of a month (NSE and BSE circulars of 30 September 2026).
let UNDERLYINGS = [
  { symbol: "NIFTY", name: "Nifty 50", kind: "index", exchanges: ["NSE"], fno: "NSE", prevClose: 26050, lotSize: 65, step: 50, weekly: true, expiryDay: 2 },
  { symbol: "BANKNIFTY", name: "Nifty Bank", kind: "index", exchanges: ["NSE"], fno: "NSE", prevClose: 59100, lotSize: 30, step: 100, expiryDay: 2 },
  { symbol: "FINNIFTY", name: "Nifty Financial Services", kind: "index", exchanges: ["NSE"], fno: "NSE", prevClose: 27600, lotSize: 60, step: 50, expiryDay: 2 },
  { symbol: "SENSEX", name: "BSE Sensex", kind: "index", exchanges: ["BSE"], fno: "BSE", prevClose: 85200, lotSize: 20, lotFrom: { "2027-01": 25 }, step: 100, weekly: true, expiryDay: 4 },
  ...[
    ["RELIANCE", "Reliance Industries", 1412.4, 500], ["HDFCBANK", "HDFC Bank", 1004.6, 550], ["ICICIBANK", "ICICI Bank", 1388.2, 700],
    ["SBIN", "State Bank of India", 872.5, 750], ["INFY", "Infosys", 1556.3, 400, { "2027-01": 500 }], ["TCS", "Tata Consultancy Services", 3210, 175],
    ["LT", "Larsen & Toubro", 3925.4, 175], ["BAJFINANCE", "Bajaj Finance", 1012.8, 750], ["ADANIPORTS", "Adani Ports & SEZ", 1865, 475],
  ].map(([symbol, name, prevClose, lotSize, lotFrom]) => ({ symbol, name, kind: "stock", exchanges: ["NSE", "BSE"], fno: "NSE", prevClose, lotSize, lotFrom, expiryDay: 2 })),
];
let BY_SYMBOL = Object.fromEntries(UNDERLYINGS.map((u) => [u.symbol, u]));

const SEGMENTS = { EQ: "Equity", FUT: "Futures", OPT: "Options" };
const SEGMENT_NAMES = { NSE_EQ: "NSE Equity", BSE_EQ: "BSE Equity", NSE_FO: "NSE F&O", BSE_FO: "BSE F&O" };
const segmentCode = (c) => `${c.exchange}_${c.segment === "EQ" ? "EQ" : "FO"}`;

/** One id per contract, shared by the price engine and trades: NSE|NIFTY|OPT|2026-12-29|26000|CE */
const keyOf = (c) => [c.exchange, c.symbol, c.segment, c.expiry || "", c.strike || "", c.optionType || ""].join("|");
/** While the real list is not loaded, a typed symbol still works; its lot size must then be typed in too */
const underlying = (symbol) => BY_SYMBOL[symbol] || { symbol, name: MARKET.listed ? "Not on today's list" : "Typed by you", kind: "stock", exchanges: ["NSE", "BSE"], fno: "NSE", expiryDay: 2 };
/** A lot size belongs to an expiry, not only to an instrument. Unknown (undefined) means: ask the AP. */
const lotOf = (u, expiry) => u.contracts?.[expiry]?.lot
  ?? (MARKET.simulate ? Object.entries(u.lotFrom || {}).reduce((lot, [month, next]) => (expiry >= month ? next : lot), u.lotSize) : undefined);
const spotKey = (u) => [u.exchanges[0], u.symbol, u.kind === "index" ? "IDX" : "EQ", "", "", ""].join("|");
const contractLabel = (c) =>
  c.label ? c.label : c.segment === "EQ" ? `${c.symbol} ${c.exchange}`
    : c.segment === "FUT" ? `${c.symbol} ${fmtExpiry(c.expiry)} FUT`
      : `${c.symbol} ${fmtExpiry(c.expiry)} ${c.strike} ${c.optionType}`;

const strikeStep = (u, p) => u.step || (p < 100 ? 1 : p < 250 ? 2.5 : p < 500 ? 5 : p < 1000 ? 10 : p < 2500 ? 20 : p < 5000 ? 50 : 100);
const strikeLists = new WeakMap();
/** Every listed strike of an expiry, lowest first. Empty without the exchange's list. */
const strikesOf = (u, expiry) => {
  const c = u.contracts?.[expiry];
  if (!c) return [];
  if (!strikeLists.has(c)) strikeLists.set(c, c.strikes.flatMap(([first, last, step]) => Array.from({ length: step ? Math.round((last - first) / step) + 1 : 1 }, (_, i) => +(first + i * step).toFixed(2))));
  return strikeLists.get(c);
};
/** The exchange adds strikes during the day when the price moves, so the next steps beyond the ends count too. The server has the same rule. */
const isStrike = (u, expiry, k) => {
  const all = strikesOf(u, expiry);
  if (!all.length || all.includes(k)) return k > 0;
  const low = all[0];
  const high = all[all.length - 1];
  const fits = (gap, step) => Math.abs(gap / step - Math.round(gap / step)) < 1e-6;
  return (k > high && k <= high * 1.15 + 1e-6 && fits(k - high, high - all[all.length - 2])) || (k < low && k >= low * 0.85 - 1e-6 && fits(low - k, all[1] - low));
};
const atmStrike = (u, p, expiry) => {
  const all = strikesOf(u, expiry);
  return all.length ? all.reduce((best, k) => (Math.abs(k - p) < Math.abs(best - p) ? k : best)) : +(Math.round(p / strikeStep(u, p)) * strikeStep(u, p)).toFixed(2);
};
const strikeLadder = (u, p, expiry, around = 10) => {
  const all = strikesOf(u, expiry);
  const atm = atmStrike(u, p, expiry);
  return all.length ? all.slice(Math.max(0, all.indexOf(atm) - around), all.indexOf(atm) + around + 1)
    : Array.from({ length: around * 2 + 1 }, (_, i) => +(atm + (i - around) * strikeStep(u, p)).toFixed(2)).filter((k) => k > 0);
};

/** Best matches first: the symbol itself, then symbols and names that start with the text, then any that contain it */
const findInstruments = (text, fits, limit = 60) => {
  const term = text.trim().toUpperCase();
  const code = term.replace(/\s+/g, "");
  const rank = (u) => {
    if (!term) return 0;
    const name = u.name.toUpperCase();
    return u.symbol === code ? 0 : u.symbol.startsWith(code) ? 1 : name.startsWith(term) ? 2 : name.includes(` ${term}`) ? 3 : u.symbol.includes(code) ? 4 : name.includes(term) ? 5 : 9;
  };
  return UNDERLYINGS.filter(fits).map((u) => [rank(u), u.fno ? 0 : 1, u]).filter(([r]) => r < 9).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, limit).map(([, , u]) => u);
};

/* ---- number helpers ---- */
const tick = (v) => (Number(v) > 0 ? Math.round(Number(v) * 20) / 20 : 0); // nearest 0.05, or 0 if empty
const tickUp = (v) => Math.max(0.05, tick(v));
const num = (n, d = 2) => Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d });
const inr = (n, d = 2) => `₹${num(n, d)}`;
const signed = (n, d = 2) => `${n > 0 ? "+" : n < 0 ? "−" : ""}₹${num(Math.abs(n), d)}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** Some phones refuse the modern way of copying: then the old one. Throws when neither works. */
export const copyText = async (text) => {
  try { await navigator.clipboard.writeText(text); return; } catch { /* the old way */ }
  const box = Object.assign(document.createElement("textarea"), { value: text, readOnly: true });
  box.style.cssText = "position:fixed;top:0;opacity:0";
  document.body.append(box);
  box.select();
  const done = document.execCommand("copy");
  box.remove();
  if (!done) throw new Error("not copied");
};
const uid = (p) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/* ================= 4. PRICE ENGINE (separate from chat and trades) ================= */

const IV = 0.14;
const RISK_FREE = 0.065;
const normCdf = (x) => {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
};
const blackScholes = (S, K, days, type) => {
  const T = Math.max(days, 0.5) / 365;
  const v = IV * Math.sqrt(T);
  const d1 = (Math.log(S / K) + (RISK_FREE + (IV * IV) / 2) * T) / v;
  const d2 = d1 - v;
  const disc = K * Math.exp(-RISK_FREE * T);
  return type === "CE" ? S * normCdf(d1) - disc * normCdf(d2) : disc * normCdf(-d2) - S * normCdf(-d1);
};
/**
 * Demo feed: random prices with the same contract as a real feed, so the app has one code path.
 * Options use a theoretical price. drop() simulates a lost connection.
 */
function createDemoFeed(savedSpots) {
  const spots = Object.fromEntries(UNDERLYINGS.map((u) => [u.symbol, savedSpots?.[u.symbol] || u.prevClose * (1 + (Math.random() - 0.5) * 0.012)]));
  let offlineUntil = 0;
  let live = null;
  const priceAt = (spot, c) => {
    if (c.segment === "IDX" || c.segment === "EQ") return spot;
    const days = daysTo(c.expiry);
    return c.segment === "FUT" ? spot * (1 + (RISK_FREE * days) / 365) : blackScholes(spot, Number(c.strike), days, c.optionType);
  };
  const quote = (key) => {
    const [exchange, symbol, segment, expiry, strike, optionType] = key.split("|");
    const u = BY_SYMBOL[symbol];
    if (!u) return null;
    const c = { exchange, symbol, segment, expiry, strike, optionType };
    const ltp = tickUp(priceAt(spots[symbol], c));
    const gap = Math.max(0.05, tick(ltp * 0.0003));
    return { key, ltp, bid: segment === "IDX" ? null : tickUp(ltp - gap), ask: segment === "IDX" ? null : tickUp(ltp + gap), prevClose: tickUp(priceAt(u.prevClose, c)), at: marketNow() };
  };
  return {
    demo: true,
    spots,
    quote,
    drop(ms = 9000) {
      offlineUntil = Date.now() + ms;
      live?.onStatus("closed");
    },
    connect({ onStatus, onQuotes }) {
      let keys = [];
      const me = { onStatus };
      const push = () => onQuotes(keys.map(quote).filter(Boolean));
      const start = setTimeout(() => {
        if (Date.now() < offlineUntil) return onStatus("closed");
        live = me;
        return onStatus("connected");
      }, 250);
      const timer = setInterval(() => {
        if (live !== me || Date.now() < offlineUntil) return;
        Object.keys(spots).forEach((s) => { spots[s] *= 1 + (Math.random() - 0.5) * 0.0009; });
        push();
      }, 1500);
      return {
        subscribe(next) { keys = next; if (live === me) push(); },
        close() { clearTimeout(start); clearInterval(timer); if (live === me) live = null; },
      };
    },
  };
}

const STALE_MS = 15000; // no update for this long = prices are treated as stopped

/** Connects, reconnects with growing delays, and marks prices as stopped when updates stop arriving. */
function useMarketData(feed, keys) {
  const [quotes, setQuotes] = useState({});
  const [status, setStatus] = useState("connecting"); // connecting | connected | reconnecting | stale | none
  const link = useRef(null);
  const keyText = keys.join(",");
  const keysRef = useRef(keyText);
  useEffect(() => {
    keysRef.current = keyText;
    link.current?.subscribe?.(keyText.split(","));
  }, [keyText]);

  useEffect(() => {
    if (!feed) { setStatus("none"); return undefined; }
    let stopped = false;
    let retry = 0;
    let timer;
    let lastBeat = Date.now();
    const open = () => {
      let up = false;
      const mine = {};
      link.current = mine;
      const active = () => !stopped && link.current === mine;
      const conn = feed.connect({
        onStatus(s) {
          if (!active()) return;
          if (s === "connected") {
            up = true;
            retry = 0;
            lastBeat = Date.now();
            setStatus("connected");
            mine.subscribe?.(keysRef.current.split(","));
          } else {
            mine.close?.();
            link.current = null;
            setStatus("reconnecting");
            timer = setTimeout(open, Math.min(30000, 1000 * 2 ** retry++));
          }
        },
        onQuotes(list) {
          if (!active() || !list.length) return;
          lastBeat = Date.now();
          setStatus("connected");
          setQuotes((q) => ({ ...q, ...Object.fromEntries(list.map((x) => [x.key, x])) }));
        },
      });
      Object.assign(mine, { subscribe: conn.subscribe, close: conn.close });
      // The feed may have answered before connect() returned.
      if (link.current !== mine) conn.close();
      else if (up) conn.subscribe(keysRef.current.split(","));
    };
    open();
    const watchdog = setInterval(() => {
      const quiet = Date.now() - lastBeat;
      if (quiet > STALE_MS) setStatus((s) => (s === "connected" ? "stale" : s));
      // A line can look open and carry nothing, for example after a change from Wi-Fi to mobile data: start a new one.
      if (quiet > 3 * STALE_MS && link.current && marketPhase(marketNow()) === "open") {
        lastBeat = Date.now();
        link.current.close?.();
        open();
      }
    }, 3000);
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(watchdog);
      link.current?.close?.();
      link.current = null;
    };
  }, [feed]);

  return useMemo(() => ({ quotes, status, delayed: Boolean(feed?.delayed), live: status === "connected" && !feed?.delayed }), [quotes, status, feed]);
}

const MarketContext = createContext({ quotes: {}, status: "none", live: false, delayed: false });
const useQuote = (c) => {
  const market = useContext(MarketContext);
  return { ...market, q: c ? market.quotes[typeof c === "string" ? c : keyOf(c)] : null };
};

/* ================= 5. RULES + STORE ================= */

const RISK_NOTE = "Trading in shares and F&O can lose money, including more than you put in for some F&O trades. No return is guaranteed.";
/** Stands next to the Publish button, and is stored with every trade */
const PUBLISH_STATEMENT = "By publishing, you confirm that you are permitted to share this trade and have no undisclosed interest in it.";
const REVERIFY_DAYS = 365;

/* ---- Who may publish what. DRAFT RULES: a securities lawyer and the broker must confirm them before launch. ---- */
const CATEGORIES = {
  OPERATIONAL: "Service messages",
  BROKER: "Broker-approved trade updates",
  RESEARCH: "Research recommendations",
  ADVICE: "Personal investment advice",
  EDUCATION: "Education",
  MARKET: "Market information",
};
const TRADE_CATEGORIES = ["BROKER", "RESEARCH"];
/** SEBI (Research Analysts) Regulations 2014, reg. 25(1)(iii): an analyst keeps the reason for each recommendation on record */
const needsReason = (category) => category === "RESEARCH";
const STEPS = {
  IDENTITY: { label: "Identity", ask: "Name as on ID" },
  PAN: { label: "PAN", ask: "PAN", pattern: /^[A-Z]{5}\d{4}[A-Z]$/, secret: true },
  BROKER: { label: "Broker affiliation", ask: "Broker's confirmation number" },
  EXCHANGE: { label: "Exchange approval", ask: "Exchange approval number" },
  AP_REG: { label: "AP registration", ask: "AP registration number" },
  SEGMENTS: { label: "Approved segments", ask: "Exchange letter number" },
  COMMS: { label: "Broker's written approval to publish trades", ask: "Approval letter number" },
  SEBI_RA: { label: "SEBI Research Analyst registration", ask: "INH number", pattern: /^INH\d{9}$/ },
  SEBI_IA: { label: "SEBI Investment Adviser registration", ask: "INA number", pattern: /^INA\d{9}$/ },
  SEBI_BROKER: { label: "SEBI Stockbroker registration", ask: "INZ number", pattern: /^INZ\d{9}$/ },
};
const KINDS = {
  AP: { label: "Exchange-approved Authorised Person", base: ["IDENTITY", "PAN", "BROKER", "EXCHANGE", "AP_REG", "SEGMENTS"], allows: { OPERATIONAL: [], EDUCATION: [], MARKET: [], BROKER: ["COMMS"] } },
  RA: { label: "SEBI Research Analyst", base: ["IDENTITY", "PAN", "SEBI_RA"], allows: { OPERATIONAL: [], EDUCATION: [], MARKET: [], RESEARCH: [] } },
  IA: { label: "SEBI Investment Adviser", base: ["IDENTITY", "PAN", "SEBI_IA"], allows: { OPERATIONAL: [], EDUCATION: [], MARKET: [], ADVICE: [] } },
  BROKER: { label: "Registered Stockbroker", base: ["IDENTITY", "PAN", "SEBI_BROKER", "SEGMENTS"], allows: { OPERATIONAL: [], EDUCATION: [], MARKET: [], BROKER: [] } },
};
const stepsFor = (ap) => [...new Set(ap.kinds.flatMap((k) => [...KINDS[k].base, ...Object.values(KINDS[k].allows).flat()]))];
const stepState = (ap, step, now) => {
  const s = ap.checks[step];
  if (!s) return "missing";
  return s.status === "approved" && s.validTill <= now ? "expired" : s.status;
};
const passed = (ap, steps, now) => steps.every((s) => stepState(ap, s, now) === "approved");
// With a backend the server sends its own answers (`verified`, `allowed`); the demo works them out here.
const isVerified = (ap, now) => ap.verified ?? ap.kinds.some((k) => passed(ap, KINDS[k].base, now));
const can = (ap, category, now) => ap.allowed ? ap.allowed.includes(category) : ap.kinds.some((k) => KINDS[k].allows[category] && passed(ap, [...KINDS[k].base, ...KINDS[k].allows[category]], now));

/* ---- Trades ---- */
const STATUS = {
  DRAFT: { label: "Draft", cls: "muted", icon: "edit" },
  PUBLISHED: { label: "Waiting for entry", cls: "pending", icon: "clock" },
  ACTIVE: { label: "Entry active", cls: "active", icon: "active" },
  PARTIAL: { label: "Partly booked", cls: "active", icon: "active" },
  TARGET: { label: "Target hit", cls: "win", icon: "check" },
  SL: { label: "Stop loss hit", cls: "loss", icon: "x" },
  CLOSED: { label: "Closed by AP", cls: "muted", icon: "check" },
  CANCELLED: { label: "Cancelled", cls: "muted", icon: "ban" },
  EXPIRED: { label: "Expired", cls: "muted", icon: "clock" },
};
const isOpen = (t) => t.status === "ACTIVE" || t.status === "PARTIAL";
const isLiveTrade = (t) => isOpen(t) || t.status === "PUBLISHED";
const isDone = (t) => !isLiveTrade(t) && t.status !== "DRAFT";
const dirOf = (t) => (t.side === "BUY" ? 1 : -1);
const remaining = (t) => Math.max(0, +(1 - t.bookings.reduce((s, b) => s + b.part, 0)).toFixed(6));
/** Profit or loss for one unit, counting parts already booked. null = no entry yet, or price not known. */
const perUnit = (t, ltp) => {
  if (!t.activatedAt) return null;
  const booked = t.bookings.reduce((s, b) => s + b.part * (b.price - t.entry) * dirOf(t), 0);
  const left = remaining(t);
  if (left === 0) return booked;
  return ltp > 0 ? booked + left * (ltp - t.entry) * dirOf(t) : null;
};
const unitsOf = (t) => t.lots * t.lotSize;
/** What P&L is counted on: one lot in F&O, the whole quantity in equity. An old trade without a lot size stays per unit. */
const pnlBase = (t) => {
  if (t.segment === "EQ") return { qty: unitsOf(t), title: "", note: `on ${num(unitsOf(t), 0)} qty`, short: "" };
  return t.lotSize > 1 ? { qty: t.lotSize, title: " per lot", note: `${num(t.lotSize, 0)} qty`, short: " / lot" } : { qty: 1, title: " per unit", note: "", short: " / unit" };
};
const rupees = (n) => signed(Math.round(n), 0);
const riskReward = (t, target = t.targets[t.targets.length - 1]) => {
  const risk = Math.abs(t.entry - (t.initialSl ?? t.sl));
  return risk > 0 && target > 0 ? Math.abs(target - t.entry) / risk : 0;
};

/** Level checks used by both the form and the store */
const levelErrors = (t, ltp) => {
  const d = dirOf(t);
  const below = d > 0 ? "below" : "above";
  const above = d > 0 ? "above" : "below";
  const out = [];
  if (!(t.entry > 0)) return ["Enter an entry price."];
  if (!(t.sl > 0)) out.push("Enter a stop loss.");
  else if (isOpen(t)) {
    const goal = t.targets[t.hits];
    if (goal > 0 && (goal - t.sl) * d <= 0) out.push(`Stop loss must stay ${below} the next target.`);
    else if (ltp > 0 && (ltp - t.sl) * d <= 0) out.push(`Stop loss must stay ${below} the live price.`);
  } else if ((t.entry - t.sl) * d <= 0) out.push(`Stop loss must be ${below} the entry price.`);
  if (!(t.targets[0] > 0)) out.push("Enter Target 1.");
  let last = t.entry;
  t.targets.forEach((x, i) => {
    if (!(x > 0)) return;
    if ((x - last) * d <= 0) out.push(i === 0 ? `Target 1 must be ${above} the entry price.` : `Target ${i + 1} must be ${above} Target ${i}.`);
    else if (isOpen(t) && i >= t.hits && ltp > 0 && (x - ltp) * d <= 0) out.push(`Target ${i + 1} must be ${above} the live price.`);
    last = x;
  });
  return out;
};

const signalDeadline = (t) => {
  const expiry = t.expiry ? expiryClose(t.expiry) : Infinity;
  if (t.holding === "Positional") return expiry;
  let day = istMidnight(t.publishedAt);
  const usable = (MARKET.simulate || isTradingDay(day)) && t.publishedAt < day + MARKET.close * MIN;
  if (!usable) day = nextTradingDay(day);
  if (t.holding === "BTST") day = nextTradingDay(day);
  return Math.min(expiry, day + MARKET.close * MIN);
};

const EMPTY_STATE = { aps: [], clients: [], channels: [], trades: [], messages: [], convos: [], notices: [], grievances: [], audit: [] };
const OLDEST_FIRST = new Set(["messages", "channels", "clients", "aps"]);
const mergePatch = (state, patch) => {
  const next = { ...state };
  const full = new Set(patch?.full); // complete lists: replace, so removed records disappear
  Object.entries(patch || {}).forEach(([coll, items]) => {
    if (!EMPTY_STATE[coll] || !next[coll]) return; // the rest (market, full) is not a list of records
    if (full.has(coll)) { next[coll] = items; return; }
    const changed = new Map(items.map((x) => [x.id, x]));
    const kept = next[coll].map((x) => changed.get(x.id) || x);
    const known = new Set(next[coll].map((x) => x.id));
    const added = items.filter((x) => !known.has(x.id));
    next[coll] = OLDEST_FIRST.has(coll) ? [...kept, ...added] : [...added, ...kept];
    if (coll === "messages") next[coll].sort((a, b) => a.at - b.at); // older pages and late arrivals go to their own place
  });
  return next;
};

class RuleError extends Error {}
const need = (ok, message) => { if (!ok) throw new RuleError(message); };
const sameWords = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const newCode = () => `TP-${Math.random().toString(36).slice(2, 6).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

/**
 * The only place where data changes. actor = { role: "ap" | "client" | "reviewer" | "system", id }.
 * Every trade change adds a history line with old and new values; nothing is overwritten silently.
 * In production the server runs these same rules.
 */
function run(state, actor, a, now = marketNow()) {
  const s = { ...state };
  const put = (coll, item) => { Object.assign(s, mergePatch(s, { [coll]: [item] })); return item; };
  const get = (coll, id) => s[coll].find((x) => x.id === id);
  const ap = actor.role === "ap" ? get("aps", actor.id) : null;
  const me = actor.role === "client" ? get("clients", actor.id) : null;
  const who = ap?.name || me?.name || (actor.role === "reviewer" ? "Compliance reviewer" : "System");
  const log = (apId, text) => put("audit", { id: uid("LOG"), apId, at: now, by: who, text });
  /** key makes a repeat of the same event update one notification instead of adding another */
  const notify = (to, apId, type, text, key, ref = {}) => {
    const person = get("clients", to) || get("aps", to);
    if (!person || person.muted?.includes(type)) return;
    const id = `NT|${to}|${key}`;
    if (!get("notices", id)) put("notices", { id, to, apId, type, text, at: now, read: false, ...ref });
  };
  const mine = (coll, id) => {
    const x = get(coll, id);
    need(x && x.apId === (ap?.id ?? me?.apId), "Not found."); // same answer for another AP's records
    return x;
  };
  const asAp = () => need(ap, "Only an AP can do this.");
  const asClient = () => need(me?.status === "active", "Your access to this AP has ended.");
  const members = (ch) => ch.memberIds.filter((id) => get("clients", id)?.status === "active");
  const post = (m) => put("messages", { id: uid("MSG"), at: now, read: [], delivered: [], pinned: false, ...m });

  /** Trade change + history line + channel post + notifications */
  const change = (t, patch, type, text, { silent } = {}) => {
    const before = {};
    ["status", "entry", "sl", "targets"].forEach((k) => {
      if (k in patch && JSON.stringify(patch[k]) !== JSON.stringify(t[k])) before[k] = { from: t[k], to: patch[k] };
    });
    const next = put("trades", { ...t, ...patch, history: [...t.history, { at: now, by: who, type, text, before }] });
    log(t.apId, `${contractLabel(t)}: ${text}`);
    if (silent) return next;
    next.channelIds.forEach((id) => {
      const ch = get("channels", id);
      if (ch) post({ apId: t.apId, channelId: id, from: t.apId, tradeId: t.id, kind: type === "PUBLISHED" ? "trade" : "update", text });
    });
    const people = new Set(next.channelIds.flatMap((id) => (get("channels", id) ? members(get("channels", id)) : [])));
    people.forEach((id) => notify(id, t.apId, "trade", `${contractLabel(t)}: ${text}`, `${t.id}:${next.history.length}`, { tradeId: t.id }));
    if (actor.role === "system") notify(t.apId, t.apId, "trade", `${contractLabel(t)}: ${text}`, `${t.id}:${next.history.length}`, { tradeId: t.id });
    return next;
  };
  const bookRest = (t, price, label) => [...t.bookings, { part: remaining(t), price, at: now, label }];

  switch (a.type) {
    /* ---------- trades ---------- */
    case "trade.save":
    case "trade.publish": {
      asAp();
      const d = a.trade;
      const old = d.id ? mine("trades", d.id) : null;
      need(!old || old.status === "DRAFT", "Only a draft can be edited here.");
      const u = BY_SYMBOL[d.symbol];
      need(u, "Choose an instrument.");
      const t = {
        id: old?.id || uid("TRD"), apId: ap.id, exchange: d.exchange, segment: d.segment, symbol: d.symbol, expiry: d.expiry || null, strike: d.strike || null,
        optionType: d.optionType || null, side: d.side, holding: d.holding, lots: Math.floor(d.lots) || 0, lotSize: d.segment === "EQ" ? 1 : lotOf(u, d.expiry),
        entry: tick(d.entry), sl: tick(d.sl), initialSl: tick(d.sl), targets: d.targets.map(tick).filter((x) => x > 0), hits: 0, bookings: [],
        rationale: (d.rationale || "").trim().slice(0, 500), category: d.category, channelIds: d.channelIds || [],
        status: "DRAFT", createdAt: old?.createdAt || now, history: old?.history || [],
      };
      const bad = levelErrors(t);
      need(!bad.length, bad[0]);
      need(t.lots > 0, t.segment === "EQ" ? "Enter the quantity." : "Enter at least 1 lot.");
      if (a.type === "trade.save") {
        put("trades", { ...t, history: [...t.history, { at: now, by: who, type: "DRAFT", text: old ? "Draft changed" : "Draft saved", before: {} }] });
        break;
      }
      need(can(ap, d.category, now), `Your verification does not cover "${CATEGORIES[d.category] || "this content"}" yet.`);
      need(TRADE_CATEGORIES.includes(d.category), "Trades can't be published in this category.");
      need(ap.segments.includes(segmentCode(t)), `${SEGMENT_NAMES[segmentCode(t)]} is not in your approved segments.`);
      need(t.segment === "EQ" ? u.kind === "stock" : u.fno === t.exchange, "This instrument is not traded in that segment.");
      need(!t.expiry || expiryClose(t.expiry) > now, "This contract has expired.");
      need(t.rationale || !needsReason(t.category), "Add a reason. SEBI asks research analysts to keep it on record.");
      need(t.channelIds.length, "Choose at least one channel.");
      t.channelIds.forEach((id) => {
        const ch = mine("channels", id);
        need(!ch.archived && ch.category === d.category, `${ch.name} can't receive this type of trade.`);
      });
      need(t.channelIds.some((id) => members(get("channels", id)).length), "These channels have no active clients yet.");
      need(a.agreed, "Confirm the publishing statement.");
      change({ ...t, publishedAt: now, consent: { statement: PUBLISH_STATEMENT, at: now, by: ap.id, registration: ap.regNo } },
        { status: "PUBLISHED" }, "PUBLISHED", `${t.side} published. Entry ${num(t.entry)}, stop loss ${num(t.sl)}, target ${t.targets.map((x) => num(x)).join(" / ")}`);
      break;
    }
    case "trade.discard": {
      asAp();
      const t = mine("trades", a.id);
      need(t.status === "DRAFT", "A published trade can't be deleted.");
      s.trades = s.trades.filter((x) => x.id !== t.id);
      break;
    }
    case "trade.modify": {
      asAp();
      const t = mine("trades", a.id);
      need(isLiveTrade(t), "This trade is already finished.");
      const next = { ...t, entry: isOpen(t) ? t.entry : tick(a.entry), sl: tick(a.sl), targets: a.targets.map(tick).filter((x) => x > 0) };
      need(next.targets.length > t.hits || t.hits === 0, "Keep at least one target that is still open.");
      need(t.targets.slice(0, t.hits).every((x, i) => next.targets[i] === x), "A target that was already hit can't be changed.");
      const bad = levelErrors(next, a.price);
      need(!bad.length, bad[0]);
      const parts = [];
      if (next.entry !== t.entry) parts.push(`entry ${num(t.entry)} to ${num(next.entry)}`);
      if (next.sl !== t.sl) parts.push(`stop loss ${num(t.sl)} to ${num(next.sl)}${next.sl === t.entry ? " (cost)" : ""}`);
      if (next.targets.join() !== t.targets.join()) parts.push(`targets ${t.targets.map((x) => num(x)).join(" / ")} to ${next.targets.map((x) => num(x)).join(" / ")}`);
      need(parts.length, "Nothing was changed.");
      change(t, { entry: next.entry, sl: next.sl, targets: next.targets, initialSl: isOpen(t) ? t.initialSl : next.sl }, "MODIFIED", `Changed ${parts.join(", ")}`);
      break;
    }
    case "trade.book": {
      asAp();
      const t = mine("trades", a.id);
      need(isOpen(t), "Entry is not active on this trade.");
      need(a.price > 0, "Live price is not available right now.");
      const part = +(remaining(t) / 2).toFixed(6);
      change(t, { status: "PARTIAL", bookings: [...t.bookings, { part, price: a.price, at: now, label: "Booked by AP" }] }, "PARTIAL", `Half of the open position booked at ${num(a.price)}`);
      break;
    }
    case "trade.close": {
      asAp();
      const t = mine("trades", a.id);
      need(isOpen(t), "Entry is not active on this trade.");
      need(a.price > 0, "Live price is not available right now.");
      change(t, { status: "CLOSED", closedAt: now, bookings: bookRest(t, a.price, "Closed by AP") }, "CLOSED", `Closed by AP at ${num(a.price)}`);
      break;
    }
    case "trade.cancel": {
      asAp();
      const t = mine("trades", a.id);
      need(t.status === "PUBLISHED", "Entry is already active. Close the trade instead.");
      change(t, { status: "CANCELLED", closedAt: now }, "CANCELLED", "Cancelled before entry");
      break;
    }
    case "trade.auto": { // price engine events
      need(actor.role === "system", "Not allowed.");
      const t = get("trades", a.id);
      if (!t || !isLiveTrade(t)) break;
      if (a.event === "ENTRY" && t.status === "PUBLISHED") change(t, { status: "ACTIVE", activatedAt: now }, "ACTIVE", `Entry active at ${num(t.entry)}`);
      if (a.event === "TARGET" && isOpen(t)) {
        const i = t.hits;
        const last = i === t.targets.length - 1;
        const part = last ? remaining(t) : Math.min(remaining(t), +(1 / t.targets.length).toFixed(6));
        const bookings = [...t.bookings, { part, price: t.targets[i], at: now, label: `Target ${i + 1}` }];
        change(t, { hits: i + 1, bookings, status: last ? "TARGET" : "PARTIAL", ...(last ? { closedAt: now } : {}) }, last ? "TARGET" : "PARTIAL",
          `Target ${i + 1} hit at ${num(t.targets[i])}`);
      }
      if (a.event === "SL" && isOpen(t)) change(t, { status: "SL", closedAt: now, bookings: bookRest(t, t.sl, "Stop loss") }, "SL", `Stop loss hit at ${num(t.sl)}`);
      if (a.event === "END") {
        const why = t.expiry && now >= expiryClose(t.expiry) ? "contract expiry" : "market close";
        if (t.status === "PUBLISHED") change(t, { status: "EXPIRED", closedAt: now }, "EXPIRED", `Expired: entry not reached by ${why}`);
        else if (a.price > 0) change(t, { status: "EXPIRED", closedAt: now, bookings: bookRest(t, a.price, "Expired") }, "EXPIRED", `Ended at ${why}, last price ${num(a.price)}`);
        // no price: stays open until a real price arrives, so no result is invented
      }
      break;
    }

    /* ---------- channels ---------- */
    case "channel.save": {
      asAp();
      const old = a.id ? mine("channels", a.id) : null;
      const name = a.name.trim();
      need(name, "Enter a channel name.");
      need(!s.channels.some((c) => c.apId === ap.id && c.id !== a.id && sameWords(c.name, name)), "You already have a channel with this name.");
      const category = old?.category || a.category; // fixed once created, so old posts keep their meaning
      need(category !== "ADVICE" && can(ap, category, now), `Your verification does not cover "${CATEGORIES[category]}" yet.`);
      const ch = put("channels", { id: old?.id || uid("CH"), apId: ap.id, createdAt: now, archived: false, memberIds: [], ...old, name, about: a.about.trim(), category, replies: Boolean(a.replies) });
      log(ap.id, `Channel ${old ? "changed" : "created"}: ${ch.name}`);
      break;
    }
    case "channel.default": { // selected by itself on every new trade
      asAp();
      const ch = mine("channels", a.id);
      need(TRADE_CATEGORIES.includes(ch.category), "Trades can't be sent to this channel.");
      put("channels", { ...ch, byDefault: Boolean(a.on) });
      break;
    }
    case "channel.archive": {
      asAp();
      const ch = mine("channels", a.id);
      need(ch.archived || !s.trades.some((t) => isLiveTrade(t) && t.channelIds.includes(ch.id)), "Close this channel's live trades first.");
      put("channels", { ...ch, archived: !ch.archived });
      log(ap.id, `Channel ${ch.archived ? "restored" : "archived"}: ${ch.name}`);
      break;
    }
    case "channel.members": {
      asAp();
      const ch = mine("channels", a.id);
      const memberIds = [...new Set(a.memberIds)].filter((id) => mine("clients", id));
      put("channels", { ...ch, memberIds });
      memberIds.filter((id) => !ch.memberIds.includes(id)).forEach((id) => notify(id, ap.id, "channel", `You were added to ${ch.name}`, `join:${ch.id}:${now}`, { channelId: ch.id }));
      log(ap.id, `Members changed in ${ch.name}: ${ch.memberIds.length} to ${memberIds.length}`);
      break;
    }

    /* ---------- messages ---------- */
    case "message.send": {
      const text = (a.text || "").trim().slice(0, 2000);
      need(text || a.image, "Write a message first.");
      const base = { apId: ap?.id || me?.apId, from: actor.id, kind: "text", text, image: a.image || null, replyTo: a.replyTo || null, tradeId: a.tradeId || null };
      if (a.channelId) {
        const ch = mine("channels", a.channelId);
        need(!ch.archived, "This channel is archived.");
        if (ap) need(can(ap, ch.category, now), "Complete your verification to post here.");
        else { asClient(); need(ch.memberIds.includes(me.id) && ch.replies, "Only the AP can post in this channel."); }
        const m = post({ ...base, channelId: ch.id, kind: ap && a.announcement ? "announcement" : "text" });
        const label = m.kind === "announcement" ? "Announcement in" : "New message in";
        if (ap) members(ch).forEach((id) => notify(id, ap.id, m.kind === "announcement" ? "trade" : "channel", `${label} ${ch.name}`, `m:${m.id}`, { channelId: ch.id }));
        else notify(ch.apId, ch.apId, "channel", `${me.name} posted in ${ch.name}`, `m:${m.id}`, { channelId: ch.id });
        break;
      }
      const client = ap ? mine("clients", a.clientId) : me;
      need(client.status === "active", "This client is no longer connected.");
      if (ap) need(can(ap, "OPERATIONAL", now), "Complete your verification to message clients.");
      const m = post({ ...base, clientId: client.id });
      const convo = get("convos", client.id) || { id: client.id, apId: client.apId, important: false, resolved: false };
      put("convos", { ...convo, resolved: ap ? convo.resolved : false });
      if (ap) notify(client.id, ap.id, "reply", `${ap.name} replied to you`, `m:${m.id}`, { clientId: client.id });
      else notify(client.apId, client.apId, "reply", `New message from ${me.name}`, `m:${m.id}`, { clientId: client.id });
      break;
    }
    case "message.seen": { // field: "read" | "delivered"
      const ids = new Set(a.ids);
      s.messages = s.messages.map((m) => {
        if (!ids.has(m.id) || m.from === actor.id || m.apId !== (ap?.id ?? me?.apId) || m[a.field].includes(actor.id)) return m;
        const add = (list) => (list.includes(actor.id) ? list : [...list, actor.id]);
        return { ...m, delivered: add(m.delivered), read: a.field === "read" ? add(m.read) : m.read };
      });
      if (me) put("clients", { ...me, lastSeen: now });
      break;
    }
    case "message.pin": {
      asAp();
      const m = mine("messages", a.id);
      put("messages", { ...m, pinned: !m.pinned });
      break;
    }
    case "convo.flag": {
      asAp();
      const c = mine("clients", a.clientId);
      const convo = get("convos", c.id) || { id: c.id, apId: ap.id, important: false, resolved: false };
      put("convos", { ...convo, [a.flag]: !convo[a.flag] });
      break;
    }

    /* ---------- clients ---------- */
    case "client.join": {
      const target = s.aps.find((x) => x.inviteCode === a.code.trim().toUpperCase());
      need(target && isVerified(target, now), "This invitation code is not valid. Ask your AP for a new one.");
      need(a.name.trim(), "Enter your name.");
      need(a.agreed, "Accept the risk note to continue.");
      const c = put("clients", { id: a.newId, apId: target.id, name: a.name.trim(), status: "active", joinedAt: now, lastSeen: now, muted: [], consents: [{ text: RISK_NOTE, at: now }] });
      put("convos", { id: c.id, apId: target.id, important: false, resolved: false });
      notify(target.id, target.id, "client", `${c.name} joined with your invitation`, `join:${c.id}`, { clientId: c.id });
      put("audit", { id: uid("LOG"), apId: target.id, at: now, by: c.name, text: "Client joined and accepted the risk note" });
      break;
    }
    case "client.status": {
      asAp();
      const c = mine("clients", a.id);
      const status = c.status === "active" ? "removed" : "active";
      put("clients", { ...c, status });
      if (status === "removed") s.channels = s.channels.map((ch) => (ch.memberIds.includes(c.id) ? { ...ch, memberIds: ch.memberIds.filter((x) => x !== c.id) } : ch));
      log(ap.id, `${c.name} ${status === "removed" ? "removed. Channel access ended" : "restored"}`);
      break;
    }
    case "client.channels": {
      asAp();
      const c = mine("clients", a.id);
      need(c.status === "active", "Restore this client first.");
      s.channels = s.channels.map((ch) => {
        if (ch.apId !== ap.id) return ch;
        const rest = ch.memberIds.filter((x) => x !== c.id);
        return { ...ch, memberIds: a.channelIds.includes(ch.id) ? [...rest, c.id] : rest };
      });
      log(ap.id, `Channel access changed for ${c.name}: ${a.channelIds.length} channels`);
      break;
    }
    case "invite.new":
      asAp();
      need(isVerified(ap, now), "Complete your verification to invite clients.");
      put("aps", { ...ap, inviteCode: newCode() });
      log(ap.id, "New invitation code created. The old code stopped working");
      break;

    /* ---------- verification ---------- */
    case "verify.profile": {
      asAp();
      need(a.kinds.length, "Choose at least one registration type.");
      need(a.name.trim() && a.broker.trim() && a.regNo.trim(), "Fill in the name, broker and registration number.");
      const next = { ...ap, name: a.name.trim(), broker: a.broker.trim(), regNo: a.regNo.trim(), kinds: a.kinds, segments: a.segments, checks: { ...ap.checks } };
      // a changed fact needs a fresh check
      const recheck = [["name", ["IDENTITY", "PAN"]], ["broker", ["BROKER", "COMMS"]], ["regNo", ["AP_REG", "EXCHANGE"]], ["segments", ["SEGMENTS"]]];
      recheck.forEach(([field, steps]) => {
        if (JSON.stringify(next[field]) !== JSON.stringify(ap[field])) steps.forEach((k) => { if (next.checks[k]) next.checks[k] = { ...next.checks[k], status: "review", validTill: 0, note: "Details changed" }; });
      });
      put("aps", next);
      log(ap.id, "Registration details changed");
      break;
    }
    case "verify.submit": {
      asAp();
      const step = STEPS[a.step];
      const value = a.value.trim().toUpperCase();
      need(step && stepsFor(ap).includes(a.step), "Not found.");
      need(value, `Enter: ${step.ask}.`);
      need(!step.pattern || step.pattern.test(value), `This does not look like a valid ${step.ask}.`);
      need(a.docName, "Attach the supporting document.");
      const shown = step.secret ? `••••••${value.slice(-4)}` : value;
      put("aps", { ...ap, checks: { ...ap.checks, [a.step]: { status: "review", value: shown, docName: a.docName, docUrl: a.docUrl || null, at: now } } });
      log(ap.id, `${step.label} sent for review`);
      break;
    }
    case "verify.decide": {
      need(actor.role === "reviewer", "Only a compliance reviewer can do this.");
      const target = get("aps", a.apId);
      const check = target?.checks[a.step];
      need(check?.status === "review", "Nothing is waiting for review here.");
      need(a.approve || a.note.trim(), "Write the reason for rejection.");
      const result = a.approve ? { status: "approved", validTill: now + REVERIFY_DAYS * DAY } : { status: "rejected" };
      put("aps", { ...target, checks: { ...target.checks, [a.step]: { ...check, ...result, note: a.note.trim(), reviewedAt: now, reviewedBy: actor.id } } });
      put("audit", { id: uid("LOG"), apId: target.id, at: now, by: who, text: `${STEPS[a.step].label} ${result.status}${a.note.trim() ? `: ${a.note.trim()}` : ""}` });
      notify(target.id, target.id, "verify", `${STEPS[a.step].label} ${result.status}`, `v:${a.step}:${now}`);
      break;
    }

    /* ---------- complaints, notifications, settings ---------- */
    case "grievance.raise": {
      asClient();
      need(a.subject.trim() && a.text.trim(), "Fill in both boxes.");
      const g = put("grievances", { id: uid("GRV"), apId: me.apId, clientId: me.id, subject: a.subject.trim(), at: now, status: "open", thread: [{ by: me.name, at: now, text: a.text.trim() }] });
      notify(me.apId, me.apId, "complaint", `Complaint from ${me.name}: ${g.subject}`, `g:${g.id}`);
      put("audit", { id: uid("LOG"), apId: me.apId, at: now, by: me.name, text: `Complaint raised: ${g.subject}` });
      break;
    }
    case "grievance.reply": {
      asAp();
      const g = mine("grievances", a.id);
      need(a.text.trim(), "Write a reply.");
      put("grievances", { ...g, status: a.resolve ? "resolved" : "open", thread: [...g.thread, { by: ap.name, at: now, text: a.text.trim() }] });
      notify(g.clientId, ap.id, "reply", `Reply to your complaint: ${g.subject}`, `g:${g.id}:${g.thread.length}`);
      log(ap.id, `Complaint ${a.resolve ? "resolved" : "answered"}: ${g.subject}`);
      break;
    }
    case "notice.read":
      s.notices = s.notices.map((n) => (n.to === actor.id && !n.read && (!a.id || n.id === a.id) ? { ...n, read: true } : n));
      break;
    case "settings.mute": {
      const person = ap || me;
      const muted = person.muted || [];
      put(ap ? "aps" : "clients", { ...person, muted: muted.includes(a.kind) ? muted.filter((x) => x !== a.kind) : [...muted, a.kind] });
      break;
    }
    default:
      need(false, "Unknown action.");
  }
  return s;
}

/* ---- What each person may see. The server must apply the same limits before sending data. ---- */
const apView = (s, apId) => {
  const own = (coll) => s[coll].filter((x) => x.apId === apId);
  return {
    ap: s.aps.find((x) => x.id === apId), clients: own("clients"), channels: own("channels"), trades: own("trades"), messages: own("messages"),
    convos: own("convos"), grievances: own("grievances"), audit: own("audit"), notices: s.notices.filter((n) => n.to === apId),
  };
};
const clientView = (s, clientId) => {
  const me = s.clients.find((x) => x.id === clientId);
  if (!me) return null;
  const active = me.status === "active";
  const full = s.aps.find((x) => x.id === me.apId);
  const ap = full && { id: full.id, name: full.name, broker: full.broker, regNo: full.regNo, kinds: full.kinds, segments: full.segments, verified: isVerified(full, marketNow()) };
  const channels = active ? s.channels.filter((c) => c.apId === me.apId && !c.archived && c.memberIds.includes(me.id)).map(({ memberIds, ...c }) => ({ ...c, byDefault: undefined, size: memberIds.length })) : [];
  const ids = new Set(channels.map((c) => c.id));
  const messages = s.messages
    .filter((m) => (m.channelId ? ids.has(m.channelId) : m.clientId === me.id))
    .map((m) => (m.from === me.id ? m : { ...m, read: m.read.filter((x) => x === me.id), delivered: m.delivered.filter((x) => x === me.id), ...(m.from !== me.apId ? { from: "member" } : {}) })); // other clients stay anonymous
  const trades = s.trades.filter((t) => t.status !== "DRAFT" && (!t.channelIds.length || t.channelIds.some((id) => ids.has(id))));
  return { me, ap, channels, messages, trades, notices: s.notices.filter((n) => n.to === me.id), grievances: s.grievances.filter((g) => g.clientId === me.id) };
};

/* ================= 6. SHARED UI ================= */

export const Icon = ({ name, size = "1em" }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {ICONS[name].map(([tag, attr], i) => React.createElement(tag, { key: i, ...attr }))}
  </svg>
);

const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);

function useMinute() {
  const [t, setT] = useState(marketNow);
  useEffect(() => {
    const id = setInterval(() => setT((prev) => { const n = marketNow(); return Math.floor(prev / MIN) === Math.floor(n / MIN) ? prev : n; }), 1000);
    return () => clearInterval(id);
  }, []);
  return t;
}

const TONES = [["#E8F1FF", "#0754C4"], ["#E7F7EF", "#0B7F58"], ["#FFF1E6", "#B45309"], ["#F3EDFF", "#5B3FD1"], ["#FFEDEF", "#C2353A"], ["#E6F7FA", "#0E7490"], ["#EEF2F6", "#334155"]];
const toneOf = (text) => TONES[[...text].reduce((a, c) => a + c.charCodeAt(0), 0) % TONES.length];
const initials = (name) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
export function Avatar({ text, icon, round, size = "" }) {
  const [bg, fg] = toneOf(text);
  return <span className={`tp-av ${round ? "round" : size}`} style={{ background: bg, color: fg }} aria-hidden="true">{icon ? <Icon name={icon} /> : round ? initials(text) : text.slice(0, 2)}</span>;
}

/**
 * The company's logo next to a stock or one of its contracts: public/logos/<SYMBOL>.webp, made from the Trade Pulsar
 * website's logos (scripts/make_logos.py). An index, or a stock without a file, shows `fallback`; by default its letters.
 */
const LOGOS = process.env.NEXT_PUBLIC_LOGOS || "/logos"; // the APK carries them in its own folder, see apps/mobile/apk/build.sh
const noLogo = new Set(); // symbols without a file, so nobody asks for them twice
function StockLogo({ symbol, size = "", fallback }) {
  const [, setMissing] = useState("");
  if (!symbol || noLogo.has(symbol) || underlying(symbol).kind === "index") return fallback !== undefined ? fallback : <Avatar text={symbol || "?"} size={size} />;
  return <img className={`tp-av logo ${size}`} src={`${LOGOS}/${encodeURIComponent(symbol)}.webp`} alt="" loading="lazy" onError={() => { noLogo.add(symbol); setMissing(symbol); }} />;
}
/** The stock whose contract a line of text names, for lists that only carry the text */
const stockIn = (text, trades) => trades.find((t) => ` ${text}`.includes(` ${contractLabel(t)}`))?.symbol;

export const Badge = ({ cls = "muted", icon, children }) => <span className={`tp-badge ${cls}`}>{icon && <Icon name={icon} />}{children}</span>;
/** Label and colour of a trade. A stop loss moved past the entry price ends the trade in profit, so it is not shown as a loss. */
const statusOf = (t) => {
  const kept = t.status === "SL" ? (t.sl - t.entry) * dirOf(t) : -1;
  if (kept > 0) return { label: "Trailing stop hit", cls: "win", icon: "check" };
  return kept === 0 ? { label: "Exited at cost", cls: "muted", icon: "check" } : STATUS[t.status];
};
const StatusBadge = ({ t }) => { const { label, cls, icon } = statusOf(t); return <Badge cls={cls} icon={icon}>{label}</Badge>; };
const Empty = ({ icon = "inbox0", title, children }) => <div className="tp-empty"><span><Icon name={icon} /></span><h3>{title}</h3>{children && <p>{children}</p>}</div>;
export const Card = ({ title, action, children, className = "" }) => (
  <section className={`tp-card ${className}`}>{title && <header><h2>{title}</h2>{action}</header>}{children}</section>
);
export const Field = ({ label, hint, children }) => <label className="tp-field"><span>{label}{hint && <small>{hint}</small>}</span>{children}</label>;
const Segmented = ({ value, options, onChange, label }) => (
  <div className="tp-seg" role="group" aria-label={label}>
    {options.map(([id, text, cls]) => <button key={id} type="button" aria-pressed={value === id} className={value === id ? `on ${cls || ""}` : ""} onClick={() => onChange(id)}>{text}</button>)}
  </div>
);
const Filters = ({ value, options, onChange }) => (
  <div className="tp-filters">{options.map(([id, text, n]) => <button key={id} aria-pressed={value === id} className={value === id ? "on" : ""} onClick={() => onChange(id)}>{text}{n != null && <i>{n}</i>}</button>)}</div>
);
const SearchBox = ({ value, onChange, placeholder, autoFocus }) => (
  <div className="tp-search"><Icon name="search" /><input value={value} placeholder={placeholder} aria-label={placeholder} autoFocus={autoFocus} onChange={(ev) => onChange(ev.target.value)} />
    {value && <button onClick={() => onChange("")} aria-label="Clear search"><Icon name="x" /></button>}</div>
);

/** A small display choice, such as a hidden list. A real account keeps it on the server, so it is the same on every device. */
const kept = {};
function useKept(name, first) {
  const { backend, user } = useApp();
  const key = `tradepulsar:${backend ? `${user.id}:` : ""}${name}`;
  const [value, setValue] = useState(() => {
    if (key in kept) return kept[key];
    if (backend) return user.choices?.[name] ?? first;
    try { return JSON.parse(localStorage.getItem(key)) ?? first; } catch { return first; }
  });
  const save = (v) => {
    kept[key] = v;
    setValue(v);
    if (backend) backend.keepChoice(name, v);
    else try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage blocked */ }
  };
  return [value, save];
}

/** Second tap confirms; it resets itself after a few seconds. The question lies over the button, so nothing on the page moves. */
export function ConfirmButton({ children, confirm, onConfirm, className = "", ...rest }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return undefined;
    const id = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(id);
  }, [armed]);
  return <button {...rest} className={`tp-btn ${className} ${armed ? "armed" : ""}`} onClick={() => { if (armed) onConfirm(); setArmed(!armed); }}>{children}{armed && <em>{confirm}</em>}</button>;
}

/** Number that glides to its new value */
function CountUp({ value, format }) {
  const [shown, setShown] = useState(value);
  const fromRef = useRef(value);
  useEffect(() => {
    const from = fromRef.current;
    if (from === value) return undefined;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      fromRef.current = value;
      setShown(value);
      return undefined;
    }
    let frame;
    let start;
    const step = (now) => {
      start ??= now;
      const t = Math.min(1, (now - start) / 500);
      const next = t === 1 ? value : from + (value - from) * (1 - (1 - t) ** 3);
      fromRef.current = next;
      setShown(next);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return format(Math.round(shown));
}

/** Tile with one number and one line */
function Tile({ tone = "blue", icon, label, value, note, onClick }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag className={`tp-tile ${tone}`} onClick={onClick}>
      <span className="tx"><span className="lbl">{label}</span><b className="val">{typeof value === "number" ? <CountUp value={value} format={String} /> : value}</b><span className="note">{note}</span></span>
      <span className="vis"><Icon name={icon} /></span>
    </Tag>
  );
}

const scrollParent = (el) => {
  for (let p = el?.parentElement; p && p !== document.body; p = p.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight + 1) return p;
  }
  return null;
};

export function Modal({ title, symbol, onClose, children, footer }) {
  const box = useRef(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  useEffect(() => {
    const before = document.activeElement;
    const page = scrollParent(box.current) || document.documentElement;
    const bar = page === document.documentElement ? window.innerWidth - page.clientWidth : page.offsetWidth - page.clientWidth;
    const { overflow, paddingRight } = page.style;
    if (bar > 0) page.style.paddingRight = `${bar}px`;
    page.style.overflow = "hidden";
    box.current.focus({ preventScroll: true });
    const onKey = (ev) => {
      if (ev.key === "Escape") closeRef.current();
      if (ev.key !== "Tab") return;
      const items = [...box.current.querySelectorAll("button:not(:disabled),input,select,textarea")];
      const [first, last] = [items[0], items[items.length - 1]];
      if (ev.shiftKey && (document.activeElement === first || document.activeElement === box.current)) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      page.style.overflow = overflow;
      page.style.paddingRight = paddingRight;
      before?.focus?.({ preventScroll: true });
    };
  }, []);
  return (
    <div className="tp-modal-bg" onMouseDown={(ev) => ev.target === ev.currentTarget && onClose()}>
      <div className="tp-modal" ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}>
        <header>{symbol && <StockLogo symbol={symbol} />}<h2>{title}</h2><button onClick={onClose} aria-label="Close"><Icon name="x" /></button></header>
        {children}
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

/* ---- prices ---- */
const FEED_TEXT = {
  none: ["off", "No price feed"], connecting: ["wait", "Connecting prices"], reconnecting: ["off", "Reconnecting prices"], stale: ["off", "Prices stopped"],
};
function FeedPill() {
  const m = useContext(MarketContext);
  const { isDemo } = useApp();
  const [cls, text] = FEED_TEXT[m.status] || (m.delayed ? ["wait", "Delayed prices"] : isDemo ? ["demo", "Demo prices"] : ["on", "Live prices"]);
  return <span className={`tp-pill ${cls}`} role="status"><Icon name={cls === "off" ? "wifiOff" : "wifi"} />{text}</span>;
}
/** Shown only when live updates have been down for a few seconds; the app keeps checking by itself */
function LinkPill() {
  const { backend } = useApp();
  const [down, setDown] = useState(false);
  useEffect(() => {
    if (!backend?.watchConnection) return undefined;
    let timer = null;
    const check = () => {
      if (!backend.isConnected()) { timer ??= setTimeout(() => setDown(true), 4000); return; } // a failed try does not start it again
      clearTimeout(timer);
      timer = null;
      setDown(false);
    };
    check();
    const off = backend.watchConnection(check);
    return () => { clearTimeout(timer); off(); };
  }, [backend]);
  return down ? <span className="tp-pill off" role="status" title="Live updates are interrupted. The app checks every 15 seconds."><Icon name="wifiOff" />Updates may be late</span> : null;
}
function MarketPill({ now }) {
  const phase = marketPhase(now);
  return <span className={`tp-pill ${phase === "open" ? "on" : "wait"}`}><Icon name="clock" />{phase === "open" ? "Market open" : phase === "closing" ? "Closing session" : "Market closed"} · {fmtTime(now)}</span>;
}

/** LTP with its time. When prices are not live it says so and turns grey. */
function LivePrice({ c, label = "LTP" }) {
  const { q, live, delayed, status } = useQuote(c);
  const [shown, setShown] = useState({ ltp: q?.ltp, move: "" });
  if (q?.ltp !== shown.ltp) setShown({ ltp: q?.ltp, move: q && shown.ltp ? (q.ltp > shown.ltp ? "up" : "down") : "" });
  if (!q) return <div className="tp-ltp"><span>{label}</span><b className="off">—</b><small>{status === "none" ? "No price feed" : "Price not available"}</small></div>;
  return (
    <div className="tp-ltp">
      <span>{label}</span>
      <b key={q.ltp} className={live ? shown.move : "off"}>{num(q.ltp)}</b>
      <small>{live ? fmtSeconds(q.at) : `${delayed ? "Delayed" : "Not live"}, ${fmtSeconds(q.at)}`}</small>
    </div>
  );
}

function PnlCell({ t, total }) {
  const { q, live } = useQuote(t);
  const done = isDone(t);
  const p = perUnit(t, !done && live ? q?.ltp : null); // a finished trade never uses today's price
  if (!t.activatedAt) return <div className="tp-pnl"><small>{t.status === "PUBLISHED" ? "Waiting for entry price" : "No entry"}</small></div>;
  const base = pnlBase(t);
  const note = total && t.segment !== "EQ" && t.lots > 1 && p != null ? `${rupees(p * unitsOf(t))} on ${t.lots} lots` : base.note;
  return (
    <div className="tp-pnl">
      <span>{done ? "Result" : "P&L"}{base.title}</span>
      {p == null ? <b className="off">Not available</b> : <b className={p >= 0 ? "pos" : "neg"}>{rupees(p * base.qty)}</b>}
      {p != null && note && <small>{note}</small>}
    </div>
  );
}

/** Without a price feed there is nothing live to show, only a result once it is fully recorded */
function LiveRow({ t, total }) {
  const { manual } = useApp();
  if (isDone(t)) {
    if (!t.activatedAt) return null; // the status already says that the entry was not reached
    const exit = remaining(t) === 0 ? t.bookings.reduce((sum, b) => sum + b.part * b.price, 0) : null;
    return (
      <div className="tp-live">
        <div className="tp-ltp"><span>{t.bookings.length > 1 ? "Average exit" : "Exit price"}</span><b className={exit == null ? "off" : ""}>{exit == null ? "Not recorded" : num(exit)}</b><small>{fmtWhen(t.closedAt)}</small></div>
        <PnlCell t={t} total={total} />
      </div>
    );
  }
  if (manual) return perUnit(t) == null ? null : <div className="tp-live end"><PnlCell t={t} total={total} /></div>;
  return <div className="tp-live"><LivePrice c={t} /><PnlCell t={t} total={total} /></div>;
}

/* ---- trade card ---- */
const describe = (v) => (Array.isArray(v) ? v.map((x) => num(x)).join(" / ") : typeof v === "number" ? num(v) : STATUS[v]?.label || v);
const FIELD_NAMES = { status: "Status", entry: "Entry", sl: "Stop loss", targets: "Targets" };
const Timeline = ({ items }) => (
  <ol className="tp-timeline">
    {items.map((h, i) => (
      <li key={i}><time>{fmtWhen(h.at)}</time><div><b>{h.text}</b>
        {Object.entries(h.before || {}).filter(([k]) => k !== "status").map(([k, v]) => <small key={k}>{FIELD_NAMES[k]}: {describe(v.from)} → {describe(v.to)}</small>)}
        <small>{h.by}</small></div></li>
    ))}
  </ol>
);

function Levels({ t }) {
  const pct = (v) => { const p = ((v - t.entry) / t.entry) * 100; return `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p).toFixed(1)}%`; };
  return (
    <div className="tp-fit"><div className="tp-levels">
      <div className="entry"><span>Entry</span><b>{num(t.entry)}</b></div>
      <div className="sl"><span>Stop loss</span><b>{num(t.sl)}</b><small>{t.sl === t.entry ? "At cost" : pct(t.sl)}</small></div>
      {t.targets.map((x, i) => <div key={i} className="tp"><span>Target {i + 1}{i < t.hits && <Icon name="check" />}</span><b>{num(x)}</b><small>{i < t.hits ? "Hit" : pct(x)}</small></div>)}
    </div></div>
  );
}

const TradeCard = React.memo(function TradeCard({ t, channelNames, forAp, children }) {
  const [open, setOpen] = useState(false);
  const tags = channelNames?.length > 0;
  const updates = t.history.length > 0 && <button className="tp-btn quiet" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="history" /> {open ? "Hide updates" : plural(t.history.length, "update")}</button>;
  return (
    <article id={`trade-${t.id}`} className={`tp-trade ${statusOf(t).cls}`}>
      <header>
        <StockLogo symbol={t.symbol} />
        <div className="ttl">
          <div><h3>{contractLabel(t)}</h3><span className={`tp-side ${t.side.toLowerCase()}`}>{t.side}</span></div>
          <div><small>{t.holding}, {t.segment === "EQ" ? `${num(t.lots, 0)} shares` : `${plural(t.lots, "lot")} (${num(unitsOf(t), 0)} qty)`}</small><span className="bd">{t.pilot && <Badge cls="pending">Pilot</Badge>}<StatusBadge t={t} /></span></div>
        </div>
      </header>
      <Levels t={t} />
      <LiveRow t={t} total={forAp} />
      {t.rationale && <p>{t.rationale}</p>}
      {tags && <div className="tp-meta"><div className="tp-tags">{channelNames.map((n) => <span key={n}>{n}</span>)}</div>{updates}</div>}
      {(children || !tags) && <div className="tp-actions">{children}{!tags && updates}</div>}
      {open && <Timeline items={[...t.history].reverse()} />}
    </article>
  );
});

/** Brings one trade into view and marks it for a moment, after a tap on a notification or on a dashboard line. */
function useShowTrade({ tradeId, at }) {
  useEffect(() => {
    if (!tradeId) return undefined;
    const card = document.getElementById(`trade-${tradeId}`);
    if (!card) return undefined;
    card.scrollIntoView({ block: "center" });
    card.setAttribute("data-marked", "");
    const clear = () => card.removeAttribute("data-marked");
    const id = setTimeout(clear, 2600);
    return () => { clearTimeout(id); clear(); };
  }, [tradeId, at]);
}

/** One line per trade for the dashboards. The full card is one tap away. */
function TradeRow({ t, onOpen }) {
  const { manual } = useApp();
  const { q, live } = useQuote(t);
  const p = perUnit(t, live ? q?.ltp : null);
  const next = t.targets[t.hits];
  const { qty, short } = pnlBase(t);
  return (
    <li><button onClick={onOpen}>
      <StockLogo symbol={t.symbol} />
      <span className="tx"><b>{contractLabel(t)}</b><small>Entry {num(t.entry)}, SL {num(t.sl)}{next > 0 && `, T${t.hits + 1} ${num(next)}`}</small></span>
      <span className="st"><span className={`tp-side ${t.side.toLowerCase()}`}>{t.side}</span><StatusBadge t={t} /></span>
      {!manual && <span className="rt"><b className={live ? "" : "off"}>{q ? num(q.ltp) : "—"}</b><small className={p == null ? "" : p >= 0 ? "pos" : "neg"}>{p == null ? t.activatedAt && "P&L not available" : `${rupees(p * qty)}${short}`}</small></span>}
    </button></li>
  );
}
const TradeRows = ({ trades, onOpen, empty, onShowLog }) => (
  <Card title="Live trades" action={<div className="tp-acts">
    {onShowLog && <button className="tp-btn quiet" onClick={onShowLog}><Icon name="history" /> Show activity</button>}
    {trades.length > 0 && <button className="tp-btn quiet" onClick={() => onOpen()}>See all {trades.length}</button>}
  </div>}>
    {trades.length === 0 ? empty : <ul className="tp-rows">{trades.slice(0, 5).map((t) => <TradeRow key={t.id} t={t} onOpen={() => onOpen(t)} />)}</ul>}
  </Card>
);

/** Dashboard list of what happened. First sentence only: the full text is one tap away on the trade. */
const headline = (text) => text.split(". ")[0];
const LogCard = ({ title, items, onHide }) => (
  <Card title={title} action={<button className="tp-btn quiet" onClick={onHide}>Hide</button>}>
    {items.length === 0 ? <Empty title="Nothing yet" /> : <ol className="tp-timeline">{items.map((x) => <li key={x.key}><time>{fmtWhen(x.at)}</time><div className="tp-co">{x.symbol && <StockLogo symbol={x.symbol} size="sm" />}<div><b>{x.title}</b>{x.text && <small>{x.text}</small>}</div></div></li>)}</ol>}
  </Card>
);

/** Keeps the menu usable if one screen fails, instead of a blank page */
class Safe extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error) { console.error(error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return <Card><Empty icon="alert" title="This screen could not be shown">Your data is safe. Try again, or open another screen.</Empty><div className="tp-center"><button className="tp-btn primary" onClick={() => { this.props.onRetry?.(); this.setState({ failed: false }); }}>{this.props.onRetry ? "Clear demo and restart" : "Try again"}</button></div></Card>;
  }
}

/* ---- chat ---- */
const MAX_IMAGE = 1200; // px
const readImage = (file) => new Promise((resolve, reject) => {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    const k = Math.min(1, MAX_IMAGE / Math.max(img.width, img.height));
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    resolve(canvas.toDataURL("image/jpeg", 0.8));
  };
  img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("bad image")); };
  img.src = url;
});

/** Fits a chat panel exactly between its top edge and the bottom of the screen */
function useFill(ref) {
  useLayoutEffect(() => {
    const el = ref.current;
    const fit = () => {
      const nav = parseFloat(getComputedStyle(el.closest(".tp-main")).paddingBottom) || 0;
      const box = scrollParent(el);
      const top = el.getBoundingClientRect().top + (box ? box.scrollTop - box.getBoundingClientRect().top : window.scrollY);
      el.style.height = `${Math.max(el.closest("[data-typing]") ? 240 : 380, Math.floor((box ? box.clientHeight : window.innerHeight) - top - nav))}px`;
    };
    fit();
    const later = () => requestAnimationFrame(fit); // after Shell has seen whether the keyboard is open
    window.addEventListener("resize", later);
    return () => window.removeEventListener("resize", later);
  }, [ref]);
}

const QUIET = { onError: () => {} }; // background marks: a failed one is not the reader's problem
const previewOf = (m) => (!m ? "No messages yet" : m.text || (m.image || m.file?.image ? "Photo" : m.file?.name || ""));

/** Files need the signed-in session, so they are fetched, not linked */
function ChatFile({ file }) {
  const { backend, toast } = useApp();
  const [url, setUrl] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!file.image) return undefined;
    let made;
    let gone = false;
    backend.openFile(file.id).then((u) => { made = u; if (gone) URL.revokeObjectURL(u); else setUrl(u); }).catch(() => !gone && setFailed(true));
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [backend, file.id, file.image]);
  const open = async () => {
    const tab = window.open("", "_blank");
    try { const u = await backend.openFile(file.id); if (tab) tab.location = u; } catch { tab?.close(); toast("This file could not be opened. Try again.", "error"); }
  };
  if (!file.image) return <button type="button" className="file" onClick={open}><Icon name="upload" /> {file.name}</button>;
  if (failed) return <span className="file">Photo could not be loaded</span>;
  return url ? <img src={url} alt={file.name} /> : <span className="file">Loading photo</span>;
}

function TradeMini({ t, onAsk }) {
  return (
    <div className={`tp-mini ${statusOf(t).cls}`}>
      <div className="hd"><StockLogo symbol={t.symbol} size="sm" /><span className={`tp-side ${t.side.toLowerCase()}`}>{t.side}</span><b>{contractLabel(t)}</b><StatusBadge t={t} /></div>
      <Levels t={t} />
      <LiveRow t={t} />
      {t.rationale && <p>{t.rationale}</p>}
      <small>{RISK_NOTE}</small>
      {onAsk && <button className="tp-btn quiet" onClick={() => onAsk(t)}><Icon name="reply" /> Ask about this trade</button>}
    </div>
  );
}

/**
 * One conversation. readInfo(m) returns the delivery text for own messages.
 * send(payload) returns a promise of true when the message was accepted.
 */
function Thread({ older, title, sub, headerActions, messages, meId, nameOf, trades, send, lock, canAnnounce, onPin, onAsk, readInfo, hint, topic, onTopicClear, onBack }) {
  const { act, toast, backend } = useApp();
  const [text, setText] = useState("");
  const [image, setImage] = useState(null);
  const [announce, setAnnounce] = useState(false);
  const [find, setFind] = useState("");
  const [finding, setFinding] = useState(false);
  const [reply, setReply] = useState(null);
  const [busy, setBusy] = useState(false);
  const body = useRef(null);
  const file = useRef(null);
  const opened = useRef(true);

  const last = messages[messages.length - 1];
  useLayoutEffect(() => {
    const b = body.current;
    const nearEnd = b.scrollHeight - b.scrollTop - b.clientHeight < 340;
    if (opened.current || nearEnd || last?.from === meId) b.scrollTop = b.scrollHeight;
    opened.current = false;
  }, [last?.id, last?.from, meId]);

  const unseen = messages.filter((m) => m.from !== meId && !m.read.includes(meId)).map((m) => m.id).join(",");
  useEffect(() => { if (unseen) act({ type: "message.seen", field: "read", ids: unseen.split(",") }, QUIET); }, [unseen, act]);

  const q = find.trim().toLowerCase();
  const shown = q ? messages.filter((m) => `${m.text || ""} ${m.tradeId && trades.get(m.tradeId) ? contractLabel(trades.get(m.tradeId)) : ""}`.toLowerCase().includes(q)) : messages;
  const pinned = messages.filter((m) => m.pinned).slice(-1)[0];
  const byId = (id) => messages.find((m) => m.id === id);

  const [noMore, setNoMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const loadOlder = async (quiet) => {
    const b = body.current;
    const fromEnd = b.scrollHeight - b.scrollTop;
    setLoadingOlder(true);
    const ok = await act({ type: "message.older", ...older, before: messages[0]?.at ?? Date.now() }, { onResult: (r) => setNoMore(!r?.more), ...(quiet && { onError: () => {} }) });
    setLoadingOlder(false);
    if (ok) requestAnimationFrame(() => { b.scrollTop = b.scrollHeight - fromEnd; }); // keep the reader's place
  };
  // The first load holds recent messages only, so a quiet chat asks for its older ones when it is opened.
  const short = Boolean(older) && messages.length < 30;
  useEffect(() => { if (short) loadOlder(true); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const pickImage = async (ev) => {
    const f = ev.target.files[0];
    ev.target.value = "";
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type) || f.size > 10e6) { toast("Choose a PNG, JPG or WebP image under 10 MB.", "error"); return; }
    try { setImage(backend ? { src: URL.createObjectURL(f), file: f } : { src: await readImage(f) }); }
    catch { toast("This image could not be added. Try another one.", "error"); }
  };
  useEffect(() => () => { if (image?.file) URL.revokeObjectURL(image.src); }, [image]);
  const submit = async (ev) => {
    ev.preventDefault();
    if (busy || !(text.trim() || image)) return;
    setBusy(true);
    const ok = await send({ text, image: image?.file || image?.src || null, announcement: announce, replyTo: reply?.id, tradeId: topic?.id || reply?.tradeId });
    setBusy(false);
    if (ok) { setText(""); setImage(null); setAnnounce(false); setReply(null); onTopicClear?.(); }
  };

  return (
    <div className="tp-thread">
      <header>
        <button className="back" onClick={onBack} aria-label="Back to list"><Icon name="back" /></button>
        <div className="ttl"><h2>{title}</h2><small>{sub}</small></div>
        <div className="tp-icons">
          <button className={finding ? "on" : ""} aria-pressed={finding} onClick={() => { setFinding(!finding); setFind(""); }} aria-label="Search messages" title="Search messages"><Icon name="search" /></button>
          {headerActions}
        </div>
      </header>
      {finding && <div className="tp-find"><SearchBox autoFocus value={find} onChange={setFind} placeholder="Find in this chat" /></div>}
      {pinned && <div className="tp-pinned"><Icon name="pin" /><span>{previewOf(pinned)}</span>{onPin && <button onClick={() => onPin(pinned.id)} aria-label="Unpin"><Icon name="x" /></button>}</div>}
      <div className="body" ref={body}>
        {older && !noMore && messages.length > 0 && !q && <div className="tp-center"><button className="tp-btn quiet" disabled={loadingOlder} onClick={() => loadOlder()}>{loadingOlder ? "Loading" : "Load older messages"}</button></div>}
        {shown.length === 0 && <Empty title={q ? "No matches" : "No messages yet"} />}
        {shown.map((m) => {
          const own = m.from === meId;
          const t = m.tradeId && trades.get(m.tradeId);
          if (m.kind === "update") return <div key={m.id} className="tp-update"><StockLogo symbol={t?.symbol} size="xs" fallback={<Icon name="active" />} /><span>{t && !m.text.startsWith(contractLabel(t)) && <b>{contractLabel(t)}: </b>}{m.text}</span><time>{fmtTime(m.at)}</time></div>;
          const quoted = m.replyTo && byId(m.replyTo);
          return (
            <div key={m.id} className={`tp-msg ${own ? "me" : ""} ${m.kind}`}>
              {m.kind === "trade" && t ? <TradeMini t={t} onAsk={onAsk} /> : (
                <div className="bub">
                  {m.kind === "announcement" && <span className="ann"><Icon name="megaphone" /> Announcement</span>}
                  {(quoted || (t && m.kind === "text")) && <span className="quo">{quoted ? previewOf(quoted) : <><StockLogo symbol={t.symbol} size="xs" fallback={null} />About {contractLabel(t)}</>}</span>}
                  {m.image && <img src={m.image} alt="Shared in chat" />}
                  {m.file && <ChatFile file={m.file} />}
                  {m.text && <p>{m.text}</p>}
                </div>
              )}
              <span className="mt">
                {!own && `${nameOf(m)}, `}{fmtWhen(m.at)}{own && readInfo && <em>{readInfo(m)}</em>}
                {!lock && m.kind !== "trade" && <button onClick={() => setReply(m)} aria-label="Reply"><Icon name="reply" /></button>}
                {onPin && <button onClick={() => onPin(m.id)} aria-label={m.pinned ? "Unpin" : "Pin"}><Icon name="pin" /></button>}
              </span>
            </div>
          );
        })}
      </div>
      {lock ? <p className="tp-lock"><Icon name="lock" /> {lock}</p> : (
        <form onSubmit={submit}>
          {(reply || topic || image) && (
            <div className="tp-attach">
              {image && <img src={image.src} alt="Ready to send" />}
              {topic && <StockLogo symbol={topic.symbol} size="sm" />}
              <span>{topic ? `About ${contractLabel(topic)}` : reply ? `Replying to: ${previewOf(reply)}` : "Photo ready to send"}</span>
              <button type="button" aria-label="Remove" onClick={() => { setReply(null); setImage(null); onTopicClear?.(); }}><Icon name="x" /></button>
            </div>
          )}
          {hint && <small className="hint">{hint}</small>}
          <div className="row">
            <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={pickImage} />
            <button type="button" className="ic" onClick={() => file.current.click()} aria-label="Add photo"><Icon name="image" /></button>
            {canAnnounce && <button type="button" className={`ic ${announce ? "on" : ""}`} aria-pressed={announce} onClick={() => setAnnounce(!announce)} aria-label="Send as announcement" title="Send as announcement"><Icon name="megaphone" /></button>}
            <input value={text} maxLength={2000} onChange={(ev) => setText(ev.target.value)} placeholder={announce ? "Announcement" : "Message"} aria-label="Message" />
            <button className="ic send" disabled={busy || !(text.trim() || image)} aria-label="Send"><Icon name="send" /></button>
          </div>
        </form>
      )}
    </div>
  );
}

/** List on the left, conversation on the right; one at a time on phones */
function ChatLayout({ items, selected, onSelect, top, empty, children }) {
  const ref = useRef(null);
  useFill(ref);
  return (
    <div ref={ref} className={`tp-card tp-chat ${selected ? "open" : ""}`}>
      <aside>
        {top}
        {items.length === 0 && <Empty title={empty} />}
        <ul>
          {items.map((x) => (
            <li key={x.id}><button className={x.id === selected ? "on" : ""} aria-current={x.id === selected} onClick={() => onSelect(x.id)}>
              <Avatar text={x.name} icon={x.icon} round={!x.icon} />
              <span className="tx"><b>{x.name}{x.star && <Icon name="star" />}</b><small>{x.sub}</small></span>
              {x.unread > 0 && <span className="un">{x.unread}</span>}
            </button></li>
          ))}
        </ul>
      </aside>
      {children || <div className="tp-thread none"><Empty title="Choose a conversation" /></div>}
    </div>
  );
}

/* ---- pages both apps use ---- */
function MarketWatch() {
  const m = useContext(MarketContext);
  const [q, setQ] = useState("");
  const rows = findInstruments(q, (u) => u.fno, 250);
  if (m.status === "none") return <Card><Empty icon="market" title="Live prices are not connected yet">Prices appear here once a licensed market data provider is connected.</Empty></Card>;
  return (
    <Card title="Prices" action={<SearchBox value={q} onChange={setQ} placeholder="Symbol or company" />}>
      <div className="tp-table-wrap">
        <table className="tp-table">
          <thead><tr><th>Name</th><th className="r">LTP</th><th className="r">Change</th><th className="r opt">Bid</th><th className="r opt">Ask</th><th className="r">Updated</th></tr></thead>
          <tbody>
            {rows.map((u) => {
              const x = m.quotes[spotKey(u)];
              const ch = x ? ((x.ltp - x.prevClose) / x.prevClose) * 100 : 0;
              return (
                <tr key={u.symbol}>
                  <td><div className="tp-co"><StockLogo symbol={u.symbol} size="sm" /><div><b>{u.symbol}</b><small>{u.name}</small></div></div></td>
                  <td className={`r ${m.live ? "" : "off"}`}><b>{x ? num(x.ltp) : "—"}</b></td>
                  <td className="r">{x ? <span className={m.live ? (ch >= 0 ? "pos" : "neg") : "off"}>{ch >= 0 ? "+" : "−"}{Math.abs(ch).toFixed(2)}%</span> : "—"}</td>
                  <td className="r opt">{x?.bid ? num(x.bid) : "—"}</td><td className="r opt">{x?.ask ? num(x.ask) : "—"}</td>
                  <td className="r">{x ? <small>{fmtSeconds(x.at)}</small> : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && <Empty title="No match">Try the symbol or the company name.</Empty>}
    </Card>
  );
}

function TradeHistory({ trades, channelNames, forAp }) {
  const [q, setQ] = useState("");
  const [f, setF] = useState("ALL");
  const done = trades.filter(isDone);
  const term = q.trim().toUpperCase();
  const shown = done.filter((t) => (f === "ALL" || t.status === f) && contractLabel(t).includes(term)).sort((a, b) => b.closedAt - a.closedAt);
  const options = [["ALL", "All", done.length], ...["TARGET", "SL", "CLOSED", "EXPIRED", "CANCELLED"].map((k) => [k, STATUS[k].label, done.filter((t) => t.status === k).length]).filter(([k, , n]) => n > 0 || k === f)];
  return (
    <>
      <div className="tp-bar"><Filters value={f} options={options} onChange={setF} /><SearchBox value={q} onChange={setQ} placeholder="Search trades" /></div>
      {shown.length === 0 ? <Card><Empty icon="history" title="No finished trades here" /></Card> : <div className="tp-grid">{shown.map((t) => <TradeCard key={t.id} t={t} forAp={forAp} channelNames={channelNames?.(t)} />)}</div>}
    </>
  );
}

function PushOptions() {
  const { backend, toast } = useApp();
  const [prefs, setPrefs] = useState(null);
  useEffect(() => { backend.getPrefs().then(setPrefs).catch(() => setPrefs({ failed: true })); }, [backend]);
  if (!prefs) return <p className="tp-note">Loading</p>;
  if (prefs.failed) return <p className="tp-note">Settings could not be loaded. Open this page again.</p>;
  const flip = async (k) => {
    const next = { ...prefs, [k]: !prefs[k] };
    setPrefs(next);
    try { await backend.setPrefs(next); } catch { setPrefs(prefs); toast("Setting not saved. Try again.", "error"); }
  };
  const options = [["push_messages", "Chat messages"], ["push_announcements", "Announcements"], ["show_details_in_push", "Show details on the lock screen"]];
  if (prefs.email_available) options.push(["email_updates", "Emails about my account", "Approvals, complaints and answers. Never trades."]);
  return options.map(([k, label, note]) => (
    <label key={k} className="tp-switch"><span>{label}{note && <small>{note}</small>}</span><input type="checkbox" role="switch" checked={Boolean(prefs[k])} onChange={() => flip(k)} /></label>
  ));
}

const NOTICE_ICONS = { trade: "active", channel: "channels", reply: "inbox", client: "user", verify: "shield", complaint: "alert", platform: "megaphone" };
function Notifications({ notices, trades, onOpen, muted = [], muteOptions }) {
  const { act, backend, parts } = useApp();
  const unread = notices.filter((n) => !n.read).length;
  return (
    <div className="tp-cols">
      <Card title="Notifications" action={unread > 0 && <button className="tp-btn quiet" onClick={() => act({ type: "notice.read" })}><Icon name="checks" /> Mark all read</button>}>
        {notices.length === 0 ? <Empty icon="bell" title="No notifications yet" /> : (
          <ul className="tp-list">
            {notices.slice(0, 100).map((n) => (
              <li key={n.id}><button className={n.read ? "" : "new"} onClick={() => { act({ type: "notice.read", id: n.id }); onOpen(n); }}>
                <StockLogo symbol={trades.get(n.tradeId)?.symbol} fallback={<span className="ic"><Icon name={NOTICE_ICONS[n.type] || "bell"} /></span>} /><span className="tx"><b>{n.text}</b><small>{fmtWhen(n.at)}</small></span></button></li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="What to notify">
        <p className="tp-note">Trade updates are always on, so a stop loss change is never missed.</p>
        {backend ? <PushOptions /> : muteOptions.map(([k, label]) => (
          <label key={k} className="tp-switch"><span>{label}</span><input type="checkbox" role="switch" checked={!muted.includes(k)} onChange={() => act({ type: "settings.mute", kind: k })} /></label>
        ))}
        {parts.Push ? <parts.Push /> : <p className="tp-note">Push needs the server. It is not connected in the demo.</p>}
      </Card>
    </div>
  );
}

/* ---- app frame ---- */
/** With the phone's keyboard open there is little room left: the menu at the bottom makes way for what is being typed. */
function useKeyboard(shell) {
  useEffect(() => {
    let wide = window.innerWidth;
    let tall = window.innerHeight;
    const look = () => {
      if (window.innerWidth !== wide) { wide = window.innerWidth; tall = 0; } // the phone was turned
      tall = Math.max(tall, window.innerHeight);
      const el = document.activeElement;
      const typing = tall - window.innerHeight > 150 && /^(INPUT|TEXTAREA)$/.test(el?.tagName);
      shell.current.toggleAttribute("data-typing", typing);
      if (typing) requestAnimationFrame(() => requestAnimationFrame(() => el.scrollIntoView({ block: "nearest" })));
    };
    window.addEventListener("resize", look);
    return () => window.removeEventListener("resize", look);
  }, [shell]);
}

/** Is this page the place in the menu itself, or one of the pages behind its tabs? */
const holds = (n, page) => n.id === page || !!n.tabs?.some((t) => t.id === page);

/** `nav`: the places in the menu. One with `tabs` holds several pages and opens the first; one with `bell` opens
 *  from the bell only; one with `site` is a page of the website: real prices, its own status and its own look. */
function Shell({ brand, manualNote, nav, page, setPage, bell, now, children, footer }) {
  const [menu, setMenu] = useState(false);
  const { onSignOut } = useApp();
  const m = useContext(MarketContext);
  const shell = useRef(null);
  const main = useRef(null);
  useKeyboard(shell);
  const go = (id) => { setMenu(false); setPage(id); };
  useEffect(() => {
    const box = scrollParent(main.current);
    if (box) box.scrollTop = 0; else window.scrollTo?.(0, 0);
  }, [page]);
  const current = nav.find((n) => holds(n, page));
  const places = nav.filter((n) => !n.bell);
  const quick = places.filter((n) => n.quick);
  const mark = (on) => ({ className: on ? "on" : "", "aria-current": on ? "page" : undefined });
  const count = (n) => n.count > 0 && <i className={n.soft ? "soft" : ""}>{n.count > 99 ? "99+" : n.count}</i>;
  const link = (n, short) => (
    <button key={n.id} {...mark(n === current)} onClick={() => go(n.id)}>
      <Icon name={n.icon} /><span>{(short === true && n.short) || n.label}</span>{count(n)}
    </button>
  );
  return (
    <div className={`tp-shell ${menu ? "menu" : ""}`} ref={shell}>
      <div className="tp-scrim" onClick={() => setMenu(false)} />
      <nav className="tp-side-nav" aria-label="Main">
        <div className="tp-brand"><span><Icon name="channels" /></span><div><b>Trade Pulsar</b><small>{brand}</small></div></div>
        {places.map((n) => link(n))}
        {footer}
        {onSignOut && <button onClick={onSignOut}><Icon name="back" /><span>Sign out</span></button>}
      </nav>
      <main className={current?.site ? "tp-main site" : "tp-main"} ref={main}>
        <header className="tp-head">
          <h1>{current?.label}</h1>
          <div>{!current?.site && <><LinkPill /><FeedPill /><MarketPill now={now} /></>}<button className="tp-bell" aria-label={`Notifications, ${bell} new`} onClick={() => go("alerts")}><Icon name="bell" />{bell > 0 && <i>{bell}</i>}</button></div>
        </header>
        {current?.tabs && <nav className="tp-tabs" aria-label={current.label}>{current.tabs.map((t) => <button key={t.id} {...mark(t.id === page)} onClick={() => go(t.id)}>{t.label}{count(t)}</button>)}</nav>}
        {!current?.site && !m.live && m.status !== "connecting" && <p className="tp-banner"><Icon name="alert" /> {m.delayed ? "Prices are delayed, not live. Trades won't update from them." : m.status === "none" ? (manualNote || "Live prices are not connected yet.") : m.status === "stale" && marketPhase(now) === "closed" ? "The market is closed. These are the last known prices." : "Live prices have stopped. Showing the last known prices in grey until the connection is back."}</p>}
        <Safe key={page}>{current?.site ? <div className="tp-site">{children}</div> : children}</Safe>
      </main>
      <nav className="tp-bottom-nav" aria-label="Quick">
        {quick.map((n) => link(n, true))}
        <button onClick={() => setMenu(true)} aria-expanded={menu}><Icon name="menu" /><span>More</span></button>
      </nav>
    </div>
  );
}

/* ================= 7. AP APP ================= */

const LEVEL_PRESETS = { EQ: [0.5, 1, 2], FUT: [0.5, 1, 2], OPT: [10, 20, 30] };

function InstrumentPicker({ value, onChange, segment }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0); // the row that the Up and Down keys are on
  const wrap = useRef(null);
  const rows = useRef(null);
  const { manual } = useApp();
  const m = useContext(MarketContext);
  const term = q.trim().toUpperCase();
  const list = useMemo(() => (open ? findInstruments(q, (u) => (segment === "EQ" ? u.kind === "stock" : u.fno)) : []), [open, q, segment]);
  const mayType = manual && !MARKET.listed && /^[A-Z0-9&-]{2,30}$/.test(term); // only while the real list is not loaded
  useEffect(() => {
    if (!open) return undefined;
    const off = (ev) => { if (!wrap.current.contains(ev.target)) setOpen(false); };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [open]);
  useEffect(() => {
    const row = rows.current?.children[at]?.getBoundingClientRect();
    if (!row) return;
    const box = rows.current.getBoundingClientRect();
    if (row.bottom > box.bottom) rows.current.scrollTop += row.bottom - box.bottom + 3;
    else if (row.top < box.top) rows.current.scrollTop -= box.top - row.top;
  }, [at, open]);
  const pick = (u) => { onChange(u.symbol); setOpen(false); setQ(""); };
  const onKey = (ev) => {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      setAt(Math.max(0, Math.min(list.length - 1, at + (ev.key === "ArrowDown" ? 1 : -1))));
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      if (list.length) pick(list[at] || list[0]);
      else if (mayType) pick({ symbol: term });
    }
  };
  return (
    <div className="tp-picker" ref={wrap} onKeyDown={(ev) => ev.key === "Escape" && setOpen(false)}>
      <button type="button" className="cur" aria-haspopup="listbox" aria-expanded={open} onClick={() => { setOpen(!open); setAt(0); }}><StockLogo symbol={value} /><b>{value}</b><small>{underlying(value).name}</small><Icon name="chevron" /></button>
      {open && (
        <div className="pop">
          <input autoFocus value={q} placeholder="Symbol or company" aria-label="Search instrument" onChange={(ev) => { setQ(ev.target.value); setAt(0); }} onKeyDown={onKey} />
          <ul role="listbox" ref={rows}>
            {list.map((u, i) => <li key={u.symbol} className={i === at ? "at" : ""} role="option" aria-selected={u.symbol === value}><button type="button" onClick={() => pick(u)}><StockLogo symbol={u.symbol} /><span><b>{u.symbol}</b><small>{u.name || u.exchanges.join(", ")}</small></span><em>{m.quotes[spotKey(u)] ? num(m.quotes[spotKey(u)].ltp) : ""}</em></button></li>)}
            {list.length === 0 && (mayType
              ? <li><button type="button" onClick={() => pick({ symbol: term })}><StockLogo symbol={term} /><span><b>Use {term}</b><small>Check the symbol and lot size</small></span></button></li>
              : <li className="none">No match</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Up and Down keys change a number by one step, with Shift by ten. An empty box starts at `from`. */
const stepKeys = ({ value, step, min = step, max = Infinity, from, write }) => (ev) => {
  if (ev.key !== "ArrowUp" && ev.key !== "ArrowDown") return;
  ev.preventDefault(); // otherwise the key only moves the cursor
  if (!(Number(value) > 0)) { write(Math.max(min, Number(from) || 0)); return; }
  const up = ev.key === "ArrowUp";
  const at = Number(value) / step;
  const near = Math.round(at);
  const onStep = Math.abs(at - near) < 1e-6 ? near : up ? Math.floor(at) : Math.ceil(at); // 26013 goes to 26050, not 26063
  write(Math.min(max, Math.max(min, (onStep + (up ? 1 : -1) * (ev.shiftKey ? 10 : 1)) * step)));
};
/** Up and Down keys go to the next listed strike, with Shift ten further */
const strikeKeys = ({ value, all, from, write }) => (ev) => {
  if (ev.key !== "ArrowUp" && ev.key !== "ArrowDown") return;
  ev.preventDefault();
  const now = Number(value);
  if (!(now > 0)) { write(from); return; }
  const up = ev.key === "ArrowUp";
  const next = up ? all.findIndex((k) => k > now) : all.filter((k) => k < now).length - 1;
  if (next >= 0) write(all[Math.max(0, Math.min(all.length - 1, next + (ev.shiftKey ? 9 : 0) * (up ? 1 : -1)))]);
};
/** Whole numbers: lots, quantity, lot size */
const CountInput = ({ value, onChange, ...rest }) => (
  <input {...rest} inputMode="numeric" maxLength={6} value={value} onChange={(ev) => onChange(ev.target.value.replace(/\D/g, ""))}
    onKeyDown={stepKeys({ value, step: 1, max: 999999, write: (n) => onChange(String(n)) })} />
);
const PriceInput = ({ value, onChange, tone, from, ...rest }) => (
  <span className={`tp-price ${tone || ""}`}><i>₹</i><input {...rest} type="number" step="0.05" min="0" inputMode="decimal" value={value} onWheel={(ev) => ev.currentTarget.blur()}
    onKeyDown={stepKeys({ value, step: 0.05, from, write: (n) => onChange(n.toFixed(2)) })}
    onChange={(ev) => onChange(ev.target.value)} onBlur={() => { const neat = tick(value).toFixed(2); if (Number(value) > 0 && neat !== value) onChange(neat); }} /></span>
);

/** Channels already ticked on a new trade: the AP's defaults, or the only one there is */
const startChannels = (channels) => TRADE_CATEGORIES.flatMap((category) => {
  const own = channels.filter((ch) => !ch.archived && ch.category === category);
  const chosen = own.filter((ch) => ch.byDefault);
  return (chosen.length ? chosen : own.length === 1 ? own : []).map((ch) => ch.id);
});

function PublishTrade({ view, draft, go }) {
  const { act, toast, now, watch, manual, user } = useApp();
  const { ap, channels } = view;
  const market = useContext(MarketContext);
  const allowed = TRADE_CATEGORIES.filter((c) => can(ap, c, now));
  const [f, setF] = useState(() => draft ? {
    id: draft.id, symbol: draft.symbol, segment: draft.segment, exchange: draft.exchange, expiry: draft.expiry, strike: draft.strike, lotSize: draft.lotSize, optionType: draft.optionType || "CE", side: draft.side,
    holding: draft.holding, lots: String(draft.lots || 1), entry: String(draft.entry || ""), sl: String(draft.sl || ""), targets: [0, 1, 2].map((i) => String(draft.targets[i] || "")),
    rationale: draft.rationale, category: draft.category, channelIds: draft.channelIds.length ? draft.channelIds : startChannels(channels),
  } : {
    symbol: UNDERLYINGS[0].symbol, segment: "OPT", exchange: "", expiry: null, strike: null, optionType: "CE", side: "BUY", holding: "Intraday", lots: "1", entry: "", sl: "", targets: ["", "", ""], rationale: "", category: allowed[0] || "BROKER", channelIds: startChannels(channels),
  });
  const [preset, setPreset] = useState(draft ? null : 1);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const set = (patch) => setF((x) => ({ ...x, ...patch }));

  const u = underlying(f.symbol);
  const spot = market.quotes[spotKey(u)]?.ltp;
  const expiries = f.segment === "EQ" ? [] : getExpiries(u, f.segment);
  const expiry = expiries.includes(f.expiry) ? f.expiry : expiries[0] || null;
  const strike = f.segment === "OPT" ? Number(f.strike) || (spot ? atmStrike(u, spot, expiry) : null) : null;
  // The strike on the screen is the one that is meant. Only worked out again and again, it would move with the index while the AP writes.
  if (f.segment === "OPT" && !f.strike && strike) set({ strike });
  const exchange = f.segment === "EQ" ? (u.exchanges.includes(f.exchange) ? f.exchange : u.exchanges[0]) : u.fno;
  const c = { symbol: f.symbol, segment: f.segment, exchange, expiry, strike, optionType: f.segment === "OPT" ? f.optionType : null };
  const ready = f.segment === "EQ" || (expiry && (f.segment === "FUT" || strike));
  const key = ready ? keyOf(c) : null;
  const ltp = key && market.live ? market.quotes[key]?.ltp : null;
  const knownLot = f.segment === "EQ" ? 1 : lotOf(u, expiry);
  const lotSize = knownLot ?? Math.floor(Number(f.lotSize) || 0);
  const listedStrikes = strikesOf(u, expiry);
  const badStrike = strike && !isStrike(u, expiry, strike);
  const nearStrikes = badStrike ? [listedStrikes.filter((k) => k < strike).pop(), listedStrikes.find((k) => k > strike)].filter(Boolean).join(" or ") : "";
  // Without a price the strike starts at the one used last, or in the middle of the list, which is close to the market.
  const firstStrike = view.trades.find((t) => t.symbol === f.symbol && t.segment === "OPT" && listedStrikes.includes(t.strike))?.strike ?? listedStrikes[Math.floor(listedStrikes.length / 2)];
  const ladder = spot ? strikeLadder(u, spot, expiry) : [];
  const strikes = strike && !ladder.includes(strike) ? [...ladder, strike].sort((a, b) => a - b) : ladder;

  useEffect(() => { watch(key); return () => watch(null); }, [key, watch]);

  const levelsFrom = (base, pct, side) => {
    const d = side === "BUY" ? 1 : -1;
    const at = (n) => tickUp(base * (1 + (d * pct * n) / 100)).toFixed(2);
    return { sl: at(-1), targets: [at(1), at(2), at(3)] };
  };
  const applyPreset = (i, base = tick(f.entry) || ltp, side = f.side) => { setPreset(i); if (base > 0) set(levelsFrom(base, LEVEL_PRESETS[f.segment][i], side)); };
  // a new contract starts from its own live price
  const levelsKey = useRef(draft ? keyOf(draft) : null);
  useEffect(() => {
    if (!key || !(ltp > 0) || levelsKey.current === key) return;
    levelsKey.current = key;
    setPreset(1);
    set({ entry: ltp.toFixed(2), ...levelsFrom(ltp, LEVEL_PRESETS[f.segment][1], f.side) });
  }, [key, ltp > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const usable = channels.filter((ch) => !ch.archived && ch.category === f.category);
  const channelIds = f.channelIds.filter((id) => usable.some((ch) => ch.id === id));
  const audience = new Set(usable.filter((ch) => channelIds.includes(ch.id)).flatMap((ch) => ch.memberIds)).size;
  const trade = {
    ...c, id: f.id, side: f.side, holding: f.holding, lots: Math.floor(Number(f.lots) || 0), lotSize, entry: tick(f.entry), sl: tick(f.sl), hits: 0, status: "DRAFT",
    targets: f.targets.map(tick).filter((x) => x > 0), rationale: f.rationale, category: f.category, channelIds,
  };
  const errors = [
    ...(manual || ltp > 0 ? [] : ["Live price for this contract is not available yet."]),
    ...(f.segment !== "EQ" && !expiry ? [`${f.symbol} has no ${f.segment === "OPT" ? "options" : "futures"}. Choose another instrument.`] : []),
    ...(f.segment === "OPT" && !strike ? ["Enter the strike."] : badStrike ? [`${strike} is not a listed strike. The nearest is ${nearStrikes}.`] : []),
    ...(lotSize > 0 ? [] : ["Enter the lot size."]),
    ...levelErrors(trade),
    ...(f.targets[2] && !f.targets[1] ? ["Fill Target 2 before Target 3."] : []),
    ...(trade.lots > 0 ? [] : [f.segment === "EQ" ? "Enter the quantity." : "Enter at least 1 lot."]),
    ...(f.rationale.trim() || !needsReason(f.category) ? [] : ["Add a reason. SEBI asks research analysts to keep it on record."]),
    ...(!channelIds.length ? ["Choose at least one channel."] : audience ? [] : ["The chosen channel has no clients yet. Add them in your client list."]),
    ...(ap.segments.includes(segmentCode(c)) ? [] : [`${SEGMENT_NAMES[segmentCode(c)]} is not in your approved segments.`]),
  ];
  const gap = ltp > 0 && trade.entry > 0 ? Math.abs(trade.entry - ltp) / ltp : 0;
  const far = gap > (f.segment === "OPT" ? 0.25 : 0.05);
  const qty = trade.lots * lotSize;

  const save = async () => { if (await act({ type: "trade.save", trade })) { toast("Draft saved"); go("active", { tab: "DRAFT" }); } };
  const publish = async () => {
    setTried(true);
    if (errors.length) return;
    setBusy(true);
    const ok = await act({ type: "trade.publish", trade, agreed: true }); // PUBLISH_STATEMENT stands next to the button
    setBusy(false);
    if (ok) { toast(`Published to ${plural(audience, "client")}`); go("active", { tab: "LIVE" }); }
  };

  // Not every expiry has every strike: then the nearest one is chosen.
  const setExpiry = (x) => set({ expiry: x, ...(spot && strike && !isStrike(u, x, strike) ? { strike: atmStrike(u, strike, x) } : {}) });
  const pick = (id, on) => setF((x) => ({ ...x, channelIds: on ? [...new Set([...x.channelIds, id])] : x.channelIds.filter((i) => i !== id) }));
  const setDefault = async (ch) => {
    const on = !ch.byDefault;
    if (!(await act({ type: "channel.default", id: ch.id, on }))) return;
    if (on) pick(ch.id, true);
    toast(on ? `${ch.name} will be selected on every new trade` : `${ch.name} will not be selected by itself`);
  };
  const risk = trade.entry && trade.sl ? Math.abs(trade.entry - trade.sl) : 0;
  const losses = f.segment === "EQ" ? [[`${num(qty, 0)} qty`, qty]] : [["1 lot", lotSize], ...(trade.lots > 1 ? [[`${trade.lots} lots`, qty]] : [])];
  const publishText = busy ? "Publishing" : channelIds.length ? `Publish to ${plural(audience, "client")}` : "Publish";

  if (!allowed.length) {
    return <Card><Empty icon="lock" title="Publishing is locked">Trades can be published only after your base verification and your broker&apos;s written approval (or a SEBI Research Analyst registration) are approved.</Empty>
      <div className="tp-center"><button className="tp-btn primary" onClick={() => go("compliance")}>See what is missing</button></div></Card>;
  }
  return (
    <div className="tp-publish">
      <Card title="1. Contract">
        <Field label="Segment"><Segmented label="Segment" value={f.segment} options={Object.entries(SEGMENTS)} onChange={(segment) => set({ segment, strike: null, expiry: null, ...(segment === "EQ" && u.kind === "index" ? { symbol: "RELIANCE" } : segment !== "EQ" && !u.fno ? { symbol: UNDERLYINGS[0].symbol } : {}) })} /></Field>
        <div className="tp-field"><span>Instrument</span><InstrumentPicker value={f.symbol} segment={f.segment} onChange={(symbol) => set({ symbol, strike: null, expiry: null, lotSize: undefined })} /></div>
        {f.segment === "EQ" && <Field label="Exchange"><Segmented label="Exchange" value={exchange} options={u.exchanges.map((x) => [x, x])} onChange={(x) => set({ exchange: x })} /></Field>}
        {f.segment !== "EQ" && (
          <div className="tp-row">
            <Field label="Expiry"><select value={expiry || ""} onChange={(ev) => setExpiry(ev.target.value)}>{expiries.map((x) => <option key={x} value={x}>{fmtExpiry(x)} ({daysTo(x) ? `${daysTo(x)}d` : "today"})</option>)}{!expiries.length && <option value="">None listed</option>}</select></Field>
            {f.segment === "OPT" && <Field label="Strike">{spot ? <select value={strike || ""} onChange={(ev) => set({ strike: Number(ev.target.value) })}>{strikes.map((k) => <option key={k} value={k}>{k}{k === atmStrike(u, spot, expiry) ? " (ATM)" : ""}</option>)}</select>
              : <><input inputMode="decimal" maxLength={9} autoComplete="off" list="tp-strikes" value={f.strike ?? ""} placeholder={String(firstStrike ?? 26000)} onChange={(ev) => set({ strike: ev.target.value.replace(/[^\d.]/g, "") })}
                onKeyDown={listedStrikes.length ? strikeKeys({ value: f.strike, all: listedStrikes, from: firstStrike, write: (k) => set({ strike: String(k) }) })
                  : stepKeys({ value: f.strike, step: strikeStep(u, Number(f.strike) || 26000), from: 26000, write: (n) => set({ strike: String(+n.toFixed(2)) }) })} />
                <datalist id="tp-strikes">{listedStrikes.map((k) => <option key={k} value={k} />)}</datalist></>}</Field>}
          </div>
        )}
        {f.segment === "OPT" && <Field label="Option type"><Segmented label="Option type" value={f.optionType} options={[["CE", "Call (CE)", "pos"], ["PE", "Put (PE)", "neg"]]} onChange={(optionType) => set({ optionType })} /></Field>}
        {knownLot == null && expiry && <Field label="Lot size" hint="check with your broker"><CountInput value={f.lotSize ?? ""} onChange={(lot) => set({ lotSize: lot })} /></Field>}
        {key && <div className="tp-quote"><div className="tp-co"><StockLogo symbol={c.symbol} /><div><b>{contractLabel(c)}</b>{badStrike ? <small className="neg">Not a listed strike. The nearest is {nearStrikes}.</small> : <small>{SEGMENT_NAMES[segmentCode(c)]}{f.segment !== "EQ" && lotSize ? `, lot size ${lotSize}` : ""}</small>}</div></div>{!manual && <LivePrice c={c} />}</div>}
      </Card>

      <Card title="2. Order and levels">
        <div className="tp-row">
          <Field label="Side"><Segmented label="Side" value={f.side} options={[["BUY", "Buy", "buy"], ["SELL", "Sell", "sell"]]} onChange={(side) => { set({ side }); applyPreset(preset ?? 1, undefined, side); }} /></Field>
          <Field label={f.segment === "EQ" ? "Quantity" : "Lots"} hint={f.segment === "EQ" ? "" : `${num(qty, 0)} qty`}><CountInput value={f.lots} onChange={(lots) => set({ lots })} /></Field>
        </div>
        <Field label="Holding"><Segmented label="Holding" value={f.holding} options={["Intraday", "BTST", "Positional"].map((x) => [x, x])} onChange={(holding) => set({ holding })} /></Field>
        <div className="tp-row">
          <Field label="Entry price"><PriceInput aria-label="Entry price" from={ltp} value={f.entry} onChange={(entry) => { set({ entry }); if (preset != null && tick(entry) > 0) applyPreset(preset, tick(entry)); }} /></Field>
          <Field label="Stop loss"><PriceInput aria-label="Stop loss" tone="sl" from={f.entry} value={f.sl} onChange={(sl) => { set({ sl }); setPreset(null); }} /></Field>
        </div>
        <div className="tp-row three">
          {[0, 1, 2].map((i) => <Field key={i} label={`Target ${i + 1}`}><PriceInput aria-label={`Target ${i + 1}`} tone="tp" placeholder={i ? "Optional" : ""} from={f.targets[i - 1] || f.entry} value={f.targets[i]} onChange={(v) => { set({ targets: f.targets.map((x, n) => (n === i ? v : x)) }); setPreset(null); }} /></Field>)}
        </div>
        <div className="tp-presets" role="group" aria-label="Quick levels">{LEVEL_PRESETS[f.segment].map((p, i) => <button key={p} className={preset === i ? "on" : ""} onClick={() => applyPreset(i)}>SL {p}%</button>)}
          {!manual && <button disabled={!ltp} onClick={() => { set({ entry: ltp.toFixed(2) }); applyPreset(preset ?? 1, ltp); }}><Icon name="reset" /> Use LTP</button>}</div>
        <dl className="tp-facts">
          <div><dt>Risk : reward</dt><dd>{trade.targets.length ? `1 : ${riskReward(trade).toFixed(2)}` : "—"}</dd></div>
          {losses.map(([text, n]) => <div key={text}><dt>Loss at stop, {text}</dt><dd className="neg">{risk ? inr(risk * n, 0) : "—"}</dd></div>)}
        </dl>
        {far && <p className="tp-warn"><Icon name="alert" /> Entry is {(gap * 100).toFixed(0)}% away from the live price. Check it before publishing.</p>}
      </Card>

      <Card title="3. Reason and channels">
        {allowed.length > 1 && <Field label="Published as"><Segmented label="Published as" value={f.category} options={allowed.map((x) => [x, CATEGORIES[x]])} onChange={(category) => set({ category })} /></Field>}
        <Field label="Reason" hint={needsReason(f.category) ? "clients see this" : "optional"}><textarea rows={2} maxLength={500} value={f.rationale} placeholder="Clients see this with the trade" onChange={(ev) => set({ rationale: ev.target.value })} /></Field>
        <div className="tp-field"><span>Channels</span>
          {usable.length === 0 ? <p className="tp-note">You have no channel for {CATEGORIES[f.category].toLowerCase()}. Create one in Channels.</p> : usable.map((ch) => (
            <div key={ch.id} className="tp-pick split">
              <label><input type="checkbox" checked={channelIds.includes(ch.id)} onChange={(ev) => pick(ch.id, ev.target.checked)} /><span><b>{ch.name}</b><small>{plural(ch.memberIds.length, "client")}</small></span></label>
              <button type="button" className={ch.byDefault ? "on" : ""} aria-pressed={Boolean(ch.byDefault)} title="Select this channel on every new trade" onClick={() => setDefault(ch)}><Icon name="star" /> Default</button>
            </div>
          ))}
        </div>
        {tried && errors.length > 0 && <ul className="tp-errors" role="alert">{errors.map((x) => <li key={x}>{x}</li>)}</ul>}
        <div className="tp-foot"><button className="tp-btn" disabled={busy} onClick={save}>Save draft</button>
          {far && !errors.length // a price far from the market is often a typing mistake, so only then it asks once more
            ? <ConfirmButton className="primary" disabled={busy} confirm={`Entry is ${(gap * 100).toFixed(0)}% away. Publish?`} onConfirm={publish}>{publishText}</ConfirmButton>
            : <button className="tp-btn primary" disabled={busy} onClick={publish}>{publishText}</button>}</div>
        <p className="tp-note">{PUBLISH_STATEMENT} The risk note goes with every trade.</p>
      </Card>
    </div>
  );
}

function ModifyModal({ t, onClose }) {
  const { act, toast } = useApp();
  const { q, live } = useQuote(t);
  const [entry, setEntry] = useState(t.entry.toFixed(2));
  const [sl, setSl] = useState(t.sl.toFixed(2));
  const [targets, setTargets] = useState([0, 1, 2].map((i) => t.targets[i]?.toFixed(2) || ""));
  const next = { ...t, entry: tick(entry), sl: tick(sl), targets: targets.map(tick).filter((x) => x > 0) };
  const errors = levelErrors(next, live ? q?.ltp : null);
  const save = async () => { if (await act({ type: "trade.modify", id: t.id, entry, sl, targets, price: live ? q?.ltp : null })) { toast("Levels changed. Clients were informed."); onClose(); } };
  return (
    <Modal title={`Change levels: ${contractLabel(t)}`} symbol={t.symbol} onClose={onClose} footer={<><button className="tp-btn" onClick={onClose}>Back</button><button className="tp-btn primary" disabled={errors.length > 0} onClick={save}>Save and inform clients</button></>}>
      <div className="tp-row"><Field label="Entry price" hint={isOpen(t) ? "already active" : ""}><PriceInput aria-label="Entry price" value={entry} disabled={isOpen(t)} onChange={setEntry} /></Field><Field label="Stop loss"><PriceInput aria-label="Stop loss" tone="sl" from={entry} value={sl} onChange={setSl} /></Field></div>
      <div className="tp-row three">{[0, 1, 2].map((i) => <Field key={i} label={`Target ${i + 1}`} hint={i < t.hits ? "hit" : ""}><PriceInput aria-label={`Target ${i + 1}`} tone="tp" from={targets[i - 1] || entry} value={targets[i]} disabled={i < t.hits} onChange={(v) => setTargets(targets.map((x, n) => (n === i ? v : x)))} /></Field>)}</div>
      {live && <LivePrice c={t} />}
      {errors.length > 0 && <ul className="tp-errors">{errors.map((x) => <li key={x}>{x}</li>)}</ul>}
      <p className="tp-note">Old values stay in the trade history with the time of change.</p>
    </Modal>
  );
}

/** Booking or closing without a price feed: the AP types the price */
function PriceModal({ t, event, onClose }) {
  const { act, toast } = useApp();
  const [price, setPrice] = useState("");
  const book = event === "BOOK";
  const save = async () => { if (await act({ type: "trade.record", id: t.id, event, price: tick(price) })) { toast(book ? "Booking recorded. Clients were informed." : "Trade closed. Clients were informed."); onClose(); } };
  return (
    <Modal title={`${book ? "Book half" : "Close trade"}: ${contractLabel(t)}`} symbol={t.symbol} onClose={onClose} footer={<><button className="tp-btn" onClick={onClose}>Back</button><button className="tp-btn primary" disabled={!(tick(price) > 0)} onClick={save}>{book ? "Record booking" : "Close trade"}</button></>}>
      <Field label="Price"><PriceInput aria-label="Price" from={t.entry} value={price} onChange={setPrice} /></Field>
      <p className="tp-note">Clients see this price as recorded by you. It can&apos;t be changed later.</p>
    </Modal>
  );
}

function ManualTradeActions({ t, onModify }) {
  const { act } = useApp();
  const [ask, setAsk] = useState(null);
  const record = (event, extra) => act({ type: "trade.record", id: t.id, event, ...extra });
  const n = t.hits + 1;
  if (t.status === "PUBLISHED") return <><ConfirmButton className="primary" confirm={`Confirm entry at ${num(t.entry)}`} onConfirm={() => record("ENTRY")}>Entry active</ConfirmButton><button className="tp-btn" onClick={() => onModify(t)}><Icon name="edit" /> Change levels</button><ConfirmButton className="danger" confirm="Tap again to cancel" onConfirm={() => act({ type: "trade.cancel", id: t.id })}><Icon name="ban" /> Cancel</ConfirmButton></>;
  return (
    <>
      <span className="pair">
        {n <= t.targets.length && <ConfirmButton className="primary" confirm={`Confirm ${num(t.targets[t.hits])}`} onConfirm={() => record("TARGET", { index: n })}><Icon name="check" /> Target {n} hit</ConfirmButton>}
        <ConfirmButton className="danger" confirm={`Confirm ${num(t.sl)}`} onConfirm={() => record("STOP_LOSS")}>Stop loss hit</ConfirmButton>
      </span>
      <span className="pair">
        {(t.entry - t.sl) * dirOf(t) > 0 && <ConfirmButton confirm="Tap again to move" onConfirm={() => act({ type: "trade.modify", id: t.id, entry: t.entry, sl: t.entry, targets: t.targets })}><Icon name="shield" /> SL to cost</ConfirmButton>}
        <button className="tp-btn" onClick={() => onModify(t)}><Icon name="edit" /> Change levels</button>
      </span>
      <span className="pair">
        <button className="tp-btn" onClick={() => setAsk("BOOK")}>Book half</button>
        <button className="tp-btn" onClick={() => setAsk("EXIT")}>Close trade</button>
      </span>
      {ask && <PriceModal t={t} event={ask} onClose={() => setAsk(null)} />}
    </>
  );
}

function ApTradeActions({ t, onModify, onEditDraft }) {
  const { act, manual, user } = useApp();
  const { q, live } = useQuote(t);
  const price = live ? q?.ltp : null;
  if (user?.mayPublish === false) return null; // the owner decides who in the team may; the server checks it too
  if (t.status === "DRAFT") return <><button className="tp-btn primary" onClick={() => onEditDraft(t)}><Icon name="edit" /> Open draft</button><ConfirmButton className="danger" confirm="Tap again to delete" onConfirm={() => act({ type: "trade.discard", id: t.id })}>Delete</ConfirmButton></>;
  if (manual && isLiveTrade(t)) return <ManualTradeActions t={t} onModify={onModify} />;
  if (t.status === "PUBLISHED") return <><button className="tp-btn" onClick={() => onModify(t)}><Icon name="edit" /> Change levels</button><ConfirmButton className="danger" confirm="Tap again to cancel" onConfirm={() => act({ type: "trade.cancel", id: t.id })}><Icon name="ban" /> Cancel</ConfirmButton></>;
  if (!isOpen(t)) return null;
  const canCost = price && (price - t.entry) * dirOf(t) > 0 && (t.entry - t.sl) * dirOf(t) > 0;
  return (
    <>
      <span className="pair">
        {canCost && <button className="tp-btn" onClick={() => act({ type: "trade.modify", id: t.id, entry: t.entry, sl: t.entry, targets: t.targets, price })}><Icon name="shield" /> SL to cost</button>}
        <button className="tp-btn" onClick={() => onModify(t)}><Icon name="edit" /> Change levels</button>
      </span>
      <span className="pair">
        <ConfirmButton confirm="Tap again to book" disabled={!price} onConfirm={() => act({ type: "trade.book", id: t.id, price })}>Book half</ConfirmButton>
        <ConfirmButton className="danger" confirm="Tap again to close" disabled={!price} onConfirm={() => act({ type: "trade.close", id: t.id, price })}>Close trade</ConfirmButton>
      </span>
    </>
  );
}

function ActiveTrades({ view, go, initialTab = "LIVE" }) {
  const [tab, setTab] = useState(initialTab);
  const [edit, setEdit] = useState(null);
  const groups = { LIVE: view.trades.filter(isLiveTrade), OPEN: view.trades.filter(isOpen), PUBLISHED: view.trades.filter((t) => t.status === "PUBLISHED"), DRAFT: view.trades.filter((t) => t.status === "DRAFT") };
  const names = (t) => t.channelIds.map((id) => view.channels.find((c) => c.id === id)?.name).filter(Boolean);
  const editing = edit && view.trades.find((t) => t.id === edit);
  return (
    <>
      <div className="tp-bar"><Filters value={tab} onChange={setTab} options={[["LIVE", "All live", groups.LIVE.length], ["OPEN", "Entry active", groups.OPEN.length], ["PUBLISHED", "Waiting for entry", groups.PUBLISHED.length], ["DRAFT", "Drafts", groups.DRAFT.length]]} />
        <button className="tp-btn primary" onClick={() => go("publish")}><Icon name="plus" /> Publish trade</button></div>
      {groups[tab].length === 0 ? <Card><Empty icon="active" title="Nothing here right now" /></Card> : (
        <div className="tp-grid">{groups[tab].map((t) => <TradeCard key={t.id} t={t} forAp channelNames={names(t)}><ApTradeActions t={t} onModify={(x) => setEdit(x.id)} onEditDraft={(x) => go("publish", { draftId: x.id })} /></TradeCard>)}</div>
      )}
      {editing && isLiveTrade(editing) && <ModifyModal t={editing} onClose={() => setEdit(null)} />}
    </>
  );
}

function ChannelForm({ view, channel, onClose }) {
  const { act, now, toast } = useApp();
  const options = Object.keys(CATEGORIES).filter((c) => c !== "ADVICE" && can(view.ap, c, now));
  const [f, setF] = useState({ name: channel?.name || "", about: channel?.about || "", category: channel?.category || options[0], replies: channel?.replies || false });
  const save = async () => { if (await act({ type: "channel.save", id: channel?.id, ...f })) { toast(channel ? "Channel saved" : "Channel created. Add clients next."); onClose(); } };
  return (
    <Modal title={channel ? "Edit channel" : "New channel"} onClose={onClose} footer={<><button className="tp-btn" onClick={onClose}>Back</button><button className="tp-btn primary" disabled={!f.name.trim() || !f.category} onClick={save}>Save</button></>}>
      <Field label="Name"><input value={f.name} maxLength={40} placeholder="BANKNIFTY trades" onChange={(ev) => setF({ ...f, name: ev.target.value })} /></Field>
      <Field label="About" hint="clients see this"><input value={f.about} maxLength={120} onChange={(ev) => setF({ ...f, about: ev.target.value })} /></Field>
      <Field label="What it is for" hint={channel ? "can't be changed later" : "fixed after creation"}><select value={f.category} disabled={Boolean(channel)} onChange={(ev) => setF({ ...f, category: ev.target.value })}>{options.map((c) => <option key={c} value={c}>{CATEGORIES[c]}</option>)}</select></Field>
      <label className="tp-switch"><span>Clients can post here<small>Off: only you can post. Clients can still message you privately.</small></span><input type="checkbox" role="switch" checked={f.replies} onChange={(ev) => setF({ ...f, replies: ev.target.checked })} /></label>
    </Modal>
  );
}

function PickModal({ title, items, chosen, onSave, onClose, empty }) {
  const [ids, setIds] = useState(chosen);
  const [q, setQ] = useState("");
  const shown = items.filter((x) => x.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="tp-btn" onClick={onClose}>Back</button><button className="tp-btn primary" onClick={() => onSave(ids)}>Save ({ids.length})</button></>}>
      {items.length > 6 && <SearchBox value={q} onChange={setQ} placeholder="Search" />}
      {items.length === 0 && <p className="tp-note">{empty}</p>}
      <div className="tp-picks">{shown.map((x) => <label key={x.id} className="tp-pick"><input type="checkbox" checked={ids.includes(x.id)} onChange={() => setIds(ids.includes(x.id) ? ids.filter((i) => i !== x.id) : [...ids, x.id])} /><b>{x.name}</b><small>{x.sub}</small></label>)}</div>
    </Modal>
  );
}

const EDU_HINT = "Education posts can't use live or recent prices. SEBI requires price data to be at least 30 days old.";

function ApChannels({ view, tradeMap, initial }) {
  const { act, now, toast, backend } = useApp();
  const [archived, setArchived] = useState(false);
  const [sel, setSel] = useState(initial || null);
  const [modal, setModal] = useState(null);
  const list = view.channels.filter((c) => c.archived === archived);
  const ch = view.channels.find((c) => c.id === sel);
  const nameOf = (m) => view.clients.find((c) => c.id === m.from)?.name || "Client";
  const items = list.map((c) => {
    const own = view.messages.filter((m) => m.channelId === c.id);
    return { id: c.id, name: c.name, icon: c.category === "EDUCATION" ? "target" : "channels", sub: previewOf(own[own.length - 1]), unread: own.filter((m) => m.from !== view.ap.id && !m.read.includes(view.ap.id)).length };
  });
  const active = view.clients.filter((c) => c.status === "active");
  return (
    <>
      <ChatLayout items={items} selected={ch?.id} onSelect={setSel} empty={archived ? "No archived channels" : "No channels yet"}
        top={<div className="tp-chat-top"><Filters value={archived} onChange={(v) => { setArchived(v); setSel(null); }} options={[[false, "Channels"], [true, "Archived"]]} /><button className="tp-btn primary" onClick={() => setModal("new")} disabled={!isVerified(view.ap, now)}><Icon name="plus" /> New</button></div>}>
        {ch && (
          <Thread key={ch.id} title={ch.name} sub={`${plural(ch.memberIds.length, "client")}, ${CATEGORIES[ch.category].toLowerCase()}`} meId={view.ap.id} nameOf={nameOf} trades={tradeMap}
            messages={view.messages.filter((m) => m.channelId === ch.id)} older={backend && { channelId: ch.id }} onBack={() => setSel(null)} canAnnounce
            hint={ch.category === "EDUCATION" ? EDU_HINT : null}
            lock={ch.archived ? "This channel is archived." : can(view.ap, ch.category, now) ? null : "Complete your verification to post here."}
            readInfo={(m) => `Read by ${m.readCount ?? m.read.length} of ${ch.memberIds.length}`}
            onPin={(id) => act({ type: "message.pin", id })} send={(p) => act({ type: "message.send", channelId: ch.id, ...p })}
            headerActions={<>
              <button onClick={() => setModal("members")} aria-label="Members" title="Members"><Icon name="clients" /></button>
              <button onClick={() => setModal("edit")} aria-label="Edit channel" title="Edit channel"><Icon name="edit" /></button>
              <button onClick={async () => { if (await act({ type: "channel.archive", id: ch.id })) { toast(ch.archived ? "Channel restored" : "Channel archived"); setSel(null); } }} aria-label={ch.archived ? "Restore" : "Archive"} title={ch.archived ? "Restore" : "Archive"}><Icon name="archive" /></button>
            </>} />
        )}
      </ChatLayout>
      {(modal === "new" || (modal === "edit" && ch)) && <ChannelForm view={view} channel={modal === "edit" ? ch : null} onClose={() => setModal(null)} />}
      {modal === "members" && ch && <PickModal title={`Members of ${ch.name}`} chosen={ch.memberIds} empty="No connected clients yet. Share your invitation from your client list." onClose={() => setModal(null)}
        items={active.map((c) => ({ id: c.id, name: c.name, sub: `Joined ${fmtDay(c.joinedAt)}` }))} onSave={async (memberIds) => { if (await act({ type: "channel.members", id: ch.id, memberIds })) { toast("Members saved"); setModal(null); } }} />}
    </>
  );
}

function Inbox({ view, tradeMap, initial }) {
  const { act, now, backend } = useApp();
  const [f, setF] = useState("ALL");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(initial || null);
  const rows = view.clients.map((c) => {
    const own = view.messages.filter((m) => m.clientId === c.id);
    const convo = view.convos.find((x) => x.id === c.id) || {};
    return { c, own, convo, last: own[own.length - 1], unread: own.filter((m) => m.from === c.id && !m.read.includes(view.ap.id)).length, trade: own.some((m) => m.tradeId) };
  });
  const tests = { ALL: () => true, UNREAD: (r) => r.unread > 0, IMPORTANT: (r) => r.convo.important, TRADE: (r) => r.trade, RESOLVED: (r) => r.convo.resolved };
  const names = { ALL: "All", UNREAD: "Unread", IMPORTANT: "Important", TRADE: "Trade-related", RESOLVED: "Resolved" };
  const term = q.trim().toLowerCase();
  const shown = rows.filter((r) => tests[f](r) && (r.c.name.toLowerCase().includes(term) || (term && r.own.some((m) => (m.text || "").toLowerCase().includes(term))))).sort((a, b) => (b.last?.at || 0) - (a.last?.at || 0));
  const r = rows.find((x) => x.c.id === sel);
  const info = (m) => (m.read.length ? "Read" : m.delivered.length ? "Delivered" : "Sent");
  return (
    <ChatLayout selected={r?.c.id} onSelect={setSel} empty="No conversations here"
      items={shown.map((x) => ({ id: x.c.id, name: x.c.name, sub: previewOf(x.last), unread: x.unread, star: x.convo.important }))}
      top={<div className="tp-chat-top col"><SearchBox value={q} onChange={setQ} placeholder="Client or message" /><Filters value={f} onChange={setF} options={Object.keys(tests).map((k) => [k, names[k], k === "ALL" ? null : rows.filter(tests[k]).length])} /></div>}>
      {r && (
        <Thread key={r.c.id} title={r.c.name} sub={r.c.status === "active" ? `Last seen ${fmtWhen(r.c.lastSeen)}` : "No longer connected"} meId={view.ap.id} nameOf={() => r.c.name} trades={tradeMap} messages={r.own} older={backend && { clientId: r.c.id }} readInfo={info} onBack={() => setSel(null)}
          lock={r.c.status !== "active" ? "This client is no longer connected." : can(view.ap, "OPERATIONAL", now) ? null : "Complete your verification to message clients."}
          send={(p) => act({ type: "message.send", clientId: r.c.id, ...p, announcement: false })}
          headerActions={<>
            <button className={r.convo.important ? "on" : ""} aria-pressed={Boolean(r.convo.important)} onClick={() => act({ type: "convo.flag", clientId: r.c.id, flag: "important" })} aria-label="Important" title="Important"><Icon name="star" /></button>
            <button className={r.convo.resolved ? "on" : ""} aria-pressed={Boolean(r.convo.resolved)} onClick={() => act({ type: "convo.flag", clientId: r.c.id, flag: "resolved" })} aria-label="Resolved" title="Resolved"><Icon name="check" /></button>
          </>} />
      )}
    </ChatLayout>
  );
}

function MyClients({ view, go }) {
  const { act, toast, now, backend, parts } = useApp();
  const [q, setQ] = useState("");
  const [f, setF] = useState(() => (view.clients.some((c) => c.status === "pending") ? "pending" : "active"));
  const [edit, setEdit] = useState(null);
  const verified = isVerified(view.ap, now);
  const link = `${window.location.origin}/join/${view.ap.inviteCode}`;
  const copy = async (text) => { try { await copyText(text); toast("Copied"); } catch { toast("Could not copy. Select the text and copy it.", "error"); } };
  const of = (status) => view.clients.filter((c) => c.status === status);
  const shown = of(f).filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()));
  const channelsOf = (c) => view.channels.filter((ch) => !ch.archived && ch.memberIds.includes(c.id));
  const client = view.clients.find((c) => c.id === edit);
  return (
    <>
      <Card title="Invite clients">
        {verified ? <div className="tp-invite"><code>{view.ap.inviteCode}</code><button className="tp-btn" onClick={() => copy(view.ap.inviteCode)}><Icon name="copy" /> Copy code</button>{backend && <button className="tp-btn" onClick={() => copy(link)}><Icon name="copy" /> Copy link</button>}
          <ConfirmButton confirm="Old code will stop working" onConfirm={() => act({ type: "invite.new" })}><Icon name="reset" /> New code</ConfirmButton></div>
          : <p className="tp-note">You can invite clients after your verification is approved.</p>}
        {verified && parts.InviteByEmail && <parts.InviteByEmail channels={view.channels.filter((c) => !c.archived)} />}
      </Card>
      <div className="tp-bar"><Filters value={f} onChange={setF} options={[["active", "Connected", of("active").length], ...(backend ? [["pending", "Waiting for approval", of("pending").length]] : []), ["removed", "Removed", of("removed").length]]} /><SearchBox value={q} onChange={setQ} placeholder="Search clients" /></div>
      <Card>
        {shown.length === 0 ? <Empty icon="clients" title="No clients here">Share your invitation code to connect clients.</Empty> : (
          <ul className="tp-people">
            {shown.map((c) => (
              <li key={c.id}><Avatar text={c.name} round /><div className="tx"><b>{c.name}</b><small>{c.status === "pending" ? `${c.email}${c.emailVerified ? " (confirmed)" : " (not confirmed yet)"}, asked ${fmtWhen(c.joinedAt)}` : `Joined ${fmtDay(c.joinedAt)}, last seen ${fmtWhen(c.lastSeen)}`}</small><small>{channelsOf(c).map((x) => x.name).join(", ") || "No channels yet"}</small></div>
                {c.status === "active" && <><button className="tp-btn" onClick={() => setEdit(c.id)}>Channels</button><button className="tp-btn" onClick={() => go("inbox", { clientId: c.id })}>Message</button></>}
                {c.status === "pending" ? <button className="tp-btn primary" onClick={async () => { if (await act({ type: "client.approve", id: c.id })) toast(`${c.name} is connected. Give channel access next.`); }}>Approve</button> : <ConfirmButton className={c.status === "active" ? "danger" : ""} confirm="Tap again" onConfirm={() => act({ type: "client.status", id: c.id })}>{c.status === "active" ? "Remove" : "Restore"}</ConfirmButton>}</li>
            ))}
          </ul>
        )}
      </Card>
      {client && <PickModal title={`Channels for ${client.name}`} chosen={channelsOf(client).map((x) => x.id)} empty="Create a channel first." onClose={() => setEdit(null)}
        items={view.channels.filter((x) => !x.archived).map((x) => ({ id: x.id, name: x.name, sub: CATEGORIES[x.category] }))} onSave={async (channelIds) => { if (await act({ type: "client.channels", id: client.id, channelIds })) { toast("Access saved"); setEdit(null); } }} />}
    </>
  );
}

function Bars({ rows }) {
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return <ul className="tp-bars">{rows.map(([label, n, tone]) => <li key={label}><span>{label}</span><i><b className={tone} style={{ width: `${(n / max) * 100}%` }} /></i><strong>{n}</strong></li>)}</ul>;
}

function Analytics({ view }) {
  const { now } = useApp();
  const pub = view.trades.filter((t) => t.status !== "DRAFT");
  const done = pub.filter(isDone);
  const results = done.map((t) => perUnit(t)).filter((x) => x != null);
  const active = view.clients.filter((c) => c.status === "active");
  const week = now - 7 * DAY;
  const channelMsgs = view.messages.filter((m) => m.channelId && m.from === view.ap.id);
  const reach = channelMsgs.reduce((s, m) => s + (view.channels.find((c) => c.id === m.channelId)?.memberIds.length || 0), 0);
  const reads = channelMsgs.reduce((s, m) => s + (m.readCount ?? m.read.length), 0);
  return (
    <>
      <div className="tp-tiles">
        <Tile icon="publish" label="Published trades" value={pub.length} note={`${done.length} finished`} />
        <Tile icon="clients" label="Connected clients" value={active.length} note={`${active.filter((c) => c.lastSeen > week).length} seen in 7 days`} />
        <Tile icon="channels" label="Channels" value={view.channels.filter((c) => !c.archived).length} note={`${plural(channelMsgs.length, "post")} by you`} />
        <Tile icon="checks" label="Channel posts read" value={reach ? `${Math.min(100, Math.round((reads / reach) * 100))}%` : "—"} note={reach ? "Of all deliveries" : "No posts yet"} />
      </div>
      <div className="tp-cols even">
        <Card title="Trades by status"><Bars rows={Object.keys(STATUS).filter((k) => k !== "DRAFT").map((k) => [STATUS[k].label, pub.filter((t) => t.status === k).length, STATUS[k].cls])} /></Card>
        <Card title="Trades by segment"><Bars rows={Object.entries(SEGMENTS).map(([k, l]) => [l, pub.filter((t) => t.segment === k).length, "active"])} /></Card>
        <Card title="Finished trades"><Bars rows={[["Ended in profit", results.filter((x) => x > 0).length, "win"], ["Ended in loss", results.filter((x) => x < 0).length, "loss"], ["Ended at cost", results.filter((x) => x === 0).length, "muted"], ["No entry or no exit price", done.length - results.length, "muted"]]} />
          <p className="tp-note">Counted from {plural(done.length, "recorded trade")}. For your own review; performance claims to clients or in advertisements need compliance approval.</p></Card>
        <Card title="Private messages"><Bars rows={[["From clients", view.messages.filter((m) => m.clientId && m.from === m.clientId).length, "active"], ["Your replies", view.messages.filter((m) => m.clientId && m.from === view.ap.id).length, "win"], ["Not read yet", view.messages.filter((m) => m.clientId && m.from === m.clientId && !m.read.includes(view.ap.id)).length, "pending"]]} /></Card>
      </div>
    </>
  );
}

const CHECK_TEXT = { missing: ["muted", "Not sent"], review: ["pending", "In review"], approved: ["win", "Approved"], rejected: ["loss", "Rejected"], expired: ["loss", "Renew now"] };

function CheckForm({ step, onClose }) {
  const { act, toast, backend, isDemo } = useApp();
  const [value, setValue] = useState("");
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      if (await act({ type: "verify.submit", step, value, docName: file.name, ...(backend ? { file } : {}) })) { toast("Sent for review"); onClose(); }
    } catch { toast("The document was not uploaded. Try again.", "error"); }
    setBusy(false);
  };
  return (
    <Modal title={STEPS[step].label} onClose={onClose} footer={<><button className="tp-btn" onClick={onClose}>Back</button><button className="tp-btn primary" disabled={!value.trim() || !file || busy} onClick={submit}>{busy ? "Sending" : "Send for review"}</button></>}>
      {isDemo && <p className="tp-warn"><Icon name="alert" /> Demo: use made-up details. The file is not uploaded, only its name is kept.</p>}
      <Field label={STEPS[step].ask}><input value={value} autoComplete="off" onChange={(ev) => setValue(ev.target.value)} /></Field>
      <Field label="Document" hint="PDF, JPG or PNG"><input type="file" accept=".pdf,image/png,image/jpeg" onChange={(ev) => setFile(ev.target.files[0] || null)} /></Field>
      <p className="tp-note">Uploading is not approval. A reviewer checks it with the broker or exchange record first.</p>
    </Modal>
  );
}

function RegistrationForm({ ap, onClose }) {
  const { act, toast, brokers } = useApp();
  const [f, setF] = useState({ name: ap.name, broker: ap.broker, regNo: ap.regNo, kinds: ap.kinds, segments: ap.segments });
  const toggle = (k, id) => setF({ ...f, [k]: f[k].includes(id) ? f[k].filter((x) => x !== id) : [...f[k], id] });
  return (
    <Modal title="Registration details" onClose={onClose} footer={<><button className="tp-btn" onClick={onClose}>Back</button><button className="tp-btn primary" onClick={async () => { if (await act({ type: "verify.profile", ...f })) { toast("Details saved"); onClose(); } }}>Save</button></>}>
      <Field label="Name or business name"><input value={f.name} onChange={(ev) => setF({ ...f, name: ev.target.value })} /></Field>
      <Field label="Registered stockbroker">{brokers.length === 0 ? <input value={f.broker} placeholder="Name as on the exchange record" onChange={(ev) => setF({ ...f, broker: ev.target.value })} /> : <select value={f.broker} onChange={(ev) => setF({ ...f, broker: ev.target.value })}>{[...new Set(["", f.broker, ...brokers])].map((b) => <option key={b} value={b}>{b || "Choose a broker"}</option>)}</select>}</Field>
      <Field label="AP registration number"><input value={f.regNo} onChange={(ev) => setF({ ...f, regNo: ev.target.value })} /></Field>
      <div className="tp-field"><span>Registered as</span>{Object.entries(KINDS).map(([k, x]) => <label key={k} className="tp-pick"><input type="checkbox" checked={f.kinds.includes(k)} onChange={() => toggle("kinds", k)} /><b>{x.label}</b></label>)}</div>
      <div className="tp-field"><span>Segments</span>{Object.entries(SEGMENT_NAMES).map(([k, x]) => <label key={k} className="tp-pick"><input type="checkbox" checked={f.segments.includes(k)} onChange={() => toggle("segments", k)} /><b>{x}</b></label>)}</div>
      <p className="tp-note">Changed details go back for review.</p>
    </Modal>
  );
}

function Complaints({ items, onReply }) {
  const [text, setText] = useState({});
  const reply = async (id, resolve) => { if (await onReply(id, text[id] || "", resolve)) setText((x) => ({ ...x, [id]: "" })); };
  if (!items.length) return <Empty icon="flag" title="No complaints" />;
  return items.map((g) => (
    <div key={g.id} className="tp-complaint">
      <header><b>{g.subject}</b><Badge cls={g.status === "open" ? "pending" : "win"}>{g.status === "open" ? "Open" : "Resolved"}</Badge></header>
      {g.thread.map((x, i) => <p key={i}><small>{x.by}, {fmtWhen(x.at)}</small>{x.text}</p>)}
      {onReply && g.status === "open" && <div className="tp-replybox"><input value={text[g.id] || ""} placeholder="Write a reply" aria-label="Reply" onChange={(ev) => setText({ ...text, [g.id]: ev.target.value })} />
        <button className="tp-btn" onClick={() => reply(g.id, false)}>Reply</button><button className="tp-btn primary" onClick={() => reply(g.id, true)}>Reply and resolve</button></div>}
    </div>
  ));
}

function Compliance({ view, initialTab = "checks" }) {
  const { act, now, user } = useApp();
  const { ap } = view;
  const owner = user?.owner !== false;
  const [tab, setTab] = useState(initialTab);
  const [step, setStep] = useState(null);
  const [edit, setEdit] = useState(false);
  const steps = stepsFor(ap);
  const ok = steps.filter((s) => stepState(ap, s, now) === "approved").length;
  return (
    <>
      <div className="tp-bar"><Filters value={tab} onChange={setTab} options={[["checks", "Verification", `${ok}/${steps.length}`], ["rules", "What I can publish"], ["complaints", "Complaints", view.grievances.filter((g) => g.status === "open").length], ["log", "Activity log"]]} /></div>
      {tab === "checks" && (
        <div className="tp-cols">
          <Card title="Checks">
            <ul className="tp-checks">
              {steps.map((s) => {
                const st = stepState(ap, s, now);
                const c = ap.checks[s];
                return <li key={s}><div className="tx"><b>{STEPS[s].label}</b><small>{c ? `${c.value}, ${c.docName}` : "Not sent yet"}{st === "approved" && `, valid till ${fmtDay(c.validTill)} ${istDate(c.validTill).slice(0, 4)}`}</small>{c?.note && <small className={st === "rejected" ? "neg" : ""}>{c.note}</small>}</div>
                  <Badge cls={CHECK_TEXT[st][0]}>{CHECK_TEXT[st][1]}</Badge>{owner && ["missing", "rejected", "expired"].includes(st) && <button className="tp-btn" onClick={() => setStep(s)}><Icon name="upload" /> Send</button>}</li>;
              })}
            </ul>
          </Card>
          <Card title="Registration" action={owner && <button className="tp-btn quiet" onClick={() => setEdit(true)}><Icon name="edit" /> Edit</button>}>
            <dl className="tp-details"><div><dt>Name</dt><dd>{ap.name}</dd></div><div><dt>Broker</dt><dd>{ap.broker || "—"}</dd></div><div><dt>AP registration</dt><dd>{ap.regNo || "—"}</dd></div><div><dt>Registered as</dt><dd>{ap.kinds.map((k) => KINDS[k].label).join(", ")}</dd></div><div><dt>Segments</dt><dd>{ap.segments.map((k) => SEGMENT_NAMES[k]).join(", ") || "—"}</dd></div></dl>
          </Card>
        </div>
      )}
      {tab === "rules" && (
        <Card title="What I can publish">
          <ul className="tp-checks">{Object.entries(CATEGORIES).map(([k, label]) => { const yes = can(ap, k, now) && k !== "ADVICE"; const who = Object.values(KINDS).filter((x) => x.allows[k]).map((x) => x.label).join(", ");
            return <li key={k}><div className="tx"><b>{label}</b><small>{k === "ADVICE" ? "Not available in this version" : `For: ${who}`}</small></div><Badge cls={yes ? "win" : "muted"} icon={yes ? "check" : "lock"}>{yes ? "Allowed" : "Locked"}</Badge></li>; })}</ul>
          <p className="tp-note"><Icon name="alert" /> These are draft product rules. A securities lawyer and your broker must confirm them before launch.</p>
        </Card>
      )}
      {tab === "complaints" && <Card title="Client complaints"><Complaints items={view.grievances} onReply={(id, text, resolve) => act({ type: "grievance.reply", id, text, resolve })} /></Card>}
      {tab === "log" && <Card title="Activity log"><p className="tp-note">Entries can&apos;t be edited or deleted here.</p><ol className="tp-timeline">{view.audit.slice(0, 200).map((x) => <li key={x.id}><time>{fmtWhen(x.at)}</time><div><b>{x.text}</b><small>{x.by}</small></div></li>)}</ol></Card>}
      {step && <CheckForm step={step} onClose={() => setStep(null)} />}
      {edit && <RegistrationForm ap={ap} onClose={() => setEdit(false)} />}
    </>
  );
}

/** Where a notification or a link leads in the AP app. `n` has a page, a trade, a channel or a client. */
const AP_PAGES = { account: "settings", complaints: "compliance", messages: "inbox" };
const apRoute = (n, trades) => {
  if (n.page) return { page: AP_PAGES[n.page] || n.page, tab: n.page === "complaints" ? "complaints" : undefined };
  if (n.tradeId) return { page: trades.some((t) => t.id === n.tradeId && isDone(t)) ? "history" : "active", tradeId: n.tradeId };
  if (n.clientId) return { page: "inbox", clientId: n.clientId };
  if (n.channelId) return { page: "channels", channelId: n.channelId };
  if (n.type === "complaint") return { page: "compliance", tab: "complaints" };
  return { page: { verify: "compliance", client: "clients", platform: "alerts" }[n.type] || "home" };
};

function ApApp({ state, apId }) {
  const { now, start, parts, pages, user } = useApp();
  const view = useMemo(() => apView(state, apId), [state, apId]);
  const tradeMap = useMemo(() => new Map(view.trades.map((t) => [t.id, t])), [view.trades]);
  const [route, setRoute] = useState(() => apRoute(start || {}, view.trades));
  const go = useCallback((page, params = {}) => setRoute({ page, at: Date.now(), ...params }), []);
  useShowTrade(route);
  const [showLog, setShowLog] = useKept("ap:activity", true);
  const { ap } = view;
  if (!ap) return <Empty icon="lock" title="No AP account found" />;
  const live = view.trades.filter(isLiveTrade);
  const dmUnread = view.messages.filter((m) => m.clientId && m.from === m.clientId && !m.read.includes(ap.id)).length;
  const alerts = view.notices.filter((n) => !n.read).length;
  const channelUnread = view.messages.filter((m) => m.channelId && m.from !== ap.id && !m.read.includes(ap.id)).length;
  const waiting = view.clients.filter((c) => c.status === "pending").length;
  const complaints = view.grievances.filter((g) => g.status === "open").length;
  const verified = isVerified(ap, now);
  const nav = [
    { id: "home", label: "Overview", icon: "home", quick: true },
    ...(pages.SectorScope ? [{ id: "sectors", label: "Sector Scope & Stocks", icon: "sectors", site: true }] : []),
    ...(pages.Watchlist ? [{ id: "watchlist", label: "Watchlist", icon: "star", site: true }] : []),
    ...(pages.Journal ? [{ id: "journal", label: "Journal", icon: "journal", site: true }] : []),
    ...(pages.News ? [{ id: "news", label: "News", icon: "news", site: true }] : []),
    { id: "publish", label: "Publish Trade", short: "Publish", icon: "publish", quick: true },
    { id: "active", label: "Trades", icon: "active", count: live.length, soft: true, quick: true, tabs: [{ id: "active", label: "Active", count: live.length, soft: true }, { id: "history", label: "History" }, { id: "analytics", label: "Analytics" }] },
    { id: "inbox", label: "Clients", icon: "clients", count: dmUnread + channelUnread + waiting, quick: true, tabs: [{ id: "inbox", label: "Messages", count: dmUnread }, { id: "channels", label: "Channels", count: channelUnread }, { id: "clients", label: "Client List", count: waiting }] },
    { id: "market", label: "Market Watch", icon: "market" },
    { id: "settings", label: "Settings", icon: "settings", count: complaints, tabs: [{ id: "settings", label: "Workspace" }, { id: "compliance", label: "Compliance", count: complaints }] },
    { id: "alerts", label: "Notifications", bell: true },
  ];
  const names = (t) => t.channelIds.map((id) => view.channels.find((c) => c.id === id)?.name).filter(Boolean);
  const openNotice = (n) => { const to = apRoute(n, view.trades); go(to.page, to); };
  const page = nav.some((n) => holds(n, route.page)) ? route.page : "home";
  return (
    <Shell brand="Authorised Person" manualNote="Live prices are not connected. Record entry, targets and stop loss yourself in Trades." nav={nav} page={page} setPage={go} bell={alerts} now={now}
      footer={<div className="tp-me"><Avatar text={ap.name} round /><div><b>{ap.name}</b><small className={verified ? "pos" : "neg"}>{user?.owner === false ? user.name : verified ? "Verified" : "Not verified"}</small></div></div>}>
      {page === "home" && (
        <>
          {!verified && <div className="tp-callout"><Icon name="shield" /><div><b>Finish your verification</b><p>Channels, clients and trades open after a reviewer approves your documents.</p></div><button className="tp-btn primary" onClick={() => go("compliance")}>Continue</button></div>}
          <div className="tp-tiles">
            <Tile icon="active" label="Live trades" value={live.length} note={`${view.trades.filter((t) => t.status === "PUBLISHED").length} waiting for entry`} onClick={() => go("active")} />
            <Tile tone="green" icon="clients" label="Clients" value={view.clients.filter((c) => c.status === "active").length} note="Connected to you" onClick={() => go("clients")} />
            <Tile tone="amber" icon="inbox" label="Unread messages" value={dmUnread} note="From clients" onClick={() => go("inbox")} />
            <Tile tone="grey" icon="channels" label="Channels" value={view.channels.filter((c) => !c.archived).length} note="Private to your clients" onClick={() => go("channels")} />
          </div>
          <div className={showLog ? "tp-cols" : "tp-cols full"}>
            <TradeRows trades={live} onOpen={(t) => go("active", { tradeId: t?.id })} onShowLog={showLog ? null : () => setShowLog(true)} empty={<Empty icon="active" title="No live trades"><button className="tp-btn primary" onClick={() => go("publish")}>Publish a trade</button></Empty>} />
            {showLog && <LogCard title="Latest activity" onHide={() => setShowLog(false)} items={view.audit.slice(0, 6).map((x) => ({ key: x.id, at: x.at, symbol: stockIn(x.text, view.trades), title: headline(x.text) }))} />}
          </div>
        </>
      )}
      {page === "sectors" && <pages.SectorScope />}
      {page === "watchlist" && <pages.Watchlist />}
      {page === "journal" && <pages.Journal />}
      {page === "news" && <pages.News />}
      {page === "publish" && user?.mayPublish === false && <p className="tp-banner"><Icon name="lock" /> Only people the owner allows can publish trades. Ask {ap.name} to allow it under Settings, Team.</p>}
      {page === "publish" && user?.mayPublish !== false && <PublishTrade key={route.draftId || "new"} view={view} go={go} draft={view.trades.find((t) => t.id === route.draftId && t.status === "DRAFT")} />}
      {page === "active" && <ActiveTrades key={route.tab || "LIVE"} view={view} go={go} initialTab={route.tab} />}
      {page === "channels" && <ApChannels key={route.channelId || "all"} view={view} tradeMap={tradeMap} initial={route.channelId} />}
      {page === "inbox" && <Inbox key={route.clientId || "all"} view={view} tradeMap={tradeMap} initial={route.clientId} />}
      {page === "clients" && <MyClients view={view} go={go} />}
      {page === "history" && <TradeHistory trades={view.trades} channelNames={names} forAp />}
      {page === "market" && <MarketWatch />}
      {page === "alerts" && <Notifications notices={view.notices} trades={tradeMap} muted={ap.muted} onOpen={openNotice} muteOptions={[["reply", "Client messages"], ["channel", "Posts in channels"], ["client", "New clients"]]} />}
      {page === "analytics" && <Analytics view={view} />}
      {page === "compliance" && <Compliance key={route.tab || "checks"} view={view} initialTab={route.tab} />}
      {page === "settings" && <div className={parts.Team ? "tp-cols even" : "tp-cols full"}><div className="tp-stack"><Card title="Workspace"><dl className="tp-details"><div><dt>Name</dt><dd>{ap.name}</dd></div><div><dt>Broker</dt><dd>{ap.broker || "—"}</dd></div><div><dt>Invitation code</dt><dd>{verified ? ap.inviteCode : "After verification"}</dd></div><div><dt>Records</dt><dd>Messages, trades and activity are kept. They can&apos;t be deleted from the app.</dd></div></dl>
        <div className="tp-foot start"><button className="tp-btn" onClick={() => go("compliance")}>Registration details</button><button className="tp-btn" onClick={() => go("alerts")}>Notification settings</button></div></Card>
        {parts.Security && <parts.Security />}</div>
        {parts.Team && <div className="tp-stack"><parts.Team /><parts.Support /></div>}</div>}
    </Shell>
  );
}

/* ================= 8. CLIENT APP ================= */

function JoinScreen({ onJoined }) {
  const { act, isDemo, demoCode } = useApp();
  const [f, setF] = useState({ code: "", name: "", agreed: false });
  const [error, setError] = useState("");
  const join = async (ev) => {
    ev.preventDefault();
    const newId = uid("CL");
    const ok = await act({ type: "client.join", ...f, newId }, { onError: setError });
    if (ok) onJoined(newId);
  };
  return (
    <div className="tp-join">
      <form className="tp-card" onSubmit={join}>
        <div className="tp-brand"><span><Icon name="channels" /></span><div><b>Trade Pulsar</b><small>Client app</small></div></div>
        <h1>Connect to your Authorised Person</h1>
        <Field label="Invitation code" hint={isDemo ? `demo: ${demoCode}` : "from your AP"}><input value={f.code} autoCapitalize="characters" onChange={(ev) => setF({ ...f, code: ev.target.value })} /></Field>
        <Field label="Your name"><input value={f.name} autoComplete="name" onChange={(ev) => setF({ ...f, name: ev.target.value })} /></Field>
        <label className="tp-check"><input type="checkbox" checked={f.agreed} onChange={(ev) => setF({ ...f, agreed: ev.target.checked })} /><span>{RISK_NOTE} I have read and understood this.</span></label>
        {error && <p className="tp-errors" role="alert">{error}</p>}
        <button className="tp-btn primary wide" disabled={!f.code.trim() || !f.name.trim() || !f.agreed}>Connect</button>
      </form>
    </div>
  );
}

function ApDetails({ ap }) {
  return (
    <Card>
      <div className="tp-ap"><Avatar text={ap.name} round /><div><h2>{ap.name}</h2><Badge cls={ap.verified ? "win" : "loss"} icon={ap.verified ? "shield" : "alert"}>{ap.verified ? "Verified on Trade Pulsar" : "Verification not current"}</Badge></div></div>
      <dl className="tp-details"><div><dt>Registered as</dt><dd>{ap.kinds.map((k) => KINDS[k].label).join(", ")}</dd></div><div><dt>Broker</dt><dd>{ap.broker}</dd></div><div><dt>AP registration</dt><dd>{ap.regNo}</dd></div><div><dt>Segments</dt><dd>{ap.segments.map((k) => SEGMENT_NAMES[k]).join(", ")}</dd></div></dl>
      <p className="tp-note"><Icon name="shield" /> Never share your trading password or OTP with anyone, including your AP. Pay only into your broker&apos;s bank account.</p>
    </Card>
  );
}

function ClientChannels({ view, tradeMap, initial, onAsk }) {
  const { act, backend } = useApp();
  const [sel, setSel] = useState(initial || null);
  const ch = view.channels.find((c) => c.id === sel);
  return (
    <ChatLayout selected={ch?.id} onSelect={setSel} empty="No channels yet. Your AP gives you access." top={null}
      items={view.channels.map((c) => { const own = view.messages.filter((m) => m.channelId === c.id); return { id: c.id, name: c.name, icon: c.category === "EDUCATION" ? "target" : "channels", sub: previewOf(own[own.length - 1]), unread: own.filter((m) => m.from !== view.me.id && !m.read.length).length }; })}>
      {ch && <Thread key={ch.id} title={ch.name} sub={ch.about || CATEGORIES[ch.category]} meId={view.me.id} nameOf={(m) => (m.from === view.ap.id ? view.ap.name : "Member")} trades={tradeMap} messages={view.messages.filter((m) => m.channelId === ch.id)} older={backend && { channelId: ch.id }}
        onBack={() => setSel(null)} onAsk={onAsk} lock={ch.replies ? null : "Only your AP can post here. Use Personal Chat to ask a question."} send={(p) => act({ type: "message.send", channelId: ch.id, ...p })} />}
    </ChatLayout>
  );
}

function PersonalChat({ view, tradeMap, topic, onTopicClear }) {
  const { act, backend } = useApp();
  const ref = useRef(null);
  useFill(ref);
  return (
    <div ref={ref} className="tp-card tp-chat single open">
      <Thread title={view.ap.name} sub="Only you and your AP can see this chat" meId={view.me.id} nameOf={() => view.ap.name} trades={tradeMap} messages={view.messages.filter((m) => m.clientId === view.me.id)} older={backend && {}}
        readInfo={(m) => (m.read.length ? "Read" : m.delivered.length ? "Delivered" : "Sent")} topic={topic} onTopicClear={onTopicClear} onBack={() => {}}
        lock={view.me.status === "active" ? null : "Your access to this AP has ended."} send={(p) => act({ type: "message.send", ...p })} />
    </div>
  );
}

function ClientAccount({ view }) {
  const { act, toast, parts } = useApp();
  const [f, setF] = useState({ subject: "", text: "" });
  const raise = async () => { if (await act({ type: "grievance.raise", ...f })) { toast("Complaint sent"); setF({ subject: "", text: "" }); } };
  return (
    <div className="tp-cols even">
      <div className="tp-stack"><Card title="My account"><dl className="tp-details"><div><dt>Name</dt><dd>{view.me.name}</dd></div><div><dt>Connected since</dt><dd>{fmtDay(view.me.joinedAt)}</dd></div>{view.me.consents.map((c) => <div key={`${c.at}${c.text}`}><dt>Accepted {fmtWhen(c.at)}</dt><dd>{c.text}</dd></div>)}</dl></Card>
        {parts.Security && <parts.Security />}</div>
      <Card title="Raise a complaint">
        <Field label="Subject"><input value={f.subject} maxLength={80} onChange={(ev) => setF({ ...f, subject: ev.target.value })} /></Field>
        <Field label="What happened"><textarea rows={4} maxLength={1000} value={f.text} onChange={(ev) => setF({ ...f, text: ev.target.value })} /></Field>
        <button className="tp-btn primary" disabled={!f.subject.trim() || !f.text.trim()} onClick={raise}>Send complaint</button>
        <p className="tp-note">Your AP and the platform keep a record. You can also complain to the broker, or to SEBI on SCORES (scores.sebi.gov.in).</p>
        {view.grievances.length > 0 && <Complaints items={view.grievances} />}
      </Card>
    </div>
  );
}

/** The same as apRoute() for the client app */
const CLIENT_PAGES = { messages: "chat", complaints: "account", settings: "account" };
const clientRoute = (n, trades) => {
  if (n.page) return { page: CLIENT_PAGES[n.page] || n.page };
  if (n.tradeId) return { page: trades.some((t) => t.id === n.tradeId && isDone(t)) ? "history" : "trades", tradeId: n.tradeId };
  if (n.clientId) return { page: "chat" };
  if (n.channelId) return { page: "channels", channelId: n.channelId };
  return { page: { reply: "account", platform: "alerts" }[n.type] || "home" };
};

function ClientApp({ state, clientId }) {
  const { act, now, manual, start } = useApp();
  const view = useMemo(() => clientView(state, clientId), [state, clientId]);
  const tradeMap = useMemo(() => new Map((view?.trades || []).map((t) => [t.id, t])), [view]);
  const [route, setRoute] = useState(() => clientRoute(start || {}, view?.trades || []));
  const go = useCallback((page, params = {}) => setRoute({ page, at: Date.now(), ...params }), []);
  useShowTrade(route);
  const [showLog, setShowLog] = useKept("client:activity", true);
  const undelivered = (view?.messages || []).filter((m) => m.from !== clientId && !m.delivered.includes(clientId)).map((m) => m.id).join(",");
  useEffect(() => { if (undelivered) act({ type: "message.seen", field: "delivered", ids: undelivered.split(",") }, QUIET); }, [undelivered, act]);
  if (!view) return <Empty icon="lock" title="No client account found" />;
  const live = view.trades.filter(isLiveTrade);
  const unreadIn = (test) => view.messages.filter((m) => test(m) && m.from !== view.me.id && !m.read.includes(view.me.id)).length;
  const chUnread = unreadIn((m) => m.channelId);
  const dmUnread = unreadIn((m) => m.clientId);
  const alerts = view.notices.filter((n) => !n.read).length;
  const ask = (t) => go("chat", { aboutId: t.id });
  const nav = [
    { id: "home", label: "Dashboard", short: "Home", icon: "home", quick: true },
    { id: "trades", label: "Trades", icon: "active", count: live.length, soft: true, quick: true, tabs: [{ id: "trades", label: "Live", count: live.length, soft: true }, { id: "history", label: "History" }] },
    { id: "channels", label: "Chats", icon: "inbox", count: chUnread + dmUnread, quick: true, tabs: [{ id: "channels", label: "Channels", count: chUnread }, { id: "chat", label: "Personal Chat", count: dmUnread }] },
    { id: "market", label: "Market Watch", short: "Market", icon: "market", quick: true },
    { id: "account", label: "Account", icon: "settings", tabs: [{ id: "account", label: "My Account" }, { id: "ap", label: "My AP" }] },
    { id: "alerts", label: "Notifications", bell: true },
  ];
  const updates = view.trades.flatMap((t) => t.history.filter((h) => h.type !== "DRAFT").map((h, i) => ({ ...h, t, key: `${t.id}${i}` }))).sort((a, b) => b.at - a.at).slice(0, 6);
  const announcements = view.messages.filter((m) => m.kind === "announcement").slice(-3).reverse();
  const askButton = (t) => <button className="tp-btn" onClick={() => ask(t)}><Icon name="reply" /> Ask</button>;
  const page = nav.some((n) => holds(n, route.page)) ? route.page : "home";
  const done = view.trades.filter(isDone).sort((a, b) => b.closedAt - a.closedAt);
  return (
    <Shell brand="Client" manualNote="Live prices are not connected yet. Your AP records entry, targets and stop loss." nav={nav} page={page} setPage={go} bell={alerts} now={now} footer={<div className="tp-me"><Avatar text={view.me.name} round /><div><b>{view.me.name}</b><small>With {view.ap.name}</small></div></div>}>
      {view.me.status !== "active" && <p className="tp-banner"><Icon name="lock" /> Your access to {view.ap.name} has ended. You can still read your personal chat.</p>}
      {page === "home" && (
        <>
          <div className="tp-tiles">
            <Tile icon="active" label="Live trades" value={live.length} note={`${live.filter((t) => t.status === "PUBLISHED").length} waiting for entry`} onClick={() => go("trades")} />
            <Tile tone="amber" icon="inbox" label="Unread" value={chUnread + dmUnread} note={`${dmUnread} in personal chat`} onClick={() => go(dmUnread ? "chat" : "channels")} />
            {!manual && ["NIFTY", "SENSEX"].filter((s) => BY_SYMBOL[s]).map((s) => <IndexTile key={s} u={BY_SYMBOL[s]} onClick={() => go("market")} />)}
          </div>
          {announcements.length > 0 && <Card title="Announcements"><ul className="tp-list">{announcements.map((m) => <li key={m.id}><button onClick={() => go("channels", { channelId: m.channelId })}><span className="ic"><Icon name="megaphone" /></span><span className="tx"><b>{previewOf(m)}</b><small>{fmtWhen(m.at)}</small></span></button></li>)}</ul></Card>}
          <div className={showLog || done.length > 0 ? "tp-cols" : "tp-cols full"}>
            <TradeRows trades={live} onOpen={(t) => go("trades", { tradeId: t?.id })} onShowLog={showLog ? null : () => setShowLog(true)} empty={<Empty icon="active" title="No live trades right now">You will get a notification when your AP publishes one.</Empty>} />
            <div className="tp-stack">
              {showLog && <LogCard title="Latest updates" onHide={() => setShowLog(false)} items={updates.map((x) => ({ key: x.key, at: x.at, symbol: x.t.symbol, title: contractLabel(x.t), text: headline(x.text) }))} />}
              {done.length > 0 && <Card title="Recently finished"><ul className="tp-people">{done.slice(0, 3).map((t) => <li key={t.id}><StockLogo symbol={t.symbol} /><div className="tx"><b>{contractLabel(t)}</b><small>{fmtWhen(t.closedAt)}</small></div><StatusBadge t={t} /></li>)}</ul></Card>}
            </div>
          </div>
        </>
      )}
      {page === "trades" && (live.length === 0 ? <Card><Empty icon="active" title="No live trades right now" /></Card> : <div className="tp-grid">{live.map((t) => <TradeCard key={t.id} t={t}>{askButton(t)}</TradeCard>)}</div>)}
      {(page === "trades" || page === "history") && <p className="tp-note">{RISK_NOTE}</p>}
      {page === "channels" && <ClientChannels key={route.channelId || "all"} view={view} tradeMap={tradeMap} initial={route.channelId} onAsk={view.me.status === "active" ? ask : null} />}
      {page === "chat" && <PersonalChat view={view} tradeMap={tradeMap} topic={tradeMap.get(route.aboutId)} onTopicClear={() => go("chat")} />}
      {page === "ap" && <ApDetails ap={view.ap} />}
      {page === "market" && <MarketWatch />}
      {page === "history" && <TradeHistory trades={view.trades} />}
      {page === "alerts" && <Notifications notices={view.notices} trades={tradeMap} muted={view.me.muted} muteOptions={[["channel", "Channel messages"], ["reply", "Personal replies"]]}
        onOpen={(n) => { const to = clientRoute(n, view.trades); go(to.page, to); }} />}
      {page === "account" && <ClientAccount view={view} />}
    </Shell>
  );
}

function IndexTile({ u, onClick }) {
  const m = useContext(MarketContext);
  const x = m.quotes[spotKey(u)];
  const ch = x ? ((x.ltp - x.prevClose) / x.prevClose) * 100 : 0;
  return <Tile tone={!m.live ? "grey" : ch >= 0 ? "green" : "red"} icon={ch >= 0 ? "up" : "down"} label={u.name} value={x ? num(x.ltp) : "—"} note={!x ? "Price not available" : m.live ? `${ch >= 0 ? "+" : "−"}${Math.abs(ch).toFixed(2)}% today` : `Not live, ${fmtSeconds(x.at)}`} onClick={onClick} />;
}

/* ================= 9. COMPLIANCE REVIEWER ================= */

const MODES = [["disabled", "Off"], ["pilot", "Pilot"], ["live", "Live"]];

function ReviewApp({ state }) {
  const { act, now, backend, toast, onSignOut } = useApp();
  const openDoc = async (c) => {
    const tab = window.open("", "_blank");
    try { const url = await backend.openDocument(c.id); if (tab) tab.location = url; } catch { tab?.close(); toast("The document could not be opened. Try again.", "error"); }
  };
  const [notes, setNotes] = useState({});
  const waiting = (ap) => stepsFor(ap).filter((s) => stepState(ap, s, now) === "review");
  return (
    <div className="tp-main solo">
      <header className="tp-head"><h1>Verification review</h1>{onSignOut && <button className="tp-btn" onClick={onSignOut}>Sign out</button>}</header>
      <p className="tp-note">Check each item with the broker, exchange or SEBI record before approving. Approval lasts {REVERIFY_DAYS} days, then the AP must renew.</p>
      {state.aps.length === 0 && <Card><Empty icon="shield" title="No applications yet" /></Card>}
      {state.aps.map((ap) => (
        <Card key={ap.id} title={ap.name} action={<Badge cls={isVerified(ap, now) ? "win" : "pending"}>{isVerified(ap, now) ? "Verified" : `${waiting(ap).length} to review`}</Badge>}>
          <p className="tp-note">{ap.broker || "No broker"}, {ap.regNo || "no registration number"}, {ap.kinds.map((k) => KINDS[k].label).join(", ")}</p>
          {backend && ap.status === "active" && <div className="tp-field"><span>Trade publishing<small>Pilot trades are marked as tests. Live needs the broker&apos;s approval or an RA registration.</small></span>
            <Segmented label="Trade publishing" value={ap.mode} options={MODES} onChange={(mode) => act({ type: "tenant.mode", apId: ap.id, mode })} /></div>}
          <ul className="tp-checks">
            {stepsFor(ap).map((s) => {
              const st = stepState(ap, s, now);
              const c = ap.checks[s];
              const id = `${ap.id}:${s}`;
              const decide = async (approve) => { if (await act({ type: "verify.decide", apId: ap.id, step: s, approve, note: notes[id] || "" })) setNotes((x) => ({ ...x, [id]: "" })); };
              return (
                <li key={s}><div className="tx"><b>{STEPS[s].label}</b><small>{c ? <>{c.value}, {backend ? <button className="tp-link" onClick={() => openDoc(c)}>{c.docName}</button> : c.docName}</> : "Nothing sent"}</small></div>
                  <Badge cls={CHECK_TEXT[st][0]}>{CHECK_TEXT[st][1]}</Badge>
                  {st === "review" && <div className="tp-replybox"><input value={notes[id] || ""} placeholder="Note (needed to reject)" aria-label={`Note for ${STEPS[s].label}`} onChange={(ev) => setNotes({ ...notes, [id]: ev.target.value })} /><button className="tp-btn primary" onClick={() => decide(true)}>Approve</button><button className="tp-btn danger" onClick={() => decide(false)}>Reject</button></div>}</li>
              );
            })}
          </ul>
        </Card>
      ))}
    </div>
  );
}

/* ================= 10. ROOT ================= */

/** Demo records, built through the same rules as real ones */
function seedState(feed) {
  const now = marketNow();
  const open = istMidnight(now) + MARKET.open * MIN;
  const at = (f) => open + f * Math.max(now - open, MIN); // 0 = 09:15, 1 = now
  const check = (value, status = "approved") => ({ status, value, docName: "sample.pdf", at: now - 30 * DAY, validTill: status === "approved" ? now + 335 * DAY : 0 });
  const allChecks = Object.fromEntries(stepsFor({ kinds: ["AP"] }).map((k) => [k, check(k === "PAN" ? "••••••000X" : "SAMPLE")]));
  const segments = Object.keys(SEGMENT_NAMES);
  let s = {
    ...EMPTY_STATE,
    aps: [
      { id: "ap-1", name: "Demo AP", broker: "Demo Broker A", regNo: "DEMO-AP-0001", kinds: ["AP"], segments, checks: allChecks, inviteCode: "TP-DEMO-0001", muted: [] },
      { id: "ap-2", name: "Demo AP Two", broker: "Demo Broker B", regNo: "DEMO-AP-0002", kinds: ["AP"], segments: ["NSE_EQ"], checks: { IDENTITY: check("SAMPLE"), PAN: check("••••••111X", "review"), BROKER: check("SAMPLE", "review") }, inviteCode: "TP-DEMO-0002", muted: [] },
    ],
    clients: ["Demo client 1", "Demo client 2", "Demo client 3"].map((name, i) => ({ id: `demo-${i + 1}`, apId: "ap-1", name, status: "active", joinedAt: now - (20 - i) * DAY, lastSeen: at(0.2 * i), muted: [], consents: [{ text: RISK_NOTE, at: now - (20 - i) * DAY }] })),
  };
  const ap = { role: "ap", id: "ap-1" };
  const go = (actor, a, f) => { s = run(s, actor, a, at(f)); };
  const all = ["demo-1", "demo-2", "demo-3"];
  const channel = (name, about, category, memberIds, replies = false) => {
    go(ap, { type: "channel.save", name, about, category, replies }, 0);
    const { id } = s.channels[s.channels.length - 1];
    go(ap, { type: "channel.members", id, memberIds }, 0);
    return id;
  };
  const index = channel("Index options", "NIFTY, BANKNIFTY and SENSEX trades", "BROKER", all);
  go(ap, { type: "channel.default", id: index, on: true }, 0);
  const stocks = channel("Stocks and stock F&O", "Equity and stock F&O trades", "BROKER", ["demo-1", "demo-2"]);
  const notes = channel("Market notes", "News and levels to watch", "MARKET", all);
  channel("Learning", "Questions about how the market works", "EDUCATION", all, true);
  go(ap, { type: "message.send", channelId: notes, text: "Results season starts this week. Expect wider price moves around announcements.", announcement: true }, 0.03);
  const sys = { role: "system", id: "system" };
  const trade = (symbol, segment, side, shift, pct, channelId, rationale, f, extra = {}) => {
    const u = BY_SYMBOL[symbol];
    const spot = feed.quote(spotKey(u)).ltp;
    const c = { symbol, segment, exchange: segment === "EQ" ? "NSE" : u.fno, expiry: segment === "EQ" ? null : getExpiries(u, segment)[0], strike: segment === "OPT" ? atmStrike(u, spot, null) : null, optionType: segment === "OPT" ? extra.optionType || "CE" : null };
    const d = side === "BUY" ? 1 : -1;
    const entry = tickUp(feed.quote(keyOf(c)).ltp * (1 + shift));
    const lv = (n) => tickUp(entry * (1 + (d * pct * n) / 100));
    go(ap, { type: extra.draft ? "trade.save" : "trade.publish", agreed: true, trade: { ...c, side, holding: extra.holding || "Intraday", lots: extra.lots || 1, entry, sl: lv(-1), targets: [lv(1), lv(2), lv(3)], rationale, category: "BROKER", channelIds: [channelId] } }, f);
    return s.trades[0].id;
  };
  const event = (id, name, f, price) => go(sys, { type: "trade.auto", id, event: name, price }, f);
  const t1 = trade("BANKNIFTY", "OPT", "BUY", 0, 20, index, "Opening range breakdown with put buying", 0.05, { optionType: "PE" });
  event(t1, "ENTRY", 0.07); event(t1, "TARGET", 0.15); event(t1, "TARGET", 0.22); event(t1, "TARGET", 0.3);
  const t2 = trade("SBIN", "FUT", "BUY", 0.012, 1, stocks, "Breakout above the first hour high", 0.12);
  event(t2, "ENTRY", 0.14); event(t2, "SL", 0.28);
  const t3 = trade("RELIANCE", "EQ", "BUY", -0.012, 1, stocks, "Holding above the previous day high with volume", 0.35, { holding: "Positional", lots: 100 });
  event(t3, "ENTRY", 0.37); event(t3, "TARGET", 0.55);
  const t4 = trade("NIFTY", "OPT", "BUY", -0.03, 20, index, "Support held twice, buying in calls", 0.6);
  event(t4, "ENTRY", 0.62);
  trade("HDFCBANK", "FUT", "SELL", 0.006, 1, stocks, "Selling seen near resistance", 0.8);
  trade("SENSEX", "OPT", "BUY", 0, 20, index, "Watching for a move above the day high", 0.9, { draft: true });
  go({ role: "client", id: "demo-2" }, { type: "message.send", text: "Booked my BANKNIFTY put at Target 2. Thank you." }, 0.24);
  go(ap, { type: "message.send", clientId: "demo-2", text: "Good. Wait for the next entry, no hurry." }, 0.26);
  go({ role: "client", id: "demo-1" }, { type: "message.send", text: "Is this still valid to enter?", tradeId: t4 }, 0.95);
  s.notices = s.notices.map((n) => ({ ...n, read: n.at < at(0.9) }));
  const latest = at(0.9);
  s.messages = s.messages.map((m) => (m.at < latest ? { ...m, delivered: m.channelId ? all.filter((id) => s.channels.find((c) => c.id === m.channelId).memberIds.includes(id)) : [m.clientId], read: m.channelId ? ["demo-2"] : ["ap-1", "demo-2"] } : m));
  return s;
}

const STORE_KEY = "tradepulsar:v8:demo";
/** Same-day demo data comes back after a refresh. A new day starts with fresh trades, because yesterday's have ended. */
const loadDemo = () => {
  try {
    const d = JSON.parse(localStorage.getItem(STORE_KEY));
    if (!Object.keys(EMPTY_STATE).every((k) => Array.isArray(d?.state?.[k])) || istDate(d.savedAt) !== istDate(Date.now())) return null;
    startDemoClock(d.market);
    return d;
  } catch { return null; }
};
const saveDemo = (state, spots) => {
  try { localStorage.setItem(STORE_KEY, JSON.stringify({ savedAt: Date.now(), market: marketNow(), state, spots })); return true; } catch { return false; }
};

/** Moves demo trades from price ticks and time. In production the server does this, so every client sees the same result. */
function useDemoEngine(enabled, state, market, minute, system) {
  const last = useRef({});
  useEffect(() => {
    if (!enabled) return;
    const now = marketNow();
    const canMove = market.live && marketPhase(now) === "open";
    state.trades.filter(isLiveTrade).forEach((t) => {
      const ltp = market.quotes[keyOf(t)]?.ltp;
      if (now >= signalDeadline(t)) {
        if (t.status === "PUBLISHED" || ltp > 0) system({ type: "trade.auto", id: t.id, event: "END", price: ltp });
        return;
      }
      if (!canMove || !(ltp > 0)) return;
      const d = dirOf(t);
      const prev = last.current[t.id];
      last.current[t.id] = ltp;
      if (t.status === "PUBLISHED") {
        const crossed = prev && (prev - t.entry) * (ltp - t.entry) <= 0;
        if (crossed || Math.abs(ltp - t.entry) / t.entry < 0.0008) system({ type: "trade.auto", id: t.id, event: "ENTRY" });
      } else if ((ltp - t.sl) * d <= 0) system({ type: "trade.auto", id: t.id, event: "SL" });
      else if ((ltp - t.targets[t.hits]) * d >= 0) system({ type: "trade.auto", id: t.id, event: "TARGET" });
    });
  }, [enabled, market, minute]); // eslint-disable-line react-hooks/exhaustive-deps
}

// A new price arrives every second or so. Only what shows a price is drawn again, not the whole app.
const ApScreens = React.memo(ApApp);
const ClientScreens = React.memo(ClientApp);

function Desk({ app, state, user, act, system, feed, isDemo, backend, brokers, demo, start, parts, pages, onSignOut }) {
  const now = useMinute();
  const [watched, watch] = useState(null);
  const [toasts, setToasts] = useState([]);
  const toast = useCallback((text, type = "success") => {
    const id = uid("T");
    setToasts((t) => [...t.slice(-2), { id, text, type }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3600);
  }, []);

  const actor = useMemo(() => ({ role: app === "review" ? "reviewer" : app, id: user?.id }), [app, user?.id]);
  const running = useRef(new Set());
  const doAct = useCallback(async (action, { onError, onResult } = {}) => {
    const same = JSON.stringify(action);
    if (running.current.has(same)) return false; // a double tap must not do the same thing twice
    running.current.add(same);
    try { const result = await act(actor, action); onResult?.(result); return true; }
    catch (e) {
      const text = e instanceof RuleError || e?.userMessage ? e.userMessage || e.message : "This could not be saved. Check your connection and try again.";
      if (onError) onError(text); else toast(text, "error");
      return false;
    } finally { running.current.delete(same); }
  }, [act, actor, toast]);

  const keys = useMemo(() => {
    const live = state.trades.filter(isLiveTrade).map(keyOf);
    return [...new Set([...UNDERLYINGS.filter((u) => u.fno).map(spotKey), ...live, ...(watched ? [watched] : [])])];
  }, [state.trades, watched]);
  const market = useMarketData(feed, keys);
  useDemoEngine(isDemo, state, market, now, system);

  // new notifications for the person using the app
  const seen = useRef(null);
  useEffect(() => {
    const own = state.notices.filter((n) => n.to === user?.id);
    if (seen.current?.user === user?.id) own.filter((n) => !n.read && !seen.current.ids.has(n.id)).slice(0, 2).forEach((n) => toast(n.text.length > 140 ? `${n.text.slice(0, 137).trimEnd()}...` : n.text, "info"));
    seen.current = { user: user?.id, ids: new Set(own.map((n) => n.id)) };
  }, [state.notices, user?.id, toast]);

  const context = useMemo(() => ({ act: doAct, toast, now, watch, isDemo, manual: !feed, backend, user, brokers, start, parts, pages, onSignOut, demoCode: state.aps[0]?.inviteCode }), [doAct, toast, now, isDemo, feed, backend, user, brokers, start, parts, pages, onSignOut, state.aps]);
  return (
    <AppContext.Provider value={context}>
      <MarketContext.Provider value={market}>
        {demo}
        {app === "ap" && <ApScreens key={user.id} state={state} apId={user.id} />}
        {app === "client" && (user?.id ? <ClientScreens key={user.id} state={state} clientId={user.id} /> : <JoinScreen onJoined={user?.onJoined} />)}
        {app === "review" && <ReviewApp state={state} />}
        <div className="tp-toasts" aria-live="polite">{toasts.map((t) => <div key={t.id} className={t.type}><Icon name={t.type === "error" ? "alert" : t.type === "info" ? "bell" : "check"} />{t.text}</div>)}</div>
      </MarketContext.Provider>
    </AppContext.Provider>
  );
}

const DEMO_BROKERS = ["Demo Broker A", "Demo Broker B"];
const NO_PARTS = {};

function DemoRoot({ pages, onReset, onSignOut }) {
  const [boot] = useState(loadDemo);
  const [feed] = useState(() => createDemoFeed(boot?.spots));
  const [state, setState] = useState(() => boot?.state || seedState(feed));
  const [app, setApp] = useState("ap");
  const [clientId, setClientId] = useState("demo-1");
  const ref = useRef(state);
  const apply = useCallback((actor, action) => { ref.current = run(ref.current, actor, action); setState(ref.current); }, []);
  const act = useCallback(async (actor, action) => apply(actor, action), [apply]);
  const system = useCallback((action) => { try { apply({ role: "system", id: "system" }, action); } catch { /* the trade changed first */ } }, [apply]);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const save = () => setFull(!saveDemo(ref.current, feed.spots));
    save();
    const id = setInterval(save, 5000); // keeps prices close to where they were after a refresh
    return () => clearInterval(id);
  }, [state, feed]);

  const user = useMemo(() => (app === "ap" ? { id: "ap-1" } : app === "client" ? { id: clientId, onJoined: setClientId } : { id: "reviewer-1" }), [app, clientId]);
  const bar = (
    <div className="tp-demo">
      <b>Demo data, not real prices</b>
      <Segmented label="App" value={app} options={[["ap", <>AP<span className="opt"> app</span></>], ["client", <>Client<span className="opt"> app</span></>], ["review", "Reviewer"]]} onChange={setApp} />
      {app === "client" && <select value={clientId || ""} aria-label="Demo client" onChange={(ev) => setClientId(ev.target.value || null)}>{state.clients.map((c) => <option key={c.id} value={c.id}>{c.name.replace("Demo client", "Client")}</option>)}<option value="">New client</option></select>}
      <span className="room" />
      {full && <em>Changes can&apos;t be saved here and will be lost on refresh</em>}
      <button className="drop" onClick={() => feed.drop()} title="Test price loss"><Icon name="wifiOff" /><span className="opt">Test price loss</span></button>
      <ConfirmButton confirm="Tap again to clear" onConfirm={onReset} title="Reset"><Icon name="reset" /><span className="opt">Reset</span></ConfirmButton>
    </div>
  );
  return <Desk app={app} state={state} user={user} act={act} system={system} feed={feed} isDemo brokers={DEMO_BROKERS} parts={NO_PARTS} pages={pages} demo={bar} onSignOut={onSignOut} />;
}

const noop = () => {};
function LiveRoot({ app, user, backend, feed, brokers, start, parts, pages, onSignOut }) {
  const [state, setState] = useState(null);
  const [failed, setFailed] = useState(null); // { denied?: text }
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let stopped = false;
    // The backend delivers answers in order, so anything received before load() finishes is already part of it.
    let loaded = false;
    const off = backend.subscribe((patch) => {
      if (patch.denied) { setFailed(patch); return; } // access ended while the app was open: stop showing the records
      if (patch.market) configureMarket(patch.market);
      if (loaded) { setFailed(null); setState((s) => mergePatch(s, patch)); }
    });
    backend.load().then((data) => {
      if (stopped) return;
      loaded = true;
      if (data.market) configureMarket(data.market);
      setState({ ...EMPTY_STATE, ...data });
    }).catch((e) => !stopped && setFailed({ denied: e?.status === 403 ? e.message : null }));
    return () => { stopped = true; off?.(); };
  }, [backend, attempt]);
  const act = useCallback(async (actor, action) => { const patch = await backend.send(action); setState((s) => mergePatch(s, patch)); return patch; }, [backend]);
  if (failed) {
    return (
      <div className="tp-center"><Empty icon={failed.denied ? "lock" : "wifiOff"} title={failed.denied ? "Your access is not active" : "Could not load your account"}>{failed.denied || "Check your connection."}
        <span className="tp-foot"><button className="tp-btn primary" onClick={() => { setFailed(null); setState(null); setAttempt((n) => n + 1); }}>Try again</button>{onSignOut && <button className="tp-btn" onClick={onSignOut}>Sign out</button>}</span></Empty></div>
    );
  }
  if (!state) return <Empty icon="clock" title="Loading" />;
  return <Desk app={app} state={state} user={user} act={act} system={noop} feed={feed} isDemo={false} backend={backend} brokers={brokers} start={start} parts={parts} pages={pages} onSignOut={onSignOut} />;
}

/** Only the demo runs a made-up market day. Set before the first render reads the clock. */
const useSimulatedClock = (on) => useState(() => { MARKET.simulate = on; });

const NO_BROKERS = [];

/** See the top of the file for props. Without a backend this is always the marked demo. */
export default function TradePulsar({ app = "ap", user = null, backend = null, feed = null, brokers = NO_BROKERS, start = null, parts = NO_PARTS, pages = NO_PARTS, onSignOut = null } = {}) {
  const [round, setRound] = useState(0);
  useSimulatedClock(!backend);
  const reset = () => {
    try { localStorage.removeItem(STORE_KEY); } catch { /* storage blocked */ }
    demoClock = null;
    setRound((n) => n + 1);
  };
  return (
    <div className="tp-root">
      <style>{CSS}</style>
      {backend ? <Safe key={`${app}:${user?.id}`}><LiveRoot app={app} user={user} backend={backend} feed={feed} brokers={brokers} start={start} parts={parts} pages={pages} onSignOut={onSignOut} /></Safe> : <Safe key={round} onRetry={reset}><DemoRoot pages={pages} onReset={reset} onSignOut={onSignOut} /></Safe>}
    </div>
  );
}

/* ================= 11. STYLES ================= */

// The rules for plain elements (buttons, fields, ...) stop at a page of the website: that one brings its own.
const OWN = ":where(:not(.tp-site *))";
const CSS = `
.tp-root{--ink:#0E1726;--ink-2:#3A4658;--ink-3:#616D80;--line:#E3E8EF;--line-2:#EEF1F6;--paper:#F4F6F9;
  --blue:#0A6CF5;--blue-ink:#0754C4;--blue-wash:#EAF2FF;--blue-100:#D6E6FF;--green:#0B8A5F;--green-wash:#E6F6EF;--red:#D93A40;--red-wash:#FDECEC;--amber:#A86503;--amber-wash:#FFF4DE;
  font-family:var(--font-dm-sans,Manrope),system-ui,-apple-system,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums;font-size:14px;line-height:1.45;color:var(--ink);background:var(--paper);min-height:100vh;-webkit-font-smoothing:antialiased}
.tp-root *${OWN}{box-sizing:border-box} .tp-root button${OWN}{font:inherit;color:inherit;cursor:pointer} .tp-root button${OWN}:disabled{opacity:.45;cursor:not-allowed}
.tp-root svg${OWN}{flex-shrink:0} .tp-root :where(h1,h2,h3,p,dl,dd,ul,ol)${OWN}{margin:0;padding:0;list-style:none} .tp-root :where(small)${OWN}{font-size:12px;color:var(--ink-3);font-weight:600}
.tp-root ${OWN}:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
/* text fields show the focus with their own border, so there is never a second line around them */
.tp-root :where(input:not([type=checkbox]):not([type=file]),select,textarea)${OWN}:focus-visible{outline:none}
.tp-root .pos${OWN}{color:var(--green)} .tp-root .neg${OWN}{color:var(--red)} .tp-root .off${OWN}{color:#8A95A6}
.tp-root :where(input:not([type=checkbox]):not([type=file]),select,textarea)${OWN}{width:100%;height:44px;padding:0 12px;border:1px solid var(--line);border-radius:12px;background:#F8FAFC;font:inherit;font-weight:600;color:var(--ink);outline:none}
.tp-root :where(textarea)${OWN}{height:auto;padding:10px 12px;resize:vertical} .tp-root :where(input,textarea)${OWN}::placeholder{color:#7F8A9B;font-weight:500}
.tp-root :where(input:not([type=checkbox]),select,textarea)${OWN}:focus{border-color:var(--blue);background:#fff;box-shadow:0 0 0 3px var(--blue-wash)}
.tp-root input${OWN}:disabled,.tp-root select${OWN}:disabled{opacity:.6}
.tp-root input[type=number]${OWN}{-moz-appearance:textfield} .tp-root input${OWN}::-webkit-inner-spin-button,.tp-root input${OWN}::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
.tp-root input[type=checkbox]${OWN}{width:18px;height:18px;margin:0;accent-color:var(--blue);flex-shrink:0}

/* demo bar */
.tp-demo{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:8px 20px;background:#101B33;color:#fff;font-size:12.5px;font-weight:700}
.tp-demo .room{flex:1} .tp-demo em{color:#FFC46B;font-style:normal} .tp-demo svg{font-size:14px} .tp-demo>button{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 10px;border:1px solid rgba(255,255,255,.25);border-radius:8px;background:none}
.tp-root .tp-demo .tp-btn{min-height:30px;padding:0 10px;color:#fff;background:none;border-color:rgba(255,255,255,.25);font-size:12.5px} 
.tp-demo .tp-seg{background:rgba(255,255,255,.12);padding:3px} .tp-demo .tp-seg button{height:26px;padding:0 10px;color:#C9D4E8} .tp-demo .tp-seg button.on{color:var(--ink)}
.tp-root .tp-demo select{width:auto;height:32px;font-size:12.5px}

/* frame */
.tp-shell{display:grid;grid-template-columns:232px minmax(0,1fr);align-items:start}
.tp-side-nav{position:sticky;top:0;max-height:100vh;min-height:100vh;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;display:flex;flex-direction:column;gap:2px;padding:18px 12px;background:#fff;border-right:1px solid var(--line);z-index:40}
.tp-side-nav>button,.tp-bottom-nav button{display:flex;align-items:center;gap:11px;min-height:40px;padding:0 12px;border:0;border-radius:11px;background:none;font-weight:700;color:var(--ink-2);text-align:left}
.tp-side-nav>button svg{font-size:18px;color:var(--ink-3)} .tp-side-nav>button span{flex:1} .tp-side-nav>button:hover{background:var(--paper)}
.tp-side-nav>button.on{background:var(--ink);color:#fff} .tp-side-nav>button.on svg{color:#fff}
.tp-side-nav i,.tp-bottom-nav i,.tp-bell i,.tp-tabs i{min-width:19px;height:19px;padding:0 5px;border-radius:99px;display:grid;place-items:center;background:var(--red);color:#fff;font-style:normal;font-size:11px;font-weight:800}
.tp-root .tp-side-nav i.soft,.tp-root .tp-bottom-nav i.soft,.tp-root .tp-tabs i.soft{background:#E1E7F0;color:var(--ink-2)}
.tp-brand{display:flex;align-items:center;gap:11px;padding:0 6px 16px} .tp-brand>span{width:40px;height:40px;border-radius:12px;display:grid;place-items:center;font-size:20px;color:#fff;background:linear-gradient(140deg,#3B8CFF,var(--blue) 55%,#0549B3)}
.tp-brand b{display:block;font-size:16px;font-weight:800;letter-spacing:-.02em}
.tp-demo+.tp-shell .tp-side-nav{min-height:calc(100vh - 48px)}
.tp-me{display:flex;align-items:center;gap:10px;margin-top:auto;padding:14px 6px 0;border-top:1px solid var(--line-2)} .tp-me b{display:block;font-weight:800} .tp-me .tp-av{width:36px;height:36px;font-size:12px}
.tp-main{min-width:0;padding:20px 24px 28px;display:flex;flex-direction:column;gap:16px} .tp-root .tp-main.site{padding:0;gap:0} .tp-main.site .tp-head{padding:16px 24px 12px}
.tp-site{border-top:1px solid var(--line)} .tp-main.solo{max-width:900px;margin:0 auto}
.tp-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 16px} .tp-head h1{font-size:24px;font-weight:800;letter-spacing:-.025em} .tp-head>div{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.tp-pill{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border-radius:99px;font-size:12.5px;font-weight:700;background:#fff;border:1px solid var(--line);color:var(--ink-2);white-space:nowrap}
.tp-pill.on{color:var(--green);background:var(--green-wash);border-color:#BFE8D6} .tp-pill.wait{color:var(--amber);background:var(--amber-wash);border-color:#F6DDA8} .tp-pill.off{color:var(--red);background:var(--red-wash);border-color:#F6C9CB} .tp-pill.demo{color:var(--blue-ink);background:var(--blue-wash);border:1px dashed #9EC3FF}
.tp-bell{position:relative;width:38px;height:38px;border:1px solid var(--line);border-radius:12px;background:#fff;display:grid;place-items:center;font-size:18px} .tp-bell i{position:absolute;top:-6px;right:-6px}
.tp-banner,.tp-warn{display:flex;align-items:center;gap:8px;padding:11px 14px;border-radius:12px;background:var(--amber-wash);color:var(--amber);font-size:13px;font-weight:700} .tp-banner svg,.tp-warn svg{font-size:17px}
.tp-callout{display:flex;align-items:center;gap:14px;padding:16px 18px;border-radius:18px;background:var(--blue-wash);border:1px solid var(--blue-100)} .tp-callout>svg{font-size:26px;color:var(--blue-ink)} .tp-callout div{flex:1} .tp-callout b{font-size:15px} .tp-callout p{color:var(--ink-2);font-size:13px}
.tp-bottom-nav,.tp-scrim{display:none}

/* pieces */
.tp-card{background:#fff;border:1px solid var(--line);border-radius:18px;padding:18px;min-width:0}
.tp-card>header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px} .tp-card>header h2{font-size:16px;font-weight:800;letter-spacing:-.015em} .tp-card>header .quiet{min-height:30px;margin:-3px 0} .tp-card>header>.quiet,.tp-card>header .tp-acts{margin-right:-8px}
.tp-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:38px;padding:0 14px;border:1px solid var(--line);border-radius:10px;background:#fff;font-size:13px!important;font-weight:700!important;white-space:nowrap;transition:background .15s,border-color .15s}
.tp-btn:hover:not(:disabled){background:var(--paper);border-color:#CBD4E0}
.tp-root .tp-btn.primary{background:var(--blue);border-color:var(--blue);color:#fff} .tp-root .tp-btn.primary:hover:not(:disabled){background:var(--blue-ink)}
.tp-root .tp-btn.danger{color:var(--red);border-color:#F6C9CB} .tp-btn.armed{position:relative;z-index:2} .tp-btn.armed em{position:absolute;top:-1px;bottom:-1px;left:50%;display:flex;align-items:center;justify-content:center;min-width:calc(100% + 2px);padding:0 12px;border-radius:10px;background:var(--red);color:#fff;font-style:normal;white-space:nowrap;transform:translateX(-50%)}
.tp-btn.armed:last-child em{left:auto;right:-1px;transform:none} .tp-btn.armed:first-child:not(:last-child) em{left:-1px;transform:none}
.tp-btn.quiet{border-color:transparent;color:var(--ink-3)!important;padding:0 8px} .tp-btn.wide{width:100%;min-height:48px;font-size:15px!important}
.tp-badge{display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border-radius:99px;font-size:12px;font-weight:800;white-space:nowrap;background:var(--paper);color:var(--ink-3)}
.tp-badge.active{background:var(--blue-wash);color:var(--blue-ink)} .tp-badge.win{background:var(--green-wash);color:var(--green)} .tp-badge.loss{background:var(--red-wash);color:var(--red)} .tp-badge.pending{background:var(--amber-wash);color:var(--amber)}
.tp-av{width:40px;height:40px;flex-shrink:0;border-radius:12px;display:grid;place-items:center;font-size:13px;font-weight:800} .tp-av.round{border-radius:50%} .tp-av svg{font-size:18px}
.tp-av.sm{width:30px;height:30px;border-radius:9px;font-size:10.5px} .tp-av.xs{width:20px;height:20px;border-radius:6px;font-size:8px} .tp-av.logo{object-fit:contain;border:1px solid var(--line);background:#fff}
.tp-co{display:flex;align-items:center;gap:10px;min-width:0} .tp-co>div{min-width:0}
.tp-side{padding:3px 8px;border-radius:7px;font-size:11.5px;font-weight:800;color:#fff} .tp-side.buy{background:var(--green)} .tp-side.sell{background:var(--red)}
.tp-field{display:flex;flex-direction:column;gap:6px;margin-top:12px;min-width:0} .tp-field>span:first-child{display:flex;justify-content:space-between;gap:8px;font-size:12.5px;font-weight:700;color:var(--ink-2)}
.tp-card>header+.tp-field,.tp-card>header+.tp-row>.tp-field{margin-top:0}
.tp-row{display:grid;grid-template-columns:1fr 1fr;gap:10px} .tp-row.three{grid-template-columns:repeat(3,1fr)}
.tp-tabs{display:flex;border-bottom:1px solid var(--line)} .tp-tabs button{display:flex;align-items:center;justify-content:center;gap:7px;min-height:44px;margin-bottom:-1px;padding:0 18px;border:0;border-bottom:3px solid transparent;background:none;font-size:14.5px;font-weight:700;color:var(--ink-3);white-space:nowrap}
.tp-tabs .on{border-color:var(--blue);color:var(--ink)}
.tp-seg{display:flex;gap:4px;padding:4px;border-radius:12px;background:var(--paper)} .tp-seg button{flex:1;height:36px;padding:0 8px;border:0;border-radius:9px;background:none;font-size:13px;font-weight:700;color:var(--ink-3);white-space:nowrap}
.tp-seg button.on{background:#fff;color:var(--ink);box-shadow:0 1px 3px rgba(14,23,38,.14)} .tp-root .tp-seg .on.buy{background:var(--green);color:#fff} .tp-root .tp-seg .on.sell{background:var(--red);color:#fff} .tp-root .tp-seg .on.pos{color:var(--green)} .tp-root .tp-seg .on.neg{color:var(--red)}
.tp-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px} .tp-bar .tp-search{flex:0 1 240px}
.tp-filters{display:flex;flex-wrap:wrap;gap:6px} .tp-filters button{display:inline-flex;align-items:center;gap:7px;height:34px;padding:0 13px;border:1px solid var(--line);border-radius:99px;background:#fff;font-size:13px;font-weight:700;color:var(--ink-2);white-space:nowrap}
.tp-filters i{font-style:normal;font-size:11.5px;color:var(--ink-3)} .tp-filters .on{background:var(--ink);border-color:var(--ink);color:#fff} .tp-filters .on i{color:#C9D4E8}
.tp-search{display:flex;align-items:center;gap:8px;height:38px;padding:0 10px;border:1px solid var(--line);border-radius:11px;background:#fff;color:var(--ink-3);min-width:0} .tp-search:focus-within{border-color:var(--blue);box-shadow:0 0 0 3px var(--blue-wash)}
.tp-root .tp-search input,.tp-root .tp-search input:focus{height:auto;padding:0;border:0;background:none;box-shadow:none;font-size:13.5px} .tp-search button{border:0;background:none;padding:2px;display:grid}
.tp-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.tp-tile{--tone:var(--blue);--wash:var(--blue-wash);display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0;padding:15px 17px;border:1px solid var(--line);border-radius:18px;background:#fff;text-align:left}
.tp-tile.green{--tone:var(--green);--wash:var(--green-wash)} .tp-tile.amber{--tone:var(--amber);--wash:var(--amber-wash)} .tp-tile.red{--tone:var(--red);--wash:var(--red-wash)} .tp-tile.grey{--tone:var(--ink-2);--wash:var(--paper)}
.tp-tile .tx{display:flex;flex-direction:column;min-width:0} .tp-tile .lbl{font-size:13px;font-weight:700;color:var(--ink-3)} .tp-tile .val{margin:3px 0 4px;font-size:25px;line-height:1.1;font-weight:800;letter-spacing:-.03em} .tp-tile .note{font-size:12.5px;font-weight:600;color:var(--ink-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tp-tile .vis{width:44px;height:44px;flex-shrink:0;border-radius:13px;display:grid;place-items:center;font-size:20px;color:var(--tone);background:var(--wash);transition:background .2s,color .2s} button.tp-tile{transition:transform .2s,box-shadow .2s,border-color .2s}
@media (hover:hover){button.tp-tile:hover{transform:translateY(-3px);border-color:var(--tone);box-shadow:0 14px 26px -18px var(--tone)} button.tp-tile:hover .vis{background:var(--tone);color:#fff}}
.tp-cols{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(0,1fr);gap:16px;align-items:start} .tp-cols.even{grid-template-columns:1fr 1fr} .tp-cols.full{grid-template-columns:minmax(0,1fr)} .tp-acts{display:flex;flex-wrap:wrap;gap:2px} .tp-stack{display:flex;flex-direction:column;gap:16px}
.tp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,390px),1fr));gap:14px;align-items:start} 
.tp-note{font-size:12.5px;line-height:1.5;color:var(--ink-3);font-weight:600} .tp-card>.tp-note:not(:first-child),.tp-modal .tp-note{margin-top:12px} .tp-note svg,.tp-tile .lbl svg{display:inline;vertical-align:-2px} .tp-live.end{justify-content:flex-end}
.tp-empty{display:flex;flex-direction:column;align-items:center;gap:6px;padding:36px 16px;text-align:center;color:var(--ink-3)} .tp-empty>span{width:48px;height:48px;border-radius:15px;display:grid;place-items:center;font-size:22px;background:var(--paper)} .tp-empty h3{font-size:15px;font-weight:800;color:var(--ink)} .tp-empty p{font-size:13.5px;max-width:46ch}
.tp-center{display:flex;justify-content:center;padding-bottom:12px}
.tp-errors{display:flex;flex-direction:column;gap:3px;margin-top:12px!important;padding:10px 14px!important;border-radius:11px;background:var(--red-wash);color:var(--red);font-size:13px;font-weight:700}
.tp-foot{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:10px;margin-top:16px} .tp-foot.start{justify-content:flex-start}
.tp-check{display:flex;gap:10px;align-items:flex-start;margin-top:14px;font-size:13px;line-height:1.5;color:var(--ink-2);cursor:pointer}
.tp-pick{display:flex;align-items:center;gap:10px;min-height:42px;padding:8px 12px;border:1px solid var(--line);border-radius:11px;cursor:pointer} .tp-pick b{flex:1;font-weight:700} .tp-pick:has(input:checked){border-color:var(--blue);background:var(--blue-wash)}  .tp-picks{display:flex;flex-direction:column;gap:8px;margin-top:12px}
.tp-pick.split{gap:0;padding:0 6px 0 0;cursor:default} .tp-pick label{flex:1;display:flex;align-items:center;gap:10px;min-width:0;min-height:50px;padding:6px 8px 6px 12px;cursor:pointer} .tp-pick label span{display:flex;flex-direction:column;min-width:0} .tp-pick label b{flex:none}
.tp-pick>button{display:inline-flex;align-items:center;gap:5px;height:34px;padding:0 9px;border:0;border-radius:8px;background:none;font-size:12.5px;font-weight:700;color:var(--ink-3)} .tp-pick>button:hover{background:rgba(14,23,38,.05)} .tp-root .tp-pick>button.on{color:var(--blue-ink)} .tp-pick>button.on svg{fill:currentColor}
.tp-switch{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:12px 0;border-bottom:1px solid var(--line-2);font-weight:700;cursor:pointer} .tp-switch small{display:block} .tp-switch+.tp-btn{margin-top:14px}
.tp-root .tp-link{border:0;background:none;padding:0;color:var(--blue-ink);font-weight:700;text-decoration:underline;text-underline-offset:2px} .tp-msg .file{display:inline-flex;align-items:center;gap:6px;padding:0;border:0;background:none;font-weight:700;text-align:left;overflow-wrap:anywhere}
.tp-root .tp-switch input{appearance:none;width:42px;height:24px;border-radius:99px;background:#C5CFDB;position:relative;transition:background .2s;cursor:pointer} .tp-switch input::after{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:transform .2s} .tp-root .tp-switch input:checked{background:var(--blue)} .tp-switch input:checked::after{transform:translateX(18px)}
.tp-details>div{display:grid;grid-template-columns:150px 1fr;gap:12px;padding:10px 0;border-bottom:1px solid var(--line-2)} .tp-details dt{color:var(--ink-3);font-weight:600} .tp-details dd{font-weight:700;overflow-wrap:anywhere}

/* trades */
.tp-trade{position:relative;display:flex;flex-direction:column;gap:12px;padding:16px;border:1px solid var(--line);border-top:4px solid #CBD4E0;border-radius:18px;background:#fff;min-width:0}
.tp-trade.active,.tp-mini.active{border-top-color:var(--blue)} .tp-trade.pending,.tp-mini.pending{border-top-color:#D99213} .tp-trade.win,.tp-mini.win{border-top-color:var(--green)} .tp-trade.loss,.tp-mini.loss{border-top-color:var(--red)}
.tp-trade[data-marked]{box-shadow:0 0 0 3px var(--blue-100);border-color:var(--blue)}
.tp-trade>header{display:flex;align-items:flex-start;gap:12px} .tp-trade .ttl{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px} .tp-trade .ttl>div{display:flex;align-items:flex-start;justify-content:space-between;gap:4px 10px} .tp-trade .ttl>div+div{flex-wrap:wrap;align-items:center} .tp-trade .bd{display:flex;gap:6px} .tp-trade h3{overflow-wrap:anywhere} .tp-trade h3{font-size:15px;font-weight:800;letter-spacing:-.01em} .tp-trade>p,.tp-mini>p{font-size:13px;color:var(--ink-2);overflow-wrap:anywhere}
.tp-fit{container-type:inline-size;width:100%}
.tp-levels{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:6px} .tp-levels>div{display:flex;flex-direction:column;padding:8px 9px;border-radius:11px;background:var(--paper);min-width:0} .tp-levels span{display:flex;align-items:center;gap:4px;font-size:11.5px;font-weight:700;color:var(--ink-3);white-space:nowrap} .tp-levels b{font-size:14px;font-weight:800} .tp-levels small{font-size:11px}
.tp-levels .entry{background:var(--blue-wash)} .tp-levels .sl{background:var(--red-wash)} .tp-levels .tp{background:var(--green-wash)}
.tp-live{display:flex;justify-content:space-between;gap:12px;padding:10px 14px;border:1px solid var(--line-2);border-radius:12px}
.tp-ltp,.tp-pnl{display:flex;flex-direction:column} .tp-ltp span,.tp-pnl span{font-size:11.5px;font-weight:700;color:var(--ink-3)} .tp-ltp b,.tp-pnl b{font-size:18px;font-weight:800;letter-spacing:-.02em;border-radius:5px} .tp-ltp small,.tp-pnl small{font-size:11.5px} .tp-pnl{align-items:flex-end;text-align:right;justify-content:center}
.tp-ltp b.up{animation:tpUp .9s} .tp-ltp b.down{animation:tpDown .9s}
.tp-tags{display:flex;flex-wrap:wrap;gap:6px} .tp-tags span{padding:3px 9px;border-radius:7px;background:var(--blue-wash);color:var(--blue-ink);font-size:12px;font-weight:700}
.tp-actions{display:flex;flex-wrap:wrap;gap:8px} .tp-actions .quiet{margin-left:auto} .tp-actions .pair{display:flex;gap:8px;flex:1 1 auto} .tp-actions .pair .tp-btn{flex:1 1 auto}
.tp-timeline li{display:grid;grid-template-columns:108px 1fr;gap:10px;padding:9px 0;border-top:1px solid var(--line-2)} .tp-timeline li:first-child{border-top:0} .tp-timeline time{font-size:12px;font-weight:600;color:var(--ink-3)} .tp-timeline b{font-size:13px;font-weight:700;overflow-wrap:anywhere} .tp-timeline small{display:block}
.tp-mini{display:flex;flex-direction:column;gap:10px;padding:14px;border:1px solid var(--line);border-top:4px solid #CBD4E0;border-radius:15px;background:#fff} .tp-mini .hd{display:flex;flex-wrap:wrap;align-items:center;gap:8px} .tp-mini .hd b{flex:1;min-width:130px;font-weight:800} .tp-mini>small{font-size:11px;line-height:1.4} .tp-mini>.tp-btn{align-self:flex-start;margin-left:-8px}

@container (max-width:455px){.tp-levels{grid-auto-flow:row;grid-template-columns:repeat(6,minmax(0,1fr))} .tp-levels>div{grid-column:span 3} .tp-levels>.tp{grid-column:span 2} .tp-levels>.tp:nth-child(3):last-child{grid-column:span 6} .tp-levels>.tp:nth-child(3):nth-last-child(2),.tp-levels>.tp:nth-child(4):last-child{grid-column:span 3}}
.tp-meta{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:-4px 0} .tp-meta+.tp-actions{padding-top:12px;border-top:1px solid var(--line-2)}
.tp-rows{margin:-4px -8px -8px!important} .tp-rows li+li{border-top:1px solid var(--line-2)} .tp-rows button{display:grid;grid-template-columns:auto minmax(0,1fr) 162px 98px;align-items:center;gap:12px;width:100%;padding:11px 8px;border:0;border-radius:12px;background:none;text-align:left} .tp-rows button:hover{background:var(--paper)}
.tp-rows .tx,.tp-rows .rt{display:flex;flex-direction:column;min-width:0} .tp-rows .tx b{font-weight:800;overflow-wrap:anywhere} .tp-rows .st{display:flex;align-items:center;gap:8px} .tp-rows .rt{text-align:right} .tp-rows .rt b{font-weight:800} .tp-root .tp-rows small.pos{color:var(--green)} .tp-root .tp-rows small.neg{color:var(--red)}

/* publish */
.tp-publish{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;align-items:start}
.tp-picker{position:relative} .tp-picker .cur{display:flex;align-items:center;gap:10px;width:100%;height:52px;padding:0 12px 0 7px;border:1px solid var(--line);border-radius:12px;background:#F8FAFC;text-align:left} .tp-picker .cur b{font-weight:800} .tp-picker .cur small{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tp-picker .tp-av{width:36px;height:36px;font-size:12px} .tp-picker .pop{position:absolute;inset:calc(100% + 6px) 0 auto;z-index:30;padding:8px;border:1px solid var(--line);border-radius:14px;background:#fff;box-shadow:0 18px 40px -16px rgba(14,23,38,.4)} .tp-picker ul{max-height:290px;margin-top:6px;padding:2px 0 3px;overflow-y:auto;overscroll-behavior:contain}
.tp-picker li button{display:flex;align-items:center;gap:10px;width:100%;padding:7px;border:0;border-radius:10px;background:none;text-align:left} .tp-picker li button:hover,.tp-picker li button:focus-visible{background:var(--paper)} .tp-picker li[aria-selected=true] button{background:var(--blue-wash)} .tp-picker li.at button{box-shadow:inset 0 0 0 1.5px var(--blue)} .tp-picker li span:not(.tp-av){flex:1;display:flex;flex-direction:column} .tp-picker em{font-style:normal;font-weight:700} .tp-picker .none{padding:16px;text-align:center;color:var(--ink-3)}
.tp-quote{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:14px;padding:12px 14px;border-radius:12px;background:var(--blue-wash);border:1px solid var(--blue-100)} .tp-quote b{font-weight:800} .tp-quote>div:first-child small{display:block;overflow-wrap:anywhere} .tp-quote .tp-ltp{align-items:flex-end}
.tp-price{--tone:var(--blue);--ring:var(--blue-wash);display:flex;align-items:center;gap:4px;height:44px;padding-left:10px;border:1px solid var(--line);border-left:3px solid var(--tone);border-radius:12px;background:#F8FAFC;color:var(--ink-3);font-weight:700;min-width:0} .tp-price.sl{--tone:var(--red);--ring:var(--red-wash)} .tp-price.tp{--tone:var(--green);--ring:var(--green-wash)} .tp-price:focus-within{border-color:var(--tone);background:#fff;box-shadow:0 0 0 3px var(--ring)}
.tp-price i{font-style:normal} .tp-row.three .tp-price{padding-left:9px} .tp-row.three .tp-price i{display:none} .tp-row.three input::placeholder{font-size:13px;font-weight:600}
.tp-root .tp-price input,.tp-root .tp-price input:focus{height:100%;padding:0 6px 0 0;border:0;background:none;box-shadow:none;font-weight:800;font-size:15px;min-width:0}
.tp-presets{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:14px;font-size:12px;font-weight:700;color:var(--ink-3)} .tp-presets button{display:inline-flex;align-items:center;gap:4px;height:30px;padding:0 9px;border:1px solid var(--line);border-radius:99px;background:#fff;color:var(--ink-2)} .tp-presets .on{border-color:var(--blue);background:var(--blue-wash);color:var(--blue-ink)}
.tp-facts{margin-top:14px!important;padding:6px 14px!important;border-radius:12px;background:var(--paper)} .tp-facts div{display:flex;justify-content:space-between;padding:7px 0} .tp-facts dt{font-size:13px;color:var(--ink-3);font-weight:600} .tp-facts dd{font-weight:800} .tp-warn{margin-top:12px!important}

/* lists */
.tp-list li+li{border-top:1px solid var(--line-2)} .tp-list button{display:flex;align-items:center;gap:12px;width:100%;padding:11px 6px;border:0;background:none;text-align:left} .tp-list button:hover{background:var(--paper)} .tp-list .ic{width:36px;height:36px;flex-shrink:0;border-radius:11px;display:grid;place-items:center;font-size:17px;background:var(--paper);color:var(--ink-3)} .tp-list .tp-av{width:36px;height:36px;border-radius:11px} .tp-list .tx{display:flex;flex-direction:column;min-width:0} .tp-list b{font-weight:600;overflow-wrap:anywhere} .tp-list .new b{font-weight:800} .tp-list .new .ic{background:var(--blue-wash);color:var(--blue-ink)}
.tp-people li,.tp-checks li{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:12px 0;border-top:1px solid var(--line-2)} .tp-people li:first-child,.tp-checks li:first-child{border-top:0} .tp-people .tx,.tp-checks .tx{flex:1;min-width:180px;display:flex;flex-direction:column} .tp-people .tp-av:not(.round)+.tx{min-width:120px} .tp-people b,.tp-checks b{font-weight:700}
.tp-invite{display:flex;flex-wrap:wrap;align-items:center;gap:8px} .tp-invite code.long{font-size:12.5px;letter-spacing:0;overflow-wrap:anywhere;user-select:all} .tp-invited{margin-top:8px!important} .tp-asked{margin-top:18px}
.tp-codes{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px!important;padding:14px!important;border-radius:12px;background:var(--paper);text-align:center;font:700 15px ui-monospace,monospace}
.tp-invite code{padding:8px 14px;border-radius:10px;background:var(--paper);font:800 16px ui-monospace,monospace;letter-spacing:.04em}
.tp-bars li{display:grid;grid-template-columns:130px 1fr 34px;align-items:center;gap:10px;padding:6px 0;font-weight:600;font-size:13px} .tp-bars i{height:9px;border-radius:5px;background:var(--line-2);overflow:hidden} .tp-bars i b{display:block;height:100%;border-radius:5px;background:#9FB0C6;transition:width .4s} .tp-bars .active{background:var(--blue)} .tp-bars .win{background:var(--green)} .tp-bars .loss{background:var(--red)} .tp-bars .pending{background:#D99213} .tp-bars strong{text-align:right;font-weight:800}
.tp-complaint{padding:12px 0;border-top:1px solid var(--line-2)} .tp-complaint header{display:flex;justify-content:space-between;gap:10px} .tp-complaint p{margin-top:8px;overflow-wrap:anywhere} .tp-complaint p small{display:block} .tp-replybox{display:flex;flex-wrap:wrap;gap:8px;width:100%;margin-top:10px} .tp-root .tp-replybox input{flex:1 1 200px;height:38px}
.tp-table-wrap{overflow-x:auto} .tp-table{width:100%;border-collapse:collapse} .tp-table th{padding:8px 10px;font-size:12px;font-weight:700;color:var(--ink-3);text-align:left;border-bottom:1px solid var(--line)} .tp-table td{padding:10px;border-bottom:1px solid var(--line-2)} .tp-table td small{display:block} .tp-table .r{text-align:right;white-space:nowrap}
.tp-ap{display:flex;align-items:center;gap:14px;margin-bottom:12px} .tp-ap .tp-av{width:56px;height:56px;font-size:18px} .tp-ap h2{font-size:19px;font-weight:800}

/* chat */
.tp-chat{display:grid;grid-template-columns:310px minmax(0,1fr);height:70vh;padding:0;overflow:hidden} .tp-chat.single{grid-template-columns:minmax(0,1fr)}
.tp-chat aside{display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--line-2)} .tp-chat aside ul{flex:1;overflow-y:auto;overscroll-behavior:contain;padding:8px!important} .tp-chat-top{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px;border-bottom:1px solid var(--line-2)} .tp-chat-top.col{flex-direction:column;align-items:stretch} .tp-chat-top.col .tp-filters button{height:30px;padding:0 10px;font-size:12.5px} .tp-chat-top:not(.col) .tp-filters{flex-wrap:nowrap}
.tp-chat aside li button{display:flex;align-items:center;gap:10px;width:100%;padding:10px;border:0;border-radius:12px;background:none;text-align:left} .tp-chat aside li button:hover{background:var(--paper)} .tp-chat aside li button.on{background:var(--blue-wash)} .tp-chat aside .tx{flex:1;min-width:0;display:flex;flex-direction:column} .tp-chat aside .tx b{font-weight:800} .tp-chat aside .tx b svg{margin-left:5px;font-size:13px;color:#D99213;fill:currentColor;vertical-align:-1px} .tp-chat aside .tx small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tp-chat .un{min-width:20px;height:20px;padding:0 6px;border-radius:99px;display:grid;place-items:center;background:var(--red);color:#fff;font-size:11px;font-weight:800}
.tp-thread{display:flex;flex-direction:column;min-width:0;min-height:0} .tp-thread.none{justify-content:center;background:var(--paper)}
.tp-thread>header{display:flex;align-items:center;gap:10px;padding:11px 16px;border-bottom:1px solid var(--line-2)} .tp-thread .ttl{flex:1;min-width:0} .tp-thread .ttl h2{font-size:15.5px;font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .tp-thread .ttl small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .tp-find{padding:8px 16px;border-bottom:1px solid var(--line-2)}
.tp-thread .back{display:none;width:38px;height:38px;border:0;border-radius:10px;background:var(--paper);place-items:center;font-size:18px} .tp-icons{display:flex;gap:4px} .tp-icons button{width:38px;height:38px;border:1px solid var(--line);border-radius:10px;background:#fff;display:grid;place-items:center;font-size:16px;color:var(--ink-2)} .tp-root .tp-icons .on{background:var(--ink);border-color:var(--ink);color:#fff}
.tp-pinned{display:flex;align-items:center;gap:8px;padding:8px 16px;background:var(--amber-wash);font-size:12.5px;font-weight:700} .tp-pinned span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .tp-pinned button{border:0;background:none;display:grid;padding:4px}
.tp-thread .body{flex:1;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;padding:16px;background:var(--paper)}
.tp-msg{display:flex;flex-direction:column;align-items:flex-start;margin-bottom:14px} .tp-msg.me{align-items:flex-end} .tp-msg .bub{max-width:min(520px,88%);padding:10px 14px;border:1px solid var(--line);border-radius:16px 16px 16px 5px;background:#fff;overflow-wrap:anywhere} .tp-msg .bub p{white-space:pre-wrap} .tp-msg.me .bub{border-radius:16px 16px 5px 16px;background:var(--blue-ink);border-color:var(--blue-ink);color:#fff}
.tp-msg .bub img{display:block;max-width:100%;max-height:300px;border-radius:10px;margin-bottom:6px} .tp-msg .quo{display:block;margin-bottom:6px;padding:5px 9px;border-left:3px solid currentColor;border-radius:6px;background:rgba(127,140,160,.16);font-size:12.5px;font-weight:600} .tp-msg .quo .tp-av{display:inline-block;margin:0 6px 0 0;border-radius:6px;vertical-align:-5px} .tp-msg .ann{display:flex;align-items:center;gap:6px;margin-bottom:4px;font-size:12px;font-weight:800} .tp-msg.announcement .bub{border-color:#F6DDA8;background:var(--amber-wash);color:var(--ink)} .tp-msg .ann{color:var(--amber)}
.tp-msg .tp-mini{width:min(460px,100%)} .tp-msg .mt{display:flex;align-items:center;gap:6px;margin-top:4px;font-size:11.5px;font-weight:600;color:var(--ink-3)} .tp-msg .mt em{font-style:normal;font-weight:700} .tp-msg .mt button{border:0;background:none;display:grid;padding:5px;margin:-3px 0;color:var(--ink-3)} .tp-msg .mt button:hover{color:var(--ink)}
.tp-update{display:flex;align-items:center;gap:8px;width:fit-content;max-width:100%;margin:0 auto 14px;padding:7px 13px;border-radius:99px;background:#fff;border:1px solid var(--line);font-size:12.5px;font-weight:600;color:var(--ink-2)} .tp-update svg{color:var(--blue)} .tp-update time{color:var(--ink-3);white-space:nowrap}
.tp-lock{display:flex;align-items:center;gap:8px;padding:14px 16px!important;border-top:1px solid var(--line-2);font-size:13px;font-weight:700;color:var(--ink-3)}
.tp-thread form{padding:11px 16px;border-top:1px solid var(--line-2)} .tp-thread .row{display:flex;gap:8px} .tp-thread .row .ic{width:44px;height:44px;flex-shrink:0;border:1px solid var(--line);border-radius:12px;background:#fff;display:grid;place-items:center;font-size:18px;color:var(--ink-2)} .tp-root .tp-thread .row .ic.on{background:var(--amber-wash);border-color:#F6DDA8;color:var(--amber)} .tp-root .tp-thread .row .send{background:var(--blue);border-color:var(--blue);color:#fff} .tp-thread .hint{display:block;margin-bottom:8px;color:var(--amber)}
.tp-attach{display:flex;align-items:center;gap:10px;margin-bottom:8px;padding:7px 10px;border-radius:10px;background:var(--blue-wash);font-size:12.5px;font-weight:700} .tp-attach img{width:40px;height:40px;object-fit:cover;border-radius:7px} .tp-attach span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap} .tp-attach button{border:0;background:none;display:grid;padding:4px}

/* windows and toasts */
.tp-modal-bg{position:fixed;inset:0;z-index:60;display:grid;place-items:center;padding:16px;background:rgba(14,23,38,.55)} .tp-modal{width:100%;max-width:520px;max-height:calc(100vh - 32px);max-height:calc(100dvh - 32px);overflow-y:auto;overscroll-behavior:contain;padding:20px;border-radius:20px;background:#fff;outline:none;animation:tpPop .16s ease}
.tp-modal>header{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px} .tp-modal>header h2{flex:1;font-size:18px;font-weight:800} .tp-modal>header button{width:36px;height:36px;border:0;border-radius:10px;background:var(--paper);display:grid;place-items:center;font-size:18px} .tp-modal>footer{display:flex;justify-content:flex-end;gap:10px;margin-top:18px} .tp-modal .tp-ltp{margin-top:14px}
.tp-toasts{position:fixed;right:20px;top:64px;z-index:80;display:flex;flex-direction:column;gap:8px;max-width:min(400px,calc(100vw - 24px))} .tp-toasts div{display:flex;align-items:center;gap:9px;padding:12px 14px;border-radius:12px;background:var(--ink);color:#fff;font-size:13.5px;font-weight:700;box-shadow:0 16px 34px -14px rgba(14,23,38,.7);animation:tpPop .16s ease} .tp-toasts svg{font-size:17px;color:#4FE3A8} .tp-toasts .error svg{color:#FF8589} .tp-toasts .info svg{color:#8DB8FF}
.tp-join{display:grid;place-items:center;min-height:calc(100vh - 48px);padding:20px 14px} .tp-join form{width:100%;max-width:420px;padding:26px} .tp-join h1{font-size:21px;font-weight:800;letter-spacing:-.02em;margin-bottom:6px} .tp-join .wide{margin-top:18px}
@keyframes tpUp{0%{background:#BFE8D6}} @keyframes tpDown{0%{background:#F9CFD1}} @keyframes tpPop{from{opacity:0;transform:translateY(6px)}}

@media (max-width:1180px){.tp-tiles{grid-template-columns:1fr 1fr} .tp-cols,.tp-cols.even{grid-template-columns:minmax(0,1fr)}
  .tp-publish{grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:auto 1fr} .tp-publish>:nth-child(2){grid-column:2;grid-row:1/span 2} .tp-publish>:nth-child(3){grid-column:1;grid-row:2}}
@media (max-width:920px){
  .tp-shell{grid-template-columns:minmax(0,1fr)} .tp-main{padding:14px 14px 84px} .tp-root .tp-main.site{padding-bottom:calc(63px + env(safe-area-inset-bottom))} .tp-root .tp-shell[data-typing] .tp-main.site{padding-bottom:0} .tp-main.site .tp-head{padding:14px 14px 10px}
  .tp-side-nav{position:fixed;inset:0 auto 0 0;width:270px;max-height:none;min-height:0;transform:translateX(-102%);visibility:hidden;transition:transform .22s,visibility .22s;z-index:55} .menu .tp-side-nav{transform:none;visibility:visible} .menu .tp-scrim{display:block;position:fixed;inset:0;background:rgba(14,23,38,.5);z-index:50}
  .tp-shell[data-typing] .tp-main{padding-bottom:14px} .tp-shell[data-typing] .tp-bottom-nav,.tp-shell[data-typing] .tp-tabs{display:none!important}
  .tp-tabs{margin:-4px -14px 0;padding:0 6px} .tp-tabs button{flex:1;padding:0 6px}
  .tp-bottom-nav{position:fixed;inset:auto 0 0;z-index:45;display:grid;grid-auto-flow:column;grid-auto-columns:1fr;padding:6px 6px calc(6px + env(safe-area-inset-bottom));background:#fff;border-top:1px solid var(--line)} .tp-bottom-nav button{position:relative;flex-direction:column;justify-content:center;gap:3px;min-height:50px;padding:0 2px;font-size:11px;color:var(--ink-3);text-align:center} .tp-bottom-nav svg{font-size:20px} .tp-bottom-nav .on{color:var(--blue-ink)} .tp-bottom-nav i{position:absolute;top:0;left:calc(50% + 5px)}
  .tp-demo>b,.tp-demo .opt{display:none} .tp-demo .tp-seg button{padding:0 14px}
  .tp-chat{grid-template-columns:minmax(0,1fr)} .tp-chat aside{border-right:0} .tp-chat.open aside,.tp-chat:not(.open) .tp-thread{display:none} .tp-chat:not(.single) .tp-thread .back{display:grid}
}
@media (max-width:560px){
  .tp-head{position:relative} .tp-head h1{font-size:20px;width:100%;padding-right:50px} .tp-bell{position:absolute;top:-5px;right:0} .tp-main.site .tp-bell{top:9px;right:14px}
  .tp-tiles{gap:10px} .tp-tile{padding:13px} .tp-tile .vis{display:none} .tp-tile .val{font-size:21px} .tp-tile .note{white-space:normal}
  .tp-demo{padding:8px 14px;gap:8px} .tp-demo .room{display:none} .tp-root .tp-demo select{flex:1 1 0;width:0;min-width:70px;padding:0 6px} .tp-demo .tp-seg button{padding:0 10px} .tp-demo .drop{display:none!important} .tp-demo .tp-btn{margin-left:auto} .tp-demo em{order:9;flex:1 1 100%} .tp-card{padding:15px}
  .tp-publish{grid-template-columns:minmax(0,1fr);grid-template-rows:none} .tp-publish>:nth-child(n){grid-column:1;grid-row:auto}
  .tp-rows button{grid-template-columns:auto minmax(0,1fr) auto;gap:3px 12px} .tp-rows .tp-av{grid-row:1/span 3;align-self:start} .tp-rows .tx,.tp-rows .rt{display:contents} .tp-rows .tx b{grid-area:1/2} .tp-rows .rt b{grid-area:1/3;text-align:right} .tp-rows .tx small{grid-area:2/2/3/4} .tp-rows .st{grid-area:3/2;flex-wrap:wrap;gap:4px 8px;padding-top:3px} .tp-rows .rt small{grid-area:3/3;align-self:center;text-align:right} .tp-chat{padding:0} .tp-details>div{grid-template-columns:1fr;gap:2px} .tp-timeline li{grid-template-columns:1fr;gap:1px} .tp-table .opt{display:none} .tp-table-wrap{margin:0 -9px} .tp-table td,.tp-table th{padding:9px 3px} .tp-table .tp-co{gap:7px} .tp-table .tp-av{width:24px;height:24px;border-radius:7px}
  .tp-bar .tp-search{flex:1 1 100%} .tp-thread>header{padding:10px 12px;gap:8px} .tp-thread .tp-icons{gap:3px} .tp-thread .tp-icons button{width:34px} .tp-actions .tp-btn{flex:1 1 auto} .tp-callout{flex-wrap:wrap}
  .tp-modal-bg{padding:0;place-items:end stretch} .tp-modal{max-width:none;max-height:94vh;max-height:94dvh;border-radius:20px 20px 0 0} .tp-modal>footer .tp-btn{flex:1;min-height:46px} .tp-foot .tp-btn{flex:1;min-height:46px} .tp-toasts{left:12px;right:12px;max-width:none}
}
@media (max-width:350px){.tp-row.three{grid-template-columns:1fr 1fr}}
/* iPhones zoom the page when a smaller field is tapped */
@media (max-width:1024px) and (pointer:coarse){.tp-root :where(input,select,textarea)${OWN}{font-size:16px!important}}
@media (prefers-reduced-motion:reduce){.tp-root *${OWN}{animation:none!important;transition:none!important}}
`;
