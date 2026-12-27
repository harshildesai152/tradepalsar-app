"use client";

import React, { createContext, Fragment, memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { StockLogo } from "@/components/ui/StockLogo";
import { SectorLogo, sectorLogoSrc } from "@/components/ui/SectorLogo";

/* =====================================================================
   SECTOR FLUX · Sector Scope & Stocks (merged page)
   NSE India intraday sector performance + the stocks inside every sector.
   Single file; besides React 18+ it only uses the app's shared StockLogo and SectorLogo.

   Layout (top to bottom)
     header              title, market status, IST clock, Auto / Light / Dark theme
     Sector Performance  ranked cards of every sector (the shared Sector Performance HTML)
     Sector Flux         the original Sector Flux board, unchanged
     Sector Scope        the original Sector Scope page, unchanged, all five tabs:
                         Overview (chart, replay, stock cards), Breadth, Volume check, Relative strength

   One data source for everything, and one shared time:
     * moving the Sector Flux timeline (range, Replay day) moves Sector Scope's timeline, and the other way round
     * Sector Scope steps in 15-minute frames (as in the original); Sector Flux steps in 5-minute bars,
       so Scope shows the nearest 15-minute frame at or before the Flux time
     * the Sector Performance cards follow the shared time

   Usage:  <SectorFlux />                      (built-in sample data)
           <SectorFlux data={liveData} stocks={stocks} performance={perf} benchmark={bench} />

   data         [{ name: "Bank", color?: "#4f46e5", series: [0.12, 0.18, ...] }]
                  series = % change vs previous close, one value per 5-minute slot from 09:15
                  (at most 76 values, 09:15 → 15:30). series.length - 1 is the latest reading.
                  optional per sector, same length as series: advancing: [..], declining: [..]  (stock counts)
   stocks       { [sectorName]: Stock[] } | (sectorName, slotIndex) => Stock[]
                  Stock = { symbol, change, ltp, name?, logo?, weight?, volume?, avgVolume?, volumeRatio?, spark? }
   performance  { [sectorName]: { w1, m1, trend? } }   1-week / 1-month % (Relative strength)
   benchmark    { name, d1?, w1, m1 }                           the index for Relative strength
                  without data the page uses its built-in sample, including sample weekly / monthly figures
   other props (all optional)
     loading / error / onRetry      loading skeleton, error card with Retry
     marketClosed                   true after the close (also assumed once the 15:30 reading is in, unless feed.phase says otherwise)
     feed                           { phase: "open" | "auction" | "closed", asOf: ISO time of the newest live price, delayed, offline }
     replayMs                       ms per bar while Sector Flux replays (default 1000)
     currency                       "₹" (LTP column header)
     onStockAction(type, stock, sector)   type "candle" | "chart"
     onViewAll(sector)  ·  onBulkAction(type, stocks, sector)   type "watchlist" | "compare"
     loadFonts                      true: injects the Google Fonts links once
     defaultSkin                    "auto" | "light" | "dark": theme until the viewer picks one (e.g. the host app's theme)
   ===================================================================== */

/* ------------------------------ helpers ------------------------------ */

const pad = (n) => String(n).padStart(2, "0");
const r2 = (v) => Math.round(v * 100) / 100;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const DISPLAY = { it: "IT", fmcg: "FMCG", psu: "PSU", pse: "PSE", nbfc: "NBFC", cpse: "CPSE", esg: "ESG" };
const labelOf = (name) => {
  const k = String(name).toLowerCase();
  return DISPLAY[k] || k.replace(/(^|[\s&/-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
};

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/* ------------------------------ session + sample data ------------------------------ */

const TIMES = Array.from({ length: 76 }, (_, i) => { const m = 555 + i * 5; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; });
const LAST = TIMES.length - 1;
const PALETTE = ["#f08a24", "#9333ea", "#ea580c", "#0d9488", "#f59e0b", "#2563eb", "#eab308", "#64748b", "#0891b2", "#e11d48", "#4f46e5", "#0284c7", "#d97706", "#16a34a", "#7c3aed", "#db2777", "#a16207", "#c026d3"];

/* sample sectors: [name, % change at the close] */
const SECTORS = [
  ["Capgoods", 1.42], ["Finance", 1.18], ["Power", 0.96], ["Metal", 0.81], ["Infra", 0.64], ["Pharma", 0.47],
  ["Consumer", 0.33], ["Cement", 0.21], ["Healthcare", 0.09], ["Auto", -0.04], ["Bank", -0.12], ["Telecom", -0.21],
  ["Energy", -0.27], ["Fmcg", -0.33], ["It", -0.74], ["Realty", -1.12], ["Conglomerate", -0.19], ["Chemical", -0.86],
];

/* demo constituents: [symbol, approx. base price] */
const STOCK_BASE = {
  Capgoods: [["ABB", 5400], ["ASTRAL", 1450], ["CGPOWER", 690], ["KEI", 3900], ["POLYCAB", 6900], ["SIEMENS", 3200]],
  Finance: [["ABCAPITAL", 260], ["ANGELONE", 2700], ["BAJAJFINSV", 1950], ["SBICARD", 880], ["SBILIFE", 1800], ["SHRIRAMFIN", 640]],
  Power: [["ADANIENSOL", 900], ["ADANIGREEN", 1050], ["ADANIPOWER", 150], ["PREMIERENE", 1000], ["TATAPOWER", 390], ["WAAREEENER", 3100]],
  Infra: [["LT", 3700], ["IRB", 45], ["NBCC", 105], ["RVNL", 360], ["KEC", 800], ["NCC", 190]],
  Metal: [["TATASTEEL", 165], ["JSWSTEEL", 1100], ["HINDALCO", 750], ["VEDL", 480], ["SAIL", 130], ["NMDC", 75]],
  Pharma: [["SUNPHARMA", 1700], ["CIPLA", 1500], ["DRREDDY", 1250], ["LUPIN", 2000], ["AUROPHARMA", 1200], ["ZYDUSLIFE", 950]],
  Consumer: [["TITAN", 3600], ["TRENT", 4700], ["DMART", 4100], ["PAGEIND", 45000], ["VOLTAS", 1400], ["KALYANKJIL", 480]],
  Cement: [["ULTRACEMCO", 12000], ["AMBUJACEM", 560], ["SHREECEM", 27000], ["DALBHARAT", 2100], ["ACC", 1900], ["RAMCOCEM", 1000]],
  Healthcare: [["APOLLOHOSP", 7300], ["MAXHEALTH", 1150], ["FORTIS", 800], ["LALPATHLAB", 3200], ["METROPOLIS", 1900], ["SYNGENE", 650]],
  Auto: [["MARUTI", 12500], ["M&M", 3300], ["BAJAJ-AUTO", 8600], ["EICHERMOT", 6000], ["HEROMOTOCO", 5200], ["TVSMOTOR", 2900]],
  Bank: [["HDFCBANK", 990], ["ICICIBANK", 1400], ["SBIN", 850], ["KOTAKBANK", 2100], ["AXISBANK", 1150], ["INDUSINDBK", 800]],
  Telecom: [["BHARTIARTL", 1950], ["IDEA", 8], ["INDUSTOWER", 380], ["TATACOMM", 1700], ["HFCL", 80], ["TEJASNET", 650]],
  Energy: [["RELIANCE", 1450], ["ONGC", 240], ["BPCL", 330], ["IOC", 160], ["GAIL", 180], ["COALINDIA", 390]],
  Fmcg: [["HINDUNILVR", 2400], ["ITC", 410], ["NESTLEIND", 1250], ["BRITANNIA", 5800], ["DABUR", 520], ["TATACONSUM", 1100]],
  It: [["TCS", 3100], ["INFY", 1550], ["HCLTECH", 1600], ["WIPRO", 260], ["TECHM", 1550], ["LTIM", 5300]],
  Realty: [["DLF", 760], ["GODREJPROP", 2300], ["LODHA", 1250], ["OBEROIRLTY", 1700], ["PRESTIGE", 1600], ["PHOENIXLTD", 1700]],
  Conglomerate: [["ADANIENT", 2400], ["GRASIM", 2700], ["TATAINVEST", 6500], ["GODREJIND", 1100], ["BAJAJHLDNG", 12000], ["MAHINDCIE", 600]],
  Chemical: [["PIDILITIND", 3000], ["SRF", 2800], ["UPL", 650], ["DEEPAKNTR", 1900], ["TATACHEM", 950], ["AARTIIND", 400]],
};

/* sample day, 09:15 → 15:30 in 5-minute slots: each sector opens with a small gap, wanders
   (so ranks cross over) and closes exactly on its value in SECTORS */
function buildMock() {
  const rnd = mulberry32(2610);
  const sg = () => (rnd() < 0.5 ? -1 : 1);
  return SECTORS.map(([name, end], k) => {
    const g = (rnd() - 0.5) * 0.5;
    const a1 = (0.18 + rnd() * 0.25) * sg(), f1 = 1 + rnd() * 1.6, p1 = rnd() * 6.28;
    const a2 = (0.06 + rnd() * 0.12) * sg(), f2 = 3 + rnd() * 3, p2 = rnd() * 6.28;
    const series = TIMES.map((_, i) => {
      const u = i / LAST, env = Math.sin(Math.PI * u);
      const noise = i > 0 && i < LAST ? (rnd() - 0.5) * 0.05 : 0;
      return r2(g * (1 - u) + end * u + env * (a1 * Math.sin(f1 * 6.283 * u + p1) + a2 * Math.sin(f2 * 6.283 * u + p2)) + noise);
    });
    return { name, color: PALETTE[k % PALETTE.length], series };
  });
}

/* sample stocks: follow the sector (beta) plus their own wiggle. hist = the sector's % change at every
   slot up to now. Moves are shifted at every slot so the size-weighted average equals the sector's move. */
function mockStocks(sector, hist, progress) {
  const base = STOCK_BASE[sector] || [];
  const h = hist && hist.length ? hist : [0];
  const P = base.map(([symbol, price]) => {
    const rnd = mulberry32(hashStr(symbol));
    return {
      symbol, price, beta: 0.6 + rnd() * 1.2, a: 0.5 + rnd() * 0.9, f: 0.5 + rnd() * 0.7, ph: rnd() * 6.28,
      w0: Math.pow(rnd() + 0.15, 2.2) * (rnd() < 0.3 ? 3 : 1), vm: 0.35 + rnd() * 2.9, avg: (0.4 + rnd() * 4.6) * 1e6,
    };
  });
  const sum = P.reduce((s, p) => s + p.w0, 0) || 1;
  const W = P.map((p) => r2((p.w0 / sum) * 100));
  const spark = P.map(() => []);
  h.forEach((c, j) => {
    const t = j / 3; // the wiggle runs on a 15-minute clock
    const raw = P.map((p) => c * p.beta + Math.min(1, t / 3) * p.a * Math.sin(p.f * t + p.ph));
    const cap = raw.reduce((s, v, i) => s + (v * W[i]) / 100, 0);
    const shift = c - cap;
    raw.forEach((v, i) => spark[i].push(r2(v + shift)));
  });
  const last = h.length - 1;
  return P.map((p, i) => {
    const change = spark[i][last];
    const volMult = r2(clamp(p.vm * (1 + 0.15 * Math.sin(0.3 * last + p.ph)), 0.2, 3.4));
    return {
      symbol: p.symbol, weight: W[i], change, spark: spark[i].filter((_, j) => j % 3 === 0 || j === last), ltp: r2(p.price * (1 + change / 100)),
      volume: Math.round(p.avg * Math.max(progress, 0.02) * volMult), avgVolume: Math.round(p.avg), volMult,
    };
  });
}

/* how many sample stocks are up / down at every slot, in one pass (same numbers as mockStocks).
   A stock's change at a slot depends only on the sector's value at that slot, so no history is needed. */
function mockBreadth(sector, series) {
  const base = STOCK_BASE[sector] || [];
  const P = base.map(([symbol]) => {
    const rnd = mulberry32(hashStr(symbol));
    return { beta: 0.6 + rnd() * 1.2, a: 0.5 + rnd() * 0.9, f: 0.5 + rnd() * 0.7, ph: rnd() * 6.28, w0: Math.pow(rnd() + 0.15, 2.2) * (rnd() < 0.3 ? 3 : 1) };
  });
  const sum = P.reduce((s, p) => s + p.w0, 0) || 1;
  const W = P.map((p) => r2((p.w0 / sum) * 100));
  const adv = [], dec = [];
  series.forEach((c, j) => {
    const t = j / 3;
    const raw = P.map((p) => c * p.beta + Math.min(1, t / 3) * p.a * Math.sin(p.f * t + p.ph));
    const shift = c - raw.reduce((s, v, i) => s + (v * W[i]) / 100, 0);
    let u = 0, d = 0;
    raw.forEach((v) => { const x = r2(v + shift); if (x > 0) u++; else if (x < 0) d++; });
    adv.push(u); dec.push(d);
  });
  return { adv, dec };
}

/* every sector gets a label, a colour and series of the same length (missing newest ticks repeat the last value) */
function normalize(data) {
  const base = (data || buildMock()).map((s) => ({ ...s, name: String(s.name), series: (s.series || []).slice(0, TIMES.length) }));
  const n = Math.max(1, ...base.map((s) => s.series.length));
  const fit = (arr) => { const a = arr.slice(0, TIMES.length); return a.length < n ? [...a, ...Array(n - a.length).fill(a[a.length - 1] ?? 0)] : a; };
  return base.map((s, k) => {
    const out = { ...s, label: s.label || labelOf(s.name), color: s.color || PALETTE[k % PALETTE.length], series: fit(s.series) };
    ["advancing", "declining", "unchanged"].forEach((key) => { if (Array.isArray(s[key])) out[key] = fit(s[key]); });
    return out;
  });
}

/* ------------------------------ sector performance cards ------------------------------ */

/* Font Awesome Free 6 icons (CC BY 4.0, fontawesome.com) as inline SVG, so the cards need no icon stylesheet */
const FA = {"chart":["0 0 512 512","M32 32c17.7 0 32 14.3 32 32l0 336c0 8.8 7.2 16 16 16l400 0c17.7 0 32 14.3 32 32s-14.3 32-32 32L80 480c-44.2 0-80-35.8-80-80L0 64C0 46.3 14.3 32 32 32zM160 224c17.7 0 32 14.3 32 32l0 64c0 17.7-14.3 32-32 32s-32-14.3-32-32l0-64c0-17.7 14.3-32 32-32zm128-64l0 160c0 17.7-14.3 32-32 32s-32-14.3-32-32l0-160c0-17.7 14.3-32 32-32s32 14.3 32 32zm64 32c17.7 0 32 14.3 32 32l0 96c0 17.7-14.3 32-32 32s-32-14.3-32-32l0-96c0-17.7 14.3-32 32-32zM480 96l0 224c0 17.7-14.3 32-32 32s-32-14.3-32-32l0-224c0-17.7 14.3-32 32-32s32 14.3 32 32z"],"sort":["0 0 576 512","M151.6 469.6C145.5 476.2 137 480 128 480s-17.5-3.8-23.6-10.4l-88-96c-11.9-13-11.1-33.3 2-45.2s33.3-11.1 45.2 2L96 365.7 96 64c0-17.7 14.3-32 32-32s32 14.3 32 32l0 301.7 32.4-35.4c11.9-13 32.2-13.9 45.2-2s13.9 32.2 2 45.2l-88 96zM320 480c-17.7 0-32-14.3-32-32s14.3-32 32-32l32 0c17.7 0 32 14.3 32 32s-14.3 32-32 32l-32 0zm0-128c-17.7 0-32-14.3-32-32s14.3-32 32-32l96 0c17.7 0 32 14.3 32 32s-14.3 32-32 32l-96 0zm0-128c-17.7 0-32-14.3-32-32s14.3-32 32-32l160 0c17.7 0 32 14.3 32 32s-14.3 32-32 32l-160 0zm0-128c-17.7 0-32-14.3-32-32s14.3-32 32-32l224 0c17.7 0 32 14.3 32 32s-14.3 32-32 32L320 96z"],"clock":["0 0 512 512","M464 256A208 208 0 1 1 48 256a208 208 0 1 1 416 0zM0 256a256 256 0 1 0 512 0A256 256 0 1 0 0 256zM232 120l0 136c0 8 4 15.5 10.7 20l96 64c11 7.4 25.9 4.4 33.3-6.7s4.4-25.9-6.7-33.3L280 243.2 280 120c0-13.3-10.7-24-24-24s-24 10.7-24 24z"],"pills":["0 0 576 512","M112 96c-26.5 0-48 21.5-48 48l0 112 96 0 0-112c0-26.5-21.5-48-48-48zM0 144C0 82.1 50.1 32 112 32s112 50.1 112 112l0 224c0 61.9-50.1 112-112 112S0 429.9 0 368L0 144zM554.9 399.4c-7.1 12.3-23.7 13.1-33.8 3.1L333.5 214.9c-10-10-9.3-26.7 3.1-33.8C360 167.7 387.1 160 416 160c88.4 0 160 71.6 160 160c0 28.9-7.7 56-21.1 79.4zm-59.5 59.5C472 472.3 444.9 480 416 480c-88.4 0-160-71.6-160-160c0-28.9 7.7-56 21.1-79.4c7.1-12.3 23.7-13.1 33.8-3.1L498.5 425.1c10 10 9.3 26.7-3.1 33.8z"],"city":["0 0 640 512","M480 48c0-26.5-21.5-48-48-48L336 0c-26.5 0-48 21.5-48 48l0 48-64 0 0-72c0-13.3-10.7-24-24-24s-24 10.7-24 24l0 72-64 0 0-72c0-13.3-10.7-24-24-24S64 10.7 64 24l0 72L48 96C21.5 96 0 117.5 0 144l0 96L0 464c0 26.5 21.5 48 48 48l256 0 32 0 96 0 160 0c26.5 0 48-21.5 48-48l0-224c0-26.5-21.5-48-48-48l-112 0 0-144zm96 320l0 32c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32c0-8.8 7.2-16 16-16l32 0c8.8 0 16 7.2 16 16zM240 416l-32 0c-8.8 0-16-7.2-16-16l0-32c0-8.8 7.2-16 16-16l32 0c8.8 0 16 7.2 16 16l0 32c0 8.8-7.2 16-16 16zM128 400c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32c0-8.8 7.2-16 16-16l32 0c8.8 0 16 7.2 16 16l0 32zM560 256c8.8 0 16 7.2 16 16l0 32c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32c0-8.8 7.2-16 16-16l32 0zM256 176l0 32c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32c0-8.8 7.2-16 16-16l32 0c8.8 0 16 7.2 16 16zM112 160c8.8 0 16 7.2 16 16l0 32c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32c0-8.8 7.2-16 16-16l32 0zM256 304c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32c0-8.8 7.2-16 16-16l32 0c8.8 0 16 7.2 16 16l0 32zM112 320l-32 0c-8.8 0-16-7.2-16-16l0-32c0-8.8 7.2-16 16-16l32 0c8.8 0 16 7.2 16 16l0 32c0 8.8-7.2 16-16 16zm304-48l0 32c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32c0-8.8 7.2-16 16-16l32 0c8.8 0 16 7.2 16 16zM400 64c8.8 0 16 7.2 16 16l0 32c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32c0-8.8 7.2-16 16-16l32 0zm16 112l0 32c0 8.8-7.2 16-16 16l-32 0c-8.8 0-16-7.2-16-16l0-32c0-8.8 7.2-16 16-16l32 0c8.8 0 16 7.2 16 16z"],"cubes":["0 0 576 512","M290.8 48.6l78.4 29.7L288 109.5 206.8 78.3l78.4-29.7c1.8-.7 3.8-.7 5.7 0zM136 92.5l0 112.2c-1.3 .4-2.6 .8-3.9 1.3l-96 36.4C14.4 250.6 0 271.5 0 294.7L0 413.9c0 22.2 13.1 42.3 33.5 51.3l96 42.2c14.4 6.3 30.7 6.3 45.1 0L288 457.5l113.5 49.9c14.4 6.3 30.7 6.3 45.1 0l96-42.2c20.3-8.9 33.5-29.1 33.5-51.3l0-119.1c0-23.3-14.4-44.1-36.1-52.4l-96-36.4c-1.3-.5-2.6-.9-3.9-1.3l0-112.2c0-23.3-14.4-44.1-36.1-52.4l-96-36.4c-12.8-4.8-26.9-4.8-39.7 0l-96 36.4C150.4 48.4 136 69.3 136 92.5zM392 210.6l-82.4 31.2 0-89.2L392 121l0 89.6zM154.8 250.9l78.4 29.7L152 311.7 70.8 280.6l78.4-29.7c1.8-.7 3.8-.7 5.7 0zm18.8 204.4l0-100.5L256 323.2l0 95.9-82.4 36.2zM421.2 250.9c1.8-.7 3.8-.7 5.7 0l78.4 29.7L424 311.7l-81.2-31.1 78.4-29.7zM523.2 421.2l-77.6 34.1 0-100.5L528 323.2l0 90.7c0 3.2-1.9 6-4.8 7.3z"],"up":["0 0 384 512","M214.6 41.4c-12.5-12.5-32.8-12.5-45.3 0l-160 160c-12.5 12.5-12.5 32.8 0 45.3s32.8 12.5 45.3 0L160 141.2 160 448c0 17.7 14.3 32 32 32s32-14.3 32-32l0-306.7L329.4 246.6c12.5 12.5 32.8 12.5 45.3 0s12.5-32.8 0-45.3l-160-160z"],"down":["0 0 384 512","M169.4 470.6c12.5 12.5 32.8 12.5 45.3 0l160-160c12.5-12.5 12.5-32.8 0-45.3s-32.8-12.5-45.3 0L224 370.8 224 64c0-17.7-14.3-32-32-32s-32 14.3-32 32l0 306.7L54.6 265.4c-12.5-12.5-32.8-12.5-45.3 0s-12.5 32.8 0 45.3l160 160z"],"info":["0 0 512 512","M256 512A256 256 0 1 0 256 0a256 256 0 1 0 0 512zm0-384c13.3 0 24 10.7 24 24l0 112c0 13.3-10.7 24-24 24s-24-10.7-24-24l0-112c0-13.3 10.7-24 24-24zM224 352a32 32 0 1 1 64 0 32 32 0 1 1 -64 0z"],"layers":["0 0 576 512","M264.5 5.2c14.9-6.9 32.1-6.9 47 0l218.6 101c8.5 3.9 13.9 12.4 13.9 21.8s-5.4 17.9-13.9 21.8l-218.6 101c-14.9 6.9-32.1 6.9-47 0L45.9 149.8C37.4 145.8 32 137.3 32 128s5.4-17.9 13.9-21.8L264.5 5.2zM476.9 209.6l53.2 24.6c8.5 3.9 13.9 12.4 13.9 21.8s-5.4 17.9-13.9 21.8l-218.6 101c-14.9 6.9-32.1 6.9-47 0L45.9 277.8C37.4 273.8 32 265.3 32 256s5.4-17.9 13.9-21.8l53.2-24.6 152 70.2c23.4 10.8 50.4 10.8 73.8 0l152-70.2zm-152 198.2l152-70.2 53.2 24.6c8.5 3.9 13.9 12.4 13.9 21.8s-5.4 17.9-13.9 21.8l-218.6 101c-14.9 6.9-32.1 6.9-47 0L45.9 405.8C37.4 401.8 32 393.3 32 384s5.4-17.9 13.9-21.8l53.2-24.6 152 70.2c23.4 10.8 50.4 10.8 73.8 0z"]};
const FaI = ({ k }) => {
  const [vb, d] = FA[k] || FA.chart;
  const [, , w, h] = vb.split(" ").map(Number);
  return (
    <svg className="sp-fa" viewBox={vb} style={{ width: `${(w / h).toFixed(4)}em` }} fill="currentColor" aria-hidden="true">
      {(Array.isArray(d) ? d : [d]).map((p, i) => <path key={i} d={p} />)}
    </svg>
  );
};
/* the same 6-tier banding rule as the shared HTML: 3 green tiers, then amber / orange / red for falls */
function spTier(p) {
  if (p >= 0) return p <= 0.25 ? "p1" : p <= 0.70 ? "p2" : "p3";
  const abs = Math.abs(p);
  return abs <= 0.25 ? "n1" : abs <= 0.70 ? "n2" : "n3";
}

/* ISO time -> "10:17:42 AM" in India time */
const clockIST = (iso) => {
  try { return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true }).format(new Date(iso)).toUpperCase(); }
  catch (e) { return ""; }
};

/* live clock in India time; ticks on its own so the page does not re-render every second */
function Clock() {
  const fmt = () => {
    try { return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true }).format(new Date()).toUpperCase(); }
    catch (e) { return new Date().toLocaleTimeString(); }
  };
  const [t, setT] = useState(fmt);
  useEffect(() => { const id = setInterval(() => setT(fmt()), 1000); return () => clearInterval(id); }, []);
  return <span className="sx-clock" title="India Standard Time">{t} IST</span>;
}

/* ------------------------------ Sector Flux board (the original Sector Flux component, kept as it is) ------------------------------
   Wrapped in its own scope so its names do not clash with the rest of the page. It owns its own range and
   reports it through onTimeChange, which is what the Sector performance tiles at the top of the page follow.
   It no longer shares a timeline with Sector Scope: that board keeps its own. (syncCursor is still accepted
   for any caller that does want to drive it from outside.) */
const SectorFluxBoard = (() => {
/* ──────────────────────────────────────────────────────────────
   SECTOR FLUX · NSE India intraday sector performance
   Zero dependencies besides React.

   Usage:  <SectorScope />                      (mock data)
           <SectorScope data={liveData} />      (your feed)

   Optional props
     loading       true while the feed is being fetched (shows a skeleton)
     error         message string when the fetch failed (shows a retry card)
     onRetry       called when the user presses Retry
     replayMs      milliseconds per bar while "Replay day" plays (default 1000, i.e. one
                   new bar every second, like a live market; use 300 for a fast replay)
   An empty `data` array shows a "no data yet" card.
   Bar size, sort, view and the sector list choice are remembered in the browser.

   data shape: [{ name: "BANK", color: "#4f46e5",
                  series: [0.12, 0.18, ...] }]   // % change vs prev close,
   one value per 5-min slot starting 09:15 (max 76 slots → 15:30).
   series.length - 1 is treated as the latest tick.

   Optional stock counts (the "Stocks" line in Breadth): add two arrays of the same
   length as `series` to every sector
     advancing: [6, 7, ...]     // stocks of the sector that are up vs prev close
     declining: [4, 3, ...]     // stocks of the sector that are down vs prev close
   The page adds them up over all sectors at the selected end time.
   ────────────────────────────────────────────────────────────── */

const TIMES = Array.from({ length: 76 }, (_, i) => {
  const m = 555 + i * 5;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
});

const LAST = TIMES.length - 1;
const TFS = [["5M", 1], ["10M", 2], ["15M", 3], ["30M", 6], ["1H", 12]]; // label, size in 5-min slots

const SECTORS = [
  ["CAPGOODS", "#f08a24", 0.012, 0.16], ["FINANCE", "#9333ea", 0.008, 0.14],
  ["POWER", "#ea580c", -0.01, 0.2], ["METAL", "#0d9488", 0.02, 0.24],
  ["INFRA", "#f59e0b", 0.006, 0.15], ["PHARMA", "#2563eb", -0.004, 0.12],
  ["CONSUMER", "#eab308", 0.004, 0.1], ["CEMENT", "#64748b", -0.012, 0.13],
  ["HEALTHCARE", "#0891b2", 0.002, 0.11], ["AUTO", "#e11d48", 0.015, 0.17],
  ["BANK", "#4f46e5", 0.01, 0.15], ["IT", "#7c3aed", -0.02, 0.18],
  ["FMCG", "#16a34a", -0.006, 0.08], ["REALTY", "#db2777", 0.018, 0.26],
  ["ENERGY", "#d97706", -0.008, 0.19], ["MEDIA", "#c026d3", -0.016, 0.22],
  ["TELECOM", "#0284c7", 0.005, 0.12], ["OIL & GAS", "#b45309", -0.003, 0.16],
];

function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SAMPLE_STOCKS = 225;

function buildMock(latest = LAST) {
  const r = rng(2610), r2 = rng(777);
  // 225 sample stocks shared out over the sectors
  const w = SECTORS.map(() => 0.5 + r2()), tw = w.reduce((a, b) => a + b, 0);
  const sizes = w.map((x) => Math.max(4, Math.floor((SAMPLE_STOCKS * x) / tw)));
  sizes[0] += SAMPLE_STOCKS - sizes.reduce((a, b) => a + b, 0);
  return SECTORS.map(([name, color, bias, vol], k) => {
    let v = (r() - 0.5) * 1.2;
    const series = [];
    for (let k = 0; k <= latest; k++) { v += (r() - 0.5) * vol * 0.5 + bias / 3; series.push(+v.toFixed(2)); }
    // sample stock counts: more of the sector's stocks are up when the sector is up
    const n = sizes[k];
    const advancing = [], declining = [];
    series.forEach((x) => {
      const u = Math.round(n * (0.03 + r2() * 0.06));
      const share = Math.min(0.92, Math.max(0.08, 0.5 + x * 0.4 + (r2() - 0.5) * 0.08));
      const a = Math.round((n - u) * share);
      advancing.push(a); declining.push(n - u - a);
    });
    return { name, color, series, advancing, declining };
  });
}

const fnum = (n) => Math.round(n).toLocaleString("en-IN");
const adRatio = (a, d) => (d === 0 ? (a > 0 ? "∞" : "–") : (a / d).toFixed(2));

// performance % = interval change (value now - value at range start) divided by the 09:15 value (base floored at 0.10% to avoid blow-ups)
const perfSeries = (series, from = 0) => {
  const base = series[from] ?? 0, den = Math.max(Math.abs(series[0] ?? 0), 0.1);
  return series.map((v) => +(((v - base) / den) * 100).toFixed(1));
};
const fmtP = (v) => {
  if (v == null) return "—";
  if (Math.abs(v) > 500) return v > 0 ? "+500%" : "-500%";
  const t = v.toFixed(1);
  return Number(t) === 0 ? "0.0%" : `${v > 0 ? "+" : ""}${t}%`;
};
// slot indexes shown for a timeframe: every `step` slots, always ending on the latest one
const pick = (last, step, first = 0) => {
  const a = [];
  for (let i = first; i <= last; i += step) a.push(i);
  if (last >= 0 && a[a.length - 1] !== last) a.push(last);
  return a;
};
const fmt = (v) => {
  if (v == null) return "—";
  const t = v.toFixed(2);
  return Number(t) === 0 ? "0.00%" : `${v > 0 ? "+" : ""}${t}%`;
};
const tone = (v) => (v == null || Math.abs(v) < 0.005 ? "flat" : v > 0 ? "up" : "dn");
const toneP = (v) => (v == null || Math.abs(v) < 0.05 ? "flat" : v > 0 ? "up" : "dn");
const strength = (v) => Math.max(5, Math.min(100, Math.round(50 + v * 20)));

/* ───────── charts ───────── */

function Spark({ values, w = 120, h = 34, tf = 1, from = 0 }) {
  const vs = values.slice(from);
  const lo = Math.min(0, ...vs), hi = Math.max(0, ...vs), span = hi - lo || 1;
  const den = Math.max(1, values.length - 1 - from);
  const x = (i) => (Math.max(0, i - from) / den) * (w - 4) + 2;
  const y = (v) => 3 + ((hi - v) / span) * (h - 6);
  const idx = pick(values.length - 1, tf, from);
  const d = idx.map((k, j) => `${j ? "L" : "M"}${x(k).toFixed(1)} ${y(values[k]).toFixed(1)}`).join(" ");
  const last = values[values.length - 1] ?? 0;
  const c = last >= 0 ? "var(--up)" : "var(--dn)";
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <line x1="0" x2={w} y1={y(0)} y2={y(0)} stroke="var(--line)" strokeDasharray="2 3" />
      <path d={d} fill="none" stroke={c} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
      {values.length > 0 && <circle cx={x(values.length - 1)} cy={y(last)} r="2.4" fill={c} />}
    </svg>
  );
}

// monotone cubic curve: smooth, never overshoots the data
const mono = (pts) => {
  const n = pts.length, f = (p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
  if (n < 3) return pts.map((p, i) => `${i ? "L" : "M"}${f(p)}`).join(" ");
  const dx = [], m = [], t = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = pts[i + 1][0] - pts[i][0]; m[i] = (pts[i + 1][1] - pts[i][1]) / dx[i]; }
  t[0] = m[0]; t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const a = t[i] / m[i], b = t[i + 1] / m[i], h = a * a + b * b;
    if (h > 9) { const k = 3 / Math.sqrt(h); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
  }
  let d = `M${f(pts[0])}`;
  for (let i = 0; i < n - 1; i++) {
    const c = dx[i] / 3;
    d += ` C${(pts[i][0] + c).toFixed(1)} ${(pts[i][1] + t[i] * c).toFixed(1)} ${(pts[i + 1][0] - c).toFixed(1)} ${(pts[i + 1][1] - t[i + 1] * c).toFixed(1)} ${f(pts[i + 1])}`;
  }
  return d;
};

// a "nice" axis step (1, 2 or 5 times a power of ten) that gives about n gridlines
const niceStep = (range, n = 5) => {
  const raw = range / n, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / mag;
  return (f <= 1.5 ? 1 : f <= 3 ? 2 : f <= 7 ? 5 : 10) * mag;
};

function Chart({ chg, pf, k, cursor, from, tf, hover, setHover }) {
  const uid = useId().replace(/:/g, "");
  const box = useRef();
  const [sz, setSz] = useState({ w: 960, h: 440 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSz({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSz({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  const W = Math.max(300, sz.w), H = Math.max(300, sz.h);
  const P = W < 560 ? { l: 58, r: 72, t: 34, b: 34 } : { l: 72, r: 86, t: 38, b: 38 };
  const pw = W - P.l - P.r;
  const idx = pick(cursor, tf, from);
  const v = idx.map((i) => chg[i]);
  const min = Math.min(0, ...v), max = Math.max(0, ...v);
  const step = niceStep(max - min || 1, Math.min(8, Math.max(4, Math.round((H - P.t - P.b) / 90))));
  const lo = Math.floor(min / step - 0.12) * step, hi = Math.ceil(max / step + 0.12) * step;
  const ticks = [];
  for (let t = lo; t <= hi + step / 1000; t += step) ticks.push(+t.toFixed(6));
  /* Performance % has its own scale on the right, with the same number of gridlines, so both lines use the
     full height and each axis reads its own line */
  const pv = idx.map((i) => pf[i] ?? 0);
  const pmin = Math.min(0, ...pv), pmax = Math.max(0, ...pv);
  const below = ticks.filter((t) => t < 0).length, above = ticks.filter((t) => t > 0).length;
  const need = Math.max(above ? pmax / above : 0, below ? -pmin / below : 0, 1e-6);
  const mag = 10 ** Math.floor(Math.log10(need));
  const pstep = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((v) => v >= need - 1e-9);   // smallest nice step that fits
  const pAt = (t) => (t / step) * pstep;                 // right-axis value on the same gridline
  const yP = (n) => y((n / pstep) * step);
  // every label on an axis uses the same number of decimals
  const stepR = pstep;
  const decL = step >= 1 ? 0 : step >= 0.1 ? 1 : 2, decR = stepR >= 10 ? 0 : stepR >= 1 ? 1 : 2;
  const sg = (t, d) => `${t > 0 ? "+" : ""}${t.toFixed(d)}%`;
  const span = Math.max(1, cursor - from);
  const x = (i) => P.l + ((i - from) / span) * pw;
  const y = (n) => P.t + ((hi - n) / (hi - lo)) * (H - P.t - P.b);
  const line = mono(idx.map((i, j) => [x(i), y(v[j])]));
  const pline = mono(idx.map((i, j) => [x(i), yP(pv[j])]));
  const area = `${line} L${x(idx[idx.length - 1])} ${y(0)} L${x(from)} ${y(0)} Z`;
  // time axis: the bar times when there are few bars, otherwise round clock times
  const maxLab = Math.max(2, Math.floor(pw / 86));
  let xt = idx;
  if (idx.length > maxLab) {
    const spanMin = (cursor - from) * 5;
    const xs = [5, 10, 15, 30, 60, 120].find((m) => spanMin / m <= maxLab) ?? 120;
    xt = [];
    for (let i = from; i <= cursor; i++) if ((555 + i * 5) % xs === 0) xt.push(i);
    if (!xt.length || (xt[0] - from) * 5 >= xs * 0.6) xt = [from, ...xt];
  }
  const last = v[v.length - 1], lc = last >= 0 ? "var(--up)" : "var(--dn)";
  const hov = hover != null, h = hover ?? cursor;
  const onMove = (e) => {
    const bx = e.currentTarget.getBoundingClientRect();
    const t = Math.max(from, Math.min(cursor, from + Math.round(((e.clientX - bx.left - P.l) / pw) * span)));
    setHover(idx.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a)));
  };
  const tv = hov ? h : cursor, tc = hov ? "var(--ink)" : lc, yy = y(chg[tv]), yp = yP(pf[tv] ?? 0);
  const ca = `ca${uid}`, cb = `cb${uid}`, gu = `gu${uid}`, gd = `gd${uid}`;
  return (
    <div className="cbox" ref={box}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="cx" onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img" aria-label="Change % and performance % over time">
        <defs>
          <clipPath id={ca}><rect x={P.l} y={P.t} width={pw} height={Math.max(0, y(0) - P.t)} /></clipPath>
          <clipPath id={cb}><rect x={P.l} y={y(0)} width={pw} height={Math.max(0, H - P.b - y(0))} /></clipPath>
          <linearGradient id={gu} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--up)" stopOpacity=".26" /><stop offset="1" stopColor="var(--up)" stopOpacity=".02" /></linearGradient>
          <linearGradient id={gd} x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="var(--dn)" stopOpacity=".26" /><stop offset="1" stopColor="var(--dn)" stopOpacity=".02" /></linearGradient>
        </defs>
        <rect x={P.l} y={P.t} width={pw} height={H - P.t - P.b} rx="10" fill="var(--plot)" />
        {xt.map((i) => <line key={`g${i}`} x1={x(i)} x2={x(i)} y1={P.t} y2={H - P.b} stroke="var(--line)" strokeDasharray="2 5" />)}
        {ticks.map((t) => (
          <g key={t}>
            {t !== 0 && <line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} stroke="var(--line)" />}
            <text x={P.l - 12} y={y(t) + 4} textAnchor="end" className="ax l">{t === 0 ? "0" : sg(t, decL)}</text>
            <text x={W - P.r + 12} y={y(t) + 4} className="ax r2">{t === 0 ? "0" : sg(pAt(t), decR)}</text>
          </g>
        ))}
        {xt.map((i) => !(hov && Math.abs(x(i) - x(h)) < 36) && <text key={`t${i}`} x={x(i)} y={H - 12} textAnchor="middle" className="ax">{TIMES[i]}</text>)}
        <line x1={P.l} x2={W - P.r} y1={y(0)} y2={y(0)} stroke="var(--ink-2)" strokeOpacity=".5" />
        <text x={W < 560 ? 6 : P.l - 12} y={18} textAnchor={W < 560 ? "start" : "end"} className="axt">Change</text>
        <text x={W - 6} y={18} textAnchor="end" className="axt acc">Performance</text>
        {v.length > 1 && <>
          <path d={area} fill={`url(#${gu})`} clipPath={`url(#${ca})`} />
          <path d={area} fill={`url(#${gd})`} clipPath={`url(#${cb})`} />
          <path className="lnu" d={line} fill="none" stroke="var(--up)" strokeWidth="2.8" strokeLinejoin="round" strokeLinecap="round" clipPath={`url(#${ca})`} />
          <path className="lnd" d={line} fill="none" stroke="var(--dn)" strokeWidth="2.8" strokeLinejoin="round" strokeLinecap="round" clipPath={`url(#${cb})`} />
          <path className="lnp" d={pline} fill="none" stroke="var(--acc)" strokeWidth="2.2" strokeDasharray="7 5" strokeLinejoin="round" strokeLinecap="round" />
        </>}
        <circle className="pulse" cx={x(cursor)} cy={y(chg[cursor])} r="6" stroke={lc} />
        <circle cx={x(cursor)} cy={y(chg[cursor])} r="6" fill="var(--card)" stroke={lc} strokeWidth="3" />
        <circle cx={x(cursor)} cy={yP(pf[cursor] ?? 0)} r="4.5" fill="var(--card)" stroke="var(--acc)" strokeWidth="2.5" />
        <g>
          <rect x="3" y={yy - 11} width={P.l - 7} height="22" rx="5" fill={tc} /><text x={3 + (P.l - 7) / 2} y={yy + 4} textAnchor="middle" className="pill-t">{fmt(chg[tv])}</text>
          <rect x={W - P.r + 4} y={yp - 11} width={P.r - 7} height="22" rx="5" fill="var(--acc)" /><text x={W - P.r + 4 + (P.r - 7) / 2} y={yp + 4} textAnchor="middle" className="pill-t">{fmtP(pf[tv])}</text>
        </g>
        {hov && <>
          <line x1={x(h)} x2={x(h)} y1={P.t} y2={H - P.b} stroke="var(--ink-2)" strokeOpacity=".4" strokeDasharray="3 3" />
          <circle cx={x(h)} cy={y(chg[h])} r="6" fill="var(--card)" stroke="var(--ink)" strokeWidth="3" />
          <circle cx={x(h)} cy={yP(pf[h] ?? 0)} r="4.5" fill="var(--card)" stroke="var(--acc)" strokeWidth="2.5" />
          <g transform={`translate(${Math.min(Math.max(x(h), 28), W - 28)} ${H - P.b + 8})`}><rect x="-28" width="56" height="22" rx="6" fill="var(--ink)" /><text y="15" textAnchor="middle" className="tip-t">{TIMES[h]}</text></g>
        </>}
      </svg>
    </div>
  );
}

function Detail({ sel, rows, cursor, total, tf, from, onClose, onNav, onPick, showList, onToggleList }) {
  const [hover, setHover] = useState(null);
  const closeRef = useRef();
  useEffect(() => { closeRef.current?.focus(); }, []);
  const h = hover ?? cursor;
  const pf = sel.perfS;
  const chgS = sel.series.map((v) => +(v - sel.start).toFixed(2));
  const k = 100 / Math.max(Math.abs(sel.series[0]), 0.1);
  const slots = Array.from({ length: cursor - from + 1 }, (_, i) => from + i);
  const ranks = useMemo(() => {
    const out = [];
    for (let i = from; i <= cursor; i++) {
      const mine = sel.series[i] - sel.start;
      out[i] = 1 + rows.filter((o) => o.name !== sel.name && (o.series[i] ?? 0) - o.start > mine + 1e-9).length;
    }
    return out;
  }, [rows, sel, from, cursor]);
  const rk = slots.map((i) => ranks[i]);
  const hiSlot = slots.reduce((a, i) => (chgS[i] > chgS[a] ? i : a), from);
  const loSlot = slots.reduce((a, i) => (chgS[i] < chgS[a] ? i : a), from);
  const loV = chgS[loSlot], hiV = chgS[hiSlot], rngV = hiV - loV || 1;
  const pos = ((chgS[cursor] - loV) / rngV) * 100, spos = ((0 - loV) / rngV) * 100;
  const mx = Math.max(0.01, ...rows.map((r) => Math.abs(r.chg)));
  useEffect(() => { document.querySelector(".sr.on")?.scrollIntoView({ block: "nearest" }); }, [sel.name]);
  const cells = [
    ["Change", fmt(chgS[h]), tone(chgS[h]), `${fmt(sel.start)} → ${fmt(sel.series[h])}`],
    ["Performance", fmtP(pf[h]), toneP(pf[h]), `base ${TIMES[0]} ${fmt(sel.series[0])}`],
    ["Rank", `#${ranks[h]}`, "", `best #${Math.min(...rk)}, worst #${Math.max(...rk)}`],
  ];
  return (
    <>
      <div className="dh">
        <div className="who">
          <SectorLogo name={sel.name} className="avatar" />
          <div><h2>{sel.name}</h2></div>
          
        </div>
        <div className="dnav">
          <button className="tgl" aria-pressed={showList} onClick={onToggleList} aria-label={showList ? "Hide the sector list" : "Show the sector list"} title={showList ? "Hide the sector list" : "Show the sector list"}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">{showList && <rect x="15" y="4" width="6" height="16" rx="2" fill="currentColor" fillOpacity=".25" stroke="none" />}<rect x="3" y="4" width="18" height="16" rx="3" /><path d="M15 4v16" /></svg>
          </button>
          <button className="x" onClick={() => onNav(-1)} aria-label="Previous sector in the list" title="Previous in the list (←)">‹</button>
          <b className="rk mono">#{sel.rk}<small>of {total}</small></b>
          <button className="x" onClick={() => onNav(1)} aria-label="Next sector in the list" title="Next in the list (→)">›</button>
          <button className="x" ref={closeRef} onClick={onClose} aria-label="Close">✕</button>
        </div>
      </div>
      <div className={`wbody ${showList ? "" : "nolist"}`}>
        <div className="wmain">
          <section className="chartcard">
            <div className="strip">
              {cells.map(([label, val, t, sub]) => (
                <div key={label} className="sc" title={`${label}: ${val} (${sub})`}><b className={`mono ${t}`}>{val}</b><span className="st"><em>{label}</em><small>{sub}</small></span></div>
              ))}

            </div>
            <Chart chg={chgS} pf={pf} k={k} cursor={cursor} from={from} tf={tf} hover={hover} setHover={setHover} />
            <div className="foot">
              <div className="fend"><span>Lowest</span><b className={`mono ${tone(loV)}`}>{fmt(loV)}</b><small>at {TIMES[loSlot]}</small></div>
              <div className="frange">
                <span className="fm fm-s" style={{ left: `clamp(16px, ${spos}%, calc(100% - 16px))` }}>Start</span>
                <div className="gbar" style={{ "--z": `${spos}%` }}><i className="gs" style={{ left: `${spos}%` }} /><i className="gp" style={{ left: `${pos}%` }} /></div>
                <span className="fm fm-n" style={{ left: `clamp(38px, ${pos}%, calc(100% - 38px))` }}>Now {fmt(chgS[cursor])}</span>
              </div>
              <div className="fend r"><span>Highest</span><b className={`mono ${tone(hiV)}`}>{fmt(hiV)}</b><small>at {TIMES[hiSlot]}</small></div>
            </div>
          </section>
        </div>
        {showList && <aside className="wside" aria-label="Sector ranking">
          <div className="sh">Sectors<small>{TIMES[from]} to {TIMES[cursor]}</small></div>
          {rows.map((r, n) => (
            <button key={r.name} className={`sr ${r.name === sel.name ? "on" : ""}`} onClick={() => onPick(r.name)}>
              <span className="sn">{r.rk}</span>
              <SectorLogo name={r.name} className="tile sm" />
              <span className="smid"><b className="sname">{r.name}</b>
                <em className="db"><u className={tone(r.chg)} style={{ width: `${(Math.abs(r.chg) / mx) * 50}%`, [r.chg >= 0 ? "left" : "right"]: "50%" }} /></em></span>
              <span className="sval"><b className={`mono ${tone(r.chg)}`}>{fmt(r.chg)}</b><small className={`mono ${toneP(r.perf)}`}>{fmtP(r.perf)}</small></span>
            </button>
          ))}
        </aside>}
      </div>
    </>
  );
}

/* animates items to their new position when the order changes */
const dirOf = (e) => (e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0);

function useFlip(order, view, ms, resizeKey) {
  const nodes = useRef(new Map());
  const prev = useRef(new Map());
  const last = useRef({ order, view });
  useLayoutEffect(() => {
    const reorder = last.current.order !== order && last.current.view === view;
    last.current = { order, view };
    nodes.current.forEach((el, k) => {
      const now = { x: el.offsetLeft, y: el.offsetTop };
      const was = prev.current.get(k);
      if (reorder && was && (was.x !== now.x || was.y !== now.y)) {
        el.style.transition = "none";
        el.style.transform = `translate(${was.x - now.x}px, ${was.y - now.y}px)`;
        el.getBoundingClientRect();
        el.style.transition = `transform ${ms}ms cubic-bezier(.2,.8,.2,1)`;
        el.style.transform = "";
        setTimeout(() => { el.style.transition = ""; }, ms + 50);
      }
      prev.current.set(k, now);
    });
  }, [order, view, ms, resizeKey]);
  const cbs = useRef(new Map());
  return (k) => {
    let f = cbs.current.get(k);
    if (!f) { f = (el) => { if (el) nodes.current.set(k, el); else { nodes.current.delete(k); prev.current.delete(k); } }; cbs.current.set(k, f); }
    return f;
  };
}

/* ───────── market tone, rotation calls, heatmap ───────── */

// relative strength = change since range start minus the average of all sectors;
// momentum = how much that relative strength moved over the last `win` slots
const flowAt = (sectors, from, i, win) => {
  const lo = Math.max(from, i - win);
  const at = (j) => {
    const c = sectors.map((s) => (s.series[j] ?? 0) - (s.series[from] ?? 0));
    const avg = c.reduce((a, b) => a + b, 0) / Math.max(1, c.length);
    return c.map((v) => v - avg);
  };
  const now = at(i), then = at(lo);
  return now.map((rs, k) => ({ rs, mom: rs - then[k] }));
};
const toneOf = (adv, dec, n) => (adv >= n * 0.66 ? ["Broad strength", "up"] : dec >= n * 0.66 ? ["Broad weakness", "dn"]
  : adv > dec ? ["Mild risk-on", "up"] : dec > adv ? ["Mild risk-off", "dn"] : ["Mixed tape", "flat"]);
// the sector that climbed the most places (ties: stronger momentum), and the one that fell the most
const rotIn = (rows) => rows.reduce((a, b) => (b.rot > a.rot || (b.rot === a.rot && b.mom > a.mom) ? b : a), rows[0]);
const rotOut = (rows) => rows.reduce((a, b) => (b.rot < a.rot || (b.rot === a.rot && b.mom < a.mom) ? b : a), rows[0]);
const rotTxt = (r) => (r.rot > 0 ? `▲${r.rot} place${r.rot > 1 ? "s" : ""}` : r.rot < 0 ? `▼${-r.rot} place${r.rot < -1 ? "s" : ""}` : "rank steady");

function Heat({ rows, from, cursor, onOpen }) {
  const cols = [];
  for (let i = from; i < cursor; i += 6) cols.push([i, Math.min(cursor, i + 6)]);
  const val = (r, [a, b]) => (r.series[b] ?? 0) - (r.series[a] ?? 0);
  const mx = Math.max(0.01, ...rows.flatMap((r) => cols.map((c) => Math.abs(val(r, c)))));
  const look = (v) => {
    const p = Math.round(10 + Math.min(1, Math.abs(v) / mx) * 80);
    if (Math.abs(v) < 0.005) return { background: "var(--pn2)", color: "var(--ink-3)" };
    return { background: `color-mix(in srgb, var(--${v > 0 ? "up" : "dn"}) ${p}%, var(--card))`, color: p > 55 ? "var(--on)" : "var(--ink)" };
  };
  return (
    <section className="card heat" aria-label="Sector flow heatmap">
      <div className="ch">
        <div><h2>Flow heatmap</h2><small>Change inside each 30-minute block, {TIMES[from]}–{TIMES[cursor]}. Stronger colour means a bigger move.</small></div>
        <span className="hkey"><em className="mono">{fmt(-mx)}</em><i /><em className="mono">{fmt(mx)}</em></span>
      </div>
      <div className="scroll">
        <div className="hg" style={{ gridTemplateColumns: `150px repeat(${cols.length}, minmax(56px,1fr)) 84px` }}>
          <span className="hh">Sector</span>
          {cols.map(([a]) => <span key={a} className="hh mono c">{TIMES[a]}</span>)}
          <span className="hh r">Total</span>
          {rows.map((r) => (
            <Fragment key={r.name}>
              <button className="hn" onClick={() => onOpen(r.name)}><SectorLogo name={r.name} className="tile sm" />{r.name}</button>
              {cols.map((c) => {
                const v = val(r, c);
                return <button key={c[0]} className="hc mono" style={look(v)} onClick={() => onOpen(r.name)} title={`${r.name} ${TIMES[c[0]]}–${TIMES[c[1]]}: ${fmt(v)}`}>{fmt(v).replace("%", "")}</button>;
              })}
              <span className={`ht mono ${tone(r.chg)}`}>{fmt(r.chg)}</span>
            </Fragment>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ───────── page ───────── */

const PREF_KEY = "sector-scope:prefs";
const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch { return {}; } };
const savePrefs = (p) => { try { localStorage.setItem(PREF_KEY, JSON.stringify(p)); } catch { /* storage unavailable */ } };
const SORTS = ["chg", "perf"];

function SectorScopeInner({ data, replayMs, onTimeChange, syncCursor }) {
  const [prefs] = useState(loadPrefs);
  const sectors = useMemo(() => {
    const base = (data ?? buildMock()).map((s) => ({ ...s, series: s.series.slice(0, TIMES.length) }));
    const n = Math.max(1, ...base.map((s) => s.series.length));
    // a sector that is missing the newest ticks repeats its last known value
    const fit = (arr) => { const a = arr.slice(0, TIMES.length); return a.length < n ? [...a, ...Array(n - a.length).fill(a[a.length - 1] ?? 0)] : a; };
    return base.map((s) => ({
      ...s, series: fit(s.series),
      ...(Array.isArray(s.advancing) && Array.isArray(s.declining) ? { advancing: fit(s.advancing), declining: fit(s.declining) } : {}),
    }));
  }, [data]);
  const latest = Math.max(...sectors.map((s) => s.series.length)) - 1;
  const [cursor, setCursor] = useState(latest);
  const [sort, setSort] = useState(SORTS.includes(prefs.sort) ? prefs.sort : "chg");
  const [view, setView] = useState(["grid", "heat"].includes(prefs.view) ? prefs.view : "table");
  const [open, setOpen] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [tf, setTf] = useState(TFS.some(([, n]) => n === prefs.tf) ? prefs.tf : 1);
  const [showList, setShowList] = useState(prefs.showList !== false);
  useEffect(() => { savePrefs({ sort, view, tf, showList }); }, [sort, view, tf, showList]);
  const [tlHover, setTlHover] = useState(null);
  const [from, setFrom] = useState(0);
  // a time that arrived FROM the page is not reported back to it: a late echo of an older time used to pull the
  // page back, which moved the other board, whose own late echo pulled it forward again -- forever
  // every time set from the page is remembered until this board has shown it; reporting it would only echo back
  // (a Set, not one value: two page moves can land in one render, and the older one must not be reported later)
  const echoRef = useRef(new Map());   // time -> when the page set it
  useEffect(() => {
    if (!onTimeChange) return;
    const now = Date.now();
    echoRef.current.forEach((at, v) => { if (now - at > 1500) echoRef.current.delete(v); });
    if (!playing && echoRef.current.has(cursor)) { echoRef.current.delete(cursor); return; }
    onTimeChange({ from, cursor, tf, playing });
  }, [from, cursor, tf, playing, onTimeChange]);
  // follow the shared timeline when Sector Scope's timeline moves
  const cursorRef = useRef(cursor);
  cursorRef.current = cursor;
  useEffect(() => {
    if (syncCursor == null) return;
    const sc = Math.max(0, Math.min(latest, syncCursor));
    if (sc === cursorRef.current) return;
    echoRef.current.set(sc, Date.now());
    setPlaying(false);
    setFrom((f) => Math.min(f, Math.max(0, sc - tf)));
    setCursor(sc);
  }, [syncCursor]); // eslint-disable-line
  const trackRef = useRef();
  const [tw, setTw] = useState(900);
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setTw(el.clientWidth));
    ro.observe(el); setTw(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const slotPx = Math.max(1, (tw - 24) / LAST);


  // time under the mouse pointer, snapped to the selected bar size
  const hoverTime = (e) => {
    const r = trackRef.current.getBoundingClientRect();
    const raw = ((e.clientX - r.left - 12) / (r.width - 24)) * LAST;
    setTlHover(Math.max(0, Math.min(LAST, Math.round(raw / tf) * tf)));
  };

  // tap anywhere on the timeline: the end point jumps to the nearest timeframe boundary
  const tapTime = (e) => {
    if (e.target.tagName === "INPUT") return;
    const r = trackRef.current.getBoundingClientRect();
    const raw = ((e.clientX - r.left - 12) / (r.width - 24)) * LAST;
    const snapped = Math.round(raw / tf) * tf;
    setPlaying(false);
    setCursor(Math.min(latest, Math.max(from + tf, snapped)));
  };
  const timer = useRef();

  const prevLatest = useRef(latest);
  useEffect(() => {
    // if the viewer was on the newest reading, follow the new one; otherwise stay where they are
    const was = prevLatest.current;
    setCursor((c) => (c >= was ? latest : Math.min(c, latest)));
    setFrom((f) => Math.min(f, Math.max(0, latest - 1)));
    prevLatest.current = latest;
  }, [latest]);

  useEffect(() => {
    if (!playing) return;
    timer.current = setInterval(() => setCursor((c) => Math.min(latest, c + tf)), replayMs);
    return () => clearInterval(timer.current);
  }, [playing, latest, tf, replayMs]);
  useEffect(() => { if (playing && cursor >= latest) setPlaying(false); }, [playing, cursor, latest]);

  useEffect(() => {
    const k = (e) => e.key === "Escape" && setOpen(null);
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);

  const rows = useMemo(() => {
    const r = sectors.map((s) => {
      const upto = s.series.slice(from, cursor + 1);
      const abs = s.series[cursor] ?? upto[upto.length - 1] ?? 0;
      const start = s.series[from] ?? 0;
      const raw = abs - start;
      const chg = +raw.toFixed(2);
      const perfS = perfSeries(s.series, from);
      const pc = Math.max(from, cursor - tf);
      return { ...s, perfS, perf: perfS[cursor] ?? 0, perfRaw: raw * (100 / Math.max(Math.abs(s.series[0]), 0.1)), raw, praw: (s.series[pc] ?? start) - start, abs, start, chg, rel: s.series.slice(0, cursor + 1).map((v) => v - start) };
    });
    const by = { chg: (a, b) => b.raw - a.raw, perf: (a, b) => b.perfRaw - a.perfRaw };
    // rank by change % (ties share a rank) now and one bar earlier, whatever the sort order is
    const rankOf = (key) => { const v = r.map(key); return v.map((x) => 1 + v.filter((y) => y > x + 1e-9).length); };
    const rkNow = rankOf((x) => x.raw), rkPrev = rankOf((x) => x.praw);
    r.forEach((x, i) => { x.rk = rkNow[i]; x.move = rkPrev[i] - rkNow[i]; });
    const win = Math.max(6, tf), wlo = Math.max(from, cursor - win);
    const rkWin = rankOf((x) => (x.series[wlo] ?? x.start) - x.start);
    const fl = flowAt(sectors, from, cursor, win);
    r.forEach((x, i) => { x.rot = rkWin[i] - rkNow[i]; x.mom = fl[i].mom; });
    r.sort(by[sort]);
    return r;
  }, [sectors, cursor, sort, from, tf]);

  const flip = useFlip(rows.map((r) => r.name).join(), view, playing ? Math.min(520, replayMs * 0.6) : 520, tw);
  useEffect(() => {
    const k = (e) => {
      if (!open || /INPUT|SELECT/.test(e.target.tagName) || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      const d = e.key === "ArrowRight" ? 1 : -1;
      setOpen(rows[(rows.findIndex((r) => r.name === open) + d + rows.length) % rows.length].name);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, rows]);

  const hasStocks = sectors.every((s) => Array.isArray(s.advancing) && Array.isArray(s.declining));
  const stkAdv = hasStocks ? sectors.reduce((a, s) => a + (s.advancing[cursor] ?? 0), 0) : 0;
  const stkDec = hasStocks ? sectors.reduce((a, s) => a + (s.declining[cursor] ?? 0), 0) : 0;
  const adv = rows.filter((r) => r.chg > 0).length;
  const dec = rows.filter((r) => r.chg < 0).length;
  const best = rows.reduce((a, b) => (b.chg > a.chg ? b : a), rows[0]);
  const worst = rows.reduce((a, b) => (b.chg < a.chg ? b : a), rows[0]);

  const cols = [0, 1, 2, 3, 4].map((k) => cursor - (4 - k) * tf);
  const sel = open && rows.find((r) => r.name === open);
  const win = Math.max(6, tf);
  const [toneW, toneT] = toneOf(adv, dec, rows.length);
  const inn = rotIn(rows), out = rotOut(rows);

  return (
    <div className="ss" role="region" aria-label="Sector Flux">
      <style>{css}</style>

      <section className="band" aria-label="Market summary">
        <div className="seg1">
          <div className="bhd"><span className="cap">Market breadth</span><span className={`ptag ${toneT}`}>{toneW}</span><small className="mono" title="Change of the leading sector minus change of the lagging sector">spread {(best.chg - worst.chg).toFixed(2)} pts</small></div>
          <div className="adt" role="group" aria-label="Market breadth">
            <span /><span className="adh" data-s="Adv." title="Advancing">Advancing</span><span className="adh rt" data-s="Dec." title="Declining">Declining</span><span className="adh r">A/D ratio</span>
            {[["Sectors", adv, dec], hasStocks && ["Stocks", stkAdv, stkDec]].filter(Boolean).map(([label, a, d], ri) => {
              const o = (k) => ({ "--o": (ri + 1) * 10 + k });
              const dir = a > d ? "up" : a < d ? "dn" : "";
              const tot = a + d || 1, pa = Math.round((a / tot) * 100), pd = 100 - pa;
              return (
                <Fragment key={label}>
                  {ri > 0 && <div className="adsp" style={{ "--o": ri * 10 + 9 }} />}
                  <span className="adl" style={o(0)}>{label}</span>
                  <span className="adn" data-l="Advancing" style={o(2)}><b className="mono up">{fnum(a)}</b><em className="mono">{pa}%</em></span>
                  
                  <span className="adn rt" data-l="Declining" style={o(4)}><b className="mono dn">{fnum(d)}</b><em className="mono">{pd}%</em></span>
                  <span className={`adr pill ${dir}`} style={o(1)} title={`${label}: advancing divided by declining`}><small className="adrl">A/D</small><b className={`mono ${dir}`}>{adRatio(a, d)}</b></span>
                  <div className="abar" style={o(5)} role="img" aria-label={`${label}: ${a} advancing, ${d} declining`}><u className="up" style={{ flex: a }} /><u className="dn" style={{ flex: d }} /></div>
                </Fragment>
              );
            })}
          </div>
        </div>
        {[["Leading", best], ["Lagging", worst]].map(([cap, r]) => (
          <button key={cap} className="seg1" onClick={() => setOpen(r.name)}>
            <span className="cap capi">
              <i className={cap === "Leading" ? "up" : "dn"} aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                  {cap === "Leading" ? <><path d="M3 17l6-6 4 4 8-8" /><path d="M15 7h6v6" /></> : <><path d="M3 7l6 6 4-4 8 8" /><path d="M15 17h6v-6" /></>}
                </svg>
              </i>{cap}
            </span>
            <span className="bmain"><SectorLogo name={r.name} className="tile sm2" /><b className="bname">{r.name}</b><span className={`mono big2 ${tone(r.chg)}`}>{fmt(r.chg)}</span></span>
            <span className="bsub"><small className="mono" title={`Exact performance: ${r.perf.toFixed(1)}%`}>{fmtP(r.perf)} performance</small></span>
          </button>
        ))}
        <div className="seg1 rotc">
          <span className="cap capi"><i className="acc" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M4 9h13l-4-4M20 15H7l4 4" /></svg></i>Rotation<small>last {win * 5} min</small></span>
          {[["In", inn, "up"], ["Out", out, "dn"]].map(([l, r, t]) => (
            <button key={l} className="rrow" onClick={() => setOpen(r.name)} title={`Rotating ${l.toLowerCase()}: ${r.name}, ${rotTxt(r)}`}>
              <em className={t}>{l}</em><SectorLogo name={r.name} className="tile sm2" /><b className="bname">{r.name}</b><small className={`mono ${t}`}>{rotTxt(r)}</small>
            </button>
          ))}
        </div>
      </section>

      <section className="desk" aria-label="Time controls">
        <div className="dline">
          <div className="dbar">
            <div className="tfsw tfs">
                {TFS.map(([l, n]) => (
                  <button key={l} aria-pressed={tf === n} onClick={() => {
                    setTf(n); setPlaying(false);
                    const nf = Math.min(Math.floor(from / n) * n, Math.max(0, Math.floor((latest - 1) / n) * n));
                    const nc = cursor >= latest ? latest : Math.min(latest, Math.ceil(cursor / n) * n);
                    setFrom(nf); setCursor(nc > nf ? nc : Math.min(latest, nf + n));
                  }}>{l}</button>
                ))}
              </div>
            <div className="ctrls">
              <div className="sortc">
                <span className="sortl">Sort by</span>
                <div className="seg txt" role="group" aria-label="Sort by">
                  <button aria-pressed={sort === "chg"} onClick={() => setSort("chg")} title={`Move from ${TIMES[from]} to ${TIMES[cursor]}, the range picked below, not the change since the previous close`}>Change %</button>
                  <button aria-pressed={sort === "perf"} onClick={() => setSort("perf")} aria-label="Performance %">Perf<span>ormance</span> %</button>
                </div>
              </div>
              <div className="seg" role="group" aria-label="View">
                <button aria-pressed={view === "table"} onClick={() => setView("table")} title="Table view" aria-label="Table view">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
                </button>
                <button aria-pressed={view === "grid"} onClick={() => setView("grid")} title="Card view" aria-label="Card view">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><rect x="4" y="4" width="6" height="6" rx="1.5" /><rect x="14" y="4" width="6" height="6" rx="1.5" /><rect x="4" y="14" width="6" height="6" rx="1.5" /><rect x="14" y="14" width="6" height="6" rx="1.5" /></svg>
                </button>
                <button aria-pressed={view === "heat"} onClick={() => setView("heat")} title="Heatmap view" aria-label="Heatmap view">
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><rect x="3" y="4" width="5" height="4" rx="1" /><rect x="9.5" y="4" width="5" height="4" rx="1" opacity=".55" /><rect x="16" y="4" width="5" height="4" rx="1" opacity=".3" /><rect x="3" y="10" width="5" height="4" rx="1" opacity=".4" /><rect x="9.5" y="10" width="5" height="4" rx="1" /><rect x="16" y="10" width="5" height="4" rx="1" opacity=".7" /><rect x="3" y="16" width="5" height="4" rx="1" opacity=".75" /><rect x="9.5" y="16" width="5" height="4" rx="1" opacity=".3" /><rect x="16" y="16" width="5" height="4" rx="1" /></svg>
                </button>
              </div>
            </div>
          </div>
          <div className="tl2" onMouseMove={hoverTime} onMouseLeave={() => setTlHover(null)}>
          <span className={`bub lo ${(cursor - from) * slotPx < 56 ? "tight" : ""}`} style={{ left: `calc(12px + (100% - 24px) * ${from / LAST})` }}>{TIMES[from]}</span>
          <span className={`bub hi ${(cursor - from) * slotPx < 56 ? "tight" : ""}`} style={{ left: `calc(12px + (100% - 24px) * ${cursor / LAST})` }}>{TIMES[cursor]}</span>
          {tlHover != null && <>
            <span className="hline" style={{ left: `calc(12px + (100% - 24px) * ${tlHover / LAST})` }} />
            <span className={`bub tip ${tlHover > latest ? "off" : ""}`} style={{ left: `calc(12px + (100% - 24px) * ${tlHover / LAST})` }}>{TIMES[tlHover]}</span>
          </>}
          <div className="dual" ref={trackRef} onClick={tapTime} style={{ "--f": `${(from / LAST) * 100}%`, "--p": `${(cursor / LAST) * 100}%`, "--a": `${(latest / LAST) * 100}%` }}>
            <input className="lo" type="range" min="0" max={LAST} step="1" value={from} aria-label="Range start time"
              style={{ zIndex: from >= cursor - tf && cursor >= latest ? 4 : 2 }}
              onKeyDown={(e) => { const d = dirOf(e); if (!d) return; e.preventDefault(); setPlaying(false); setFrom((f) => Math.max(0, Math.min(f + d * tf, Math.floor((cursor - 1) / tf) * tf))); }}
              onChange={(e) => { setPlaying(false); setFrom(Math.max(0, Math.min(Math.round(+e.target.value / tf) * tf, Math.floor((cursor - 1) / tf) * tf))); }} />
            <input className="hi" type="range" min="0" max={LAST} step="1" value={cursor} aria-label="Range end time" style={{ zIndex: 3 }}
              onKeyDown={(e) => { const d = dirOf(e); if (!d) return; e.preventDefault(); setPlaying(false); setCursor((c) => Math.min(latest, Math.max(Math.min(latest, from + tf), d > 0 ? (Math.floor(c / tf) + 1) * tf : (Math.ceil(c / tf) - 1) * tf))); }}
              onChange={(e) => { setPlaying(false); setCursor(Math.min(latest, Math.max(Math.round(+e.target.value / tf) * tf, from + tf))); }} />
          </div>
          <div className="ticks" aria-hidden="true" onClick={tapTime}>
            {TIMES.map((t, i) => {
              const inR = i >= from && i <= cursor;
              if (!(inR ? (i - from) % tf === 0 || i === cursor : i % tf === 0)) return null;
              const end = i === from || i === cursor;
              const cls = [end && "on", inR ? "in" : "out", i > latest && "off", i % 6 === 0 && "maj"].filter(Boolean).join(" ");
              return <span key={t} style={{ "--i": i }} className={cls}><s /></span>;
            })}
          </div>
          </div>
          <div className="dact">
            {(from > 0 || cursor < latest) && <button className="btn" title={`Back to the whole day, ${TIMES[0]} to ${TIMES[latest]}`} onClick={() => { setPlaying(false); setFrom(0); setCursor(latest); }}>Full day</button>}
            <button className="btn go" onClick={() => { if (cursor >= latest) setCursor(Math.min(latest, from + tf)); setPlaying((p) => !p); }}>{playing ? "Pause replay" : "Replay day"}</button>
          </div>
        </div>
      </section>

      {view === "heat" ? <Heat rows={rows} from={from} cursor={cursor} onOpen={setOpen} /> : view === "table" ? (
        <section className="card tbl" aria-label="Sector table">
          <div className="scroll">
            <div className="tr th">
              <span title="Rank by change %">Rank</span><span>Sector</span>
              {cols.map((i) => <span key={i} className={`mono t ${i === cursor ? "cur" : ""}`}>{i >= from ? TIMES[i] : "—"}</span>)}
              <span>Strength</span><span className="r" title={`Performance vs the ${TIMES[0]} value`}>Perf %</span><span className="r" title={`Change ${TIMES[from]}–${TIMES[cursor]}`}>Change</span><span className="r" title={`Value at ${TIMES[from]}`}>Start</span>
            </div>
            {rows.map((r, n) => (
              <button key={r.name} ref={flip(r.name)} className="tr row" aria-label={`${r.name}, rank ${r.rk}, change ${fmt(r.chg)}, performance ${fmtP(r.perf)}. Open details`} onClick={() => setOpen(r.name)}>
                <span className="no"><b>{r.rk}</b>{r.move !== 0 && <i className={`mv ${r.move > 0 ? "up" : "dn"}`}>{r.move > 0 ? "▲" : "▼"}{Math.abs(r.move)}</i>}</span>
                <span className="nm"><SectorLogo name={r.name} className="tile" />{r.name}</span>
                {cols.map((i) => {
                  const v = i >= from ? r.series[i] : null;
                  return <span key={i} className={`mono t ${tone(v)} ${i === cursor ? "cur" : ""}`}>{fmt(v)}</span>;
                })}
                <span className="str"><em><u className={tone(r.chg)} style={{ width: `${strength(r.chg)}%` }} /></em><b className="mono">{strength(r.chg)}%</b></span>
                <span className="r"><b title={`Base ${TIMES[0]}: ${fmt(r.series[0])}, exact ${r.perf.toFixed(1)}%`} className={`badge mono ${toneP(r.perf)}`}>{fmtP(r.perf)}</b></span>
                <span className="r"><b className={`mono chgpill ${tone(r.chg)}`} title={`Change ${TIMES[from]}–${TIMES[cursor]}`}><i aria-hidden="true">{tone(r.chg) === "up" ? "▲" : tone(r.chg) === "dn" ? "▼" : "●"}</i>{fmt(r.chg)}</b></span>
                <span className="r"><b className={`mono pf ${tone(r.start)}`}>{fmt(r.start)}</b></span>
              </button>
            ))}
          </div>

        </section>
      ) : (
        <section className="grid" aria-label="Sector charts">
          {rows.map((r) => (
            <button key={r.name} ref={flip(r.name)} className="card gcard" aria-label={`${r.name}, change ${fmt(r.chg)}, performance ${fmtP(r.perf)}. Open details`} onClick={() => setOpen(r.name)}>
              <span className={`gc-rk ${r.rk <= 3 ? "top" : ""}`} title="Rank by change %"><b className="mono">#{r.rk}</b>{r.move !== 0 && <i className={`mv ${r.move > 0 ? "up" : "dn"}`}>{r.move > 0 ? "▲" : "▼"}{Math.abs(r.move)}</i>}</span>
              <div className="gh">
                <span className="nm"><SectorLogo name={r.name} className="tile" />{r.name}</span>
                <b className={`badge mono ${tone(r.chg)}`}>{fmt(r.chg)}</b>
              </div>
              <Spark values={r.rel} w={260} h={64} tf={tf} from={from} />
            </button>
          ))}
        </section>
      )}

      {sel && (
        <div className="veil" onClick={() => setOpen(null)}>
          <aside className="drawer" role="dialog" aria-modal="true" aria-label={`${sel.name} intraday`} onClick={(e) => e.stopPropagation()}>
            <Detail sel={sel} rows={rows} cursor={cursor} total={rows.length} tf={tf} from={from}
              onClose={() => setOpen(null)} onPick={setOpen} showList={showList} onToggleList={() => setShowList((v) => !v)} onNav={(d) => setOpen(rows[(rows.findIndex((r) => r.name === open) + d + rows.length) % rows.length].name)} />
          </aside>
        </div>
      )}
    </div>
  );
}

/* ───────── loading, error and empty states ───────── */

function Shell({ children }) {
  return <div className="ss"><style>{css}</style>{children}</div>;
}

function SectorScope({ data, loading = false, error = null, onRetry, replayMs = 1000, onTimeChange, syncCursor }) {
  if (loading) {
    return (
      <Shell>
        <div role="status" aria-live="polite" aria-label="Loading sector data">
          <div className="skl" style={{ width: 220, height: 34, marginBottom: 18 }} />
          <div className="skl" style={{ height: 96, marginBottom: 14 }} />
          <div className="skl" style={{ height: 64, marginBottom: 16 }} />
          {Array.from({ length: 8 }, (_, i) => <div key={i} className="skl" style={{ height: 54, marginBottom: 8 }} />)}
        </div>
      </Shell>
    );
  }
  if (error) {
    return (
      <Shell>
        <div className="state" role="alert">
          <h2>Sector data could not be loaded</h2>
          <p>{typeof error === "string" ? error : "Something went wrong while fetching the latest data."}</p>
          {onRetry && <button className="btn go" onClick={onRetry}>Retry</button>}
        </div>
      </Shell>
    );
  }
  if (Array.isArray(data) && data.length === 0) {
    return (
      <Shell>
        <div className="state">
          <h2>No sector data yet</h2>
          <p>Sector performance appears here once the market opens at 09:15.</p>
        </div>
      </Shell>
    );
  }
  return <SectorScopeInner data={data} replayMs={replayMs} onTimeChange={onTimeChange} syncCursor={syncCursor} />;
}

/* ───────── styles ───────── */

const css = `.ss *{min-width:0}
/* Change column: solid pill (Perf % keeps its tinted badge) */
.chgpill{display:inline-flex;align-items:center;justify-content:flex-end;gap:6px;min-width:92px;padding:6px 10px;border-radius:8px;font-size:12.5px;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap;color:#fff;background:var(--ink-3);box-shadow:inset 0 -1px 0 rgba(0,0,0,.14),0 4px 10px -6px var(--sh-c,transparent)}
.chgpill i{font-style:normal;font-size:9px;opacity:.9}
.chgpill.up{background:linear-gradient(180deg,color-mix(in srgb,var(--up) 88%,#fff),var(--up));--sh-c:var(--up)}
.chgpill.dn{background:linear-gradient(180deg,color-mix(in srgb,var(--dn) 88%,#fff),var(--dn));--sh-c:var(--dn)}
.sx .chgpill.up{color:light-dark(#FFFFFF,#04130D)}.sx .chgpill.dn{color:light-dark(#FFFFFF,#1C0509)}.sx .chgpill.flat{color:light-dark(#FFFFFF,#07090D);background:var(--faint)}
/* phone: a long sector name stays inside its own column instead of running under the badges */
@media(max-width:760px){.tr .nm{overflow:hidden;white-space:nowrap}}
@media(max-width:560px){.tr .nm .tile{display:none}.tr{grid-template-columns:40px minmax(0,1fr) 82px 80px!important;padding:0 10px!important}.th span:first-child{font-size:11.5px}.tr .nm{font-size:12px;letter-spacing:0}.badge{padding:5px 7px}.chgpill{padding:5px 7px;gap:4px}}
@media(max-width:400px){.tr .nm{font-size:11px}.badge,.chgpill{font-size:11px}}
@media(max-width:760px){.chgpill{min-width:0;padding:5px 8px;font-size:12px}}

.ss{font-family:Inter,system-ui,sans-serif;background:none;color:var(--ink);padding:0;box-sizing:border-box}
.ss *{box-sizing:border-box}.ss button{font:inherit;color:inherit;cursor:pointer}
.ss :focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.ss{font-variant-ligatures:none;font-feature-settings:"liga" 0,"calt" 0}
.mono{font-family:'IBM Plex Mono',ui-monospace,monospace;font-variant-numeric:tabular-nums}
.up{color:var(--up)}.dn{color:var(--dn)}.flat{color:var(--ink-3)}
.card{background:var(--card);border:1px solid var(--line);border-radius:18px;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.logo{width:44px;height:44px;border-radius:13px;background:var(--acc);display:grid;place-items:center}
.ctrls{display:flex;gap:12px;align-items:center}
.lab{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-2);font-weight:600;display:flex;gap:10px;align-items:center}
.lab select,.date input{font:inherit;font-size:13px;letter-spacing:.03em;text-transform:none;padding:10px 14px;border-radius:12px;border:1px solid var(--line);background:var(--pn2);color:var(--ink)}
.seg{display:flex;background:var(--pn2);border-radius:12px;padding:4px;gap:2px}
.seg button{border:0;background:none;padding:7px 9px;border-radius:9px;display:grid;place-items:center;color:var(--ink-2)}
.seg button[aria-pressed=true]{background:var(--card);color:var(--ink);box-shadow:0 1px 4px rgba(15,23,42,.14)}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-bottom:16px}
.stat{padding:18px 20px;display:flex;justify-content:space-between;align-items:center;gap:12px;text-align:left}
.stat.click{transition:transform .15s}.stat.click:hover{transform:translateY(-2px)}
.k{display:block;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-2);font-weight:600;margin-bottom:8px}
.big{font-size:32px;line-height:1}.mid{font-size:20px;display:block;margin-bottom:2px}
.stat small{font-size:12px;color:var(--ink-2);margin-left:6px}.stat .sub{display:block;margin:6px 0 0}
.ringw{display:flex;gap:10px;align-items:center;text-align:right;font-weight:700;font-size:12px}
.ringw i{display:block;font-style:normal;font-size:9px;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-2)}
.tile{width:34px;height:34px;border-radius:11px;display:grid;place-items:center;font-size:11px;font-weight:700;font-style:normal;flex:none;letter-spacing:.02em}
.tile.lg{width:46px;height:46px;font-size:14px;border-radius:14px}
.tl{padding:18px 22px 14px;margin-bottom:16px;background:var(--card)}
.tl-h{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:18px}
.clock{font-size:18px;font-weight:700;background:var(--pn2);padding:9px 16px;border-radius:12px}.clock span{color:var(--ink-3)}
.pill{display:inline-flex;gap:8px;align-items:center;font-size:12px;letter-spacing:.06em;text-transform:uppercase;font-weight:600;color:var(--up);background:var(--upt);border:1px solid var(--upl);padding:8px 14px;border-radius:999px}
.pill.ghost{color:var(--acc);background:var(--acct);border-color:var(--accl)}
.pill.play{margin-left:auto;color:var(--ink);background:var(--card);border-color:var(--line)}
.dot{width:8px;height:8px;border-radius:50%;background:var(--up);animation:pl 1.6s infinite}
@keyframes pl{50%{opacity:.35;transform:scale(.8)}}
.date input{padding:8px 12px}
.dual{position:relative;height:24px;margin:6px 0}
.dual::before{content:"";position:absolute;left:0;right:0;top:6px;height:12px;border-radius:99px;background:linear-gradient(90deg,var(--track) var(--f),var(--up) var(--f),var(--up) var(--p),var(--track) var(--p),var(--track) var(--a),var(--pn3) var(--a))}
.dual input{position:absolute;left:0;top:0;width:100%;height:24px;margin:0;background:none;-webkit-appearance:none;appearance:none;pointer-events:none}
.dual input::-webkit-slider-runnable-track{background:none;height:24px}.dual input::-moz-range-track{background:none;height:24px}
.dual input::-webkit-slider-thumb{-webkit-appearance:none;pointer-events:auto;width:24px;height:24px;border-radius:50%;background:var(--acc);border:4px solid var(--card);box-shadow:0 0 0 2px var(--up),0 3px 8px rgba(0,0,0,.25);cursor:grab}
.dual input::-moz-range-thumb{pointer-events:auto;width:16px;height:16px;border-radius:50%;background:var(--acc);border:4px solid var(--card);box-shadow:0 0 0 2px var(--up);cursor:grab}
.dual .lo::-webkit-slider-thumb{background:var(--card);border-color:var(--acc);box-shadow:0 0 0 2px var(--card),0 3px 8px rgba(0,0,0,.25)}.dual .lo::-moz-range-thumb{background:var(--card);border-color:var(--acc)}
.rng{display:flex;align-items:center;gap:10px}.rng label{display:flex;align-items:center;gap:8px;font-size:11px;letter-spacing:.08em;text-transform:uppercase;font-weight:600;color:var(--ink-2)}
.rng select{font:600 13px 'IBM Plex Mono',monospace;padding:9px 10px;border-radius:12px;border:1px solid var(--line);background:var(--pn2);color:var(--ink)}
.dual,.ticks{cursor:pointer}.ticks .out{opacity:.45}.ticks .rl em{visibility:visible!important}
.ticks{position:relative;height:34px;font:600 9.5px 'IBM Plex Mono',monospace;color:var(--ink-3);margin:8px 12px 0}.ticks span{position:absolute;top:0;left:calc(var(--i)*100%/75);transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:5px;white-space:nowrap}.ticks s{display:block;width:1px;height:5px;background:currentColor;opacity:.45}.ticks em{font-style:normal}.ticks .maj s{height:10px;opacity:.7}.ticks .on s{width:2px;height:12px;opacity:1}.ticks .on em{visibility:visible!important}.stepper{display:flex;align-items:center;gap:2px;background:var(--pn2);border-radius:12px;padding:4px}.stepper button{border:0;background:var(--card);width:32px;height:32px;border-radius:9px;font-size:18px;line-height:1;box-shadow:0 1px 3px rgba(15,23,42,.12)}.stepper button:disabled{opacity:.4;cursor:default}.ticks .nl em{transform:translateX(-32%)}.ticks .nr em{transform:translateX(32%)}
.tfs{display:flex;gap:2px;padding:0 4px}.tfs button{border:0;background:none;padding:7px 11px;border-radius:9px;font:600 12px 'IBM Plex Mono',monospace;color:var(--ink-2);width:auto;height:auto;box-shadow:none}.tfs button[aria-pressed=true]{background:var(--acc);color:var(--on)}.stepper span{font:600 11px 'IBM Plex Mono',monospace;color:var(--ink-2);padding:0 10px}
.ticks .on{color:var(--up);font-size:11px;font-weight:700}.ticks .off{opacity:.4}
.tbl{overflow:hidden}.scroll{overflow-x:auto}
.tr{display:grid;grid-template-columns:78px minmax(160px,1.3fr) repeat(5,minmax(92px,1fr)) minmax(190px,1.3fr) 124px 104px 96px;align-items:center;min-width:1160px;padding:0 22px;width:100%;text-align:left}
.th{height:52px;background:var(--pn2);font-size:11px;letter-spacing:.1em;text-transform:uppercase;font-weight:700;color:var(--ink-2)}
.th small{display:block;font:600 9.5px 'IBM Plex Mono',monospace;letter-spacing:0;text-transform:none;color:var(--ink-3);margin-top:2px}
.row{height:62px;border:0;background:none;border-top:1px solid var(--line);font-size:13px;transition:background .12s}
.row:hover{background:var(--hov)}
.t{text-align:center;font-size:14px;font-weight:600}.th .t{font-size:11px;color:var(--ink-3)}
.t.cur{background:var(--pn2);height:100%;display:grid;place-items:center;color:var(--ink);font-weight:700}
.row .t.cur{background:var(--upt)}
.th .t.cur{color:var(--ink);background:var(--pn3)}
.no{display:flex;flex-direction:column;align-items:center;gap:2px;color:var(--ink-3);font-size:11px}.no b{width:24px;height:24px;border-radius:50%;background:var(--pn3);display:grid;place-items:center;font-weight:600}.mv{font:700 9px 'IBM Plex Mono',monospace;font-style:normal}.row{position:relative;will-change:transform}
.nm{display:flex;gap:12px;align-items:center;font-weight:600;font-size:13px}
.str{display:flex;align-items:center;gap:10px}.str em{flex:1;height:8px;background:var(--track);border-radius:9px;overflow:hidden}
.str u{display:block;height:100%;border-radius:9px;background:var(--up);transition:width .4s}.str u.dn{background:var(--dn)}
.str b{font-size:11px;color:var(--ink-2);width:36px;text-align:right}
.r{text-align:right}.badge{font-size:12px;font-weight:700;padding:6px 10px;border-radius:8px;display:inline-block}
.badge.up{background:var(--upt);color:var(--up);border:1px solid var(--upl)}.badge.dn{background:var(--dnt);color:var(--dn);border:1px solid var(--dnl)}.badge.flat{background:var(--pn2);border:1px solid var(--line)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px}
.gcard{padding:16px;text-align:left;display:flex;flex-direction:column;gap:10px;transition:transform .15s,border-color .15s}
.gcard:hover{transform:translateY(-2px);border-color:var(--ln2)}
.gh{display:flex;justify-content:space-between;align-items:center}.gcard svg{width:100%}
.gf{display:flex;justify-content:space-between;font-size:11px;color:var(--ink-2)}
.veil{position:fixed;inset:0;background:rgba(4,7,12,.55);backdrop-filter:blur(3px);display:flex;justify-content:center;align-items:center;padding:18px;z-index:50}
.drawer{width:min(1600px,100%);height:100%;background:var(--card);border-radius:22px;box-shadow:0 30px 80px rgba(15,23,42,.35);display:flex;flex-direction:column;overflow:hidden;animation:pop .22s ease-out}
@keyframes pop{from{transform:scale(.98);opacity:0}}
@keyframes sl{from{transform:translateX(40px);opacity:0}}
.dh{display:flex;justify-content:space-between;align-items:center;padding:18px 26px;border-bottom:1px solid var(--line);flex:none}
.big-nm{font-size:22px;gap:14px}.big-nm small{display:block;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-2);margin-top:3px;font-weight:600}
.x{border:1px solid var(--line);background:var(--card);width:38px;height:38px;border-radius:11px}
.dnow{display:flex;align-items:baseline;gap:14px;margin:22px 0 6px}.dnow b{font-size:40px}.dnow span{font-size:14px;font-weight:600}
.chart{width:100%;height:auto;display:block}
.ax{font:600 10px 'IBM Plex Mono',monospace;fill:var(--ink-3)}
.tip-t{font:600 10px 'IBM Plex Mono',monospace;fill:var(--bg)}.tip-v{font:700 12px 'IBM Plex Mono',monospace}
.facts{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:18px}
.facts div{background:var(--pn2);border:1px solid var(--line);border-radius:14px;padding:14px 16px}
.facts span{display:block;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-2);font-weight:600;margin-bottom:6px}.facts b{font-size:16px}
.wbody{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) 320px}
.wmain{overflow-y:auto;padding:4px 26px 28px}.wside{overflow-y:auto;border-left:1px solid var(--line);background:var(--pn2)}
.g2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 16px}.g1{display:block}.stack{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);grid-template-areas:"g f" "b f";gap:0 16px;margin-top:2px}.stack .gauge{grid-area:g}.stack .base{grid-area:b}.stack .facts{grid-area:f;margin-top:12px;align-content:stretch}.stack .facts{grid-template-columns:repeat(3,1fr)}
.sh{position:sticky;top:0;z-index:1;background:var(--pn2);padding:18px 18px 10px;font-size:11px;letter-spacing:.08em;text-transform:uppercase;font-weight:700;color:var(--ink-2);display:flex;justify-content:space-between;align-items:baseline;border-bottom:1px solid var(--line)}
.sh small{font:600 10px 'IBM Plex Mono',monospace;text-transform:none;letter-spacing:0;color:var(--ink-3)}
.sr{display:grid;grid-template-columns:22px 30px 1fr auto;align-items:center;gap:10px;width:100%;padding:10px 18px;border:0;border-bottom:1px solid var(--line);background:none;text-align:left}
.sr:hover{background:var(--pn2)}.sr.on{background:var(--card);box-shadow:inset 3px 0 0 var(--acc)}
.sn{font:600 11px 'IBM Plex Mono',monospace;color:var(--ink-3)}.tile.sm{width:28px;height:28px;font-size:10px;border-radius:9px}.sname{font-weight:600;font-size:13px}
.sval{text-align:right}.sval b{display:block;font-size:12.5px}.sval small{font-size:10.5px;font-weight:600}
.kpihint{margin:16px 0 0;font-size:12px;color:var(--ink-2);font-weight:600}.kpihint b{color:var(--ink)}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:8px 0 0}.kpi{background:var(--pn2);border:1px solid var(--line);border-radius:14px;padding:12px 14px}.kpi span{display:block;font-size:10.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-2);font-weight:600}.kpi b{display:block;font-size:24px;margin:4px 0 2px}.kpi small{font-size:10.5px;color:var(--ink-2)}
.dnav{display:flex;align-items:center;gap:8px}.rk{font-size:16px;display:flex;align-items:baseline;gap:4px;padding:0 6px}.rk small{font-size:10px;color:var(--ink-2);font-weight:600}
.hl{font:700 11.5px 'IBM Plex Mono',monospace;paint-order:stroke;stroke:var(--card);stroke-width:4px;stroke-linejoin:round}.ax.z{font-weight:700;fill:var(--ink-2)}.ax.l{fill:var(--ink-2)}.ax.r2{fill:var(--acc)}.ax.z.r2{fill:var(--acc)}
.axt{font:700 9.5px 'IBM Plex Mono',monospace;letter-spacing:.06em;fill:var(--ink-2)}.axt.acc{fill:var(--acc)}
.axkey{display:inline-block;width:10px;height:10px;border-radius:3px;margin:0 6px 0 16px;vertical-align:-1px}.axkey:first-child{margin-left:0}.axkey.l{background:var(--ink-2)}.axkey.r{background:var(--acc)}
.ph{display:flex;justify-content:space-between;align-items:center;gap:12px}.chip{border:1px solid var(--line);background:var(--card);border-radius:999px;padding:6px 14px;font-size:12px;font-weight:600;color:var(--ink-2)}.chip.on{background:var(--acc);border-color:var(--acc);color:var(--on)}.hl.up{fill:var(--up)}.hl.dn{fill:var(--dn)}.pill-t{font:700 10px 'IBM Plex Mono',monospace;fill:var(--on)}
.lg{display:inline-flex;align-items:center;gap:6px;margin-left:12px}.lg i{width:16px;border-top:2px dashed var(--ink-3)}
.gauge{margin-top:12px;border:1px solid var(--line);border-radius:16px;padding:14px 16px}.gh2,.gl{display:flex;justify-content:space-between;font-size:11px;color:var(--ink-2);font-weight:600}.gh2 span:first-child{letter-spacing:.08em;text-transform:uppercase}
.gbar{position:relative;height:8px;border-radius:9px;background:linear-gradient(90deg,var(--dn),var(--track) 50%,var(--up));margin:14px 0}.gbar i{position:absolute;top:50%;transform:translate(-50%,-50%)}
.gp{width:18px;height:18px;border-radius:50%;background:var(--acc);border:3px solid var(--card);box-shadow:0 1px 6px rgba(0,0,0,.35)}.gs{width:3px;height:18px;background:var(--ink);border-radius:2px}
.readout{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:20px 0 4px}.readout div{background:var(--pn2);border:1px solid var(--line);border-radius:14px;padding:12px 16px}.readout span{display:block;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-2);font-weight:600;margin-bottom:4px}.readout b{font-size:24px}.panel{border:1px solid var(--line);border-radius:16px;padding:14px 14px 6px;margin-top:12px}.panel h3{margin:0;font-size:15px}.panel p{margin:2px 0 6px;font-size:12px;color:var(--ink-2)}.base{font-size:12px;color:var(--ink-2);margin:12px 2px 0;line-height:1.5}.pf{font-size:13px}
@media(max-width:1000px){.stats{grid-template-columns:repeat(2,1fr)}}
.drawer .dh{padding:16px 26px;gap:20px}
.who{display:flex;align-items:center;gap:16px;min-width:0}
.avatar{width:52px;height:52px;border-radius:16px;display:grid;place-items:center;font:700 16px Inter,system-ui,sans-serif;font-style:normal;flex:none}
.who h2{margin:0;font-size:24px;line-height:1.1}.who p{margin:4px 0 0;font-size:13px;color:var(--ink-2);font-weight:500}
.hero{margin-left:14px;padding-left:22px;border-left:1px solid var(--line);display:flex;flex-direction:column;gap:2px}.hero b{font-size:26px;line-height:1.1}.hero span{font-size:13px;font-weight:600}
.wmain{display:flex;flex-direction:column;gap:14px;overflow-y:auto;padding:18px 26px 22px}
.strip{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));border:1px solid var(--line);border-radius:16px;background:var(--pn2);flex:none}
.strip>div{padding:12px 16px;border-left:1px solid var(--line);min-width:0}.strip>div:first-child{border-left:0}
.strip span{display:block;font-size:12px;color:var(--ink-2);font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.strip b{display:block;font-size:23px;margin:3px 0 1px}.strip small{display:block;font-size:11.5px;color:var(--ink-3);font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chartcard{flex:1 0 440px;display:flex;flex-direction:column;border:1px solid var(--line);border-radius:18px;padding:16px 18px 8px;background:var(--card);min-height:0}
.chead{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:6px}.chead h3{margin:0;font-size:17px}
.chead p{margin:5px 0 0;font-size:13px;color:var(--ink-2);display:flex;align-items:center;flex-wrap:wrap}
.cctl{display:flex;gap:10px;align-items:center;flex:none}.tpill{background:var(--pn2);border-radius:999px;padding:7px 14px;font-size:12.5px;font-weight:700}
.sw{display:flex;align-items:center;gap:9px;border:1px solid var(--line);background:var(--card);border-radius:999px;padding:6px 14px 6px 8px;font-size:13px;font-weight:600;color:var(--ink-2)}
.sw i{width:30px;height:18px;border-radius:99px;background:var(--ln2);position:relative;transition:background .2s}.sw i::after{content:"";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:var(--card);transition:transform .2s;box-shadow:0 1px 3px rgba(0,0,0,.3)}
.sw.on{color:var(--ink);border-color:var(--acc)}.sw.on i{background:var(--acc)}.sw.on i::after{transform:translateX(12px)}
.cbox{position:relative;flex:1;min-height:340px}.cbox svg{position:absolute;inset:0;display:block}.cx .ax{font-size:12px}.hlt{font:700 11.5px 'IBM Plex Mono',monospace}
.foot{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:28px;align-items:center;border:1px solid var(--line);border-radius:16px;padding:12px 20px;flex:none}
.foot .gauge{border:0;padding:0;margin:0}.foot .gh2 span:first-child{letter-spacing:0;text-transform:none;font-size:12.5px}.foot .base{margin:0;font-size:12.5px;color:var(--ink-2);line-height:1.55}
.sh{letter-spacing:0;text-transform:none;font-size:13px}.sr{grid-template-columns:24px 30px 1fr auto;padding:9px 18px}
.smid{min-width:0;display:flex;flex-direction:column;gap:7px}.db{position:relative;display:block;height:5px;background:var(--track);border-radius:9px}
.db::before{content:"";position:absolute;left:50%;top:-2px;bottom:-2px;width:1px;background:var(--ink-3)}.db u{position:absolute;top:0;bottom:0;border-radius:9px;background:var(--up)}.db u.dn{background:var(--dn)}
.ss .lab{font-size:13px;letter-spacing:0;text-transform:none;font-weight:600}
.live{display:inline-flex;align-items:center;gap:8px;font-size:13px;font-weight:600;color:var(--ink-2);padding:8px 14px;border:1px solid var(--line);border-radius:999px;background:var(--card)}
.live.on{color:var(--up);border-color:var(--upl);background:var(--upt)}
.band{display:grid;grid-template-columns:1.6fr 1fr 1fr 1.2fr;background:var(--card);border:1px solid var(--line);border-radius:16px;margin-bottom:14px;overflow:hidden}
.seg1{padding:16px 22px;border:0;border-left:1px solid var(--line);display:flex;flex-direction:column;gap:7px;text-align:left;background:none;min-width:0;font:inherit;color:inherit}.seg1:first-child{border-left:0}
button.seg1{cursor:pointer;transition:background .15s}button.seg1:hover{background:var(--pn2)}
.cap{font-size:13px;color:var(--ink-2);font-weight:600}.bt{font-size:14px;color:var(--ink-2)}.bt b{font-size:22px;margin-right:2px}.bt b:not(.up):not(.dn){color:var(--ink)}
.bbar{display:flex;gap:3px;height:10px}.bbar u{display:block;border-radius:99px;min-width:0}.bbar u.up{background:var(--up)}.bbar u.dn{background:var(--dn)}.bbar u.fl{background:var(--faint)}
.seg1 small{font-size:12.5px;color:var(--ink-2)}.who2{display:flex;align-items:center;gap:10px;font-size:15px}.big2{font-size:26px;font-weight:700;line-height:1.1}
.desk{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px 22px 12px;margin-bottom:16px}
.drow{display:flex;align-items:flex-end;gap:24px;flex-wrap:wrap}
.win{display:flex;align-items:baseline;gap:10px;font-size:24px;font-weight:700}.win i{font-style:normal;color:var(--ink-3);font-size:18px}.win small{font:600 12.5px Inter,system-ui,sans-serif;color:var(--ink-2);margin-left:6px}
.grp{display:flex;flex-direction:column;gap:6px}.gl{font-size:12.5px;color:var(--ink-2);font-weight:600;display:flex;align-items:center;gap:10px;min-height:20px}.drow{align-items:flex-end;justify-content:flex-start}.win{height:40px;align-items:center}.grp.push{margin-left:auto;flex-direction:row;align-items:center;gap:8px}
.tfsw{background:var(--pn2);border-radius:12px;padding:3px;height:40px;align-items:center}
.rng2{font-size:13px;color:var(--ink-2)}.rng2 i{font-style:normal}.rng2 select{height:40px;padding:0 10px}
.btn{height:40px;border:1px solid var(--line);background:var(--card);border-radius:10px;padding:0 16px;font-size:13px;font-weight:600;display:inline-flex;align-items:center;gap:8px}
.btn.go{background:var(--acc);border-color:var(--acc);color:var(--on)}
.lnk{border:0;background:none;color:var(--acc);font-weight:600;font-size:13px;padding:0 4px}.date input{height:40px;padding:0 12px}
.tl2{position:relative;padding:38px 0 22px}
.bub{position:absolute;top:6px;transform:translateX(-50%);font:700 12.5px 'IBM Plex Mono',monospace;padding:5px 10px;border-radius:8px;pointer-events:none;white-space:nowrap;z-index:5}
.bub.hi{background:var(--acc);color:var(--on)}.bub.lo{background:var(--card);color:var(--acc);border:1.5px solid var(--acc)}.bub.lo.tight{transform:translateX(-100%)}.bub.hi.tight{transform:none}
.edge{position:absolute;bottom:0;font:600 11px 'IBM Plex Mono',monospace;color:var(--ink-3)}.edge.l{left:0}.edge.r{right:0}
.strip{grid-template-columns:repeat(4,minmax(0,1fr))}
.foot{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:26px;align-items:center;border:1px solid var(--line);border-radius:16px;padding:14px 24px;flex:none}
.fend{display:flex;flex-direction:column;gap:2px;min-width:90px}.fend.r{text-align:right}.fend span{font-size:12.5px;color:var(--ink-2);font-weight:600}.fend b{font-size:21px}.fend small{font-size:12px;color:var(--ink-3);font-weight:500}
/* not named .top: public/style.css has a page-wide .top with padding, which pushed "Start" onto the bar */
.frange{position:relative;padding:28px 0}.frange .gbar{margin:0;background:linear-gradient(90deg,var(--dn),var(--track) var(--z,50%),var(--up))}
.fm{position:absolute;transform:translateX(-50%);font-size:12px;line-height:16px;font-weight:600;color:var(--ink-2);white-space:nowrap}.fm-s{top:0}.fm-n{bottom:0;color:var(--acc)}
.tbl .scroll{position:relative;overflow:auto;max-height:680px}
.th{position:sticky;top:0;z-index:3}
.chartcard{padding:0;overflow:hidden}
.chartcard>.strip{grid-template-columns:repeat(3,minmax(0,1fr));border:0;border-bottom:1px solid var(--line);border-radius:0;background:none}
.chartcard .strip>div{padding:14px 22px}.chartcard .strip>.stripsw{display:flex;align-items:center;padding:0 22px}
.chartcard>.cbox{margin:8px 10px 0}
.chartcard>.foot{border:0;border-top:1px solid var(--line);border-radius:0;padding:14px 26px}
@media(min-width:641px) and (max-width:1180px){.foot .frange{margin:0 8px}}
@media(max-width:640px){.chartcard>.foot{grid-template-columns:1fr 1fr;gap:8px 14px;padding:12px 18px}.foot .frange{order:3;grid-column:1/-1}}
.cx .axt{font:600 12px Inter,system-ui,sans-serif;letter-spacing:0;fill:var(--ink-2)}.cx .axt.acc{fill:var(--acc)}
.chartcard .strip>div.sc{display:flex;align-items:center;gap:12px;padding:10px 20px}
.chartcard .sc b{display:block;margin:0;font-size:23px;line-height:1;white-space:nowrap}
.st{display:flex!important;flex-direction:column;gap:2px;min-width:0}.st em{font-style:normal;font-size:12.5px;font-weight:600;color:var(--ink)}.st small{font-size:11.5px!important;color:var(--ink-3)}
.stripsw .sw{padding:4px 12px 4px 6px;font-size:12.5px}
.cx .lnu{filter:drop-shadow(0 3px 5px color-mix(in srgb,var(--up) 35%,transparent))}.cx .lnd{filter:drop-shadow(0 3px 5px color-mix(in srgb,var(--dn) 35%,transparent))}
.pulse{fill:none;stroke-width:2;transform-box:fill-box;transform-origin:center;animation:pz 2.2s ease-out infinite}@keyframes pz{from{transform:scale(1);opacity:.7}to{transform:scale(3.2);opacity:0}}
.grid{grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:16px}
.gc{position:relative;display:flex;flex-direction:column;gap:12px;background:var(--card);border:1px solid var(--line);border-radius:18px;padding:18px 20px 10px;text-align:left;font:inherit;color:inherit;overflow:hidden;transition:border-color .15s,box-shadow .15s}
.gc::before{content:"";position:absolute;left:0;right:0;top:0;height:3px;background:var(--ink-3);opacity:.5}
.gc[data-t=up]::before{background:var(--up);opacity:1}.gc[data-t=dn]::before{background:var(--dn);opacity:1}
.gc:hover{border-color:var(--ln2);box-shadow:0 10px 28px rgba(15,23,42,.08)}
.gc-top{display:flex;align-items:center;gap:10px}.gc-name{font-size:14.5px}
.gc-rank{width:24px;height:24px;border-radius:50%;background:var(--pn3);color:var(--ink-3);display:grid;place-items:center;font-size:11px;font-weight:700;flex:none}
.gc-vals{display:flex;align-items:flex-end;justify-content:space-between;gap:10px}.gc-chg{font-size:29px;font-weight:700;line-height:1}
.gc-perf{display:flex;flex-direction:column;align-items:flex-end;gap:3px}.gc-perf small{font-size:11.5px;color:var(--ink-3);font-weight:600}.gc-perf b{font-size:14px}
.aspark{width:100%;height:auto;display:block}
.grid{grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px}
.gc{gap:6px;padding:12px 14px 8px;border-radius:14px}.gc::before{height:2px}
.gc-top{display:flex;align-items:center;gap:8px;min-width:0}.gc-name{font-size:13px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gc-rank{width:20px;height:20px;font-size:10px}.gc .tile{width:26px;height:26px;font-size:9.5px;border-radius:8px;flex:none}
.gc-nums{display:flex;flex-direction:column;align-items:flex-end;gap:1px;flex:none}.gc-nums b{font-size:17px;line-height:1.1}.gc-nums small{font-size:11.5px;font-weight:600}
.gc .aspark{margin-top:2px}
.tgl{width:38px;height:38px;border:1px solid var(--line);background:var(--card);border-radius:11px;padding:0;display:inline-grid;place-items:center;margin-right:4px;color:var(--ink-2)}
.tgl[aria-pressed=true]{background:var(--acct);border-color:var(--accl);color:var(--acc)}
.wbody.nolist{grid-template-columns:minmax(0,1fr)}
.desk{padding:10px 18px;margin-bottom:12px}
.dline{display:flex;flex-wrap:wrap;align-items:center;gap:12px 22px}
.dbar{flex:0 0 100%;min-width:0;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px 22px}
.dline .tl2{flex:1;min-width:0;margin-left:16px;padding:26px 0 8px}.dline .dual{margin:0}.dline .ticks{height:12px;margin:6px 12px 0}
.dline .bub{top:0;padding:3px 9px;font-size:12px}
.dact{display:flex;align-items:center;gap:8px;flex:none}.dline .tfsw,.dline .btn{height:38px}
.dline .bub.tip{top:auto;bottom:-27px;background:var(--ink);color:var(--bg);border:0;z-index:20;transform:translateX(-50%)}.dline .bub.tip.off{background:var(--faint)}
.hline{position:absolute;top:26px;bottom:2px;width:1px;background:var(--ink-3);opacity:.6;pointer-events:none}
.band{grid-template-columns:1.6fr 1fr 1fr;margin-bottom:12px}.seg1{padding:14px 22px;gap:8px;justify-content:flex-start}
.bmain{display:flex;align-items:center;gap:10px;min-height:30px;font-size:14px;color:var(--ink-2)}.bmain b.mono{font-size:22px}.bmain i{font-style:normal}
.bmain .big2{margin-left:auto;font-size:22px}.bmain .big2:only-child{margin-left:0}.bname{font-size:15px;color:var(--ink)}
.tile.sm2{width:28px;height:28px;font-size:10px;border-radius:9px;flex:none}
.bsub{display:flex;align-items:center;gap:12px;min-height:26px}.bsub .bbar{flex:1}.bsub small{font-size:12.5px;color:var(--ink-2);font-weight:600}
.ctrls{flex-wrap:wrap;justify-content:flex-end}.live,.ss .lab{white-space:nowrap}
.th span:nth-child(8){padding-left:18px}.str{padding-left:18px}
.th{letter-spacing:0;text-transform:none;font-size:12.5px;font-weight:600}
.wmain,.wside{overscroll-behavior:contain}
.state{display:grid;justify-items:center;gap:10px;text-align:center;padding:80px 20px;background:var(--card);border:1px solid var(--line);border-radius:18px}
.state h2{margin:0;font-size:20px}.state p{margin:0;color:var(--ink-2);max-width:420px;line-height:1.55}
.skl{border-radius:12px;background:linear-gradient(90deg,var(--track) 25%,var(--pn2) 37%,var(--track) 63%);background-size:400% 100%;animation:shim 1.4s ease infinite}
@keyframes shim{0%{background-position:100% 50%}100%{background-position:0 50%}}
@media(max-width:760px){.row .no .mv{display:none}.tr{grid-template-columns:40px minmax(0,1fr) 100px 84px;min-width:0;padding:0 14px}.tr>*:nth-child(n+3):nth-child(-n+8),.tr>*:nth-child(11){display:none}.tbl .scroll{overflow-x:hidden}}
.bsub small.up{color:var(--up)}.bsub small.dn{color:var(--dn)}.bsub small{white-space:nowrap}
.ctrls{align-items:center;gap:10px}
.ctrls .live{height:40px;padding:0 16px;border-radius:12px}
.ctrls .lab{gap:8px}.ctrls .lab select{height:40px;padding:0 12px;border-radius:12px}
.ctrls .seg{height:40px;padding:3px;border-radius:12px;align-items:center}.ctrls .seg button{width:36px;height:34px;padding:0;border-radius:9px}
@media(max-width:560px){.ctrls{display:grid;grid-template-columns:minmax(0,1fr) auto;width:100%}.ctrls .live{grid-column:1/-1;justify-content:center}.ctrls .lab select{flex:1;min-width:0}}
.ratio{margin-left:auto;display:flex;align-items:baseline;gap:8px}.ratio small{font-size:12.5px;color:var(--ink-2);font-weight:600}.ratio b:not(.up):not(.dn){color:var(--ink)}.band>.seg1:first-child .bmain{flex-wrap:wrap;row-gap:2px}
.adt{display:grid;grid-template-columns:auto minmax(0,1fr) minmax(0,1fr) auto;column-gap:18px;row-gap:5px;align-items:baseline}
.adl{font-size:13px;font-weight:600;color:var(--ink-2);min-width:58px}
.adv{font-size:13px;color:var(--ink-2);white-space:nowrap}.adv b{font-size:20px}.adv em{font-style:normal;font-size:12px;color:var(--ink-3);font-weight:600;margin-left:4px}
.adr{display:flex;align-items:baseline;gap:6px;justify-content:flex-end}.adr small{font-size:12px;color:var(--ink-2);font-weight:600}.adr b{font-size:20px}.adr b:not(.up):not(.dn){color:var(--ink)}
.abar{grid-column:2/-1;display:flex;gap:3px;height:6px;margin-bottom:6px}.abar u{display:block;border-radius:99px;min-width:0}.abar u.up{background:var(--up)}.abar u.dn{background:var(--dn)}
.adl small{display:block;font-size:11.5px;color:var(--ink-3);font-weight:600;margin-top:1px}.abar u.fl{background:var(--faint)}
.adr.pill{padding:5px 14px;border-radius:999px;border:1px solid var(--line);background:var(--pn2);gap:8px}
.adr.pill.up{background:var(--upt);border-color:var(--upl)}.adr.pill.dn{background:var(--dnt);border-color:var(--dnl)}.adr.pill small{color:var(--ink-2)}
.adt{grid-template-columns:minmax(72px,auto) repeat(2,minmax(0,1fr)) auto;column-gap:16px;row-gap:3px;align-items:center}
.adh{font-size:12px;color:var(--ink-3);font-weight:600}.adh.r{text-align:right}
.adl{align-self:center}.adl small{display:inline;margin:0 0 0 6px;font-size:12px}
.adn{display:flex;align-items:baseline;gap:6px;white-space:nowrap}.adn b{font-size:20px;line-height:1}.adn em{font-style:normal;font-size:12px;color:var(--ink-3);font-weight:600}
.adr{justify-self:end;min-width:64px;justify-content:center}.adr.pill{padding:4px 14px}
.abar{grid-column:2/-1;margin-bottom:4px}
.seg1{justify-content:center}
.adrl{display:none}
.adr,.adr.pill{width:88px;height:34px;padding:0;gap:0;display:flex;align-items:center;justify-content:center;justify-self:end;border-radius:999px;border:1px solid var(--line);background:var(--pn2)}
.adr.up,.adr.pill.up{background:var(--upt);border-color:var(--upl)}.adr.dn,.adr.pill.dn{background:var(--dnt);border-color:var(--dnl)}
.adh.r{justify-self:end;width:88px;text-align:center}
.adt{row-gap:4px}.adh.rt{text-align:right}.adn.rt{justify-content:flex-end}
.adl,.adr{grid-row:span 2;align-self:center}
.abar{grid-column:2/4;margin-bottom:0}.adsp{grid-column:1/-1;height:8px}
.ctrls{gap:14px}.sortc{display:flex;align-items:center;gap:10px}.sortl{font-size:13px;font-weight:600;color:var(--ink-2);white-space:nowrap}
.ctrls .seg.txt button{width:auto;min-width:36px;padding:0 14px;display:inline-block;font-size:13px;font-weight:600;white-space:nowrap}
.ctrls .seg.txt button[aria-pressed=true]{color:var(--ink)}
@media(max-width:560px){.sortl,.ctrls .seg.txt button span{display:none}.ctrls .seg.txt button{padding:0 10px;font-size:12.5px}.sortc{min-width:0}.sortc .seg{width:100%}.sortc .seg button{flex:1;justify-content:center}}
.no{flex-direction:row;align-items:center;justify-content:flex-start;gap:7px}.no .mv{display:inline-flex;align-items:center;font-size:10.5px;min-width:0}
.capi{display:flex;align-items:center;gap:8px}.capi i{width:22px;height:22px;border-radius:7px;display:grid;place-items:center;font-style:normal;flex:none}
.capi i.up{background:var(--upt);color:var(--up)}.capi i.dn{background:var(--dnt);color:var(--dn)}
.band .seg1{justify-content:space-between}
@media(max-width:560px){.adt{grid-template-columns:repeat(2,minmax(0,1fr));column-gap:8px;row-gap:4px}.adt>*{order:var(--o,0)}
.adh,.adt>span:first-child{display:none}.adn em{display:none}
.adl{grid-column:1;min-width:0}.adr{grid-column:2;justify-self:end;min-width:0}.adr .adrl{display:inline;font-size:12px}
.adn{flex-direction:column;align-items:flex-start;gap:2px}.adn::after{content:attr(data-l);font-size:11px;color:var(--ink-3);font-weight:600}
.abar{grid-column:1/-1;margin-bottom:0}.adn.rt{justify-content:flex-start}.adl,.adr{grid-row:auto;align-self:auto}.adr,.adr.pill{width:auto;min-width:0;padding:0 14px;height:30px;gap:6px}}
@media(min-width:1181px) and (max-width:1320px){.adn em{display:none}.adh[data-s]{font-size:0}.adh[data-s]::after{content:attr(data-s);font-size:12px}}
@media(max-width:380px){.adt{column-gap:6px}.adn b,.adr b{font-size:16px}}
.drawer .dh{flex-wrap:wrap}.who{min-width:0;flex:1}.who h2{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@media(max-width:1180px){.tgl{display:none}}
@media(max-width:700px){.drawer .dh{padding:12px 14px;gap:10px}.who h2{font-size:20px}.avatar{width:42px;height:42px;border-radius:13px;font-size:14px}.rk small{display:none}
.chartcard .strip>div.sc{flex-direction:column;align-items:flex-start;gap:3px;padding:10px 12px}.chartcard .sc b{font-size:20px}.st small{display:none}.st em{font-size:12px}}
.gcard{position:relative;overflow:hidden;padding-top:36px}
.gc-rk{position:absolute;top:0;left:0;display:flex;align-items:center;gap:7px;height:24px;padding:0 12px 0 14px;border-radius:0 0 12px 0;background:var(--pn3);color:var(--ink-2);font-size:12.5px;line-height:1}
.gc-rk.top{background:var(--acct);color:var(--acc)}.gc-rk .mv{font-size:10px}
@media(max-width:900px){.dline .tl2{flex-basis:calc(100% - 32px);margin-right:16px}.dact{flex:1 1 100%}.dact .btn{flex:1 1 auto;justify-content:center;white-space:nowrap}}
@media(max-width:1180px){.chartcard>.strip{grid-template-columns:repeat(3,minmax(0,1fr))}.band{grid-template-columns:repeat(2,minmax(0,1fr))}.band>.seg1:first-child{grid-column:1/-1}.seg1{border-top:1px solid var(--line)}.strip{grid-template-columns:repeat(2,minmax(0,1fr))}.foot{grid-template-columns:auto minmax(0,1fr) auto;gap:14px}.stack{display:flex;flex-direction:column}.wbody{grid-template-columns:minmax(0,1fr)}.wside{display:none}.g2{grid-template-columns:minmax(0,1fr)}}
@media(max-width:700px){.kpis,.readout{grid-template-columns:repeat(2,1fr)}.veil{padding:0}.drawer{border-radius:0}.wmain{padding:4px 14px 24px}.dh{padding:14px}.band{grid-template-columns:minmax(0,1fr)}.grp.push{margin-left:0}.strip{grid-template-columns:repeat(2,minmax(0,1fr))}.hero{display:none}.chartcard{flex-basis:380px}}
@media(max-width:560px){.desk{padding:12px}.stats{grid-template-columns:1fr}.facts{grid-template-columns:repeat(2,1fr)}.ctrls{width:100%;justify-content:space-between}.pill.play{margin-left:0}}
@media(prefers-reduced-motion:reduce){.ss *{animation:none!important;transition:none!important}}

.ss h2,.ss h3{font-family:'Archivo Narrow',sans-serif;letter-spacing:.01em}
.ss .btn,.ctrls .seg.txt button{font-family:'Archivo Narrow',sans-serif;font-weight:600;letter-spacing:.02em}
.ss .btn{transition:transform .12s,border-color .15s}.ss .btn:hover{border-color:var(--ink-3);transform:translateY(-1px)}
.card,.band,.desk{border-radius:16px;box-shadow:0 1px 0 color-mix(in srgb,var(--ink) 4%,transparent),0 18px 40px -26px rgba(0,0,0,.45)}
.ctrls .seg.txt button[aria-pressed=true]{color:var(--acc)}
.ctrls .seg.th3 button[aria-pressed=true]{color:var(--ink)}
.tfs button[aria-pressed=true]{color:var(--on)}
.drawer{border:1px solid var(--line)}
/* sector logos: the picture brings its own badge, so only the corner has to match it */
.ss .tile,.ss .avatar{border-radius:23.5%}
@media(max-width:560px){.ctrls .seg.th3{grid-column:1/-1;width:100%}.ctrls .seg.th3 button{flex:1}}

/* summary band: breadth + tone | leading | lagging | rotation */
.band{grid-template-columns:minmax(0,1.5fr) repeat(3,minmax(0,1fr))}
.bhd{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:2px}
.bhd small{margin-left:auto;font-size:12px;color:var(--ink-3)}
.ptag{display:inline-flex;align-items:center;gap:6px;font:700 12px 'Archivo Narrow',sans-serif;letter-spacing:.03em;padding:3px 10px;border-radius:999px;background:color-mix(in srgb,currentColor 13%,transparent)}
.ptag::before{content:'';width:6px;height:6px;border-radius:50%;background:currentColor}
.capi i.acc{background:var(--acct);color:var(--acc)}
.capi small{margin-left:auto;font:500 12px 'IBM Plex Mono',monospace;color:var(--ink-3)}
.rotc{gap:6px}
.rrow{display:grid;grid-template-columns:30px 28px minmax(0,1fr) auto;align-items:center;gap:8px;border:0;background:none;padding:5px 6px;margin:0 -6px;border-radius:9px;text-align:left;font:inherit;color:inherit;cursor:pointer;transition:background .12s}
.rrow:hover{background:var(--pn2)}
.rrow em{font:700 11px 'IBM Plex Mono',monospace;font-style:normal;text-transform:uppercase}
.rrow .bname{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rrow small{font-size:12px;font-weight:600;white-space:nowrap}
/* heatmap */
.ch{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:16px 20px 4px;flex-wrap:wrap}
.ch h2{font-size:19px;margin:0}.ch small{display:block;font-size:12.5px;color:var(--ink-3);margin-top:3px;max-width:72ch}
.heat .scroll{overflow-x:auto;padding:10px 14px 16px}
.hg{display:grid;gap:3px}
.hh{font-size:12px;font-weight:600;color:var(--ink-3);padding:4px 2px}.hh.c{text-align:center;font-size:11px}.hh.r{text-align:right}
.hn{display:flex;align-items:center;gap:8px;border:0;background:none;font-weight:600;font-size:12.5px;text-align:left;padding:0 6px 0 0;white-space:nowrap}
.hc{border:0;border-radius:6px;height:34px;font-size:11.5px;font-weight:600;transition:transform .12s,box-shadow .12s}
.hc:hover{transform:scale(1.07);box-shadow:0 0 0 2px var(--ink);position:relative;z-index:1}
.ht{font-size:12.5px;font-weight:700;align-self:center;text-align:right;padding-right:4px}
.hkey{display:flex;align-items:center;gap:8px;font-size:11.5px;color:var(--ink-3);align-self:center}.hkey em{font-style:normal}.hkey i{width:120px;height:8px;border-radius:9px;background:linear-gradient(90deg,var(--dn),var(--pn2),var(--up))}
@media(max-width:1180px){.band{grid-template-columns:repeat(3,minmax(0,1fr))}.band>.seg1:first-child{grid-column:1/-1}}
@media(max-width:700px){.band{grid-template-columns:minmax(0,1fr)}}
@media(max-width:560px){.ch{padding:14px 14px 4px}}
/* table header: one font, size and weight for every column, numbers with equal-width digits */
.ss .th,.ss .th>span{font:600 11.5px/1.2 Inter,system-ui,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-3)}
.ss .th .t{font-family:Inter,system-ui,sans-serif;font-size:11.5px;font-weight:600;letter-spacing:.04em;font-variant-numeric:tabular-nums}
.ss .th .t.cur{color:var(--ink);font-weight:700}
@media(max-width:560px){.ss .th,.ss .th>span{font-size:11px;letter-spacing:.03em}}
`;

return SectorScope;
})();

/* ------------------------------ Sector Scope (the original SectorScope.jsx, all five tabs, kept as it is) ------------------------------
   Wrapped in its own scope so its names do not clash with the rest of the page. Added for the merged page only:
   sample (built-in weekly / monthly sample, Demo chip), syncIndex / onIndexChange (the shared timeline),
   and bars that stay in place instead of sticking to the screen. */
const SectorScopeApp = (() => {
/* =====================================================================
   SECTOR SCOPE  (one page: performance overview + analysis modules)

   Single file, no dependencies besides React 17+.

   Modules (tabs in the top bar, keys 1 to 5, T theme, D density)
     Overview          every sector ranked by % change, session replay, a card of
                       stocks for each sector, search, filters and jump chips
     Relative strength sectors against the index over 1D / 1W / 1M
     Breadth           who really drives a sector's move (waterfall + gauge)
     Volume check      is a big move backed by volume?

   Everything shares one data source, one replay time and one "focus sector":
     * tap a bar in the Overview, or a row / chip / dot anywhere, to focus a sector
     * the Breadth module opens on the focus sector
     * every module shows an "Open stocks" shortcut to that sector's card
     * when the Overview replays an earlier time, every module follows it

   ---------------------------------------------------------------------
   DATA SHAPES (JSDoc)

   @typedef {{ sector: string, change: number, label?: string }} SectorPoint
     change = today's % change of the sector (0.42 means +0.42 %)
   @typedef {{ time: string, data: SectorPoint[] }} Frame          e.g. time "09:15"
   @typedef {{ symbol: string, change: number, ltp: number, name?: string, logo?: string,
               weight?: number,          market-cap weight in % (Breadth; equal weights if missing)
               volumeRatio?: number,     today's volume compared with normal (Volume check)
               volume?: number, avgVolume?: number,   or give these two instead
               spark?: number[] }} Stock

   PROPS (all optional)
     timeline        Frame[]            one snapshot per time step (drives the replay)
     data            SectorPoint[]      single snapshot (used when there is no timeline)
     stocks          { [sector]: Stock[] } | (sector, time) => Stock[]
     performance     { [sector]: { w1, m1, trend? } }   1-week and 1-month % per sector
     benchmark       { name, d1?, w1, m1 }    the index used by Relative strength
                     (without d1 the average of all sectors is used for 1D)
     status          "live" | "closed" | "loading" | "error"
     error / onRetry message + retry button for the error state
     onRefresh       async () => SectorPoint[]      latest snapshot (appended / updated)
     refreshMs       poll onRefresh every N ms (0 = off)
     staleAfterMs    show "Stale" after N ms without an update (default 120000)
     onStockAction   (type: "candle" | "chart", stock, sector) => void
     onViewAll       (sector) => void
     onBulkAction    (type: "watchlist" | "compare", stocks, sector) => void
     sessionEnd      "15:30"       time label used when only a single `data` snapshot is given
     currency        "₹"           shown in the LTP column header
     theme           "light" (default) | "dark" | "system"  (the board follows this; it keeps no theme of its own)
     persistKey      "sectorscope:prefs"   localStorage key (false = don't remember)
     deepLink        true     #sector-<name> links and browser Back support
     bootHash        null     a #sector-... hash read at page load, after it was taken out of the URL
     loadFonts       true     injects the Google Fonts <link> once (false = the host loads them)
     stickyTop       8        extra px offset for sticky bars when the host has a fixed header

   With no data props at all the page runs on built-in demo data.
   ===================================================================== */

/* ------------------------------ constants ------------------------------ */

const UP = "var(--up)";
const DN = "var(--dn)";
const stop = (c, o = 1) => ({ stopColor: c, stopOpacity: o });

const MOCK_DATA = [
  { sector: "Capgoods", change: 1.42 }, { sector: "Finance", change: 1.18 },
  { sector: "Power", change: 0.96 }, { sector: "Metal", change: 0.81 },
  { sector: "Infra", change: 0.64 }, { sector: "Pharma", change: 0.47 },
  { sector: "Consumer", change: 0.33 }, { sector: "Cement", change: 0.21 },
  { sector: "Healthcare", change: 0.09 }, { sector: "Auto", change: -0.04 },
  { sector: "Bank", change: -0.12 }, { sector: "Telecom", change: -0.21 },
  { sector: "Energy", change: -0.27 }, { sector: "Fmcg", change: -0.33 },
  { sector: "It", change: -0.38 }, { sector: "Realty", change: -0.44 },
  { sector: "Conglomerate", change: -0.19 }, { sector: "Chemical", change: -0.47 },
];

/* demo constituents: [symbol, approx. base price] */
const STOCK_BASE = {
  Capgoods: [["ABB", 5400], ["ASTRAL", 1450], ["CGPOWER", 690], ["KEI", 3900], ["POLYCAB", 6900], ["SIEMENS", 3200]],
  Finance: [["ABCAPITAL", 260], ["ANGELONE", 2700], ["BAJAJFINSV", 1950], ["SBICARD", 880], ["SBILIFE", 1800], ["SHRIRAMFIN", 640]],
  Power: [["ADANIENSOL", 900], ["ADANIGREEN", 1050], ["ADANIPOWER", 150], ["PREMIERENE", 1000], ["TATAPOWER", 390], ["WAAREEENER", 3100]],
  Infra: [["LT", 3700], ["IRB", 45], ["NBCC", 105], ["RVNL", 360], ["KEC", 800], ["NCC", 190]],
  Metal: [["TATASTEEL", 165], ["JSWSTEEL", 1100], ["HINDALCO", 750], ["VEDL", 480], ["SAIL", 130], ["NMDC", 75]],
  Pharma: [["SUNPHARMA", 1700], ["CIPLA", 1500], ["DRREDDY", 1250], ["LUPIN", 2000], ["AUROPHARMA", 1200], ["ZYDUSLIFE", 950]],
  Consumer: [["TITAN", 3600], ["TRENT", 4700], ["DMART", 4100], ["PAGEIND", 45000], ["VOLTAS", 1400], ["KALYANKJIL", 480]],
  Cement: [["ULTRACEMCO", 12000], ["AMBUJACEM", 560], ["SHREECEM", 27000], ["DALBHARAT", 2100], ["ACC", 1900], ["RAMCOCEM", 1000]],
  Healthcare: [["APOLLOHOSP", 7300], ["MAXHEALTH", 1150], ["FORTIS", 800], ["LALPATHLAB", 3200], ["METROPOLIS", 1900], ["SYNGENE", 650]],
  Auto: [["MARUTI", 12500], ["M&M", 3300], ["BAJAJ-AUTO", 8600], ["EICHERMOT", 6000], ["HEROMOTOCO", 5200], ["TVSMOTOR", 2900]],
  Bank: [["HDFCBANK", 990], ["ICICIBANK", 1400], ["SBIN", 850], ["KOTAKBANK", 2100], ["AXISBANK", 1150], ["INDUSINDBK", 800]],
  Telecom: [["BHARTIARTL", 1950], ["IDEA", 8], ["INDUSTOWER", 380], ["TATACOMM", 1700], ["HFCL", 80], ["TEJASNET", 650]],
  Energy: [["RELIANCE", 1450], ["ONGC", 240], ["BPCL", 330], ["IOC", 160], ["GAIL", 180], ["COALINDIA", 390]],
  Fmcg: [["HINDUNILVR", 2400], ["ITC", 410], ["NESTLEIND", 1250], ["BRITANNIA", 5800], ["DABUR", 520], ["TATACONSUM", 1100]],
  It: [["TCS", 3100], ["INFY", 1550], ["HCLTECH", 1600], ["WIPRO", 260], ["TECHM", 1550], ["LTIM", 5300]],
  Realty: [["DLF", 760], ["GODREJPROP", 2300], ["LODHA", 1250], ["OBEROIRLTY", 1700], ["PRESTIGE", 1600], ["PHOENIXLTD", 1700]],
  Conglomerate: [["ADANIENT", 2400], ["GRASIM", 2700], ["TATAINVEST", 6500], ["GODREJIND", 1100], ["BAJAJHLDNG", 12000], ["MAHINDCIE", 600]],
  Chemical: [["PIDILITIND", 3000], ["SRF", 2800], ["UPL", 650], ["DEEPAKNTR", 1900], ["TATACHEM", 950], ["AARTIIND", 400]],
};

/* acronyms that should not be title-cased */
const DISPLAY = { it: "IT", fmcg: "FMCG", psu: "PSU", pse: "PSE", nbfc: "NBFC", cpse: "CPSE", esg: "ESG" };

/* ------------------------------ helpers ------------------------------ */

const pad = (n) => String(n).padStart(2, "0");
const r2 = (v) => Math.round(v * 100) / 100;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sign = (v) => (v > 0 ? "+" : v < 0 ? "−" : "");
const dir = (v) => (v >= 0 ? "up" : "dn");
const pct = (v, d = 2) => `${sign(v)}${Math.abs(v).toFixed(d)}%`;
const fmtP = (v) =>
  Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtVol = (v) => {
  try { return new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(v); }
  catch (e) { return String(v); }
};
const hhmm = () => {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
const labelOf = (r) => {
  if (!r) return "";
  if (r.label) return r.label;
  return DISPLAY[String(r.sector).toLowerCase()] || r.sector;
};
const slugOf = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/* cheap content signature so a new array *identity* with the same content
   does not reset playback (live feeds usually re-create arrays every render) */
function signature(timeline, data) {
  const hasT = timeline && timeline.length;
  const src = hasT ? timeline : data;
  if (!src || !src.length) return "empty";
  const last = hasT ? timeline[timeline.length - 1] : { time: "", data };
  const d = last.data || [];
  let sum = 0, k = 0;
  // every frame counts, not only the newest: a repaired earlier reading must reach the chart too
  (hasT ? timeline : [last]).forEach((f) => (f.data || []).forEach((r) => { sum += (Number(r.change) || 0) * ++k; }));
  return `${hasT ? timeline.length : 0}|${last.time}|${d.length}|${sum.toFixed(4)}`;
}

/* "nice" gridline values inside [lo, hi] */
function niceTicks(lo, hi) {
  const span = hi - lo || 1;
  const steps = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25, 50];
  const step = steps.find((s) => span / s <= 6) || 100;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}

function smoothPath(pts) {
  if (pts.length < 2) return "";
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const t = 0.18;
    d += ` C${p1.x + (p2.x - p0.x) * t},${p1.y + (p2.y - p0.y) * t} ${p2.x - (p3.x - p1.x) * t},${p2.y - (p3.y - p1.y) * t} ${p2.x},${p2.y}`;
  }
  return d;
}

/* scroll to an element: smooth when close, instant when far (works in any scroll parent) */
function jumpTo(el) {
  if (!el) return;
  /* the screen height, not the frame's: a viewer may show the page at its full height and scroll it from outside */
  const screenH = Math.min(window.innerHeight, (window.screen && window.screen.height) || window.innerHeight);
  const far = Math.abs(el.getBoundingClientRect().top) > screenH * 1.2;
  el.scrollIntoView({ behavior: far ? "auto" : "smooth", block: "start" });
}

function readPrefs(key) {
  if (key === false || typeof window === "undefined") return {};
  try { return JSON.parse(window.localStorage.getItem(key)) || {}; } catch (e) { return {}; }
}

/* ------------------------------ demo data ------------------------------ */

/* demo session 09:15 -> 15:30 (NSE close) in 15-minute steps. Sectors start flat, wander
   (so ranks cross over) and settle exactly on MOCK_DATA at the last step. */
function makeMockTimeline() {
  const times = [];
  for (let m = 9 * 60 + 15; m <= 15 * 60 + 30; m += 15) times.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  const T = times.length - 1;
  const rnd = mulberry32(11);
  const sg = () => (rnd() < 0.5 ? -1 : 1);
  const ps = MOCK_DATA.map((d) => ({
    sector: d.sector, end: d.change,
    a1: (0.22 + rnd() * 0.3) * sg(), f1: 1 + rnd() * 1.6, p1: rnd() * 6.28,
    a2: (0.1 + rnd() * 0.2) * sg(), f2: 2.5 + rnd() * 2.5, p2: rnd() * 6.28,
  }));
  return times.map((time, i) => {
    const u = i / T, env = Math.sin(Math.PI * u);
    return {
      time,
      data: ps.map((q) => ({
        sector: q.sector,
        change: r2(q.end * u + env * (q.a1 * Math.sin(q.f1 * 6.283 * u + q.p1) + q.a2 * Math.sin(q.f2 * 6.283 * u + q.p2))),
      })),
    };
  });
}

/* weekly / monthly performance for the demo (1W %, 1M %) and a short trend line */
const PERF_RAW = {
  Capgoods: [3.4, 6.1], Finance: [2.4, 5.6], Power: [3.1, 7.9], Metal: [2.6, 6.8], Infra: [1.1, 3.3], Pharma: [1.8, 1.1],
  Bank: [1.9, 4.2], Auto: [1.6, 5.0], Energy: [-0.6, 0.9], Fmcg: [1.6, 1.8], It: [-1.1, -2.4], Realty: [-2.2, -3.5],
  Consumer: [1.0, 2.6], Cement: [0.5, 1.9], Healthcare: [0.9, 2.2], Telecom: [-0.4, 1.2], Conglomerate: [0.3, 2.0], Chemical: [-1.4, -1.8],
};
const PERF_DEMO = Object.fromEntries(Object.entries(PERF_RAW).map(([name, [w1, m1]]) => {
  const r = mulberry32(hashStr(name) + 7);
  const trend = [];
  for (let j = 0; j < 8; j++) trend.push(r2(w1 * (j / 7) + (r() - 0.5) * Math.max(0.5, Math.abs(w1)) * 0.5));
  trend[7] = w1;
  return [name, { w1, m1, trend }];
}));
const BENCH_DEMO = { name: "Nifty 50", d1: 0.35, w1: 1.2, m1: 3.1 };

/* demo stock moves: follow the sector (beta) plus their own wiggle per step.
   hist = the sector's % change at every step up to now. Stock moves are shifted at every
   step so the size-weighted average equals the sector's move, like a real sector index. */
function mockStocks(sector, hist, progress) {
  const base = STOCK_BASE[sector] || [];
  const h = hist && hist.length ? hist : [0];
  const P = base.map(([symbol, price]) => {
    const rnd = mulberry32(hashStr(symbol));
    return {
      symbol, price, beta: 0.6 + rnd() * 1.2, a: 0.5 + rnd() * 0.9, f: 0.5 + rnd() * 0.7, ph: rnd() * 6.28,
      w0: Math.pow(rnd() + 0.15, 2.2) * (rnd() < 0.3 ? 3 : 1), vm: 0.35 + rnd() * 2.9, avg: (0.4 + rnd() * 4.6) * 1e6,
    };
  });
  const sum = P.reduce((s, p) => s + p.w0, 0) || 1;
  const W = P.map((p) => r2((p.w0 / sum) * 100));
  const spark = P.map(() => []);
  h.forEach((c, j) => {
    const raw = P.map((p) => c * p.beta + Math.min(1, j / 3) * p.a * Math.sin(p.f * j + p.ph));
    const cap = raw.reduce((s, v, i) => s + (v * W[i]) / 100, 0);
    const shift = c - cap;
    raw.forEach((v, i) => spark[i].push(r2(v + shift)));
  });
  const last = h.length - 1;
  return P.map((p, i) => {
    const change = spark[i][last];
    const volMult = r2(clamp(p.vm * (1 + 0.15 * Math.sin(0.9 * last + p.ph)), 0.2, 3.4));
    return {
      symbol: p.symbol, weight: W[i], change, spark: spark[i], ltp: r2(p.price * (1 + change / 100)),
      volume: Math.round(p.avg * Math.max(progress, 0.02) * volMult), avgVolume: Math.round(p.avg), volMult,
    };
  });
}

/* real data: work out "volume compared with normal" when only raw volumes are given */
function normStock(s, progress) {
  const out = { change: 0, ltp: 0, ...s };
  if (out.volMult == null) {
    if (out.volumeRatio != null) out.volMult = out.volumeRatio;
    else if (out.avgVolume && out.volume != null) out.volMult = r2(out.volume / (out.avgVolume * Math.max(progress, 0.02)));
    else out.volMult = null;
  }
  return out;
}

/* ------------------------------ hooks ------------------------------ */

const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

function useWidth(ref) {
  const [w, setW] = useState(0);
  const [el, setEl] = useState(null);
  // pick up the element whenever it mounts or changes (some charts render only once data exists)
  useIsoLayoutEffect(() => { if (ref.current !== el) setEl(ref.current); });
  useIsoLayoutEffect(() => {
    if (!el) return;
    setW(el.clientWidth || 960);
    if (typeof ResizeObserver === "undefined") return;
    let raf;
    const ro = new ResizeObserver((e) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setW(Math.round(e[0].contentRect.width) || 960));
    });
    ro.observe(el);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [el]);
  return w;
}

/* eases each key's rank (position) and value toward its target.
   keys starting with "_" (axis domain) start at their target instead of 0 */
function useTween(targets, dur) {
  const startFor = (k, t) => ({ rank: t.rank, val: k.charAt(0) === "_" ? t.val : 0 });
  const [state, setState] = useState(() => {
    const o = {};
    for (const k in targets) o[k] = startFor(k, targets[k]);
    return o;
  });
  const cur = useRef(state);
  const durRef = useRef(dur);
  durRef.current = dur;
  useEffect(() => {
    const reduce = typeof window !== "undefined" && window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const from = cur.current, start = performance.now(), d = reduce ? 1 : Math.max(durRef.current, 1);
    let raf;
    const tick = (now) => {
      const t = Math.min((now - start) / d, 1), e = 1 - Math.pow(1 - t, 3), next = {};
      for (const k in targets) {
        const f = from[k] || startFor(k, targets[k]);
        next[k] = { rank: f.rank + (targets[k].rank - f.rank) * e, val: f.val + (targets[k].val - f.val) * e };
      }
      cur.current = next;
      setState(next);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [targets]);
  return state;
}

/* ------------------------------ small pieces ------------------------------ */

const IconUp = ({ s = 14, w = 3 }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 19V5M5 12l7-7 7 7" />
  </svg>
);

function Spark({ data, w = 56, h = 20, className, trend }) {
  if (!data || data.length < 2) return <span className={className} />;
  const lo = Math.min(...data), hi = Math.max(...data), span = hi - lo || 1;
  const pts = data.map((v, i) => [(i / (data.length - 1)) * (w - 4) + 2, h - 2 - ((v - lo) / span) * (h - 4)]);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const col = (trend ? data[data.length - 1] >= data[0] : data[data.length - 1] >= 0) ? UP : DN;
  const last = pts[pts.length - 1];
  return (
    <svg className={className} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <path d={d} fill="none" stroke={col} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="2" fill={col} />
    </svg>
  );
}

function Avatar({ s }) {
  const hue = hashStr(s.symbol) % 360;
  const [failed, setFailed] = useState(false);
  if (!failed) return <img className="ss-av is-logo" src={s.logo || `/logos/${encodeURIComponent(s.symbol)}.png`} alt="" loading="lazy" onError={() => setFailed(true)} />;
  return (
    <span className="ss-av" style={{ background: `hsl(${hue} 70% 50% / .16)`, color: `hsl(${hue} 75% var(--av-l))` }} aria-hidden="true">
      {s.symbol.replace(/[^A-Z]/g, "").slice(0, 2)}
    </span>
  );
}

const CandleIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <path d="M8 3v3M8 18v3M16 6v3M16 15v3" /><rect x="5.5" y="6" width="5" height="12" rx="1.2" /><rect x="13.5" y="9" width="5" height="6" rx="1.2" />
  </svg>
);
const TrendIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="16" rx="3.5" /><path d="M7 14.5l3.2-3.2 2.6 2.2L17 9.5" />
  </svg>
);

/* labels take whole slots in the current visual order (a permutation, so two labels can never share
   a spot), which keeps names and values from overlapping while bars slide past each other */
function slotsOf(list) {
  const out = {};
  [...list].sort((p, q) => p.a.rank - q.a.rank || p.rank - q.rank).forEach((r, i) => { out[r.sector] = i; });
  return out;
}

/* ------------------------------ charts ------------------------------ */

/* vertical bars / area (tablet + desktop) */
function VChart({ width, rows, anim, hiA, loA, mode, prevRank, selected, onSelect }) {
  const [hover, setHover] = useState(null);
  const [armed, setArmed] = useState(null);       // touch: first tap previews, second tap opens
  const [focusI, setFocusI] = useState(0);
  const hitRefs = useRef([]);
  const touch = useRef({ is: false, armed: null, was: false });

  const n = rows.length;
  const ml = width < 700 ? 56 : 70;
  const mr = 14;
  const mt = 34;
  const plotW = Math.max(width - ml - mr, 120);
  const band = plotW / Math.max(n, 1);
  const rotate = band < 80;
  const longest = Math.max(...rows.map((r) => labelOf(r).length), 4);
  const logo = Math.min(24, Math.floor(band * 0.5));             // the sector's logo under its bar, above its name
  const mb = (rotate ? Math.ceil(longest * 7.4 * 0.62) + 30 : 46) + logo + 8; // room for the logo and the (rotated) label
  const height = 314 + mb;                                       // the plot itself always keeps its 280px
  const plotH = height - mt - mb;

  const y = (v) => mt + ((hiA - v) / (hiA - loA)) * plotH;
  const x = (pos) => ml + band * (pos + 0.5);
  const zeroY = y(0);
  const barW = Math.min(band * 0.56, 40);
  const ticks = niceTicks(loA, hiA);

  const list = rows.map((r, i) => ({ ...r, rank: i, a: anim[r.sector] || { rank: i, val: 0 } }));
  const slot = slotsOf(list);
  const ordered = [...list].sort((p, q) => p.a.rank - q.a.rank);
  const pts = ordered.map((r) => ({ x: x(r.a.rank), y: y(r.a.val) }));
  const line = smoothPath(pts);
  const area = pts.length > 1 ? `${line} L${pts[pts.length - 1].x},${zeroY} L${pts[0].x},${zeroY} Z` : "";

  const h = hover != null ? rows[hover] : null;
  const delta = h && prevRank && prevRank[h.sector] != null ? prevRank[h.sector] - hover : 0;
  const tipLeft = hover != null ? Math.min(Math.max(x(hover), 84), width - 84) : 0;
  const tipTop = h ? Math.max(Math.min(y(h.change), zeroY) - 104, 2) : 0;
  const activeRank = hover != null ? hover : selected ? rows.findIndex((r) => r.sector === selected) : -1;

  const summary = n
    ? `Sector performance chart. Strongest ${labelOf(rows[0])} ${pct(rows[0].change)}, weakest ${labelOf(rows[n - 1])} ${pct(rows[n - 1].change)}. Use the left and right arrow keys to browse and Enter to open a sector's stocks.`
    : "Sector performance chart";

  const go = (j) => {
    const k = Math.max(0, Math.min(n - 1, j));
    setFocusI(k);
    setHover(k);
    const el = hitRefs.current[k];
    if (el && el.focus) el.focus();
  };

  return (
    <div style={{ position: "relative", width: "100%" }}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="group" aria-label={summary} style={{ display: "block" }}>
        <defs>
          <linearGradient id="ss-up" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={stop("var(--up-a)")} /><stop offset="1" style={stop("var(--up-b)")} />
          </linearGradient>
          <linearGradient id="ss-dn" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={stop("var(--dn-b)")} /><stop offset="1" style={stop("var(--dn-a)")} />
          </linearGradient>
          <linearGradient id="ss-aup" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={stop(UP, 0.4)} /><stop offset="1" style={stop(UP, 0)} />
          </linearGradient>
          <linearGradient id="ss-adn" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0" style={stop(DN, 0.4)} /><stop offset="1" style={stop(DN, 0)} />
          </linearGradient>
          <filter id="ss-glow" x="-30%" y="-20%" width="160%" height="140%"><feGaussianBlur stdDeviation="6" /></filter>
          <clipPath id="ss-cu"><rect x={ml} y={0} width={plotW} height={Math.max(zeroY, 0)} /></clipPath>
          <clipPath id="ss-cd"><rect x={ml} y={zeroY} width={plotW} height={Math.max(height - zeroY, 0)} /></clipPath>
        </defs>

        <rect x={ml} y={mt} width={plotW} height={Math.max(zeroY - mt, 0)} fill={UP} opacity="0.035" />
        <rect x={ml} y={zeroY} width={plotW} height={Math.max(mt + plotH - zeroY, 0)} fill={DN} opacity="0.035" />

        {ticks.map((t) => {
          const zero = Math.abs(t) < 1e-9;
          return (
            <g key={t} aria-hidden="true">
              {!zero && <line x1={ml} x2={ml + plotW} y1={y(t)} y2={y(t)} stroke="var(--grid)" strokeDasharray="2 6" />}
              <text x={ml - 12} y={y(t)} textAnchor="end" dominantBaseline="middle" className="ss-mono"
                fontSize="10.5" fontWeight="600" fill={zero ? "var(--ink)" : t > 0 ? UP : DN} opacity={zero ? 0.9 : 0.85}>
                {pct(t)}
              </text>
            </g>
          );
        })}

        {hover != null && <rect x={ml + band * hover} y={mt - 6} width={band} height={plotH + 6} rx="10" fill="var(--hover)" />}
        <line x1={ml} x2={ml + plotW} y1={zeroY} y2={zeroY} stroke="var(--zero)" strokeWidth="1.5" />

        {mode === "bar" && (
          <g aria-hidden="true">
            {/* one blur pass for all glows (much cheaper than one filter per bar) */}
            <g filter="url(#ss-glow)" opacity="0.32">
              {list.map((r) => {
                const up = r.a.val >= 0, hh = Math.max(Math.abs(y(r.a.val) - zeroY), 3);
                return <rect key={r.sector} x={x(r.a.rank) - barW / 2} y={up ? zeroY - hh : zeroY} width={barW} height={hh} rx={Math.min(7, barW / 2)} fill={up ? UP : DN} />;
              })}
            </g>
            {list.map((r) => {
              const { rank: pos, val } = r.a;
              const up = val >= 0;
              const hh = Math.max(Math.abs(y(val) - zeroY), 3);
              const top = up ? zeroY - hh : zeroY;
              const bx = x(pos) - barW / 2, rx = Math.min(7, barW / 2);
              return (
                <g key={r.sector}>
                  <rect x={bx} y={top} width={barW} height={hh} rx={rx} fill={up ? "url(#ss-up)" : "url(#ss-dn)"} />
                  <rect x={bx} y={up ? top : top + hh - 3} width={barW} height="3" rx="1.5" fill="#fff" opacity="0.5" />
                  <text x={x(slot[r.sector])} y={up ? top - 9 : top + hh + 16} textAnchor="middle" className="ss-mono"
                    fontSize="11" fontWeight="700" fill={up ? UP : DN} opacity={band < 46 && activeRank !== r.rank ? 0 : 1}>
                    {pct(r2(val))}
                  </text>
                </g>
              );
            })}
          </g>
        )}

        {mode === "area" && n > 1 && (
          <g aria-hidden="true">
            <g clipPath="url(#ss-cu)">
              <path d={area} fill="url(#ss-aup)" />
              <path d={line} fill="none" stroke={UP} strokeWidth="5" opacity="0.25" filter="url(#ss-glow)" />
              <path d={line} fill="none" stroke={UP} strokeWidth="2.4" strokeLinecap="round" />
            </g>
            <g clipPath="url(#ss-cd)">
              <path d={area} fill="url(#ss-adn)" />
              <path d={line} fill="none" stroke={DN} strokeWidth="5" opacity="0.25" filter="url(#ss-glow)" />
              <path d={line} fill="none" stroke={DN} strokeWidth="2.4" strokeLinecap="round" />
            </g>
            {list.map((r) => (
              <circle key={r.sector} cx={x(r.a.rank)} cy={y(r.a.val)} r={activeRank === r.rank ? 6 : 3.6}
                fill="var(--card)" stroke={r.a.val >= 0 ? UP : DN} strokeWidth="2.2" />
            ))}
          </g>
        )}

        <g aria-hidden="true">
          {list.map((r) => {
            const lx = x(slot[r.sector]), ly = mt + plotH + logo + 28, on = activeRank === r.rank;
            return (
              <g key={r.sector}>
                <image href={sectorLogoSrc(r.sector)} x={lx - logo / 2} y={mt + plotH + 9} width={logo} height={logo} />
                <text x={lx} y={ly} textAnchor={rotate ? "end" : "middle"}
                  transform={rotate ? `rotate(-38 ${lx} ${ly})` : undefined}
                  className="ss-xl" fontWeight={on ? 700 : 600} fill={on ? "var(--ink)" : "var(--muted)"}>
                  {labelOf(r)}
                </text>
              </g>
            );
          })}
        </g>

        {rows.map((r, i) => {
          const d = prevRank && prevRank[r.sector] != null ? prevRank[r.sector] - i : 0;
          return (
            <rect key={r.sector} ref={(el) => { hitRefs.current[i] = el; }}
              x={ml + band * i} y={0} width={band} height={height} fill="transparent"
              role="button" tabIndex={focusI === i ? 0 : -1} aria-pressed={selected === r.sector}
              aria-label={`${labelOf(r)}, ${pct(r.change)}, rank ${i + 1} of ${n}${d ? `, ${d > 0 ? "up" : "down"} ${Math.abs(d)} since previous step` : ""}. Open stocks`}
              onMouseEnter={() => setHover(i)} onMouseLeave={() => { setHover(null); setArmed(null); touch.current.armed = null; }}
              onFocus={() => { setHover(i); setFocusI(i); }} onBlur={() => setHover(null)}
              onPointerDown={(e) => { touch.current.is = e.pointerType === "touch"; touch.current.was = touch.current.armed === i; }}
              onClick={() => {
                const t = touch.current;
                if (t.is && !t.was) { t.armed = i; setArmed(i); setHover(i); return; }
                t.armed = null; setArmed(null);
                onSelect && onSelect(r.sector);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect && onSelect(r.sector); }
                else if (e.key === "ArrowRight") { e.preventDefault(); go(i + 1); }
                else if (e.key === "ArrowLeft") { e.preventDefault(); go(i - 1); }
                else if (e.key === "Home") { e.preventDefault(); go(0); }
                else if (e.key === "End") { e.preventDefault(); go(n - 1); }
              }}
              style={{ cursor: "pointer", outline: "none" }} />
          );
        })}
      </svg>

      {h && (
        <div className="ss-tip" style={{ left: tipLeft, top: tipTop }} aria-hidden="true">
          <div className="ss-tip-top"><b>{labelOf(h)}</b><span className="ss-rank">#{hover + 1}/{n}</span></div>
          <div className="ss-mono ss-tip-val" style={{ color: h.change >= 0 ? UP : DN }}>
            {h.change >= 0 ? "▲" : "▼"} {pct(h.change)}
          </div>
          {delta !== 0 && (
            <div className="ss-rank" style={{ marginTop: 4 }}>
              {delta > 0 ? `▲ up ${delta}` : `▼ down ${-delta}`} {Math.abs(delta) === 1 ? "place" : "places"} vs prev step
            </div>
          )}
          {armed === hover && <div className="ss-rank ss-tip-hint">Tap again to open stocks</div>}
        </div>
      )}
    </div>
  );
}

/* horizontal bars (phones): every sector is a readable row, values always visible */
function HChart({ width, rows, anim, hiA, loA, selected, onSelect }) {
  const [hl, setHl] = useState(null);
  const n = rows.length, rowH = 34, top = 6;
  const labelW = Math.min(124, Math.max(98, Math.round(width * 0.3)));
  const plotL = labelW + 10, plotR = width - 8, plotW = Math.max(plotR - plotL, 60);
  const x = (v) => plotL + ((v - loA) / (hiA - loA)) * plotW;
  const zeroX = x(0);
  const height = top * 2 + n * rowH;
  const list = rows.map((r, i) => ({ ...r, rank: i, a: anim[r.sector] || { rank: i, val: 0 } }));
  const slot = slotsOf(list);

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="group"
      aria-label="Sector performance, strongest at the top" style={{ display: "block" }}>
      <defs>
        <linearGradient id="ss-hup" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" style={stop("var(--up-b)")} /><stop offset="1" style={stop("var(--up-a)")} />
        </linearGradient>
        <linearGradient id="ss-hdn" x1="1" y1="0" x2="0" y2="0">
          <stop offset="0" style={stop("var(--dn-b)")} /><stop offset="1" style={stop("var(--dn-a)")} />
        </linearGradient>
      </defs>
      {hl != null && <rect x={0} y={top + hl * rowH} width={width} height={rowH} rx="8" fill="var(--hover)" stroke="var(--accent)" strokeOpacity=".5" />}
      <line x1={zeroX} x2={zeroX} y1={top} y2={height - top} stroke="var(--zero)" strokeWidth="1.5" />
      {list.map((r) => {
        const { rank: pos, val } = r.a;
        const yc = top + pos * rowH + rowH / 2;
        const ys = top + slot[r.sector] * rowH + rowH / 2;
        const up = val >= 0, xv = x(val);
        const bx = Math.min(zeroX, xv), bw = Math.max(Math.abs(xv - zeroX), 3);
        const LW = 54;
        const outside = up ? xv + 6 + LW <= width : xv - 6 - LW >= plotL;
        const inside = !outside && bw >= LW + 8;
        const tx = outside ? (up ? xv + 6 : xv - 6) : inside ? (up ? xv - 6 : xv + 6) : up ? zeroX - 6 : zeroX + 6;
        const anchor = outside ? (up ? "start" : "end") : inside ? (up ? "end" : "start") : up ? "end" : "start";
        const on = selected === r.sector;
        return (
          <g key={r.sector}>
            <image href={sectorLogoSrc(r.sector)} x={0} y={ys - 10} width={20} height={20} />
            <text x={26} y={ys} dominantBaseline="middle" className="ss-xl" fontWeight={on ? 700 : 600} fill={on ? "var(--ink)" : "var(--muted)"}>
              {labelOf(r)}
            </text>
            <rect x={bx} y={yc - 9} width={bw} height="18" rx="6" fill={up ? "url(#ss-hup)" : "url(#ss-hdn)"} />
            <text x={tx} y={ys} dominantBaseline="middle" textAnchor={anchor} className="ss-mono" fontSize="11" fontWeight="700"
              fill={inside ? (up ? "var(--on-up)" : "var(--on-dn)") : up ? UP : DN}>
              {pct(r2(val))}
            </text>
          </g>
        );
      })}
      {rows.map((r, i) => (
        <rect key={r.sector} x={0} y={top + i * rowH} width={width} height={rowH} fill="transparent" role="button" tabIndex={0}
          aria-label={`${labelOf(r)}, ${pct(r.change)}, rank ${i + 1} of ${n}. Open stocks`}
          onClick={() => onSelect && onSelect(r.sector)}
          onMouseEnter={() => setHl(i)} onMouseLeave={() => setHl(null)} onFocus={() => setHl(i)} onBlur={() => setHl(null)}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect && onSelect(r.sector); } }}
          style={{ cursor: "pointer", outline: "none" }} />
      ))}
    </svg>
  );
}

/* the animation state lives HERE, so only the chart re-renders on every frame */
const SectorChart = memo(function SectorChart({ rows, domain, dur, mode, compact, prevRank, selected, onSelect }) {
  const ref = useRef(null);
  const width = useWidth(ref);
  const targets = useMemo(() => {
    const t = {};
    rows.forEach((r, i) => { t[r.sector] = { rank: i, val: r.change }; });
    t._hi = { rank: 0, val: domain.hi };
    t._lo = { rank: 0, val: domain.lo };
    return t;
  }, [rows, domain.hi, domain.lo]);
  const anim = useTween(targets, dur);
  const hiA = anim._hi ? anim._hi.val : domain.hi;
  const loA = anim._lo ? anim._lo.val : domain.lo;
  return (
    <div ref={ref} style={{ width: "100%" }}>
      {width > 0 && (compact
        ? <HChart width={width} rows={rows} anim={anim} hiA={hiA} loA={loA} selected={selected} onSelect={onSelect} />
        : <VChart width={width} rows={rows} anim={anim} hiA={hiA} loA={loA} mode={mode} prevRank={prevRank} selected={selected} onSelect={onSelect} />)}
    </div>
  );
});

/* ------------------------------ stock tables + cards ------------------------------ */

function StockTable({ label, tone, items, sel, onToggle, onToggleAll, onAction, empty, currency }) {
  const allOn = items.length > 0 && items.every((s) => sel[s.symbol]);
  if (items.length === 0 && empty) {
    return (
      <div className="ss-tbl">
        {label && <div className="ss-tbl-label" style={{ color: tone }}>{label}</div>}
        <div className="ss-tbl-empty">{empty}</div>
      </div>
    );
  }
  const hasSpark = items.some((s) => Array.isArray(s.spark) && s.spark.length > 1);
  const hasVol = items.some((s) => s.volume != null);
  return (
    <div className={`ss-tbl ${hasSpark ? "has-spark" : ""} ${hasVol ? "has-vol" : ""}`}>
      {label && <div className="ss-tbl-label" style={{ color: tone }}>{label}</div>}
      <div className="ss-row ss-row-head">
        <input type="checkbox" checked={allOn} onChange={() => onToggleAll(items, allOn)} aria-label={`Select all ${label || "stocks"}`} />
        <span>Symbol</span><span className="ss-acts" />
        {hasSpark && <span className="ss-spark-cell">Trend</span>}
        <span className="ss-c-r">Change %</span>
        <span className="ss-c-r">LTP{currency ? ` (${currency})` : ""}</span>
        {hasVol && <span className="ss-c-r ss-vol">Vol</span>}
      </div>
      {items.map((s) => (
        <div className="ss-row" key={s.symbol}>
          <input type="checkbox" checked={!!sel[s.symbol]} onChange={() => onToggle(s.symbol)} aria-label={`Select ${s.symbol}`} />
          <span className="ss-sym"><Avatar s={s} /><b title={s.name || s.symbol}>{s.symbol}</b></span>
          <span className="ss-acts">
            <button onClick={() => onAction("candle", s)} aria-label={`${s.symbol} candles`} title="Candles"><CandleIcon /></button>
            <button onClick={() => onAction("chart", s)} aria-label={`${s.symbol} chart`} title="Chart"><TrendIcon /></button>
          </span>
          {hasSpark && <Spark data={s.spark} className="ss-spark-cell" />}
          <span className={`ss-pill ss-mono ${s.change >= 0 ? "is-up" : "is-dn"}`}>{pct(s.change)}</span>
          <span className="ss-ltp ss-mono">{fmtP(s.ltp)}</span>
          {hasVol && <span className="ss-ltp ss-mono ss-vol">{s.volume != null ? fmtVol(s.volume) : "–"}</span>}
        </div>
      ))}
    </div>
  );
}

const SectorCard = memo(function SectorCard({
  sector, label, change, rank, total, delta, stocks, spark, selected, flash, currency,
  hasBulk, onAction, onViewAll, onBulkAction, register,
}) {
  const [mode, setMode] = useState("top"); // "top" | "all" | "bull" | "bear"
  const [sel, setSel] = useState({});
  const setRef = useCallback((el) => register(sector, el), [register, sector]);

  const sorted = useMemo(() => [...stocks].sort((a, b) => b.change - a.change), [stocks]);
  const up = sorted.filter((s) => s.change > 0).length;
  const dn = sorted.filter((s) => s.change < 0).length;
  const flat = sorted.length - up - dn;
  const bull = sorted.filter((s) => s.change > 0);                // strongest first
  const bear = sorted.filter((s) => s.change < 0).reverse();      // weakest first
  const allList = change >= 0 ? sorted : [...sorted].reverse();   // sector direction decides order
  const gain = bull.slice(0, 3);
  const loss = bear.slice(0, 3);
  const gainEmpty = dn > 0 && up === 0 ? "No gainers right now. Every stock in this sector is down." : "No gainers yet.";
  const lossEmpty = up > 0 && dn === 0 ? "No losers right now. Every stock in this sector is up." : "No losers yet.";
  const chosen = sorted.filter((s) => sel[s.symbol]);
  const count = chosen.length;
  const tone = change >= 0 ? UP : DN;

  const toggle = (sym) => setSel((p) => ({ ...p, [sym]: !p[sym] }));
  const toggleAll = (items, on) => setSel((p) => { const n = { ...p }; items.forEach((s) => (n[s.symbol] = !on)); return n; });
  const act = (type, s) => onAction(type, s, sector);
  const open = () => {
    if (mode === "top") { onViewAll(sector); setMode("all"); } else setMode("top");
  };
  const pickMode = (m) => setMode((p) => (p === m ? "top" : m));

  const exportCsv = async () => {
    const lines = [["Symbol", "Change %", "LTP", "Volume"], ...chosen.map((s) => [s.symbol, s.change, s.ltp, s.volume == null ? "" : s.volume])];
    const csv = lines.map((r) => r.join(",")).join("\n");
    const filename = `${slugOf(label)}-stocks.csv`;
    /* inside Claude the page may not start downloads itself: hand the file to the viewer's own save */
    const cl = typeof window !== "undefined" ? window.claude : null;
    if (cl && typeof cl.use === "function") {
      try {
        const dl = await cl.use("downloads");
        if (dl) { await dl.save({ filename, data: csv }); return; }
      } catch (e) { return; /* declined or not possible here: nothing more to do */ }
    }
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  };

  const tbl = { sel, onToggle: toggle, onToggleAll: toggleAll, onAction: act, currency };

  return (
    <section ref={setRef} id={`sector-${slugOf(sector)}`}
      className={`ss-card ss-sc ${selected ? "is-sel" : ""} ${flash ? "is-flash" : ""}`} aria-label={`${label} sector stocks`}>
      <header className="ss-phead">
        <div className="ss-ptitle">
          <span className="ss-sdot" style={{ background: tone, boxShadow: `0 0 0 5px var(${change >= 0 ? "--up-soft" : "--dn-soft"})` }} />
          <SectorLogo name={sector} className="ss-slogo" />
          <h3>{label} sector</h3>
          <div className="ss-pright">
            <Spark data={spark} w={72} h={26} className="ss-hspark" />
            <span className="ss-mono ss-pchg" style={{ color: tone }}>{pct(change)}</span>
          </div>
        </div>
        <div className="ss-meta2">
          <span className="ss-rankchip ss-mono" title={`Rank ${rank + 1} of ${total}`}>#{rank + 1}<small>/{total}</small></span>
          {delta !== 0 && (
            <span className={`ss-delta ss-mono ${delta > 0 ? "is-up" : "is-dn"}`} title="Places moved since the previous step">
              {delta > 0 ? "▲" : "▼"}{Math.abs(delta)}
            </span>
          )}
          <button className={`ss-cnt is-up ss-mono ${mode === "bull" ? "is-on" : ""}`} onClick={() => pickMode("bull")}
            disabled={up === 0 && mode !== "bull"} aria-pressed={mode === "bull"} title="Show all bullish stocks">▲ {up}</button>
          <button className={`ss-cnt is-dn ss-mono ${mode === "bear" ? "is-on" : ""}`} onClick={() => pickMode("bear")}
            disabled={dn === 0 && mode !== "bear"} aria-pressed={mode === "bear"} title="Show all bearish stocks">▼ {dn}</button>
          {flat > 0 && <span className="ss-cnt is-flat ss-mono">● {flat}</span>}
        </div>
        {sorted.length > 0 && (
          <div className="ss-bread" aria-hidden="true">
            {up > 0 && <i style={{ flex: up, background: UP }} />}
            {flat > 0 && <i style={{ flex: flat, background: "var(--faint)" }} />}
            {dn > 0 && <i style={{ flex: dn, background: DN }} />}
          </div>
        )}
      </header>

      {sorted.length === 0 ? (
        <p className="ss-empty">No stock data for {label} yet. Pass it through the <code>stocks</code> prop.</p>
      ) : mode === "all" ? (
        <StockTable label={`All stocks · ${sorted.length}`} tone="var(--muted)" items={allList} {...tbl} />
      ) : mode === "bull" ? (
        bull.length ? <StockTable label={`Bullish stocks · ${bull.length}`} tone={UP} items={bull} {...tbl} />
          : <p className="ss-empty">No bullish stocks in {label} right now.</p>
      ) : mode === "bear" ? (
        bear.length ? <StockTable label={`Bearish stocks · ${bear.length}`} tone={DN} items={bear} {...tbl} />
          : <p className="ss-empty">No bearish stocks in {label} right now.</p>
      ) : (
        <div className="ss-two">
          {/* bullish sector: gainers first. bearish sector: losers first */}
          {(change >= 0
            ? [["Top gainers", UP, gain, gainEmpty], ["Top losers", DN, loss, lossEmpty]]
            : [["Top losers", DN, loss, lossEmpty], ["Top gainers", UP, gain, gainEmpty]]
          ).map(([l, color, items, empty]) => (
            <StockTable key={l} label={l} tone={color} items={items} empty={empty} {...tbl} />
          ))}
        </div>
      )}

      <footer className="ss-pfoot">
        <button className="ss-viewall" onClick={open}>
          {mode !== "top" ? "Show top movers" : "View all stocks"}
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"
            style={{ transform: mode !== "top" ? "rotate(180deg)" : "none" }} aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
        </button>
        {count > 0 && (
          <div className="ss-bulk" role="group" aria-label={`${count} stocks selected`}>
            <span className="ss-selcount">{count} selected</span>
            {hasBulk && <button onClick={() => onBulkAction("watchlist", chosen, sector)}>Watchlist</button>}
            {hasBulk && <button onClick={() => onBulkAction("compare", chosen, sector)} disabled={count < 2} title={count < 2 ? "Select at least 2 stocks" : ""}>Compare</button>}
            <button onClick={exportCsv}>Export</button>
            <button onClick={() => setSel({})}>Clear</button>
          </div>
        )}
      </footer>
    </section>
  );
});


/* ------------------------------ shared context + shell pieces ------------------------------ */

const Ctx = createContext(null);
const useX = () => useContext(Ctx);

const NAV = [
  ["overview", "Overview"], ["breadth", "Breadth"], ["vol", "Volume check"], ["rs", "Relative strength"],
];
const TF = { d1: "1D", w1: "1W", m1: "1M" };

const ICONS = {
  overview: <path d="M4 20h16M7 20V10M12 20V5M17 20v-7" />,
  rs: <path d="M5 20V11M12 20V5M19 20v-6" />,
  breadth: <path d="M4 5h5v5H4zM11 10h5v5h-5zM18 15h3v5h-3z" />,
  vol: <path d="M4 20v-7M9 20V8M14 20v-9M19 20V4" />,
};
const Icon = ({ k }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[k]}</svg>
);

/* a stock's name with its logo in front (the app's shared logos; coloured initials when a stock has none) */
const Named = ({ symbol, size = "md", children }) => (
  <span className="t-named">
    <span className="t-lg" aria-hidden="true"><StockLogo key={symbol} symbol={symbol} size={size} /></span>
    {children || <span className="t-nm" title={symbol}>{symbol}</span>}
  </span>
);

/* the same logo inside an SVG chart, centred on (x, y) */
function SvgLogo({ symbol, x, y, d }) {
  const id = useId();
  const [failed, setFailed] = useState(false);
  const r = d / 2;
  return (
    <g aria-hidden="true">
      <title>{symbol}</title>
      <circle cx={x} cy={y} r={r} fill={failed ? "var(--acc-s)" : "#fff"} stroke="var(--line)" />
      {failed
        ? <text x={x} y={y} textAnchor="middle" dominantBaseline="central" fontSize={d * 0.42} fontWeight="700" fill="var(--accent)">{symbol.slice(0, 2)}</text>
        : <>
          <clipPath id={id}><circle cx={x} cy={y} r={r - 0.5} /></clipPath>
          <image href={`/logos/${encodeURIComponent(symbol)}.png`} x={x - r} y={y - r} width={d} height={d} clipPath={`url(#${id})`} onError={() => setFailed(true)} />
        </>}
    </g>
  );
}

/* four short columns leave big gaps on a wide screen, so there a table shows its list as two halves side by side */
const inHalves = (list) => {
  const cut = Math.ceil(list.length / 2);
  return cut < list.length ? [list.slice(0, cut), list.slice(cut)] : [list];
};

const Kpi = ({ label, value, note, tone }) => (
  <div className={`t-kpi ${tone ? `k-${tone}` : ""}`}>
    <span className="t-kpi-l" title={label}>{label}</span>
    <b className={`t-kpi-v ${tone ? `is-${tone}` : ""}`}>{value}</b>
    <span className="t-kpi-n" title={note || undefined}>{note || "\u00a0"}</span>
  </div>
);

/* the tab bar already names the open section, so its title is only read out by screen readers */
const Title = ({ children }) => <h1 className="t-vh">{children}</h1>;

const Learn = ({ children }) => (
  <details className="t-learn">
    <summary>What this means</summary>
    <p>{children}</p>
  </details>
);

function NoData({ title }) {
  const { status, error, onRetry, refresh } = useX();
  return (
    <>
      <Title>{title}</Title>
      {status === "loading" ? <div className="ss-skel" aria-busy="true" aria-label="Loading sector data" />
        : status === "error" ? (
          <div className="ss-state"><b>Couldn’t load sector data</b><span>{error || "Something went wrong while fetching the latest prices."}</span>
            <button onClick={() => (onRetry ? onRetry() : refresh())}>Try again</button></div>
        ) : (
          <div className="ss-state"><b>{status === "closed" ? "Market closed" : "No sector data yet"}</b>
            <span>{status === "closed" ? "Come back when the market opens." : "Data appears here as soon as the first prices arrive."}</span></div>
        )}
    </>
  );
}

/* ------------------------------ relative strength ------------------------------ */

function RelStrength() {
  const { rows, perf, bench, hist, focus, setFocus, frameTime } = useX();
  const tfx = "d1";
  const idx = bench[tfx];
  const early = !!frameTime && frameTime < "09:45";
  const list = useMemo(() => rows.map((r) => {
    const p = perf[r.sector];
    const v = tfx === "d1" ? r.change : p && p[tfx];
    if (v == null) return null;
    const trend = p && p.trend && p.trend.length > 1 ? p.trend : hist[r.sector] || [];
    return { name: r.sector, label: labelOf(r), v, rel: r2(v - idx), trend };
  }).filter(Boolean).sort((a, b) => b.rel - a.rel), [rows, perf, tfx, idx, hist]);
  const maxRel = Math.max(0.3, ...list.map((r) => Math.abs(r.rel)));
  const beating = list.filter((r) => r.rel > 0).length;
  const best = list[0], worst = list[list.length - 1];

  return (
    <>
      <Title>Relative strength</Title>
      {early && <div className="t-note is-warn" role="note">This is the first 30 minutes of the session. Early moves are noisy, so give ranks time to settle before reading much into them.</div>}

      {best && (
        <div className="t-kpis">
          <Kpi label="Beating the index" value={`${beating} of ${list.length}`} note={`${bench.name} ${pct(idx)} over ${TF[tfx]}`} />
          <Kpi label="Strongest gap" value={pct(best.rel)} tone="up" note={best.label} />
          <Kpi label="Weakest gap" value={pct(worst.rel)} tone="dn" note={worst.label} />
          <Kpi label={bench.name} value={pct(idx)} tone={dir(idx)} note={bench.derived ? "Average of all sectors" : TF[tfx]} />
        </div>
      )}

      <div className="t-table t-rs" role="table" aria-label="Sectors ranked against the index">
        <div className="t-tr t-th" role="row">
          <span role="columnheader">Rank</span><span role="columnheader">Sector</span><span role="columnheader" className="t-r">Change</span><span role="columnheader" className="t-c">Against index</span><span role="columnheader" className="t-r">Gap</span><span role="columnheader" className="t-r">Trend</span>
        </div>
        {list.map((r, i) => (
          <div key={r.name} role="row" tabIndex={0} className={`t-tr is-click ${focus === r.name ? "is-focus" : ""}`}
            onClick={() => setFocus(r.name)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setFocus(r.name); } }}>
            <span role="cell" className="t-dim t-n">{i + 1}</span>
            <b role="cell"><SectorLogo name={r.name} className="t-logo" /><span className="t-nm">{r.label}</span></b>
            <span role="cell" className={`t-r t-n is-${dir(r.v)}`}>{pct(r.v)}</span>
            <span role="cell" className="t-div" aria-label={`${r.rel >= 0 ? "Ahead of" : "Behind"} the index by ${Math.abs(r.rel).toFixed(2)} points`}>
              <i className="t-axis" />
              <i className={`t-fill is-${dir(r.rel)}`} style={{ [r.rel >= 0 ? "left" : "right"]: "50%", width: `${(Math.abs(r.rel) / maxRel) * 50}%` }} />
            </span>
            <span role="cell" className={`t-r t-n is-${dir(r.rel)}`}>{sign(r.rel)}{Math.abs(r.rel).toFixed(2)}</span>
            <span role="cell" className="t-r"><Spark data={r.trend} trend w={64} h={22} /></span>
          </div>
        ))}
      </div>
      <Learn>A sector can be green and still weak if the market is rising faster. The gap is the sector's change minus the index change. A positive gap means it is outperforming, which is what many traders look for in leaders. Select a row to make it your focus sector.</Learn>
    </>
  );
}

/* ------------------------------ breadth ------------------------------ */

function Waterfall({ items }) {
  const ref = useRef(null);
  const w = useWidth(ref);
  const ml = 46, mr = 10, mt = 26;
  let run = 0;
  const bars = items.map((it) => { const s = run; run += it.c; return { label: it.symbol, s, e: run, c: it.c }; });
  bars.push({ label: "Sector", s: 0, e: run, c: run, total: true });
  const vals = bars.flatMap((b) => [b.s, b.e]);
  const lo0 = Math.min(0, ...vals), hi0 = Math.max(0, ...vals);
  const pad = (hi0 - lo0) * 0.14 || 0.1;
  const lo = lo0 < 0 ? lo0 - pad : 0, hi = hi0 + pad;
  const plotW = Math.max(w - ml - mr, 100);
  const band = plotW / bars.length, bw = Math.min(band * 0.58, 46);
  const rotate = band < 62;
  // A -35 degree label drops below its anchor by about 0.57 of its own length. Measured against
  // the longest real ticker (TORNTPHARMA, 11 characters) that works out at ~4.8px a character,
  // plus the 18px the text sits below the axis and a little slack for descenders.
  const longest = Math.max(...bars.map((b) => b.label.length));
  // logos sit between the plot and the labels, 18px down so a value printed just under the zero line stays
  // readable; left out where the bars are too close for them (phones)
  const logo = band >= 14 ? Math.min(20, Math.floor(band) - 2) : 0;
  const lh = logo ? logo + 14 : 0;
  const mb = (rotate ? Math.min(Math.round(longest * 4.8) + 26, 112) : 42) + lh;
  const H = mt + 190 + mb;
  const plotH = H - mt - mb;
  const y = (v) => mt + ((hi - v) / (hi - lo)) * plotH;
  const x = (i) => ml + band * (i + 0.5);
  return (
    <div ref={ref} className="t-chart">
      {w > 0 && (
        <svg width={w} height={H} role="img" aria-label="Waterfall of each stock's contribution to the sector move">
          {niceTicks(lo, hi).map((t) => (
            <g key={t}>
              <line x1={ml} x2={w - mr} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--axis)" : "var(--grid)"} strokeDasharray={t === 0 ? "" : "2 5"} />
              <text x={ml - 8} y={y(t)} textAnchor="end" dominantBaseline="middle" className="t-svg-n">{sign(t)}{Math.abs(t).toFixed(2)}</text>
            </g>
          ))}
          {bars.map((b, i) => {
            const top = y(Math.max(b.s, b.e)), h = Math.max(Math.abs(y(b.s) - y(b.e)), 2);
            const col = b.total ? "var(--accent)" : b.c >= 0 ? "var(--up)" : "var(--dn)";
            const next = bars[i + 1];
            return (
              <g key={b.label}>
                {next && <line x1={x(i) + bw / 2} x2={x(i + 1) - bw / 2} y1={y(b.e)} y2={y(b.e)} stroke="var(--axis)" strokeDasharray="2 3" />}
                <rect x={x(i) - bw / 2} y={top} width={bw} height={h} rx="4" fill={col} opacity={b.total ? 1 : 0.92} />
                <text x={x(i)} y={b.c >= 0 || b.total ? top - 7 : top + h + 14} textAnchor="middle" className="t-svg-v" fill={col}>{sign(b.c)}{Math.abs(b.c).toFixed(2)}</text>
                {logo > 0 && !b.total && <SvgLogo symbol={b.label} x={x(i)} y={H - mb + 18 + logo / 2} d={logo} />}
                <text x={x(i)} y={H - mb + lh + 18} textAnchor={rotate ? "end" : "middle"} transform={rotate ? `rotate(-35 ${x(i)} ${H - mb + lh + 18})` : undefined}
                  className="t-svg-l" fontWeight={b.total ? 700 : 500}>{b.label}</text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

function Gauge({ value, limit = 50 }) {
  const cx = 110, cy = 108, r = 84;
  const pt = (deg, rad = r) => [cx + rad * Math.cos((deg * Math.PI) / 180), cy - rad * Math.sin((deg * Math.PI) / 180)];
  const arc = (a0, a1) => { const [x0, y0] = pt(a0), [x1, y1] = pt(a1); return `M${x0},${y0} A${r},${r} 0 0 1 ${x1},${y1}`; };
  const ang = 180 - clamp(value, 0, 100) * 1.8;
  const col = value > limit ? "var(--warn)" : "var(--up)";
  const [tx0, ty0] = pt(180 - limit * 1.8, r - 10), [tx1, ty1] = pt(180 - limit * 1.8, r + 10);
  return (
    <svg viewBox="0 0 220 128" className="t-gauge" role="img" aria-label={`Top driver supplies ${Math.round(value)} percent of the move`}>
      <path d={arc(180, 0)} stroke="var(--inset2)" strokeWidth="14" fill="none" strokeLinecap="round" />
      {value > 0 && <path d={arc(180, ang)} stroke={col} strokeWidth="14" fill="none" strokeLinecap="round" />}
      <line x1={tx0} y1={ty0} x2={tx1} y2={ty1} stroke="var(--ink)" strokeWidth="2" />
      <text x={cx} y={cy - 8} textAnchor="middle" className="t-gauge-v" fill="var(--ink)">{Math.round(value)}%</text>
      <text x={cx} y={cy + 12} textAnchor="middle" className="t-svg-l">from the top stock</text>
    </svg>
  );
}



function Breadth() {
  const { rows, stockMap, activeSector: sec, setFocus } = useX();
  const stocks = stockMap[sec] || [];
  const hasW = stocks.length > 0 && stocks.every((s) => s.weight != null);
  const list = useMemo(() => {
    const n = stocks.length || 1;
    return stocks.map((s) => { const w = hasW ? s.weight : 100 / n; return { ...s, weight: w, c: (w * s.change) / 100 }; })
      .sort((a, b) => Math.abs(b.c) - Math.abs(a.c));
  }, [stocks, hasW]);
  const name = labelOf({ sector: sec });
  const chips = (
    <nav className="t-chips" aria-label="Choose a sector">
      {rows.map((r) => (
        <button key={r.sector} className={`t-chip is-${dir(r.change)} ${sec === r.sector ? "is-sel" : ""}`} aria-pressed={sec === r.sector} onClick={() => setFocus(r.sector)}>
          <SectorLogo name={r.sector} />{labelOf(r)}<span className="t-n">{pct(r.change, 1)}</span>
        </button>
      ))}
    </nav>
  );
  if (list.length === 0) {
    return (
      <>
        <Title>Breadth and concentration</Title>
        {chips}
        <div className="ss-state"><b>No stock data for {name}</b><span>Pass it through the <code>stocks</code> prop to see its breadth.</span></div>
      </>
    );
  }
  const cap = list.reduce((a, s) => a + s.c, 0);
  const eq = list.reduce((a, s) => a + s.change, 0) / list.length;
  const abs = list.reduce((a, s) => a + Math.abs(s.c), 0) || 1;
  const halves = inHalves(list);
  const top = list[0];
  // list is sorted by the size of the contribution, so the first negative one is the biggest drag
  const drag = list.find((x) => x.c < 0) || null;
  const share = (Math.abs(top.c) / abs) * 100;
  const up = list.filter((s) => s.change > 0).length;
  const narrow = share > 50;

  return (
    <>
      <Title>Breadth and concentration</Title>
      {chips}
      {!hasW && <div className="t-note is-warn" role="note">Stock weights were not provided, so every stock counts equally here.</div>}

      <div className="t-kpis">
        {hasW && <Kpi label="Weighted by size" value={pct(cap)} tone={dir(cap)} note="What the sector index shows" />}
        <Kpi label="Every stock equal" value={pct(eq)} tone={dir(eq)} note={`Average of the ${list.length} stocks`} />
        <Kpi label="Stocks rising" value={`${up} of ${list.length}`} note={up >= list.length - 1 ? "Broad participation" : up <= 1 ? "Few stocks rising" : "Mixed"} />
        <Kpi label="Biggest driver" value={<Named symbol={top.symbol} />} note={`${sign(top.c)}${Math.abs(top.c).toFixed(2)} points`} />
        {!hasW && <Kpi label="Biggest drag" value={drag ? <Named symbol={drag.symbol} /> : "None"} note={drag ? `${sign(drag.c)}${Math.abs(drag.c).toFixed(2)} points` : "No stock pulled the sector down"} />}
      </div>

      <div className="t-split">
        <section className="t-block">
          <h2>What built the move</h2>
          <p className="t-sub">Each bar adds one stock's contribution, in percentage points, until it reaches the sector total.</p>
          <Waterfall items={list} />
        </section>
        <section className="t-block t-center">
          <h2>How concentrated</h2>
          <p className="t-sub">How much of the move comes from the single biggest contributor.</p>
          <Gauge value={share} />
          <div className={`t-note ${narrow ? "is-warn" : "is-ok"}`} role="status">
            {narrow
              ? `Narrow move. ${top.symbol} supplies about ${Math.round(share)}% of ${name}'s move, so check whether the others agree.`
              : `Broad move. No single stock supplies more than half of ${name}'s move.`}
          </div>
        </section>
      </div>

      <div className={`t-table t-bd ${halves.length > 1 ? "is-two" : ""}`} role="table" aria-label={`${name} stocks`}>
        {halves.map((half, h) => (
          <div className="t-half" role="rowgroup" key={h}>
            <div className="t-tr t-th" role="row" aria-hidden={h > 0 || undefined}><span role="columnheader">Stock</span><span role="columnheader" className="t-r">Weight</span><span role="columnheader" className="t-r">Change</span><span role="columnheader" className="t-r">Contribution</span></div>
            {half.map((s) => (
              <div className="t-tr" role="row" key={s.symbol}>
                <b role="cell"><Named symbol={s.symbol} /></b>
                <span role="cell" className="t-r t-n t-dim">{s.weight.toFixed(1)}%</span>
                <span role="cell" className={`t-r t-n is-${dir(s.change)}`}>{pct(s.change)}</span>
                <span role="cell" className={`t-r t-n is-${dir(s.c)}`}>{sign(s.c)}{Math.abs(s.c).toFixed(2)}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
      <Learn>Size-weighted % follows the big stocks. Equal-weighted % treats every stock the same. When the two differ a lot, or one stock supplies most of the move, the sector is being carried by a few names and the move tends to be less reliable.</Learn>
    </>
  );
}

/* ------------------------------ volume check ------------------------------ */

function verdict(s) {
  const big = Math.abs(s.change) >= 1;
  if (big && s.vol >= 1.5) return ["Confirmed", "up", "Big move with strong volume"];
  if (big && s.vol < 0.8) return ["Weak volume", "warn", "Big move on below-normal volume"];
  if (s.vol < 0.6) return ["Thin", "mute", "Unusually low volume"];
  return ["Normal", "mute", "Nothing unusual"];
}

function Scatter({ pts, act, setAct, onPick }) {
  const ref = useRef(null);
  const w = useWidth(ref);
  const hov = act;
  const H = 340, ml = 50, mr = 14, mt = 14, mb = 42;
  const X = 3.6, Y = Math.max(2, Math.ceil(Math.max(...pts.map((p) => Math.abs(p.change)), 1) + 0.3));
  const plotW = Math.max(w - ml - mr, 120);
  const sx = (v) => ml + (v / X) * plotW;
  const sy = (v) => mt + ((Y - v) / (2 * Y)) * (H - mt - mb);
  const h = hov ? pts.find((p) => p.symbol === hov) : null;
  return (
    <div ref={ref} className="t-chart" style={{ position: "relative" }}>
      {w > 0 && (
        <svg width={w} height={H} role="img" aria-label="Scatter of price change against volume">
          <rect x={sx(1.5)} y={mt} width={sx(X) - sx(1.5)} height={sy(1) - mt} fill="var(--up)" opacity=".08" />
          <rect x={sx(1.5)} y={sy(-1)} width={sx(X) - sx(1.5)} height={H - mb - sy(-1)} fill="var(--up)" opacity=".08" />
          <rect x={sx(0)} y={mt} width={sx(0.8) - sx(0)} height={sy(1) - mt} fill="var(--warn)" opacity=".1" />
          <rect x={sx(0)} y={sy(-1)} width={sx(0.8) - sx(0)} height={H - mb - sy(-1)} fill="var(--warn)" opacity=".1" />
          {[-Y, -1, 0, 1, Y].filter((v, i, a) => a.indexOf(v) === i).map((v) => (
            <g key={v}>
              <line x1={ml} x2={w - mr} y1={sy(v)} y2={sy(v)} stroke={v === 0 ? "var(--axis)" : "var(--grid)"} strokeDasharray={v === 0 ? "" : "2 5"} />
              <text x={ml - 8} y={sy(v)} textAnchor="end" dominantBaseline="middle" className="t-svg-n">{sign(v)}{Math.abs(v)}%</text>
            </g>
          ))}
          {[0, 0.8, 1, 1.5, 2, 3].map((v) => (
            <g key={v}>
              {(v === 0.8 || v === 1.5) && <line x1={sx(v)} x2={sx(v)} y1={mt} y2={H - mb} stroke="var(--axis)" strokeDasharray="3 4" />}
              <text x={sx(v)} y={H - mb + 16} textAnchor="middle" className="t-svg-n">{v}×</text>
            </g>
          ))}
          {pts.some((p) => p.vol >= X) && (
            <g>
              <line x1={sx(X - 0.22)} x2={sx(X - 0.22)} y1={mt} y2={H - mb} stroke="var(--axis)" strokeDasharray="2 4" />
              <text x={sx(X - 0.025)} y={H - mb + 16} textAnchor="end" className="t-svg-n">{X}×+</text>
            </g>
          )}
          <text x={sx(0.4)} y={mt + 14} textAnchor="middle" className="t-svg-z" fill="var(--warn)">Weak volume</text>
          <text x={sx((1.5 + X) / 2)} y={mt + 14} textAnchor="middle" className="t-svg-z" fill="var(--up)">Confirmed</text>
          <text x={ml + plotW / 2} y={H - 4} textAnchor="middle" className="t-svg-l">Volume compared with a normal day</text>
          {pts.map((p) => (
            <circle key={p.symbol} cx={sx(Math.min(p.vol, X - 0.11))} cy={sy(p.change)} r={hov === p.symbol ? 7 : 5}
              fill={p.change >= 0 ? "var(--up)" : "var(--dn)"} opacity={hov && hov !== p.symbol ? 0.35 : 0.85} stroke="var(--panel)" strokeWidth="1.5"
              aria-hidden="true" style={{ cursor: "pointer" }}
              onMouseEnter={() => setAct(p.symbol)} onMouseLeave={() => setAct(null)}
              onClick={() => onPick(p.sector)} />
          ))}
        </svg>
      )}
      {h && (
        <div className="t-tip" style={{ left: clamp(sx(Math.min(h.vol, X)), 90, Math.max(w - 90, 90)), top: Math.max(sy(h.change) - 76, 4) }}>
          <b><Named symbol={h.symbol} size="sm" /></b>
          <span>{h.sector}</span>
          <span className={`t-n is-${dir(h.change)}`}>{pct(h.change)}</span>
          <span className="t-n">{h.vol.toFixed(1)}× normal volume</span>
        </div>
      )}
    </div>
  );
}



/* Sector filter: a button that opens a small panel with every sector, its icon and its change right now.
   Keyboard as in a normal select: arrows, Home / End, a letter to jump, Enter to choose, Escape to close. */
function SectorPicker({ value, onChange, rows }) {
  const id = useId();
  const box = useRef(null), btn = useRef(null), panel = useRef(null);
  // the sector order while the panel is open: live prices re-rank the sectors, and a row must not move under the pointer
  const [order, setOrder] = useState(null);
  const [at, setAt] = useState("all");
  const open = order != null;
  const by = useMemo(() => Object.fromEntries(rows.map((r) => [r.sector, r])), [rows]);
  const list = open ? order.filter((k) => k === "all" || by[k]) : [];

  const show = () => { setOrder(["all", ...rows.map((r) => r.sector)]); setAt(value); };
  const hide = (refocus) => { setOrder(null); if (refocus && btn.current) btn.current.focus(); };
  const choose = (k) => { onChange(k); hide(true); };

  useEffect(() => {
    if (!open) return;
    panel.current?.focus({ preventScroll: true });
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOrder(null); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  useEffect(() => { if (open) panel.current?.querySelector(".is-at")?.scrollIntoView({ block: "nearest" }); }, [open, at]);

  const onKey = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const i = Math.max(0, list.indexOf(at)), go = (n) => setAt(list[Math.min(list.length - 1, Math.max(0, n))]);
    const moves = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: list.length - 1 };
    if (e.key in moves) go(moves[e.key]);
    else if (e.key === "Enter" || e.key === " ") choose(at);
    else if (e.key === "Escape") hide(true);
    else if (e.key === "Tab") { hide(false); return; }
    else if (e.key.length === 1) {
      const next = [...list.slice(i + 1), ...list.slice(0, i + 1)].find((k) => k !== "all" && labelOf(by[k]).toLowerCase().startsWith(e.key.toLowerCase()));
      if (next) setAt(next);
    } else return;
    e.preventDefault(); e.stopPropagation();       // not a page shortcut while the panel is open
  };

  const name = (k) => (k === "all" ? "All sectors" : labelOf(by[k]));
  const icon = (k) => (k === "all" ? <span className="t-sec"><FaI k="chart" /></span> : <SectorLogo name={k} className="t-logo" />);
  const cur = value === "all" || by[value] ? value : "all";
  return (
    <div className="t-pick" ref={box}>
      <span className="t-pick-l" id={`${id}-l`}>Sector</span>
      <button ref={btn} type="button" className={`t-pick-b ${open ? "is-open" : ""}`} aria-haspopup="listbox" aria-expanded={open} aria-labelledby={`${id}-l ${id}-v`}
        onClick={() => (open ? hide(false) : show())} onKeyDown={(e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); show(); } }}>
        {icon(cur)}<span className="t-nm" id={`${id}-v`}>{name(cur)}</span>
        <svg className="t-pick-c" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <div ref={panel} className="t-pick-p" style={{ "--n": Math.ceil((list.length - 1) / 2) }} role="listbox" tabIndex={-1} aria-labelledby={`${id}-l`} aria-activedescendant={`${id}-${list.indexOf(at)}`} onKeyDown={onKey}>
          {list.map((k, i) => (
            <div key={k} id={`${id}-${i}`} role="option" aria-selected={k === cur} className={`t-opt ${k === "all" ? "is-all" : ""} ${k === cur ? "is-on" : ""} ${k === at ? "is-at" : ""}`}
              onPointerMove={() => { if (at !== k) setAt(k); }} onClick={() => choose(k)}>
              {icon(k)}<span className="t-nm">{name(k)}</span>
              {k !== "all" && <span className={`t-n is-${dir(by[k].change)}`}>{pct(by[k].change)}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Volume() {
  const { rows, stockMap, setFocus } = useX();
  const [sec, setSec] = useState("all");
  const [act, setAct] = useState(null);
  const all = useMemo(() => rows.flatMap((r) => (stockMap[r.sector] || []).filter((s) => s.volMult != null)
    .map((s) => ({ symbol: s.symbol, sector: r.sector, label: labelOf(r), change: s.change, vol: s.volMult }))), [rows, stockMap]);
  const pts = sec === "all" ? all : all.filter((p) => p.sector === sec);
  const flagged = useMemo(() => pts.filter((s) => Math.abs(s.change) >= 1).sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 8), [pts]);

  if (all.length === 0) {
    return (
      <>
        <Title>Volume check</Title>
        <div className="ss-state"><b>No volume data</b><span>Give each stock a <code>volumeRatio</code> (today’s volume compared with normal), or <code>volume</code> and <code>avgVolume</code>.</span></div>
      </>
    );
  }
  const count = (k) => pts.filter((s) => verdict(s)[0] === k).length;
  const hot = [...pts].sort((a, b) => b.vol - a.vol)[0];
  const halves = inHalves(flagged);

  return (
    <>
      <Title>Volume check</Title>
      <div className="t-kpis">
        <Kpi label="Confirmed moves" value={count("Confirmed")} tone="up" note="1% or more on strong volume" />
        <Kpi label="Weak-volume moves" value={count("Weak volume")} tone="warn" note="1% or more on light volume" />
        <Kpi label="Thin stocks" value={count("Thin")} note="Under 0.6 times normal" />
        <Kpi label="Busiest stock" value={hot ? <Named symbol={hot.symbol} /> : "None"} note={hot ? `${hot.vol.toFixed(1)} times normal` : ""} />
      </div>
      <section className="t-block" aria-label="Price change against volume">
        <div className="t-cardtools">
          <SectorPicker value={sec} onChange={setSec} rows={rows} />
        </div>
        <Scatter pts={pts} act={act} setAct={setAct} onPick={setFocus} />
      </section>
      <div className={`t-table t-vol ${halves.length > 1 ? "is-two" : ""}`} role="table" aria-label="Largest moves with their volume reading">
        {halves.map((list, h) => (
          <div className="t-half" role="rowgroup" key={h}>
            <div className="t-tr t-th" role="row" aria-hidden={h > 0 || undefined}><span role="columnheader">Stock</span><span role="columnheader" className="t-r">Change</span><span role="columnheader" className="t-r">Volume</span><span role="columnheader" className="t-r">Reading</span></div>
            {list.length === 0 && <div className="t-empty">No stock moved 1% or more in this selection.</div>}
            {list.map((s) => {
              const [label, kind, why] = verdict(s);
              return (
                <div className={`t-tr is-click ${act === s.symbol ? "is-hot" : ""}`} role="row" key={s.symbol} tabIndex={0}
                  onMouseEnter={() => setAct(s.symbol)} onMouseLeave={() => setAct(null)} onFocus={() => setAct(s.symbol)} onBlur={() => setAct(null)}
                  onClick={() => setFocus(s.sector)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setFocus(s.sector); } }}>
                  <span role="cell"><Named symbol={s.symbol}><span className="t-nm"><b title={s.symbol}>{s.symbol}</b><small>{s.label}</small></span></Named></span>
                  <span role="cell" className={`t-r t-n is-${dir(s.change)}`}>{pct(s.change)}</span>
                  <span role="cell" className="t-r t-n">{s.vol.toFixed(1)}×</span>
                  <span role="cell" className="t-r"><i className={`t-tag is-${kind}`} title={why}>{label}</i></span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <Learn>Volume is how much traded compared with a normal day. A move of 1% or more on 1.5 times normal volume or higher shows real participation. The same move on under 0.8 times can fade quickly, so treat it with care. Select a dot or a row to make that stock's sector your focus. Hover a row to find its dot.</Learn>
    </>
  );
}

/* ------------------------------ page ------------------------------ */

function SectorScope({
  timeline, data, stocks, performance, benchmark, status, error, onRetry,
  sample = false, syncIndex, onIndexChange,
  onRefresh, refreshMs = 0, staleAfterMs = 120000, late = false,
  onStockAction, onViewAll, onBulkAction,
  sessionEnd = "15:30",
  currency = "₹",
  theme = "light", persistKey = "sectorscope:prefs",
  deepLink = true, loadFonts = true, stickyTop = 8, bootHash = null,
}) {
  const demo = !!sample || (timeline === undefined && data === undefined && !status);

  /* ---- remembered preferences ---- */
  const prefs = useRef(null);
  if (prefs.current === null) prefs.current = readPrefs(persistKey);
  const sysDark = () => typeof window === "undefined" || !window.matchMedia ? false : window.matchMedia("(prefers-color-scheme: dark)").matches;
  const [mode, setMode] = useState(prefs.current.mode === "area" ? "area" : "bar");
  const [view, setView] = useState(prefs.current.view === "list" ? "list" : "grid");
  const [autoScale, setAutoScale] = useState(!!prefs.current.autoScale);
  const [tab, setTab] = useState(NAV.some((n) => n[0] === prefs.current.tab) ? prefs.current.tab : "overview");
  // the theme is the page's to decide, so it is derived here rather than held and remembered
  const [osDark, setOsDark] = useState(sysDark);
  const skin = theme === "system" ? (osDark ? "dark" : "light") : theme === "dark" ? "dark" : "light";
  useEffect(() => {
    if (persistKey === false) return;
    try { window.localStorage.setItem(persistKey, JSON.stringify({ mode, view, autoScale, tab })); } catch (e) { /* ignore */ }
  }, [mode, view, autoScale, tab, persistKey]);

  /* fonts: injected once instead of an @import inside the component's CSS */
  useEffect(() => {
    if (!loadFonts || typeof document === "undefined" || document.getElementById("ss-fonts")) return;
    const add = (rel, href, extra) => {
      const l = document.createElement("link");
      l.rel = rel; l.href = href; if (extra) Object.assign(l, extra);
      document.head.appendChild(l); return l;
    };
    add("preconnect", "https://fonts.googleapis.com");
    add("preconnect", "https://fonts.gstatic.com", { crossOrigin: "anonymous" });
    add("stylesheet", "https://fonts.googleapis.com/css2?family=Sora:wght@500;600;700&family=JetBrains+Mono:wght@500;600;700&display=swap").id = "ss-fonts";
  }, [loadFonts]);

  /* ---- frames (timeline) ---- */
  const seed = () =>
    timeline && timeline.length ? timeline
      : data && data.length ? [{ time: String(sessionEnd).slice(0, 5), data }]
      : demo ? makeMockTimeline() : [];
  const [frames, setFrames] = useState(seed);
  const [idx, setIdx] = useState(Math.max(frames.length - 1, 0));
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [busy, setBusy] = useState(false);
  const [refreshErr, setRefreshErr] = useState(false);
  const [updated, setUpdated] = useState(hhmm());
  const [lastOk, setLastOk] = useState(Date.now());
  const [, setTick] = useState(0);
  const N = frames.length;
  const atEnd = useRef(true);
  atEnd.current = idx >= N - 1;
  const followRef = useRef(true);

  // new props with *different content* -> update, but never yank the user around
  const sig = signature(timeline, data);
  const firstSig = useRef(true);
  useEffect(() => {
    if (firstSig.current) { firstSig.current = false; return; }
    followRef.current = atEnd.current;
    setFrames(seed());
    setLastOk(Date.now());
    setRefreshErr(false);
    setUpdated(hhmm());
  }, [sig]); // eslint-disable-line
  useEffect(() => {
    const last = Math.max(N - 1, 0);
    if (followRef.current) setIdx(last); else setIdx((i) => Math.min(i, last));
  }, [N]);

  /* ---- playback ---- */
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setIdx((i) => Math.min(i + 1, Math.max(N - 1, 0))), 1100 / speed);
    return () => clearInterval(id);
  }, [playing, speed, N]);
  useEffect(() => { if (playing && idx >= N - 1) setPlaying(false); }, [idx, playing, N]);

  /* merged page: follow the page's timeline (syncIndex) and report this one's position (onIndexChange) */
  const idxRef = useRef(idx);
  idxRef.current = idx;
  // a frame that arrived FROM the page is not reported back (see the Flux board: late echoes ping-ponged forever)
  const echoRef = useRef(new Map());   // frame -> when the page set it
  useEffect(() => {
    if (syncIndex == null) return;
    const k = Math.max(0, Math.min(syncIndex, Math.max(N - 1, 0)));
    if (k !== idxRef.current) { echoRef.current.set(k, Date.now()); followRef.current = k >= N - 1; setPlaying(false); setIdx(k); }
  }, [syncIndex, N]);
  useEffect(() => {
    if (!onIndexChange) return;
    const k = Math.min(idx, Math.max(N - 1, 0));
    const now = Date.now();
    echoRef.current.forEach((at, v) => { if (now - at > 1500) echoRef.current.delete(v); });
    // the frame shown now came from the page (maybe an older move still settling): nothing to report
    if (!playing && echoRef.current.has(k)) { echoRef.current.delete(k); return; }
    onIndexChange(k, playing);
  }, [idx, playing, N, onIndexChange]);

  const safeIdx = Math.min(idx, Math.max(N - 1, 0));
  const frame = frames[safeIdx] || { time: "", data: [] };
  const rows = useMemo(() => [...frame.data].sort((p, q) => q.change - p.change), [frame]);
  const prevRank = useMemo(() => {
    if (safeIdx < 1) return null;
    const pr = [...frames[safeIdx - 1].data].sort((p, q) => q.change - p.change);
    return Object.fromEntries(pr.map((r, i) => [r.sector, i]));
  }, [frames, safeIdx]);
  const rowMap = useMemo(() => Object.fromEntries(rows.map((r, i) => [r.sector, { ...r, rank: i }])), [rows]);

  /* ---- layout width (phones get horizontal bars) ---- */
  const flowRef = useRef(null);
  const flowW = useWidth(flowRef);
  const compact = flowW > 0 && flowW < 600;

  /* ---- y-axis domain: whole day (stable) or just this step (auto scale) ---- */
  const dayExt = useMemo(() => {
    let lo = 0, hi = 0;
    frames.forEach((f) => f.data.forEach((r) => { if (r.change < lo) lo = r.change; if (r.change > hi) hi = r.change; }));
    return { lo, hi };
  }, [frames]);
  const nowExt = useMemo(() => {
    let lo = 0, hi = 0;
    rows.forEach((r) => { if (r.change < lo) lo = r.change; if (r.change > hi) hi = r.change; });
    return { lo, hi };
  }, [rows]);
  const ext = autoScale ? nowExt : dayExt;
  const domain = useMemo(() => {
    const pad2 = compact ? 1.3 : 1.08;
    return { hi: Math.max(0.5, ext.hi) * pad2, lo: Math.min(-0.5, ext.lo) * pad2 };
  }, [ext.hi, ext.lo, compact]);
  const dur = playing ? Math.min(650, (1100 / speed) * 0.9) : 650;

  /* ---- stocks per sector ---- */
  const hist = useMemo(() => {
    const h = {};
    for (let j = 0; j <= safeIdx && j < frames.length; j++) {
      for (const r of frames[j].data) (h[r.sector] = h[r.sector] || []).push(r.change);
    }
    return h;
  }, [frames, safeIdx]);
  const stockMap = useMemo(() => {
    const out = {};
    const progress = N ? (safeIdx + 1) / N : 1;
    rows.forEach((r) => {
      const given = typeof stocks === "function" ? stocks(r.sector, frame.time) : stocks && stocks[r.sector];
      const list = given || (demo ? mockStocks(r.sector, hist[r.sector] || [r.change], progress) : []);
      out[r.sector] = list.map((s) => normStock(s, progress));
    });
    return out;
  }, [rows, stocks, frame, hist, demo, N, safeIdx]);

  /* ---- selection, deep links, jumping ---- */
  const [selected, setSelected] = useState(null);
  const [flash, setFlash] = useState(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all"); // all | bull | bear
  const cardRefs = useRef({});
  const chartRef = useRef(null);
  const flashT = useRef(null);
  const register = useCallback((name, el) => { if (el) cardRefs.current[name] = el; else delete cardRefs.current[name]; }, []);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const pick = useCallback((name, fromHash, noJump) => {
    setSelected(name);
    setFilter("all");
    setQuery("");
    setFlash(null);
    clearTimeout(flashT.current);
    if (deepLink && !fromHash && typeof window !== "undefined") {
      try { window.history.pushState(null, "", `#sector-${slugOf(name)}`); } catch (e) { /* sandboxed */ }
    }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      /* noJump: a hash left in the address bar from an earlier visit should not decide
         where a fresh load starts. The sector still opens; the page just stays at the top. */
      if (!noJump) jumpTo(cardRefs.current[name]);
      setFlash(name);
      flashT.current = setTimeout(() => setFlash(null), 1600);
    }));
  }, [deepLink]);
  const backToChart = useCallback(() => jumpTo(chartRef.current), []);
  useEffect(() => () => clearTimeout(flashT.current), []);

  const hashSector = (raw) => {
    if (typeof window === "undefined") return null;
    const m = /^#sector-(.+)$/.exec(raw != null ? raw : (window.location.hash || ""));
    if (!m) return null;
    const hit = rowsRef.current.find((r) => slugOf(r.sector) === m[1]);
    return hit ? hit.sector : null;
  };
  const mountedHash = useRef(false);
  useEffect(() => {
    if (!deepLink || mountedHash.current || !rows.length) return;
    mountedHash.current = true;
    const s = hashSector(bootHash);   // the shell kept it; the URL no longer carries it
    if (s) { setTab("overview"); pick(s, true, true); }   // open it, but open the page at the top
  }, [rows.length, deepLink, bootHash]); // eslint-disable-line
  useEffect(() => {
    if (!deepLink || typeof window === "undefined") return;
    const onNav = () => { const s = hashSector(); if (s) { setTab("overview"); pick(s, true); } else if (!/^#sector-/.test(window.location.hash)) setSelected(null); };
    window.addEventListener("popstate", onNav);
    window.addEventListener("hashchange", onNav);
    return () => { window.removeEventListener("popstate", onNav); window.removeEventListener("hashchange", onNav); };
  }, [deepLink, pick]);

  /* ---- card order: held while playing or while a sector is open ---- */
  const hold = playing || selected != null;
  const orderRef = useRef([]);
  const cardOrder = useMemo(() => {
    const names = rows.map((r) => r.sector);
    const prev = orderRef.current;
    const same = prev.length === names.length && names.every((nm) => prev.includes(nm));
    if (hold && same) return prev;
    orderRef.current = names;
    return names;
  }, [rows, hold]);
  const orderDiffers = cardOrder.some((nm, i) => rows[i] && nm !== rows[i].sector);

  /* ---- search + filter ---- */
  const q = query.trim().toUpperCase();
  const nBull = rows.filter((r) => r.change > 0).length;
  const nBear = rows.filter((r) => r.change < 0).length;
  const visible = cardOrder.map((nm) => rowMap[nm]).filter((r) => {
    if (!r) return false;
    if (filter === "bull" && !(r.change > 0)) return false;
    if (filter === "bear" && !(r.change < 0)) return false;
    if (!q) return true;
    if (labelOf(r).toUpperCase().includes(q) || r.sector.toUpperCase().includes(q)) return true;
    return (stockMap[r.sector] || []).some((s) => s.symbol.toUpperCase().includes(q));
  });

  /* ---- stable callbacks for memoised cards ---- */
  const cb = useRef({});
  cb.current = { onStockAction, onViewAll, onBulkAction };
  const onAction = useCallback((t, s, sec) => { if (cb.current.onStockAction) cb.current.onStockAction(t, s, sec); }, []);
  const onViewAllCb = useCallback((sec) => { if (cb.current.onViewAll) cb.current.onViewAll(sec); }, []);
  const onBulkCb = useCallback((t, s, sec) => { if (cb.current.onBulkAction) cb.current.onBulkAction(t, s, sec); }, []);

  /* ---- refresh + polling + stale detection ---- */
  const busyRef = useRef(false);
  const doRefresh = async (silent) => {
    if (busyRef.current) return;
    busyRef.current = true;
    if (!silent) setBusy(true);
    try {
      if (onRefresh) {
        const next = await onRefresh();
        if (next && next.length) {
          const t = hhmm().slice(0, 5);
          followRef.current = atEnd.current;
          setFrames((fs) => {
            const last = fs[fs.length - 1];
            return last && last.time === t ? [...fs.slice(0, -1), { time: t, data: next }] : [...fs, { time: t, data: next }];
          });
        }
        setLastOk(Date.now());
        setRefreshErr(false);
      } else if (demo) {
        await new Promise((r) => setTimeout(r, 600));
        setFrames((fs) => {
          const last = fs[fs.length - 1];
          const jig = last.data.map((r) => ({ ...r, change: r2(r.change + (Math.random() - 0.5) * 0.3) }));
          return [...fs.slice(0, -1), { ...last, data: jig }];
        });
      }
      setUpdated(hhmm());
    } catch (e) {
      setRefreshErr(true);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const refreshFn = useRef(doRefresh);
  refreshFn.current = doRefresh;
  useEffect(() => {
    if (!onRefresh || !refreshMs) return;
    const id = setInterval(() => { if (typeof document === "undefined" || document.visibilityState === "visible") refreshFn.current(true); }, refreshMs);
    return () => clearInterval(id);
  }, [!!onRefresh, refreshMs]); // eslint-disable-line
  const staleMs = demo ? 0 : staleAfterMs;
  useEffect(() => {
    if (!staleMs) return;
    const id = setInterval(() => setTick((t) => t + 1), 10000);
    return () => clearInterval(id);
  }, [staleMs]);

  const live = idx >= N - 1 && !playing;
  const stale = staleMs > 0 && live && status !== "closed" && Date.now() - lastOk > staleMs;
  let chip = { t: "Live", cls: "" };
  if (status === "error" || refreshErr) chip = { t: "Error", cls: "is-err" };
  else if (status === "closed") chip = { t: live ? "Closed" : "Replay", cls: "is-replay" };
  else if (!live) chip = { t: "Replay", cls: "is-replay" };
  else if (stale) chip = { t: "Stale", cls: "is-stale" };
  else if (late) chip = { t: "Delayed", cls: "is-stale" };
  if (demo && chip.t === "Live") chip = { t: "Demo", cls: "is-demo" };

  /* ---- misc UI state ---- */
  const progress = N > 1 ? (safeIdx / (N - 1)) * 100 : 100;
  const togglePlay = () => {
    if (playing) return setPlaying(false);
    if (idx >= N - 1) setIdx(0);
    setPlaying(true);
  };

  /* ---- timeline: the time under the pointer ----
     The slider thumb is 18px wide, so its centre only travels between 9px and (width - 9px);
     the ticks are placed on that same inner span, which keeps the bubble over the right tick. */
  const sliderRef = useRef(null);
  const [hoverIdx, setHoverIdx] = useState(null);
  const [tlFocus, setTlFocus] = useState(false);
  const tlLeft = useCallback((i) => `calc(9px + (100% - 18px) * ${N > 1 ? i / (N - 1) : 0})`, [N]);
  const onTlHover = useCallback((e) => {
    const el = sliderRef.current;
    if (!el || N < 2) return;
    const r = el.getBoundingClientRect();
    const span = r.width - 18;
    if (span <= 0) return;
    const f = Math.min(1, Math.max(0, (e.clientX - r.left - 9) / span));
    setHoverIdx(Math.round(f * (N - 1)));
  }, [N]);
  const clearTlHover = useCallback(() => setHoverIdx(null), []);
  const tipIdx = hoverIdx != null && hoverIdx < N ? hoverIdx : tlFocus ? safeIdx : null;
  const tipTime = tipIdx != null && frames[tipIdx] ? frames[tipIdx].time : null;
  const [showTop, setShowTop] = useState(false);
  useEffect(() => {
    const el = chartRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setShowTop(e.intersectionRatio < 0.15), { threshold: [0, 0.15, 1] });
    io.observe(el);
    return () => io.disconnect();
  }, []);


  const announce = !playing && rows.length
    ? `At ${frame.time}, strongest sector ${labelOf(rows[0])} ${pct(rows[0].change)}, weakest ${labelOf(rows[rows.length - 1])} ${pct(rows[rows.length - 1].change)}.`
    : "";
  const noData = rows.length === 0;
  const hasBulk = !!onBulkAction;


  /* ---- merged page: one data source shared by every module ---- */
  const perf = useMemo(() => performance || (demo ? PERF_DEMO : {}), [performance, demo]);
  const bench = useMemo(() => {
    const avg = rows.length ? rows.reduce((a, r) => a + r.change, 0) / rows.length : 0;
    const b = benchmark || (demo ? BENCH_DEMO : null);
    // the index is only known for right now: at an earlier time compare with the sector average of that time,
    // not a 10:00 sector reading with the index's latest change
    if (!b || (!demo && safeIdx < N - 1)) return { name: "Sector average", d1: r2(avg), w1: null, m1: null, derived: true };
    const u = demo && N > 1 ? safeIdx / (N - 1) : 1;
    return { name: b.name || "Index", d1: b.d1 != null ? r2(b.d1 * u) : r2(avg), w1: b.w1 != null ? b.w1 : null, m1: b.m1 != null ? b.m1 : null, derived: b.d1 == null };
  }, [benchmark, demo, rows, N, safeIdx]);
  // the focus sector is whatever the user last picked anywhere; modules fall back to the top sector
  const activeSector = selected != null && rowMap[selected] ? selected : rows[0] ? rows[0].sector : null;

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = (e) => setOsDark(e.matches);
    if (mq.addEventListener) mq.addEventListener("change", on); else if (mq.addListener) mq.addListener(on);
    return () => { if (mq.removeEventListener) mq.removeEventListener("change", on); else if (mq.removeListener) mq.removeListener(on); };
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      const t = e.target && e.target.tagName;
      if (t === "INPUT" || t === "SELECT" || t === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.length === 1 && e.key >= "1" && e.key <= String(NAV.length)) setTab(NAV[Number(e.key) - 1][0]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const barRef = useRef(null);
  const [barH, setBarH] = useState(56);
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const set = () => { const h = el.offsetHeight; if (h) setBarH(h); };
    set();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // the sticky search / jump bar steps out of the way while you scroll down through the cards
  // and returns as soon as you scroll up, so it never covers the stocks you are reading
  const bar2Ref = useRef(null);
  const [barHidden, setBarHidden] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const last = new WeakMap();
    const onScroll = (e) => {
      const el = bar2Ref.current;
      if (!el || el.closest("[hidden]")) return;
      const t = e.target;
      const y = t === document || t === document.documentElement || t === window ? window.scrollY : t.scrollTop;
      const prev = last.has(t) ? last.get(t) : y;
      last.set(t, y);
      const dy = y - prev;
      if (Math.abs(dy) < 4) return;
      const stickAt = parseFloat(window.getComputedStyle(el).top) || 0;
      const stuck = el.getBoundingClientRect().top <= stickAt + 1;
      setBarHidden(stuck && dy > 0);
    };
    window.addEventListener("scroll", onScroll, true);
    return () => window.removeEventListener("scroll", onScroll, true);
  }, []);

  const ctx = {
    rows, perf, bench, hist, stockMap, demo, tab, status, error, onRetry, refresh: () => refreshFn.current(false),
    live, frameTime: frame.time, focus: selected, setFocus: setSelected, activeSector,
  };

  /* ---- Overview module (the original sector performance page) ---- */

  const overview = (
    <>
      <div className="ss-flow" ref={flowRef}>
        <div className="ss-topwrap">
          <button className={`ss-top ${showTop ? "is-on" : ""}`} onClick={backToChart} tabIndex={showTop ? 0 : -1}
            aria-label="Back to sector chart" title="Back to chart"><IconUp s={16} w={2.6} /></button>
        </div>
        <Title>Sector performance overview</Title>
        <section ref={chartRef} className="ss-card ss-chartcard" aria-label="Sector performance overview">
          <div className="t-cardtools">
            <button className={`ss-chipbtn ${autoScale ? "is-on" : ""}`} onClick={() => setAutoScale(!autoScale)}
              aria-pressed={autoScale} title="Fit the axis to this time step instead of the whole day">
              Scale: {autoScale ? "Now" : "Day"}
            </button>
            {!compact && (
              <div className="ss-toggle" role="group" aria-label="Chart type">
                {["bar", "area"].map((m) => (
                  <button key={m} aria-pressed={mode === m} className={`ss-tab ${mode === m ? "is-on" : ""}`} onClick={() => setMode(m)}>
                    {m === "bar" ? "Bar" : "Area"}
                  </button>
                ))}
              </div>
            )}
            <button className={`ss-refresh ${busy ? "is-spin" : ""}`} onClick={() => refreshFn.current(false)} aria-label="Refresh sector data" title="Refresh">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M20 12a8 8 0 1 1-2.6-5.9" /><path d="M20 4v5h-5" />
              </svg>
            </button>
          </div>
          <div className="ss-body">
            {noData && status === "loading" ? (
              <div className="ss-skel" aria-busy="true" aria-label="Loading sector data" />
            ) : noData && (status === "error" || refreshErr) ? (
              <div className="ss-state">
                <b>Couldn’t load sector data</b>
                <span>{error || "Something went wrong while fetching the latest prices."}</span>
                {(onRetry || onRefresh) && <button onClick={() => (onRetry ? onRetry() : refreshFn.current(false))}>Try again</button>}
              </div>
            ) : noData ? (
              <div className="ss-state">
                <b>{status === "closed" ? "Market closed" : "No sector data yet"}</b>
                <span>{status === "closed" ? "Come back when the market opens." : "Data will appear here as soon as the first prices arrive."}</span>
              </div>
            ) : (
              <SectorChart rows={rows} domain={domain} dur={dur} mode={mode} compact={compact}
                prevRank={prevRank} selected={selected} onSelect={pick} />
            )}
          </div>
        </section>

        {!noData && (
          <>
            <div className="ss-sec-head">
              <div>
                <h3 className="ss-sec-title">Sector stocks</h3>
              </div>
              <div className="ss-sec-tools">
                {selected != null && orderDiffers && !playing && (
                  <button className="ss-chipbtn" onClick={() => setSelected(null)} title="Cards keep their order while a sector is open">↻ Re-sort cards</button>
                )}
                <button className="ss-switch" role="switch" aria-checked={view === "list"} onClick={() => setView(view === "grid" ? "list" : "grid")}>
                  <span className="ss-track"><i /></span>
                  <span>View: {view}</span>
                </button>
              </div>
            </div>

            <div ref={bar2Ref} className={`ss-bar2 ${barHidden ? "is-hidden" : ""}`}>
              <label className="ss-search">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
                <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search sector or stock"
                  aria-label="Search sectors or stocks" />
                {query && <button type="button" onClick={() => setQuery("")} aria-label="Clear search">×</button>}
              </label>
              <div className="ss-seg" role="group" aria-label="Filter sectors">
                {[["all", "All", rows.length], ["bull", "Bullish", nBull], ["bear", "Bearish", nBear]].map(([k, l, c]) => (
                  <button key={k} className={filter === k ? "is-on" : ""} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                    {l} <span className="ss-mono">{c}</span>
                  </button>
                ))}
              </div>
              <nav className="ss-chips" aria-label="Jump to sector">
                {visible.map((r) => (
                  <button key={r.sector} className={`ss-chip ${r.change >= 0 ? "is-up" : "is-dn"} ${selected === r.sector ? "is-sel" : ""}`}
                    onClick={() => pick(r.sector)} aria-current={selected === r.sector ? "true" : undefined}>
                    <SectorLogo name={r.sector} />{labelOf(r)} <span className="ss-mono">{pct(r.change)}</span>
                  </button>
                ))}
              </nav>
            </div>

            <div className={`ss-grid ${view === "list" ? "is-list" : ""}`}>
              {visible.map((r) => (
                <SectorCard key={r.sector} sector={r.sector} label={labelOf(r)} change={r.change} rank={r.rank} total={rows.length}
                  delta={prevRank && prevRank[r.sector] != null ? prevRank[r.sector] - r.rank : 0}
                  stocks={stockMap[r.sector] || []} spark={hist[r.sector]} selected={selected === r.sector} flash={flash === r.sector}
                  currency={currency} hasBulk={hasBulk} onAction={onAction} onViewAll={onViewAllCb} onBulkAction={onBulkCb}
                  register={register} />
              ))}
            </div>
            {visible.length === 0 && (
              <div className="ss-state">
                <b>Nothing matches{query ? ` “${query}”` : ""}</b>
                <span>Try a different name or symbol, or clear the filters.</span>
                <button onClick={() => { setQuery(""); setFilter("all"); }}>Clear filters</button>
              </div>
            )}
          </>
        )}
      </div>

    </>
  );

  /* ---- session timeline ----
     It used to live inside the Overview's chart card, so the time could only be changed there and you had to
     come back to the Overview to move it. It now sits in its own bar under the top nav, which every module
     shares, and it reports the time under the pointer in a small bubble above the track. */
  const timelineBar = N > 1 && (
    <div className="t-tlbar">
      <div className="ss-tl">
        <div className="ss-tl-ctrl">
          <button className="ss-play" onClick={togglePlay} aria-label={playing ? "Pause replay" : "Play session replay"}>
            {playing ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" /></svg>
            )}
          </button>
          <button className="ss-speed ss-mono" onClick={() => setSpeed(speed === 1 ? 2 : speed === 2 ? 4 : 1)} aria-label={`Playback speed ${speed}x`}>{speed}×</button>
        </div>

        <div className="ss-slider" onMouseMove={onTlHover} onMouseLeave={clearTlHover}>
          {tipTime && (
            <span className="ss-tl-tip ss-mono" style={{ left: tlLeft(tipIdx) }} aria-hidden="true">{tipTime}</span>
          )}
          <input ref={sliderRef} type="range" min="0" max={N - 1} step="1" value={safeIdx} aria-label="Session time" aria-valuetext={frame.time}
            style={{ "--p": `${progress}%` }} onChange={(e) => { setPlaying(false); setIdx(Number(e.target.value)); }}
            onFocus={() => setTlFocus(true)} onBlur={() => setTlFocus(false)}
            onTouchMove={(e) => e.touches[0] && onTlHover(e.touches[0])} onTouchEnd={clearTlHover} />
          <div className="ss-ticks" aria-hidden="true">
            {frames.map((f, i) => ((i % 4 === 0 && N - 1 - i >= 3) || i === N - 1) && (
              <span key={f.time + i} className="ss-mono" style={{ left: tlLeft(i) }}>{f.time}</span>
            ))}
          </div>
        </div>

        <div className="ss-tl-time">
          <span className="ss-clock ss-mono">{frame.time}</span>
          {live ? <span className="ss-tag is-live">Now</span>
            : <button className="ss-tag is-go" onClick={() => { setPlaying(false); setIdx(N - 1); }}>Go live</button>}
        </div>
      </div>
    </div>
  );

  const views = {
    overview,
    rs: noData ? <NoData title="Relative strength" /> : <RelStrength />,
    breadth: noData ? <NoData title="Breadth and concentration" /> : <Breadth />,
    vol: noData ? <NoData title="Volume check" /> : <Volume />,
  };

  return (
    <Ctx.Provider value={ctx}>
      <div className={`t-app ${skin === "light" ? "is-light" : ""}`} data-theme={skin} style={{ "--ss-sticky": `${stickyTop}px`, "--bar-h": `${barH}px` }}>
        <style>{CSS}</style>
        <div className="ss-sr" aria-live="polite" role="status">{announce}</div>

        <header className="t-bar" ref={barRef}>
          <div className="t-brand"><b>Sector Scope</b></div>
          <nav className="t-navrow" aria-label="Modules">
            {NAV.map(([k, l], i) => (
              <button key={k} aria-current={tab === k ? "page" : undefined} className={`t-nav ${tab === k ? "is-on" : ""}`}
                title={`${l} (key ${i + 1})`} onClick={() => setTab(k)}>
                <span className="t-ni"><Icon k={k} /></span><span>{l}</span>
              </button>
            ))}
          </nav>
          <div className="t-bar-r">
            <span className="t-upd t-n">{!live ? `Replay ${frame.time}` : demo ? "Sample data" : `Updated ${updated}`}</span>
            <span className={`ss-live ${chip.cls}`} title={stale ? "No fresh data for a while" : demo ? "Built-in sample data, not live prices" : undefined}><i className="ss-pulse" />{chip.t}</span>
          </div>
        </header>

        {timelineBar}

        <div className="t-shell">
          <main className="t-modules">
            {NAV.map(([k, l]) => <section key={k} className={`t-main ${k === "overview" ? "is-wide" : ""}`} hidden={tab !== k} aria-label={l}>{views[k]}</section>)}
          </main>
        </div>

      </div>
    </Ctx.Provider>
  );
}


/* ------------------------------ styles ------------------------------ */

const CSS = `

.t-app{
  --bg:#05070d;--panel:#0b101a;--inset:#101827;--inset2:#182134;--ink:#e9eef8;--muted:#93a0b6;--line:rgba(148,163,184,.15);--axis:rgba(203,213,225,.42);--grid:rgba(148,163,184,.17);
  --accent:#8a90ff;--on-accent:#080b16;--up:#22d39a;--dn:#ff5c6c;--warn:#f5b84b;--acc:#8a90ff;
  --up-s:rgba(34,211,154,.13);--dn-s:rgba(255,92,108,.14);--warn-s:rgba(245,184,75,.14);--acc-s:rgba(138,144,255,.16);
  --row:44px;--bar-h:56px;--dot:rgba(148,163,184,.11);
  --card:var(--panel);--card2:var(--inset);--hover:rgba(148,163,184,.1);--faint:#4b576c;--on-up:#04130d;--on-dn:#1c0509;--zero:var(--axis);
  --up-soft:var(--up-s);--dn-soft:var(--dn-s);--warn-soft:var(--warn-s);
  --up-a:#5cf0bd;--up-b:#0e9f73;--dn-a:#ff7d89;--dn-b:#d63a4f;--av-l:72%;
  --tip-bg:rgba(15,23,42,.96);--tip-ink:#fff;--tip-sub:#94a3b8;--tip-line:rgba(148,163,184,.25);
  font-family:'Sora',system-ui,-apple-system,'Segoe UI',sans-serif;font-size:13px;line-height:1.5;color:var(--ink);background:var(--bg);
  min-height:100%;container-type:inline-size;container-name:app;
}
.t-app.is-light{
  --bg:#eceff5;--panel:#ffffff;--inset:#f4f6fa;--inset2:#e6eaf1;--ink:#0e1424;--muted:#566377;--line:#dfe4ec;--axis:#8793a6;--grid:#dde3ec;
  --accent:#4338ca;--on-accent:#ffffff;--up:#0a7d50;--dn:#c9283c;--warn:#975407;--acc:#4338ca;
  --dot:rgba(15,23,42,.075);--hover:#eef2f7;--faint:#cbd5e1;--on-up:#ffffff;--on-dn:#ffffff;
  --up-a:#34d399;--up-b:#0b8a5c;--dn-a:#fb8a96;--dn-b:#d92d43;--av-l:34%;--up-s:rgba(10,125,80,.1);--dn-s:rgba(201,40,60,.09);--warn-s:rgba(151,84,7,.11);--acc-s:rgba(67,56,202,.09);
}
.t-app *{box-sizing:border-box}
.t-app [hidden]{display:none!important}
.t-modules{min-width:0}
.t-app button,.t-app input,.t-app select{font:inherit;color:inherit}
.t-n{font-family:'JetBrains Mono',ui-monospace,Menlo,monospace;font-variant-numeric:tabular-nums}
.t-app .is-up{color:var(--up)}.t-app .is-dn{color:var(--dn)}.t-app .is-warn{color:var(--warn)}
.t-dim{color:var(--muted)}.t-r{text-align:right;justify-self:end}
.t-app :focus-visible{outline:2px solid var(--accent);outline-offset:2px}

/* top bar */
.t-bar{position:sticky;top:0;z-index:30;display:flex;align-items:center;justify-content:space-between;gap:20px;padding:10px 20px;background:var(--panel);border-bottom:1px solid var(--line)}
.t-brand{display:flex;align-items:baseline;gap:10px;flex:none}
.t-brand b{font-size:15px;font-weight:700}
.t-brand span{color:var(--muted);font-weight:500}
.t-demo{font-style:normal;font-size:11px;font-weight:700;color:var(--warn);background:var(--warn-s);padding:2px 9px;border-radius:99px}
.t-icon{width:34px;height:34px;border-radius:50%;border:1px solid var(--line);background:var(--inset);cursor:pointer;font-size:15px}
.t-icon:hover{border-color:var(--accent)}

/* shell */
.t-shell{display:block;background-image:radial-gradient(var(--dot) 1px,transparent 1.2px);background-size:22px 22px}

.t-main{min-width:0;width:100%;max-width:1240px;margin:0 auto;padding:24px 28px 36px;display:flex;flex-direction:column;gap:18px;animation:t-in .22s ease-out}
.t-vh{position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
/* a chart's own controls, at the top right of its card */
.t-cardtools{display:flex;justify-content:flex-end;align-items:center;gap:10px;flex-wrap:wrap;min-width:0}
/* the wide sector chart keeps free space above its bars, so the controls can use part of it */
@container app (min-width:641px){.ss-chartcard .t-cardtools{position:relative;z-index:1;margin-bottom:-24px}}

/* controls */
/* sector filter */
.t-pick{position:relative;display:inline-flex;align-items:center;gap:10px}
.t-pick-l{color:var(--muted);font-weight:600;font-size:12px}
.t-pick-b{display:inline-flex;align-items:center;gap:8px;width:190px;height:36px;padding:0 12px 0 5px;border:1px solid var(--line);border-radius:99px;background:var(--inset);color:var(--ink);
  font:inherit;font-size:13px;font-weight:600;text-align:left;cursor:pointer;transition:border-color .15s,box-shadow .15s,background-color .15s}
.t-pick-b:hover{border-color:var(--accent)}
.t-pick-b.is-open{border-color:var(--accent);background:var(--panel);box-shadow:0 0 0 3px var(--acc-s)}
.t-pick-b .t-nm{flex:1}.t-pick-b .t-sec{border-radius:50%;width:26px;height:26px}.t-pick-b .t-logo{width:26px;height:26px}
.t-pick-c{flex:none;color:var(--muted);transition:transform .18s}.t-pick-b.is-open .t-pick-c{transform:rotate(180deg);color:var(--accent)}
.t-pick-p{position:absolute;top:calc(100% + 8px);right:0;z-index:15;width:440px;max-width:calc(100vw - 48px);padding:8px;border:1px solid var(--line);border-radius:16px;background:var(--panel);
  box-shadow:0 18px 44px -12px rgba(2,6,23,.32),0 4px 12px -4px rgba(2,6,23,.14);display:grid;grid-template-columns:1fr 1fr;grid-template-rows:auto repeat(var(--n,9),auto);grid-auto-flow:column;gap:2px 8px;
  outline:none;animation:t-pick .14s ease-out}
@keyframes t-pick{from{opacity:0;transform:translateY(-4px)}}
.t-opt{display:flex;align-items:center;gap:10px;min-width:0;padding:5px 10px 5px 6px;border-radius:10px;color:var(--ink);font-size:13px;font-weight:600;cursor:pointer}
.t-opt .t-nm{flex:1}.t-opt .t-n{flex:none;font-size:12px}
.t-opt.is-all{grid-column:1/-1;grid-row:1}
.t-opt.is-at{background:var(--inset2)}
.t-opt.is-on{background:var(--acc-s);color:var(--accent)}
.t-opt.is-on .t-sec{background:var(--accent);color:var(--on-accent)}
.t-opt.is-on.is-at{box-shadow:inset 0 0 0 1px var(--accent)}
.t-check,.t-sel,.t-range{display:inline-flex;align-items:center;gap:8px;color:var(--muted);font-weight:600;font-size:12px}
.t-check input,.t-range input{accent-color:var(--accent)}
.t-range input{width:150px}
.t-app select,.t-app input[type=number],.t-app input:not([type]){background:var(--inset);border:1px solid var(--line);border-radius:10px;padding:7px 10px;font-weight:600;font-size:12.5px;min-width:0;color:var(--ink)}
.t-btn{border:1px solid var(--line);background:var(--inset);border-radius:99px;padding:7px 14px;font-size:12px;font-weight:600;cursor:pointer;color:var(--ink)}
.t-btn:hover{border-color:var(--accent)}
.t-btn.is-solid{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
.t-btn:disabled{opacity:.5;cursor:default}

/* key figures */
.t-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;align-items:stretch}
/* three fixed rows, so label, value and note line up across the four tiles whatever they hold */
.t-kpi{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:14px 16px;min-width:0;
  display:grid;grid-template-rows:16px auto 16px;align-content:start;row-gap:6px;
  box-shadow:inset 0 2px 0 var(--line)}
.t-kpi.k-up{box-shadow:inset 0 2px 0 var(--up)}.t-kpi.k-dn{box-shadow:inset 0 2px 0 var(--dn)}.t-kpi.k-warn{box-shadow:inset 0 2px 0 var(--warn)}.t-kpi.k-acc{box-shadow:inset 0 2px 0 var(--accent)}
.t-kpi-l,.t-kpi-n{font-size:12px;color:var(--muted);line-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.t-kpi-l{font-weight:600}
.t-kpi-v{font-size:20px;line-height:26px;font-weight:700;font-family:'JetBrains Mono',monospace;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.t-kpi-v.is-up{color:var(--up)}.t-kpi-v.is-dn{color:var(--dn)}.t-kpi-v.is-warn{color:var(--warn)}.t-kpi-v.is-acc{color:var(--accent)}

/* blocks + tables */
.t-block{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:18px;min-width:0;display:flex;flex-direction:column;gap:12px}
.t-block h2{margin:0;font-size:14px;font-weight:700}
.t-block-h{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.t-sub{margin:-6px 0 0;color:var(--muted);font-size:12.5px}
.t-center{align-items:center;text-align:center}
.t-c{text-align:center}
.t-split{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:14px}
.t-split-wide{grid-template-columns:minmax(0,1.9fr) minmax(0,1fr)}
.t-chart{width:100%;min-height:40px}
.t-svg-n{font:500 10.5px 'JetBrains Mono',monospace;fill:var(--muted)}
.t-svg-v{font:700 11px 'JetBrains Mono',monospace}
.t-svg-l{font:500 11.5px 'Sora',sans-serif;fill:var(--muted)}
.t-svg-d{font:500 11.5px 'Sora',sans-serif;fill:var(--ink)}
.t-svg-z{font:700 12px 'Sora',sans-serif}
.t-gauge{width:100%;max-width:260px}.t-gauge-v{font:700 28px 'JetBrains Mono',monospace}

.t-table{background:var(--panel);border:1px solid var(--line);border-radius:16px;overflow:hidden}
.t-tr{display:grid;align-items:center;column-gap:14px;min-height:var(--row);padding:0 16px;border-top:1px solid var(--line)}
.t-tr:first-child{border-top:0}
.t-named{display:flex;align-items:center;gap:10px;min-width:0;color:inherit}.t-lg{flex:none;display:inline-flex}
.t-nm{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:inherit}.t-nm b{display:block;overflow:hidden;text-overflow:ellipsis}
.t-tip .t-named{gap:7px;color:#fff}.t-tip .t-named span{color:inherit}
.t-th{min-height:34px;background:var(--inset);color:var(--muted);font-size:12px;font-weight:600;border-top:0}
.t-tr.is-click{cursor:pointer}
.t-tr.is-click:hover{background:var(--inset)}
.t-tr.is-hot{background:var(--acc-s)}
.t-tr.is-focus{background:var(--acc-s);box-shadow:inset 3px 0 0 var(--accent)}
.t-tr small{display:block;color:var(--muted);font-size:11.5px;font-weight:500;line-height:1.2}
.t-rs .t-tr{grid-template-columns:40px minmax(90px,1fr) 78px minmax(120px,2fr) 70px 78px}
.t-bd .t-tr{grid-template-columns:minmax(120px,1.5fr) minmax(56px,.7fr) minmax(70px,.8fr) minmax(90px,1fr)}
.t-vol .t-tr{grid-template-columns:minmax(120px,1.5fr) minmax(70px,.8fr) minmax(56px,.7fr) minmax(104px,1fr)}
.t-vol .t-tr:not(.t-th){padding-top:7px;padding-bottom:7px}
.t-half{min-width:0}.t-half+.t-half .t-th{display:none}
@container app (min-width:1000px){
  .t-table.is-two{display:grid;grid-template-columns:1fr 1fr}
  .t-half+.t-half{border-left:1px solid var(--line)}.t-half+.t-half .t-th{display:grid}
}
.t-div{position:relative;height:16px;display:block}
.t-axis{position:absolute;left:50%;top:-4px;bottom:-4px;width:1px;background:var(--axis)}
.t-fill{position:absolute;top:3px;bottom:3px;border-radius:4px}
.t-fill.is-up{background:var(--up)}.t-fill.is-dn{background:var(--dn)}
.t-empty{padding:20px 16px;color:var(--muted);font-size:12.5px;list-style:none}
.t-tag{font-style:normal;font-size:11.5px;font-weight:700;padding:3px 10px;border-radius:99px;background:var(--inset2);color:var(--muted);white-space:nowrap;display:inline-block}
.t-tag.is-up{background:var(--up-s);color:var(--up)}.t-tag.is-warn{background:var(--warn-s);color:var(--warn)}.t-tag.is-dn{background:var(--dn-s);color:var(--dn)}.t-tag.is-acc{background:var(--acc-s);color:var(--accent)}

.t-note{padding:11px 14px;border-radius:12px;font-size:12.5px;line-height:1.55;font-weight:500}
.t-note.is-warn{background:var(--warn-s);color:var(--warn)}.t-note.is-ok{background:var(--up-s);color:var(--up)}
.t-learn{font-size:12.5px;color:var(--muted)}
.t-learn summary{cursor:pointer;font-weight:600;color:var(--accent);width:max-content}
.t-learn p{margin:8px 0 0;max-width:74ch;line-height:1.65}

.t-chips{display:flex;gap:6px;flex-wrap:wrap}
.t-chip{border:0;cursor:pointer;font-size:12px;font-weight:600;padding:6px 12px;border-radius:99px;background:var(--inset2);color:var(--muted);display:inline-flex;gap:7px;align-items:baseline}
.t-chip span{font-size:11px}
.t-chip.is-up{background:var(--up-s);color:var(--up)}.t-chip.is-dn{background:var(--dn-s);color:var(--dn)}
.t-chip.is-sel{box-shadow:inset 0 0 0 2px var(--accent)}

/* tooltip */
.t-tip{position:absolute;transform:translateX(-50%);pointer-events:none;z-index:5;background:#0f172a;color:#fff;border-radius:10px;padding:9px 12px;display:flex;flex-direction:column;gap:1px;font-size:12px;box-shadow:0 10px 28px rgba(0,0,0,.4);min-width:130px}
.t-tip span{color:#aab4c6}.t-tip .is-up{color:#4ee6b0}.t-tip .is-dn{color:#ff8a96}

/* definition list */
.t-dl{margin:0;display:flex;flex-direction:column}
.t-dl div{display:flex;justify-content:space-between;align-items:center;padding:9px 0;border-top:1px solid var(--line)}
.t-dl div:first-child{border-top:0}
.t-dl dt{color:var(--muted);font-weight:500}.t-dl dd{margin:0;font-weight:700}


.t-foot{padding:14px 24px 22px;font-size:12px;color:var(--muted);display:flex;gap:6px 18px;justify-content:center;align-items:center;flex-wrap:wrap;text-align:center}

@keyframes t-in{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:none}}

/* responsive, driven by the container so it works inside any dashboard */
@container app (max-width:1000px){
  .t-bar{flex-wrap:wrap;gap:10px 16px}
  .t-split,.t-split-wide{grid-template-columns:minmax(0,1fr)}
  .t-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@container app (max-width:640px){
  .t-bar{padding:10px 14px}.t-main{padding:16px 14px 28px}
  .t-rs .t-tr{grid-template-columns:28px minmax(70px,1fr) 70px minmax(60px,1fr) 56px}
  .t-rs .t-tr>:nth-child(6){display:none}
  /* room for a logo and the full symbol */
  .t-vol .t-tr,.t-bd .t-tr{column-gap:8px;padding-left:12px;padding-right:12px}
  .t-vol .t-tr{grid-template-columns:minmax(0,1fr) 56px 46px 84px}
  .t-bd .t-tr{grid-template-columns:minmax(0,1fr) 46px 58px 76px}
  .t-vol .t-tag{padding:3px 6px;font-size:10.5px}.t-bd .t-th{font-size:11px}
  .t-tr .t-named{gap:6px}.t-tr .t-lg>*{width:20px;height:20px}
  .t-kpi-v .t-named{gap:6px}.t-kpi-v .t-lg>*{width:20px;height:20px}.t-kpi-v .t-nm{font-size:17px}
}
@container app (max-width:374px){.t-tr .t-named{gap:5px}.t-tr .t-lg>*{width:18px;height:18px}.t-tr .t-nm{font-size:11.5px;letter-spacing:-.02em}}
@media (prefers-reduced-motion:reduce){.t-main,.t-pick-p{animation:none}.t-pick-c{transition:none}}

.ss-card,.ss-bar2{transition:background-color .25s,border-color .25s,color .25s}
.ss-mono{font-family:'JetBrains Mono',ui-monospace,Menlo,monospace}
.ss-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}

.ss-flow{display:flex;flex-direction:column;gap:16px;container-type:inline-size;container-name:ssp}
.ss-card{
  background:
    radial-gradient(900px 260px at 12% -10%, rgba(34,211,154,.08), transparent 60%),
    radial-gradient(900px 260px at 95% -10%, rgba(255,92,108,.07), transparent 60%),
    var(--card);
  border:1px solid var(--line); border-radius:24px; padding:24px;
  display:flex; flex-direction:column; gap:20px;
}
.is-light .ss-card{background:var(--card);box-shadow:0 1px 2px rgba(15,23,42,.04),0 12px 32px -16px rgba(15,23,42,.14)}
.ss-chartcard{scroll-margin-top:16px}

.ss-head{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
.ss-title{margin:0;font-size:17px;font-weight:700;letter-spacing:.03em;text-transform:uppercase}
.ss-desc{margin:5px 0 0;font-size:12.5px;color:var(--muted);font-weight:500}
.ss-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.ss-theme{
  border:1px solid var(--line);background:var(--card2);color:var(--ink);cursor:pointer;
  width:38px;height:38px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;
  transition:border-color .15s,color .15s;
}
.ss-theme:hover{border-color:var(--accent);color:var(--accent)}
.ss-chipbtn{
  font:inherit;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;cursor:pointer;
  color:var(--muted);background:var(--card2);border:1px solid var(--line);padding:9px 14px;border-radius:99px;
  transition:border-color .15s,color .15s,background .15s;
}
.ss-chipbtn:hover{color:var(--ink);border-color:var(--accent)}
.ss-chipbtn.is-on{color:var(--accent);border-color:var(--accent)}
.ss-toggle{display:inline-flex;padding:4px;border-radius:999px;background:var(--card2);border:1px solid var(--line)}
.ss-tab{
  border:0;background:transparent;cursor:pointer;font:inherit;font-size:11.5px;font-weight:700;
  letter-spacing:.08em;text-transform:uppercase;color:var(--muted);padding:8px 20px;border-radius:999px;
  transition:background .15s,color .15s,box-shadow .15s;
}
.ss-tab:hover{color:var(--ink)}
.ss-tab.is-on{background:var(--accent);color:#fff;box-shadow:0 4px 14px -4px var(--accent)}
.ss-theme:focus-visible,.ss-chipbtn:focus-visible,.ss-tab:focus-visible,.ss-refresh:focus-visible,.ss-viewall:focus-visible,
.ss-acts button:focus-visible,.ss-switch:focus-visible,.ss-chip:focus-visible,.ss-seg button:focus-visible,
.ss-state button:focus-visible,.ss-bulk button:focus-visible,.ss-play:focus-visible,.ss-speed:focus-visible,.ss-tag:focus-visible,
button.ss-cnt:focus-visible{outline:2px solid var(--accent);outline-offset:2px}

.ss-body{border-top:1px solid var(--line);padding-top:6px;min-height:120px}
.ss-skel{
  height:300px;border-radius:16px;
  background:linear-gradient(90deg,var(--card2) 25%,var(--hover) 37%,var(--card2) 63%);background-size:400% 100%;
  animation:ss-shimmer 1.4s ease infinite;
}
.ss-state{
  display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;padding:36px 20px;
  border:1px dashed var(--line);border-radius:16px;background:var(--card2);color:var(--muted);font-size:13px;
}
.ss-state b{color:var(--ink);font-size:14px}
.ss-state button{
  margin-top:6px;border:0;cursor:pointer;font:inherit;font-size:11.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;
  color:#fff;background:var(--accent);padding:9px 16px;border-radius:99px;
}

/* tooltip */
.ss-tip{
  position:absolute;transform:translateX(-50%);pointer-events:none;z-index:5;min-width:128px;
  background:var(--tip-bg);color:var(--tip-ink);border:1px solid var(--tip-line);
  border-radius:12px;padding:10px 12px;box-shadow:0 12px 32px rgba(0,0,0,.45);
}
.ss-tip-top{display:flex;justify-content:space-between;gap:14px;align-items:baseline;font-size:12px}
.ss-rank{font-size:10.5px;color:var(--tip-sub);font-weight:600}
.ss-tip-val{font-size:17px;font-weight:700;margin-top:4px}
.ss-tip-hint{margin-top:6px;color:#a5b4fc}

/* timeline */
.ss-tl{
  display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:18px;
  background:var(--card2);border:1px solid var(--line);border-radius:16px;padding:14px 18px 26px;
}
.ss-tl-ctrl,.ss-tl-time{display:flex;align-items:center;gap:10px}
.ss-play{
  width:40px;height:40px;border-radius:50%;border:0;cursor:pointer;color:#fff;background:var(--accent);
  display:inline-flex;align-items:center;justify-content:center;box-shadow:0 6px 16px -6px var(--accent);
}
.ss-play:hover{filter:brightness(1.1)}
.ss-speed{
  height:30px;min-width:40px;border-radius:99px;border:1px solid var(--line);background:transparent;
  color:var(--ink);font-size:12px;font-weight:700;cursor:pointer;
}
.ss-speed:hover{border-color:var(--accent)}
.ss-slider{position:relative;padding-top:4px}
.ss-slider input{-webkit-appearance:none;appearance:none;width:100%;height:18px;margin:0;background:transparent;cursor:pointer;display:block}
.ss-slider input::-webkit-slider-runnable-track{height:6px;border-radius:99px;background:linear-gradient(to right,var(--accent) var(--p),var(--line) var(--p))}
.ss-slider input::-moz-range-track{height:6px;border-radius:99px;background:var(--line)}
.ss-slider input::-moz-range-progress{height:6px;border-radius:99px;background:var(--accent)}
.ss-slider input::-webkit-slider-thumb{-webkit-appearance:none;width:18px;height:18px;border-radius:50%;margin-top:-6px;background:#fff;border:3px solid var(--accent);box-shadow:0 2px 8px rgba(0,0,0,.35)}
.ss-slider input::-moz-range-thumb{width:12px;height:12px;border-radius:50%;background:#fff;border:3px solid var(--accent)}
.ss-slider input:focus-visible{outline:2px solid var(--accent);outline-offset:4px;border-radius:6px}
.ss-ticks{position:absolute;left:0;right:0;top:26px;height:14px;pointer-events:none}
.ss-ticks span{position:absolute;transform:translateX(-50%);font-size:10.5px;font-weight:600;color:var(--muted)}
.ss-ticks span:first-child{transform:translateX(-9px)}
.ss-ticks span:last-child{transform:translateX(calc(-100% + 9px))}
.ss-clock{font-size:20px;font-weight:700;letter-spacing:.02em;min-width:64px;text-align:right}
.ss-tag{font:inherit;font-size:10.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;padding:6px 12px;border-radius:99px;border:0;white-space:nowrap}
.ss-tag.is-live{color:var(--up);background:var(--up-soft)}
.ss-tag.is-go{cursor:pointer;color:#fff;background:var(--accent)}
.ss-tag.is-go:hover{filter:brightness(1.1)}
/* the bar the timeline sits in, directly under the top nav, shared by every module */
.t-tlbar{background:var(--panel);border-bottom:1px solid var(--line);padding:12px 28px 14px}
.t-tlbar .ss-tl{padding:22px 18px 26px}
/* the time under the pointer */
.ss-tl-tip{
  position:absolute;bottom:calc(100% + 7px);transform:translateX(-50%);z-index:6;pointer-events:none;
  padding:4px 9px;border-radius:8px;font-size:11.5px;font-weight:700;line-height:1.25;white-space:nowrap;
  background:var(--tip-bg);color:var(--tip-ink);border:1px solid var(--tip-line);box-shadow:0 10px 24px -10px rgba(0,0,0,.55);
}
.ss-tl-tip::after{content:"";position:absolute;top:100%;left:50%;transform:translateX(-50%);border:5px solid transparent;border-top-color:var(--tip-bg)}

/* chart-card footer */
.ss-foot{
  display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;
  border-top:1px solid var(--line);padding-top:16px;font-size:11.5px;font-weight:600;color:var(--muted);
}
.ss-note,.ss-meta{display:flex;align-items:center;gap:10px}
.ss-meta{gap:16px}
.ss-basis{font-weight:500}
.ss-live{
  display:inline-flex;align-items:center;gap:7px;color:var(--up);font-weight:700;font-size:11px;
  letter-spacing:.08em;text-transform:uppercase;padding:4px 10px;border-radius:99px;background:var(--up-soft);
}
.ss-pulse{width:7px;height:7px;border-radius:50%;background:var(--up);display:inline-block;animation:ss-pulse 1.8s ease-out infinite}
.ss-live.is-replay{color:var(--muted);background:var(--hover)}
.ss-live.is-stale{color:var(--warn);background:var(--warn-soft)}
.ss-live.is-err{color:var(--dn);background:var(--dn-soft)}
.ss-live.is-replay .ss-pulse,.ss-live.is-stale .ss-pulse,.ss-live.is-err .ss-pulse{background:currentColor;animation:none}
.ss-refresh{
  border:1px solid var(--line);background:var(--card2);color:var(--ink);cursor:pointer;
  width:32px;height:32px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;transition:border-color .15s;
}
.ss-refresh:hover{border-color:var(--accent)}
.ss-refresh.is-spin svg{animation:ss-spin .8s linear infinite}

/* sector stocks section header + sticky search / jump bar */
.ss-sec-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-top:8px}
.ss-sec-title{margin:0;font-size:15px;font-weight:700;letter-spacing:.03em;text-transform:uppercase}
.ss-sec-tools{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.ss-switch{
  display:inline-flex;align-items:center;gap:10px;border:0;background:transparent;cursor:pointer;color:var(--muted);
  font:inherit;font-size:11.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;padding:4px;
}
.ss-switch:hover{color:var(--ink)}
.ss-track{width:38px;height:22px;border-radius:99px;background:var(--card2);border:1px solid var(--line);position:relative;transition:background .2s,border-color .2s}
.ss-track i{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:var(--muted);transition:transform .2s,background .2s}
.ss-switch[aria-checked="true"] .ss-track{background:var(--accent);border-color:var(--accent)}
.ss-switch[aria-checked="true"] .ss-track i{transform:translateX(16px);background:#fff}

.ss-bar2{
  position:sticky;top:var(--ss-sticky,8px);z-index:20;display:flex;align-items:center;gap:12px;
  background:var(--card);border:1px solid var(--line);border-radius:18px;padding:10px 12px;
  box-shadow:0 8px 24px -16px rgba(15,23,42,.35);
}
.ss-search{
  display:flex;align-items:center;gap:8px;flex:0 0 220px;background:var(--card2);border:1px solid var(--line);
  border-radius:99px;padding:0 12px;color:var(--muted);
}
.ss-search:focus-within{border-color:var(--accent)}
.ss-search input{
  flex:1;min-width:0;border:0;outline:0;background:transparent;color:var(--ink);font:inherit;font-size:13px;font-weight:500;padding:9px 0;
}
.ss-search input::placeholder{color:var(--muted)}
.ss-search button{border:0;background:transparent;color:var(--muted);cursor:pointer;font-size:18px;line-height:1;padding:0 2px}
.ss-seg{display:inline-flex;background:var(--card2);border:1px solid var(--line);border-radius:99px;padding:3px;flex:none}
.ss-seg button{
  border:0;background:transparent;cursor:pointer;font:inherit;font-size:11px;font-weight:700;letter-spacing:.04em;
  color:var(--muted);padding:6px 12px;border-radius:99px;white-space:nowrap;
}
.ss-seg button.is-on{background:var(--accent);color:#fff}
.ss-chips{display:flex;gap:6px;overflow-x:auto;flex:1;min-width:0;scrollbar-width:none;padding:2px}
.ss-chips::-webkit-scrollbar{display:none}
.ss-chip{
  flex:none;border:0;cursor:pointer;font:inherit;font-size:11.5px;font-weight:700;padding:6px 11px;border-radius:99px;
  display:inline-flex;gap:6px;align-items:baseline;white-space:nowrap;transition:filter .15s,box-shadow .15s;
}
.ss-chip span{font-size:10.5px;font-weight:700}
.ss-chip.is-up{color:var(--up);background:var(--up-soft)}
.ss-chip.is-dn{color:var(--dn);background:var(--dn-soft)}
.ss-chip:hover{filter:brightness(1.1)}
.ss-chip.is-sel{box-shadow:inset 0 0 0 2px var(--accent)}

/* grid of sector cards */
.ss-grid{display:grid;grid-template-columns:1fr;gap:20px;align-items:stretch}
@container ssp (min-width:720px){.ss-grid:not(.is-list){grid-template-columns:repeat(2,minmax(0,1fr))}}
@container ssp (min-width:1120px){.ss-grid:not(.is-list){grid-template-columns:repeat(3,minmax(0,1fr))}}
.ss-sc{container-type:inline-size;container-name:sc;padding:22px;gap:16px;scroll-margin-top:calc(var(--ss-sticky,8px) + 84px);min-width:0}
.ss-sc.is-sel{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
.ss-sc.is-flash{animation:ss-flash 1.5s ease-out}

/* name and change on one line, the counts under it: the change keeps its place however many counts there are */
.ss-phead{display:flex;flex-direction:column;gap:12px;padding-bottom:16px;border-bottom:1px solid var(--line)}
.ss-ptitle{display:flex;align-items:center;gap:12px;min-width:0}
.ss-ptitle h3{margin:0;min-width:0;font-size:15px;font-weight:700;letter-spacing:.03em;text-transform:uppercase}
.ss-meta2{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.ss-rankchip{
  display:inline-flex;align-items:baseline;gap:2px;font-size:12px;font-weight:700;color:#fff;
  background:var(--accent);padding:3px 10px;border-radius:99px;box-shadow:0 4px 10px -4px var(--accent);
}
.ss-rankchip small{font-size:10px;font-weight:600;opacity:.75}
.ss-delta{font-size:11px;font-weight:700;padding:3px 8px;border-radius:99px}
.ss-delta.is-up{color:var(--up);background:var(--up-soft)}
.ss-delta.is-dn{color:var(--dn);background:var(--dn-soft)}
.ss-cnt{font-size:11.5px;font-weight:700;padding:3px 10px;border-radius:99px;border:0;line-height:inherit}
button.ss-cnt{cursor:pointer;transition:background .15s,color .15s,box-shadow .15s,transform .1s}
button.ss-cnt:hover:not(:disabled){filter:brightness(1.08);transform:translateY(-1px)}
button.ss-cnt:disabled{opacity:.5;cursor:default}
.ss-cnt.is-up{color:var(--up);background:var(--up-soft)}
.ss-cnt.is-dn{color:var(--dn);background:var(--dn-soft)}
.ss-cnt.is-flat{color:var(--muted);background:var(--hover)}
.ss-cnt.is-up.is-on{background:var(--up);color:#fff;box-shadow:0 4px 12px -4px var(--up)}
.ss-cnt.is-dn.is-on{background:var(--dn);color:#fff;box-shadow:0 4px 12px -4px var(--dn)}
.ss-bread{display:flex;gap:3px;height:6px}
.ss-bread i{display:block;border-radius:99px;min-width:4px}
.ss-sdot{width:12px;height:12px;border-radius:50%;flex:none;margin:0 5px}
.ss-pright{display:flex;align-items:center;gap:14px;flex:none;margin-left:auto}
.ss-pchg{font-size:22px;font-weight:700}

.ss-two{display:grid;grid-template-columns:1fr;gap:20px}
@container sc (min-width:760px){.ss-two{grid-template-columns:repeat(2,minmax(0,1fr));gap:28px}}
.ss-tbl{min-width:0;--cols:22px minmax(0,1fr) 64px 92px 92px}
.ss-tbl.has-spark{--cols:22px minmax(0,1fr) 64px 60px 92px 92px}
.ss-tbl.has-vol{--cols:22px minmax(0,1fr) 64px 92px 92px 66px}
.ss-tbl.has-spark.has-vol{--cols:22px minmax(0,1fr) 64px 60px 92px 92px 66px}
.ss-av.is-logo{background:#fff;object-fit:contain;box-shadow:inset 0 0 0 1px var(--line),0 1px 2px rgba(15,23,42,.08)}
.ss-tbl-empty{
  display:flex;align-items:center;justify-content:center;text-align:center;min-height:96px;padding:18px 16px;
  border:1px dashed var(--line);border-radius:14px;background:var(--card2);color:var(--muted);font-size:12.5px;font-weight:600;line-height:1.5;
}
.ss-tbl-label{font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;margin:0 0 10px}
.ss-row{
  display:grid;grid-template-columns:var(--cols);align-items:center;column-gap:12px;
  padding:9px 14px;border-bottom:1px solid var(--line);font-size:13px;
}
.ss-row:last-child{border-bottom:0}
.ss-row:not(.ss-row-head):hover{background:var(--hover);border-radius:12px}
.ss-row-head{
  background:var(--card2);border:0;border-radius:12px;padding:8px 14px;margin-bottom:4px;
  font-size:10.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);
}
.ss-c-r{text-align:right}
.ss-row input[type=checkbox]{width:16px;height:16px;margin:0;accent-color:var(--accent);cursor:pointer}
.ss-sym{display:flex;align-items:center;gap:10px;min-width:0}
.ss-sym b{font-weight:700;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ss-av{width:26px;height:26px;border-radius:50%;flex:none;display:inline-flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;object-fit:cover}
.ss-acts{display:flex;gap:6px;justify-content:center}
.ss-acts button{border:0;background:transparent;padding:2px;cursor:pointer;color:var(--up);display:inline-flex;border-radius:6px;opacity:.85}
.ss-acts button+button{color:var(--accent)}
.ss-acts button:hover{opacity:1;background:var(--hover)}
.ss-spark-cell{justify-self:center}
.ss-pill{justify-self:end;min-width:82px;text-align:center;padding:5px 10px;border-radius:99px;font-size:12px;font-weight:700}
.ss-pill.is-up{color:var(--up);background:var(--up-soft)}
.ss-pill.is-dn{color:var(--dn);background:var(--dn-soft)}
.ss-ltp{text-align:right;font-size:12.5px;font-weight:600}
.ss-vol{color:var(--muted)}

.ss-pfoot{margin-top:auto;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;border-top:1px solid var(--line);padding-top:16px}
.ss-viewall{
  border:0;background:transparent;cursor:pointer;font:inherit;font-size:12px;font-weight:700;letter-spacing:.08em;
  text-transform:uppercase;color:var(--accent);display:inline-flex;align-items:center;gap:8px;padding:4px 0;
}
.ss-viewall:hover{filter:brightness(1.15)}
.ss-bulk{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.ss-selcount{font-size:11.5px;font-weight:700;color:var(--accent);background:var(--hover);padding:5px 12px;border-radius:99px}
.ss-bulk button{
  border:1px solid var(--line);background:var(--card2);color:var(--ink);font:inherit;font-size:11px;font-weight:700;
  padding:5px 11px;border-radius:99px;cursor:pointer;
}
.ss-bulk button:hover:not(:disabled){border-color:var(--accent);color:var(--accent)}
.ss-bulk button:disabled{opacity:.45;cursor:default}
.ss-empty{margin:0;color:var(--muted);font-size:13px}
.ss-empty code{font-family:'JetBrains Mono',monospace;color:var(--ink)}

@keyframes ss-flash{0%{box-shadow:0 0 0 0 var(--accent)}35%{box-shadow:0 0 0 8px rgba(124,131,255,.28)}100%{box-shadow:0 0 0 1px var(--accent)}}
@keyframes ss-spin{to{transform:rotate(360deg)}}
@keyframes ss-shimmer{0%{background-position:100% 50%}100%{background-position:0 50%}}
@keyframes ss-pulse{0%{box-shadow:0 0 0 0 rgba(34,211,154,.55)}70%{box-shadow:0 0 0 7px rgba(34,211,154,0)}100%{box-shadow:0 0 0 0 rgba(34,211,154,0)}}

/* narrow cards: drop the optional columns first */
@container sc (max-width:560px){
  .ss-tbl,.ss-tbl.has-spark,.ss-tbl.has-vol,.ss-tbl.has-spark.has-vol{--cols:22px minmax(0,1fr) 64px 92px 92px}
  .ss-spark-cell,.ss-vol{display:none}
}
@container sc (max-width:520px){.ss-hspark{display:none}}
@container sc (max-width:480px){
  .ss-tbl,.ss-tbl.has-spark,.ss-tbl.has-vol,.ss-tbl.has-spark.has-vol{--cols:20px minmax(0,1fr) 58px 80px 80px}
  .ss-row{padding:9px 8px;column-gap:8px}
  .ss-pill{min-width:70px;padding:5px 8px}
  .ss-pchg{font-size:19px}
}
@container sc (max-width:400px){
  .ss-tbl,.ss-tbl.has-spark,.ss-tbl.has-vol,.ss-tbl.has-spark.has-vol{--cols:20px minmax(0,1fr) 78px 78px}
  .ss-acts{display:none}
}
@container ssp (max-width:760px){
  .ss-tl{grid-template-columns:1fr auto;grid-template-areas:"c t" "s s";row-gap:10px}
  .ss-tl-ctrl{grid-area:c}.ss-tl-time{grid-area:t}.ss-slider{grid-area:s}
  .ss-bar2{flex-wrap:wrap}
  .ss-search{flex:1 1 100%}
  .ss-chips{flex:1 1 100%}
  .ss-sc{scroll-margin-top:calc(var(--ss-sticky,8px) + 140px)}
}
@media (max-width:560px){
    .ss-card{padding:16px;border-radius:20px;gap:16px}
  .ss-sc{padding:16px}
}
@media (prefers-reduced-motion:reduce){
  .ss-pulse,.ss-refresh.is-spin svg,.ss-sc.is-flash,.ss-skel{animation:none}
}

/* ---- merged page: shell + overview glue ---- */
.t-bar{min-height:56px;padding-top:0;padding-bottom:0;gap:18px;justify-content:flex-start}
.t-bar-r{margin-left:auto}
.t-navrow{display:inline-flex;align-items:center;gap:3px;flex:0 1 auto;min-width:0;align-self:center;
  padding:4px;border-radius:999px;background:var(--inset);border:1px solid var(--line);
  overflow-x:auto;scrollbar-width:none}
.t-navrow::-webkit-scrollbar{display:none}
.t-nav{position:relative;display:inline-flex;align-items:center;justify-content:center;gap:8px;flex:none;
  height:34px;padding:0 15px;border:0;border-radius:999px;background:transparent;color:var(--muted);
  cursor:pointer;font-weight:600;font-size:13.5px;line-height:1;letter-spacing:.01em;white-space:nowrap}
.t-nav:hover{background:var(--hover);color:var(--ink)}
.t-nav.is-on,.t-nav.is-on:hover{background:var(--accent);color:var(--on-accent)}
.t-nav:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.t-nav .t-ni{display:inline-flex;align-items:center;flex:none}
.t-nav .t-ni svg{display:block}
.t-main{max-width:1320px}
.t-main.is-wide{max-width:1760px}
.t-upd{font-size:12px;color:var(--muted);font-weight:600}
.t-bar-r .ss-live{padding:5px 11px}
.t-app code{font-family:'JetBrains Mono',monospace;font-size:.92em;color:var(--ink)}
.ss-state code{background:var(--inset2);padding:1px 6px;border-radius:6px}

/* overview cards use the same flat panels as the analysis modules */
.ss-card{background:var(--panel);border-radius:16px;box-shadow:none}
.is-light .ss-card{box-shadow:none}
.ss-chartcard{scroll-margin-top:calc(var(--bar-h) + 16px)}
.ss-bar2{top:calc(var(--bar-h) + var(--ss-sticky,8px))}
.ss-sc{scroll-margin-top:calc(var(--bar-h) + var(--ss-sticky,8px) + 84px)}
.ss-refresh{width:var(--ctl);height:var(--ctl)}
.ss-sec-title{text-transform:none;letter-spacing:-.01em;font-size:16px}

/* back-to-chart: sticks in the right-hand margin, no measuring or fixed positioning */
.ss-topwrap{position:sticky;top:calc(var(--bar-h) + var(--ss-sticky,8px) + 8px);height:0;margin-bottom:-16px;z-index:25;display:flex;justify-content:flex-end;pointer-events:none}
.ss-top{
  position:static;width:24px;height:24px;margin:0 -28px 0 0;padding:0;border-radius:50%;border:0;cursor:pointer;flex:none;
  background:var(--accent);color:var(--on-accent);display:inline-flex;align-items:center;justify-content:center;
  box-shadow:0 0 0 3px var(--bg),0 4px 10px -2px rgba(0,0,0,.35);
  opacity:0;transform:translateY(-8px) scale(.9);pointer-events:none;transition:opacity .2s,transform .2s;
}
.ss-top.is-on{opacity:1;transform:none;pointer-events:auto}
.ss-top:hover{filter:brightness(1.1)}

.ss-tab.is-on,.ss-seg button.is-on,.ss-play,.ss-tag.is-go,.ss-state button,.ss-rankchip{color:var(--on-accent)}

@container ssp (max-width:760px){
  .ss-sc{scroll-margin-top:calc(var(--bar-h) + var(--ss-sticky,8px) + 140px)}
}
@container app (max-width:1360px){
  .t-bar{flex-wrap:wrap;min-height:0;padding:8px 20px 0;gap:6px 16px}
  .t-bar-r{order:2}
  .t-navrow{order:3;flex:1 1 100%;margin:0 0 8px}
  .t-nav{flex:1 1 auto;height:38px}
}
@container app (max-width:640px){
  .t-bar{padding:8px 12px 0}
  .t-navrow{max-width:100%;padding:4px 0;background:transparent;border-color:transparent;border-radius:0}
  .t-nav{flex:none;padding:0 13px;gap:7px}
  .t-upd{display:none}
  .ss-top{width:22px;height:22px;margin-right:-16px}
}

/* ---- alignment: one control height, matching gutters, centred headers ---- */
.t-app{--ctl:34px}
.t-bar{padding-left:max(28px,calc((100% - 1760px) / 2 + 28px));padding-right:max(28px,calc((100% - 1760px) / 2 + 28px))}
.t-bar-r{gap:12px;align-items:center}
.t-bar-r .ss-live{height:30px;padding:0 13px}
.t-icon{width:var(--ctl);height:var(--ctl);padding:0;display:inline-flex;align-items:center;justify-content:center;line-height:1}
.ss-toggle{height:var(--ctl);padding:3px;align-items:stretch}
.ss-tab{height:calc(var(--ctl) - 8px);padding:0 14px;display:inline-flex;align-items:center;line-height:1}
.t-btn,.ss-chipbtn{height:var(--ctl);padding-top:0;padding-bottom:0;display:inline-flex;align-items:center;line-height:1}
.t-app select,.t-app input[type=number],.t-app input:not([type]){height:var(--ctl)}
.t-check,.t-sel,.t-range{min-height:var(--ctl)}
.ss-sec-head{align-items:center}
.ss-bar2{transition:transform .25s ease,background-color .25s,border-color .25s,color .25s}
.ss-bar2.is-hidden{transform:translateY(calc(-100% - var(--bar-h) - var(--ss-sticky,8px) - 14px));pointer-events:none}
.ss-bar2.is-hidden:focus-within{transform:none;pointer-events:auto}
.ss-search{height:var(--ctl)}
.ss-search input{padding:0;height:100%}
.ss-seg{height:var(--ctl);align-items:stretch}
.ss-seg button{height:calc(var(--ctl) - 8px);padding:0 13px;display:inline-flex;align-items:center;line-height:1}
.ss-chip{height:28px;align-items:center;padding-top:0;padding-bottom:0;line-height:1}
.ss-chips{align-items:center}
/* sector logos: as tall as the status dot's ring and the % beside it, so no row grows */
.ss-slogo{width:28px;height:28px;flex:none;margin-right:-3px}
@container sc (max-width:372px){.ss-ptitle{gap:8px}.ss-slogo{width:24px;height:24px;margin-right:0}}
.ss-chip img,.t-chip img{width:18px;height:18px;flex:none;align-self:center;margin-left:-5px}

/* sector names use a trading-terminal face: monospaced, uppercase, tabular */
.ss-xl{font-family:'JetBrains Mono',ui-monospace,Menlo,monospace;font-size:11px;letter-spacing:.04em;text-transform:uppercase}
.t-svg-d{font-family:'JetBrains Mono',ui-monospace,Menlo,monospace;font-size:10.5px;letter-spacing:.03em;text-transform:uppercase}
.ss-ptitle h3{font-family:'JetBrains Mono',ui-monospace,Menlo,monospace;font-size:13.5px;font-weight:700;letter-spacing:.05em}
.ss-chip,.t-chip{font-family:'JetBrains Mono',ui-monospace,Menlo,monospace;font-size:11px;letter-spacing:.03em;text-transform:uppercase}
.ss-chip span,.t-chip span{text-transform:none;letter-spacing:0}
.t-rs .t-tr b[role=cell]{font-family:'JetBrains Mono',ui-monospace,Menlo,monospace;font-size:12px;letter-spacing:.03em;text-transform:uppercase}
.ss-tip-top b{font-family:'JetBrains Mono',ui-monospace,Menlo,monospace;font-size:11.5px;letter-spacing:.03em;text-transform:uppercase}

/* search box: one soft ring on the whole pill instead of a box around the text */
.ss-search{transition:border-color .15s,box-shadow .15s,background-color .15s;cursor:text}
.ss-search svg{flex:none;transition:color .15s}
.ss-search:focus-within{border-color:var(--accent);background:var(--panel);box-shadow:0 0 0 3px var(--acc-s)}
.ss-search:focus-within svg{color:var(--accent)}
.t-app .ss-search input:focus,.t-app .ss-search input:focus-visible{outline:none;box-shadow:none;border:0}
.ss-search input::-webkit-search-cancel-button,.ss-search input::-webkit-search-decoration{-webkit-appearance:none;appearance:none;display:none}
.ss-search button{width:22px;height:22px;display:inline-flex;align-items:center;justify-content:center;border-radius:50%;font-size:16px;padding:0;flex:none}
.ss-search button:hover{background:var(--inset2);color:var(--ink)}
.t-app .ss-search button:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
@container app (max-width:1360px){
  .t-bar{padding-left:20px;padding-right:20px}
}
@container app (max-width:640px){
  .t-bar{padding-left:12px;padding-right:12px}
}
/* ---- theme management ---- */
.t-app{color-scheme:dark}
.t-app.is-light{color-scheme:light}
.t-app ::selection{background:var(--acc-s)}
.ss-cnt.is-up.is-on{color:var(--on-up)}
.ss-cnt.is-dn.is-on{color:var(--on-dn)}
.t-tip{border:1px solid var(--tip-line)}
.t-bar,.t-block,.t-kpi,.t-table,.t-nav,.t-chip,.t-icon,.t-btn,.ss-search,.ss-seg,.ss-toggle,.ss-sc,.ss-tl,.ss-state,.t-note{
  transition:background-color .25s,border-color .25s,color .25s,box-shadow .25s}
@media (prefers-reduced-motion:reduce){.t-bar,.t-block,.t-kpi,.t-table,.t-nav,.t-chip,.t-icon,.t-btn,.ss-search,.ss-seg,.ss-toggle,.ss-sc,.ss-tl{transition:none}}
@media (prefers-reduced-motion:reduce){.ss-top,.ss-bar2{transition:none}}
/* merged page: the top bar and the search bar stay in their place instead of sticking to the screen */
.t-app .t-bar{position:relative;top:auto}
.t-app .ss-bar2{position:relative;top:auto}
.t-app .ss-bar2.is-hidden{transform:none;pointer-events:auto}
.t-app .ss-chartcard,.t-app .ss-sc{scroll-margin-top:16px}

/* ---- fixes: one content width, aligned bar, chart card, corner button, demo chip ---- */
.t-main,.t-main.is-wide{max-width:1440px}
.t-bar,.t-tlbar{padding-left:max(28px,calc((100% - 1440px) / 2 + 28px));padding-right:max(28px,calc((100% - 1440px) / 2 + 28px))}
.t-bar-r{display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:flex-end}
.ss-chartcard .ss-body{border-top:0;padding-top:0}
.ss-topwrap{display:contents}
.ss-top{position:fixed;right:20px;bottom:20px;width:40px;height:40px;margin:0;z-index:40;box-shadow:0 0 0 3px var(--bg),0 8px 20px -6px rgba(0,0,0,.45)}
.ss-live.is-demo{color:var(--warn);background:var(--warn-soft)}
.ss-live.is-demo .ss-pulse{background:currentColor;animation:none}
.t-app{overflow-x:clip}
.t-rs .t-tr{column-gap:22px}
.t-rs .t-tr b[role=cell]{display:flex;align-items:center;gap:12px;min-width:0}
/* the sector's logo, the same one as on its card in Sector Performance; .t-sec is the "All sectors" icon */
.t-logo{flex:none;width:28px;height:28px}
.t-sec{flex:none;width:28px;height:28px;border-radius:9px;display:inline-flex;align-items:center;justify-content:center;background:var(--acc-s);color:var(--accent)}
.t-sec .sp-fa{display:block;font-size:13px;height:1em}
@container app (max-width:640px){
  .t-rs .t-tr{grid-template-columns:30px minmax(110px,1.2fr) 58px minmax(0,1fr) 46px;column-gap:8px;padding:5px 12px}
  .t-rs .t-tr b[role=cell]{gap:6px;font-size:11px;letter-spacing:0}
  .t-rs .t-logo{width:22px;height:22px}
  .t-pick-p{width:250px;max-height:340px;overflow-y:auto;overscroll-behavior:contain;grid-template-columns:1fr;grid-template-rows:none;grid-auto-flow:row}
}
@container app (max-width:1360px){.t-bar,.t-tlbar{padding-left:28px;padding-right:28px}}
/* the timeline is outside .ss-flow, so it needs its own narrow-screen layout (the chart card's came from @container ssp) */
@container app (max-width:760px){
  .t-tlbar .ss-tl{grid-template-columns:1fr auto;grid-template-areas:"c t" "s s";row-gap:12px;padding:14px 16px 26px}
  .t-tlbar .ss-tl-ctrl{grid-area:c}
  .t-tlbar .ss-tl-time{grid-area:t}
  .t-tlbar .ss-slider{grid-area:s}
}
@container app (max-width:640px){
  .t-bar,.t-tlbar{padding-left:14px;padding-right:14px}
  .ss-top{right:14px;bottom:14px;width:36px;height:36px;margin:0}
}
`;

return SectorScope;
})();

/* ------------------------------ page ------------------------------ */

const PREF_KEY = "sector-flux:prefs";
const loadPrefs = () => { try { return JSON.parse(window.localStorage.getItem(PREF_KEY)) || {}; } catch (e) { return {}; } };
const savePrefs = (p) => { try { window.localStorage.setItem(PREF_KEY, JSON.stringify(p)); } catch (e) { /* storage unavailable */ } };

// One button instead of an Auto / Light / Dark group: it shows where a tap takes you -- a moon
// while the page is light, a sun while it is dark -- and costs a 38px square instead of a row of
// three labels. Same glyphs and colours as the theme button elsewhere in the app.
function ThemeToggle({ skin, setSkin }) {
  const dark = skin === "dark";
  const to = dark ? "light" : "dark";
  return (
    <button type="button" className="sx-theme" onClick={() => setSkin(to)}
      aria-label={`Switch to ${to} theme`} title={`Switch to ${to} theme`}>
      {dark ? (
        <svg className="sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
        </svg>
      ) : (
        <svg className="moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
        </svg>
      )}
    </button>
  );
}

function SectorFluxInner({ data, stocks, performance, benchmark, marketClosed, feed, replayMs, currency, onStockAction, onViewAll, onBulkAction, loadFonts, skin, setSkin, leading }) {
  const demo = data == null;

  /* ---- one data source ---- */
  const sectors = useMemo(() => normalize(data), [data]);
  const latest = Math.max(0, ...sectors.map((s) => s.series.length - 1));
  const phase = feed && feed.phase;
  const closed = phase ? phase === "closed" : !!marketClosed || latest >= LAST;

  /* stocks of a sector at a slot: from the stocks prop, or the built-in sample. Each answer is worked out once
     and remembered, so moving the timeline or opening a tab never recomputes a whole day */
  const stockCache = useMemo(() => new Map(), [stocks, demo, sectors]);
  const stocksAt = useCallback((s, i) => {
    const key = `${s.name}|${i}`;
    if (stockCache.has(key)) return stockCache.get(key);
    let list;
    if (typeof stocks === "function") list = stocks(s.name, i) || [];
    else if (stocks) list = stocks[s.name] || [];
    else list = demo ? mockStocks(s.name, s.series.slice(0, i + 1), (i + 1) / TIMES.length) : [];
    stockCache.set(key, list);
    return list;
  }, [stocks, demo, stockCache]);

  /* ---- the time the Sector performance tiles show ----
     Each board now keeps its own time: the Sector Flux board has its own range, and Sector Scope its own
     frame, so moving one no longer drags the other. The tiles at the top of this page have no time control
     of their own, so they follow the Flux board's range end, which is what they sat on before.
     "live" follows the newest slot as data arrives (every refresh adds slots during market hours);
     otherwise the chosen slot stays put. */
  const [shared, setShared] = useState(() => ({ slot: latest, live: true }));
  const frameSlots = useMemo(() => {
    const a = [];
    for (let i = 0; i <= latest; i += 3) a.push(i);
    if (a[a.length - 1] !== latest) a.push(latest);
    return a;
  }, [latest]);
  const cursor = shared.live ? latest : Math.min(shared.slot, latest);
  // the callback below stays the same function for the page's lifetime; it reads the newest value from here
  const live = useRef({ latest });
  live.current = { latest };
  const onFluxTime = useCallback((t) => setShared((s) => {
    const L = live.current.latest;
    const nowLive = t.cursor >= L && !t.playing;
    const cur = s.live ? L : Math.min(s.slot, L);
    if (cur === t.cursor && s.live === nowLive) return s;
    return { slot: Math.min(t.cursor, L), live: nowLive };
  }), []);

  /* Sector Flux board input: the same sectors, with how many of their stocks were up / down at every slot */
  const fluxData = useMemo(() => sectors.map((s) => {
    const out = { name: s.label.toUpperCase(), color: s.color, series: s.series };
    if (Array.isArray(s.advancing) && Array.isArray(s.declining)) { out.advancing = s.advancing; out.declining = s.declining; return out; }
    if (demo && !stocks) {
      const b = mockBreadth(s.name, s.series);
      out.advancing = b.adv; out.declining = b.dec;
    } else if (typeof stocks === "function") {
      const adv = [], dec = [];
      s.series.forEach((_, i) => {
        const list = stocksAt(s, i);
        adv.push(list.filter((x) => x.change > 0).length);
        dec.push(list.filter((x) => x.change < 0).length);
      });
      out.advancing = adv; out.declining = dec;
    }
    return out;
  }), [sectors, demo, stocks, stocksAt]);

  /* Sector Scope input: 15-minute frames of the same series, and the same stocks */
  const scopeTimeline = useMemo(() => frameSlots.map((i) => ({ time: TIMES[i], data: sectors.map((s) => ({ sector: s.name, label: s.label, change: s.series[i] ?? 0 })) })), [frameSlots, sectors]);
  const bySector = useMemo(() => Object.fromEntries(sectors.map((s) => [s.name, s])), [sectors]);
  const scopeStocks = useCallback((name, time) => {
    const s = bySector[name];
    const i = TIMES.indexOf(time);
    return s && i >= 0 ? stocksAt(s, i) : [];
  }, [bySector, stocksAt]);
  const scopeTheme = skin === "dark" ? "dark" : "light";
  const pageTopRef = useRef(null), cardsRef = useRef(null), backOrigin = useRef("chart");
  const fitNames = useRef(() => {});
  /* card names: fonts differ between computers, so a long name (CAP MARKET) is eased down a size or two
     until it fits its card instead of ending in "…" */
  useEffect(() => {
    const box = cardsRef.current;
    if (!box) return undefined;
    let raf = 0;
    const text = document.createRange();
    // scrollWidth is rounded to whole pixels, so a name a fraction too wide still ended in "…"
    const tooWide = (el) => { text.selectNodeContents(el); return text.getBoundingClientRect().width > el.getBoundingClientRect().width; };
    const fit = () => {
      raf = 0;
      box.querySelectorAll(".sp-name").forEach((el) => {
        el.style.fontSize = ""; el.style.letterSpacing = "";
        if (!tooWide(el)) return;
        let fs = parseFloat(getComputedStyle(el).fontSize);
        el.style.letterSpacing = "-0.01em";
        while (tooWide(el) && fs > 7.5) { fs -= 0.5; el.style.fontSize = `${fs}px`; }
      });
    };
    const later = () => { if (!raf) raf = requestAnimationFrame(fit); };
    fitNames.current = later;
    later();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(later) : null;
    if (ro) ro.observe(box);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(later).catch(() => {});
    if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener("loadingdone", later);
    return () => { cancelAnimationFrame(raf); if (ro) ro.disconnect(); if (document.fonts && document.fonts.removeEventListener) document.fonts.removeEventListener("loadingdone", later); };
  }, []);

  /* ---- Sector Performance cards: % change vs previous close at the shared time, high to low.
     Rank move compares with 15 minutes earlier ---- */
  const cards = useMemo(() => {
    const prevSlot = Math.max(0, cursor - 3);
    const list = sectors.map((s) => {
      const now = r2(s.series[cursor] ?? 0);
      const prev = s.series[prevSlot] ?? now;
      const hasAD = Array.isArray(s.advancing) && Array.isArray(s.declining);
      const st = hasAD ? null : stocksAt(s, cursor);
      return {
        name: s.name, label: s.label, now, prev,
        up: hasAD ? s.advancing[cursor] ?? 0 : st.filter((x) => x.change > 0).length,
        dn: hasAD ? s.declining[cursor] ?? 0 : st.filter((x) => x.change < 0).length,
      };
    });
    const rankOf = (key) => list.map((x) => 1 + list.filter((y) => key(y) > key(x) + 1e-9).length);
    const rNow = rankOf((x) => x.now), rPrev = rankOf((x) => x.prev);
    list.forEach((x, i) => { x.rank = rNow[i]; x.move = rPrev[i] - rNow[i]; });
    return list.sort((a, b) => b.now - a.now || a.label.localeCompare(b.label));
  }, [sectors, cursor, stocksAt]);
  useEffect(() => { fitNames.current(); }, [cards]);
  const spUp = cards.filter((c) => c.now > 0).length;
  const spDn = cards.filter((c) => c.now < 0).length;
  const spGroups = [["Bullish sectors", cards.filter((c) => c.now >= 0), "bull"], ["Bearish sectors", cards.filter((c) => c.now < 0), "bear"]];
  /* steady layout: as the time moves (replay, or a live refresh) sectors cross between Bullish and Bearish and a
     group gains or loses a row, which pushed everything below up and down. Each group keeps room for the most
     cards it has at any time of the day (same rounding as the cards), so the page below never jumps. */
  const spMost = useMemo(() => {
    let bull = 0, bear = 0;
    for (let i = 0; i <= latest; i++) {
      let u = 0;
      sectors.forEach((s) => { if (r2(s.series[i] ?? 0) >= 0) u++; });
      bull = Math.max(bull, u); bear = Math.max(bear, sectors.length - u);
    }
    return { bull, bear };
  }, [sectors, latest]);
  const [spBox, setSpBox] = useState({ cols: 0, ch: 0, gap: 0 });
  useEffect(() => {
    const box = cardsRef.current;
    if (!box || typeof ResizeObserver === "undefined") return undefined;
    const measure = () => {
      const grid = box.querySelector(".sp-grid"), card = box.querySelector(".sp-card");
      if (!grid || !card) return;
      const cs = getComputedStyle(grid);
      const cols = cs.gridTemplateColumns.split(" ").filter(Boolean).length;
      const next = { cols, ch: card.offsetHeight, gap: parseFloat(cs.rowGap) || 0 };
      setSpBox((p) => (p.cols === next.cols && p.ch === next.ch && p.gap === next.gap ? p : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => ro.disconnect();
  }, []);
  const spReserve = (k) => {
    const most = spMost[k];
    if (!spBox.cols || !spBox.ch || !most) return undefined;
    const rows = Math.ceil(most / spBox.cols);
    return { minHeight: rows * spBox.ch + (rows - 1) * spBox.gap };
  };

  /* Sector Scope (the heaviest part, at the bottom) is built right after the top of the page is on screen:
     when the browser is idle, when it scrolls near, or at once when a card asks for its stocks */
  const scopeRef = useRef(null);
  /* A #sector-... hash stays in the address bar after a card is opened, and on the next load the
     browser scrolls to that section on its own -- so the page came up halfway down instead of at
     the top. Read the hash once, here, at the first render, and take it out of the URL before any
     section carrying that id exists. The sector still opens; the page just starts at the top. */
  const [bootHash] = useState(() => {
    if (typeof window === "undefined") return null;
    const h = window.location.hash || "";
    if (!/^#sector-/.test(h)) return null;
    try { window.history.replaceState(null, "", window.location.pathname + window.location.search); } catch (e) { /* sandboxed */ }
    return h;
  });
  const [showScope, setShowScope] = useState(() => !!bootHash);
  useEffect(() => {
    if (showScope) return undefined;
    let done = false;
    const go = () => { if (!done) { done = true; setShowScope(true); } };
    const ric = window.requestIdleCallback ? window.requestIdleCallback(go, { timeout: 900 }) : setTimeout(go, 300);
    let io;
    if (typeof IntersectionObserver !== "undefined" && scopeRef.current) {
      io = new IntersectionObserver((e) => { if (e[0].isIntersecting) go(); }, { rootMargin: "800px 0px" });
      io.observe(scopeRef.current);
    }
    return () => { done = true; if (window.cancelIdleCallback && typeof ric === "number" && window.requestIdleCallback) window.cancelIdleCallback(ric); else clearTimeout(ric); if (io) io.disconnect(); };
  }, [showScope]);
  const openStocks = (name) => {
    setShowScope(true);
    backOrigin.current = "top"; backOrigin.at = Date.now();       // the ↑ button brings you back up to these cards
    const hash = `#sector-${String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
    try {
      if (window.location.hash === hash) window.dispatchEvent(new HashChangeEvent("hashchange"));
      else window.location.hash = hash;
    } catch (e) {
      if (scopeRef.current) scopeRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const isLive = cursor === latest;
  const status = demo ? ["Demo", "var(--warn)", "Built-in sample data, not live prices"]
    : !isLive ? ["Replay", "var(--ink-3)", `Showing ${TIMES[cursor]}`]
    : closed ? ["Post-close", "var(--dn)", "The session has closed"]
    : feed && feed.offline ? ["Reconnecting", "var(--warn)", "The server did not answer; showing the last data received"]
    : feed && feed.delayed ? ["Delayed", "var(--warn)", `Newest price: ${clockIST(feed.asOf)}`]
    : phase === "auction" ? ["Closing auction", "var(--warn)", "Regular trading in F&O stocks ends at 15:15, so prices pause. The auction sets the closing price by 15:35."]
    : ["Live", "var(--up)", feed && feed.asOf ? `Newest price: ${clockIST(feed.asOf)}` : "Following the newest reading"];

  return (
    <>
      <header className="sx-bar" ref={pageTopRef}>
        <div className="sx-bar-in">
          <div style={{ display: "flex", alignItems: "center", gap: 14, minWidth: 0 }}>
            {leading}
            <div className="sx-brand">
              <h1>Sector Scope <i>&amp;</i> Stocks</h1>
              <p>All NSE sectors overview and their stocks</p>
            </div>
          </div>
          <div className="sx-bar-r">
            <span className="sx-chip" style={{ "--c": status[1] }} title={status[2]}><i className={status[0] === "Live" ? "is-live" : ""} />{status[0]}</span>
            <Clock />
            <ThemeToggle skin={skin} setSkin={setSkin} />
          </div>
        </div>
      </header>

      <div className="sx-wrap">
        {/* ---------- Sector Performance cards (the shared Sector Performance HTML) ---------- */}
        <section className="sp" ref={cardsRef} aria-label="Sector performance">
          {spGroups.filter(([, list, k]) => list.length > 0 || spMost[k] > 0).map(([title, list, k], gi) => (
            <div key={k} className={`sp-group sp-g-${k}`}>
              <div className="sp-gh"><span className="sp-gt">{title}</span><span className="sp-gc">{list.length}</span><span className="sp-gl" />
                {gi === 0 && (
                  <div className="sp-breadth" title={`${spUp} sectors up, ${spDn} down at ${TIMES[cursor]}`}>
                    <span className="sp-b-up"><FaI k="up" />{spUp}<em>up</em></span>
                    <span className="sp-b-bar" aria-hidden="true"><i style={{ flexGrow: spUp || 0.0001 }} /><i style={{ flexGrow: spDn || 0.0001 }} /></span>
                    <span className="sp-b-dn">{spDn}<em>down</em><FaI k="down" /></span>
                  </div>
                )}
              </div>
              <div className="sp-grid" style={spReserve(k)}>
                {list.length === 0 && <span className="sp-none">No {k === "bull" ? "bullish" : "bearish"} sectors at {TIMES[cursor]}</span>}
                {list.map((r) => {
                  const pctTxt = `${r.now > 0 ? "+" : ""}${r.now.toFixed(2)}%`;
                  const tip = `${r.label}: ${pctTxt} vs previous close at ${TIMES[cursor]} · ${r.up} stocks up, ${r.dn} down · rank #${r.rank}${r.move ? ` (${r.move > 0 ? "up" : "down"} ${Math.abs(r.move)} in 15 min)` : ""}. Click to see its stocks.`;
                  return (
                    <button key={r.name} type="button" className={`sp-card sp-${spTier(r.now)}`} onClick={() => openStocks(r.name)} title={tip} aria-label={tip}>
                      <span className="sp-box">
                        <SectorLogo name={r.name} className="sp-logo" />
                        <span className="sp-row">
                          <span className="sp-rk"><b>#{r.rank}</b>{r.move !== 0 && <small>{r.move > 0 ? "▲" : "▼"}{Math.abs(r.move)}</small>}</span>
                        </span>
                        <span className="sp-pct">{pctTxt}</span>
                      </span>
                      <span className="sp-low">
                        <span className={`sp-name ${r.label.length > 9 ? "sp-long" : ""}`} title={r.label}>{r.label.toUpperCase()}</span>
                        <span className="sp-ad"><FaI k="up" />{r.up}</span>
                        <span className="sp-ad"><FaI k="down" />{r.dn}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </section>

        {/* ---------- the original Sector Flux board ---------- */}
        <div className="sx-flux">
          <SectorFluxBoard data={fluxData} replayMs={replayMs} onTimeChange={onFluxTime} />
        </div>
      </div>

      {/* ---------- the original Sector Scope page, all five tabs ---------- */}
      <div className="sx-scope" ref={scopeRef}>
        {!showScope ? <div className="sx-scope-wait" role="status" aria-label="Loading Sector Scope"><span>Loading Sector Scope…</span></div> : <SectorScopeApp timeline={scopeTimeline} stocks={scopeStocks} performance={performance} benchmark={benchmark}
          status={!demo && closed ? "closed" : undefined} staleAfterMs={phase === "auction" ? 0 : 120000} late={!!(feed && (feed.delayed || feed.offline))} sample={demo} sessionEnd={TIMES[latest]} currency={currency} theme={scopeTheme}
          onStockAction={onStockAction} onViewAll={onViewAll} onBulkAction={onBulkAction} loadFonts={loadFonts} bootHash={bootHash} />}
      </div>
      <BackTop pageRef={pageTopRef} cardsRef={cardsRef} scopeRef={scopeRef} originRef={backOrigin} />
      {demo && <p className="sx-disc">Sample data: generated sector moves, stocks and weekly / monthly figures, not real quotes. Not investment advice.</p>}
    </>
  );
}

/* ---- the blue ↑ button. Where it takes you depends on how you got down the page:
   - opened a sector from the Sector Performance cards at the top  → back to the top of the page
   - opened a sector from the Sector Scope chart, or just scrolled → back to the Sector Scope chart
   It shows while its target is off screen, and sits at the bottom right of what you can see, also when
   the viewer shows the page at its full height and scrolls it from outside ---- */
function BackTop({ pageRef, cardsRef, scopeRef, originRef }) {
  const btn = useRef(null);
  const placeRef = useRef(() => {});
  useEffect(() => {
    const page = pageRef.current && pageRef.current.closest(".sx"), b = btn.current;
    if (!page || !b || typeof IntersectionObserver === "undefined") return undefined;
    /* the visible part of the page: thin 100px strips down the page's right edge report how much of each is on screen */
    const rail = document.createElement("div");
    rail.className = "sx-rail"; rail.setAttribute("aria-hidden", "true");
    page.appendChild(rail);
    const seen = new Map();
    let raf = 0, left = false;
    const span = (el) => {
      const p = page.getBoundingClientRect(), r = el.getBoundingClientRect();
      return [r.top - p.top, r.bottom - p.top];
    };
    const place = () => {
      raf = 0;
      let top = Infinity, bottom = -1, clientBottom = -1;
      seen.forEach((en, el) => {
        if (!en.isIntersecting) return;
        const y0 = el.offsetTop + (en.intersectionRect.top - en.boundingClientRect.top);
        const y1 = el.offsetTop + (en.intersectionRect.bottom - en.boundingClientRect.top);
        if (y0 < top) top = y0;
        if (y1 > bottom) { bottom = y1; clientBottom = en.intersectionRect.bottom; }
      });
      if (bottom < 0) return;
      /* on or off */
      const cards = cardsRef.current;
      const cardsSeen = cards ? (() => { const [a, z] = span(cards); return z > top && a < bottom; })() : top < 200;
      /* came back up to the cards yourself after a card jump: start over */
      if (originRef.current === "top") {
        if (!cardsSeen) left = true;
        else if (left && Date.now() - (originRef.at || 0) > 1500) { originRef.current = "chart"; left = false; }
      } else left = false;
      let on = !cardsSeen;
      if (on && originRef.current !== "top") {
        const chart = scopeRef.current && scopeRef.current.querySelector(".ss-chartcard");
        if (chart) {
          const [a, z] = span(chart);
          const seenPart = Math.max(0, Math.min(z, bottom) - Math.max(a, top));
          if (seenPart >= Math.min(z - a, bottom - top) * 0.5) on = false;   // the chart is already in view
        }
      }
      b.classList.toggle("is-on", on);
      b.tabIndex = on ? 0 : -1;
      const where = originRef.current === "top" ? "Back to top" : "Back to sector chart";
      b.title = where; b.setAttribute("aria-label", where);
      /* where */
      const outside = clientBottom < window.innerHeight - 2 && bottom < page.offsetHeight - 2;
      if (!outside) { b.style.position = ""; b.style.top = ""; return; }
      b.style.position = "absolute";
      b.style.top = `${Math.max(16, bottom - (window.innerWidth <= 640 ? 50 : 60))}px`;
    };
    placeRef.current = () => { if (!raf) raf = requestAnimationFrame(place); };
    const ioPage = new IntersectionObserver((list) => {
      list.forEach((en) => seen.set(en.target, en));
      placeRef.current();
    }, { threshold: Array.from({ length: 101 }, (_, i) => i / 100) });
    const build = () => {
      const want = Math.ceil(page.offsetHeight / 100);
      while (rail.children.length < want) { const s = document.createElement("i"); s.style.top = `${rail.children.length * 100}px`; rail.appendChild(s); ioPage.observe(s); }
      while (rail.children.length > want) { const s = rail.lastChild; ioPage.unobserve(s); seen.delete(s); s.remove(); }
      placeRef.current();
    };
    build();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(build) : null;
    if (ro) ro.observe(page);
    /* a sector opened from the Sector Scope chart: the button returns to that chart */
    const scope = scopeRef.current;
    const fromChart = (ev) => { if (ev.target && ev.target.closest && ev.target.closest(".ss-chartcard")) { originRef.current = "chart"; placeRef.current(); } };
    if (scope) scope.addEventListener("click", fromChart, true);
    return () => { ioPage.disconnect(); if (ro) ro.disconnect(); cancelAnimationFrame(raf); rail.remove(); if (scope) scope.removeEventListener("click", fromChart, true); };
  }, [pageRef, cardsRef, scopeRef, originRef]);
  const go = () => {
    let el = null;
    if (originRef.current === "top") el = pageRef.current;
    else el = (scopeRef.current && (scopeRef.current.querySelector(".ss-chartcard") || scopeRef.current)) || pageRef.current;
    originRef.current = "chart";
    if (!el) return;
    const screenH = Math.min(window.innerHeight, (window.screen && window.screen.height) || window.innerHeight);
    const far = Math.abs(el.getBoundingClientRect().top) > screenH * 1.2;
    el.scrollIntoView({ behavior: far ? "auto" : "smooth", block: "start" });
    placeRef.current();
  };
  return (
    <button ref={btn} type="button" className="sx-top" onClick={go} tabIndex={-1} aria-label="Back to sector chart" title="Back to sector chart">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
    </button>
  );
}

/* ------------------------------ shell: theme, fonts, loading / error / empty ------------------------------ */

export default function SectorFlux({ data, stocks, performance, benchmark, loading = false, error = null, onRetry, marketClosed = false, feed = null, replayMs = 1000, currency = "₹",
  onStockAction, onViewAll, onBulkAction, loadFonts = true, defaultSkin = "auto", leading = null }) {
  /* the viewer's own choice wins; without one, the host app's theme (defaultSkin) */
  const [skin, setSkinState] = useState(() => {
    const p = loadPrefs();
    if (p.skin === "light" || p.skin === "dark") return p.skin;
    // an earlier build also stored "auto"; settle it from the OS once, then it is an explicit choice
    if (p.skin === "auto" && typeof window !== "undefined" && window.matchMedia) return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    return defaultSkin;
  });
  const setSkin = (k) => { setSkinState(k); savePrefs({ ...loadPrefs(), skin: k }); };
  useEffect(() => {
    if (!loadFonts || typeof document === "undefined" || document.getElementById("sx-fonts")) return;
    const l = document.createElement("link");
    l.id = "sx-fonts"; l.rel = "stylesheet";
    l.href = "https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600;700&family=Archivo+Narrow:wght@500;600;700&family=Inter:wght@400;500;600;700&display=swap";
    document.head.appendChild(l);
  }, [loadFonts]);

  let body;
  if (loading) {
    body = (
      <div className="sx-wrap" role="status" aria-live="polite" aria-label="Loading sector data">
        <div className="sx-skel" style={{ height: 150, marginTop: 18 }} />
        <div className="sx-skel" style={{ height: 520, marginTop: 18 }} />
      </div>
    );
  } else if (error) {
    body = (
      <div className="sx-wrap"><div className="sx-state" role="alert">
        <b>Sector data could not be loaded</b>
        <span>{typeof error === "string" ? error : "Something went wrong while fetching the latest data."}</span>
        {onRetry && <button type="button" onClick={onRetry}>Retry</button>}
      </div></div>
    );
  } else if (Array.isArray(data) && data.length === 0) {
    body = (
      <div className="sx-wrap"><div className="sx-state">
        <b>No sector data yet</b><span>Sector performance appears here once the market opens at 09:15.</span>
      </div></div>
    );
  } else {
    body = <SectorFluxInner data={data} stocks={stocks} performance={performance} benchmark={benchmark} marketClosed={marketClosed} feed={feed} replayMs={replayMs} currency={currency}
      onStockAction={onStockAction} onViewAll={onViewAll} onBulkAction={onBulkAction} loadFonts={loadFonts} skin={skin} setSkin={setSkin} leading={leading} />;
  }
  const fullPage = !loading && !error && !(Array.isArray(data) && data.length === 0);
  return (
    <div className="sx" data-skin={skin}>
      <style>{CSS}</style>
      {!fullPage && leading && <div className="sx-wrap" style={{ paddingTop: 14 }}>{leading}</div>}
      {body}
    </div>
  );
}

export { buildMock, mockStocks, normalize, labelOf };

/* ------------------------------ styles ------------------------------ */

const CSS = `
/* VOICE  a desk tool you scan in five seconds, sister page to TFE and LRC Engine
   IDEA   sector cards on top, the Sector Flux board, then the full Sector Scope page, all on one data source and one time
   COLOUR page chrome and Sector Flux in the TFE palette; the Sector Performance cards and Sector Scope keep their own looks
   TYPE   Archivo Narrow + IBM Plex Mono + Inter (page and Flux); the cards and Scope keep their own type
   LAYOUT header | Sector Performance cards | Sector Flux | Sector Scope (full width, its own bar and tabs) */
.sx{
  --bg:light-dark(#FFFFFF,#07090D);--card:light-dark(#FFFFFF,#111823);--pn2:light-dark(#F3F5F9,#172130);--pn3:light-dark(#E8EDF3,#1C2838);
  --hover:light-dark(#F5F7FA,#152030);--hov:var(--hover);--plot:light-dark(#FAFBFD,#0D131C);--line:light-dark(#E2E6EC,#212C3A);--ln2:light-dark(#C9D1DC,#2E3B4D);
  --track:light-dark(#E6EBF1,#1D2836);--ink:light-dark(#0B1018,#E9EEF4);--ink-2:light-dark(#36404E,#B9C4D2);--ink-3:light-dark(#5A6676,#8D9AAD);
  --faint:light-dark(#7A8697,#63728A);--acc:light-dark(#B06C00,#FFAB00);--on:light-dark(#FFFFFF,#0A0E14);
  --moon:light-dark(#6366F1,#A5B4FC);--sun:light-dark(#D97706,#FBBF24);
  --up:light-dark(#08945F,#00D97E);--dn:light-dark(#D3313F,#FF4D5E);--warn:light-dark(#A87A00,#FFC233);
  --org:light-dark(#C95F0E,#FF8C2E);--blu:light-dark(#1F6FD1,#4DA3FF);
  --upt:color-mix(in srgb,var(--up) 12%,var(--card));--dnt:color-mix(in srgb,var(--dn) 12%,var(--card));
  --upl:color-mix(in srgb,var(--up) 35%,var(--card));--dnl:color-mix(in srgb,var(--dn) 35%,var(--card));
  --acct:color-mix(in srgb,var(--acc) 13%,var(--card));--accl:color-mix(in srgb,var(--acc) 38%,var(--card));
  --gut:28px;
  font:15px/1.5 Inter,system-ui,sans-serif;color:var(--ink);background:var(--bg);min-height:100vh;-webkit-font-smoothing:antialiased;overflow-x:clip;
}
/* Inside a host app (TradePalsar: Tailwind preflight + global rules) the page must look exactly as it does on its own.
   Zero-specificity, unlayered: it undoes only what the host's base layer changes (margins, borders, svg display,
   heading fonts, form controls) while every rule of this page still wins. Never a blanket all:revert: that also
   wipes SVG presentation attributes (fill, stroke), which emptied the charts. The host's forced dark inputs (.dark input{…!important}) are undone below. */
:where(.sx) :where(*:not(svg *)){margin:revert;padding:revert;border:revert;box-sizing:revert}
:where(.sx) :where(h1,h2,h3,h4,h5,h6){font-size:revert;font-weight:revert;font-family:revert;letter-spacing:revert}
:where(.sx) :where(a){color:revert;text-decoration:revert}
:where(.sx) :where(b,strong){font-weight:revert}
:where(.sx) :where(small){font-size:revert}
:where(.sx) :where(code,kbd,samp,pre){font-family:revert;font-size:revert}
:where(.sx) :where(ol,ul,menu){list-style:revert}
:where(.sx) :where(img,svg,video,canvas,audio,iframe,embed,object){display:revert;vertical-align:revert}
:where(.sx) :where(img,video){max-width:revert}
:where(.sx) :where(button,input,select,optgroup,textarea){font:revert;letter-spacing:revert;color:revert;border-radius:revert;background-color:revert;opacity:revert;appearance:revert}
:where(.sx) :where(table){text-indent:revert;border-color:revert;border-collapse:revert}
:where(.sx) :where(textarea){resize:revert}
:where(.sx) ::placeholder{opacity:revert}
.dark .sx input,.dark .sx textarea{background-color:transparent!important;color:inherit!important;border-color:currentColor!important}
.dark .sx select{background-color:Field!important;color:FieldText!important;border-color:currentColor!important}
.dark .sx .lab select,.dark .sx .date input{background-color:var(--pn2)!important;color:var(--ink)!important;border-color:var(--line)!important}
.dark .sx .t-app select,.dark .sx .t-app input[type=number],.dark .sx .t-app input:not([type]){background-color:var(--inset)!important;color:var(--ink)!important;border-color:var(--line)!important}

.sx[data-skin=light]{color-scheme:light}.sx[data-skin=dark]{color-scheme:dark}
/* page-level resets apply to the page's own parts only, never inside Sector Scope (it brings its own) */
.sx-bar *,.sp *,.sx-wrap>*{box-sizing:border-box;min-width:0}
.sx-bar button,.sp button{font:inherit;color:inherit;cursor:pointer}
.sx-bar :focus-visible,.sp :focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.sx-wrap{max-width:1440px;margin:0 auto;padding:0 var(--gut) 28px}

/* header: stays at the top of the page, does not float over the content */
.sx-bar{position:relative;background:var(--bg);border-bottom:1px solid var(--line)}
.sx-bar-in{max-width:1440px;margin:0 auto;padding:12px var(--gut);display:flex;align-items:center;justify-content:space-between;gap:10px 20px;flex-wrap:wrap}
.sx-brand h1{margin:0;font:700 23px/1.15 'Archivo Narrow',sans-serif;letter-spacing:.01em}.sx-brand h1 i{font-style:normal;color:var(--acc)}
.sx-brand p{margin:2px 0 0;font-size:12.5px;color:var(--ink-3)}
.sx-bar-r{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.sx-chip{display:inline-flex;align-items:center;gap:7px;height:30px;padding:0 12px;border-radius:999px;font:700 12px 'Archivo Narrow',sans-serif;letter-spacing:.06em;text-transform:uppercase;color:var(--c);background:color-mix(in srgb,var(--c) 13%,transparent)}
.sx-chip i{width:7px;height:7px;border-radius:50%;background:currentColor}
.sx-chip i.is-live{animation:sx-pulse 1.6s infinite}
.sx-clock{font:600 13px 'IBM Plex Mono',monospace;color:var(--ink-2);white-space:nowrap}
.sx-theme{width:38px;height:38px;flex:none;display:inline-flex;align-items:center;justify-content:center;padding:0;
  background:var(--card);border:1px solid var(--line);border-radius:11px;cursor:pointer;transition:background .18s,border-color .18s}
.sx-theme:hover{background:var(--hover);border-color:var(--ln2)}
.sx-theme:active{transform:scale(.96)}
.sx-theme:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.sx-theme svg{width:18px;height:18px;display:block;transition:transform .4s ease}
.sx-theme .moon{color:var(--moon)}
.sx-theme .sun{color:var(--sun)}
.sx-theme:hover .moon{transform:rotate(-12deg)}
.sx-theme:hover .sun{transform:rotate(45deg)}
@media (prefers-reduced-motion:reduce){.sx-theme,.sx-theme svg{transition:none}.sx-theme:active{transform:none}.sx-theme:hover .moon,.sx-theme:hover .sun{transform:none}}

/* Sector Performance cards: a heatmap of calm cards. Colour carries the size of the move:
   the same 6-tier rule (0.25% / 0.70% bands) sets how strong the green or red tint is */
.sp{margin-top:14px;padding:12px 14px 14px;border-radius:14px;background:var(--card);border:1px solid var(--line);
  box-shadow:0 1px 0 color-mix(in srgb,var(--ink) 4%,transparent),0 18px 40px -28px rgba(0,0,0,.45);
  --sp-blue:light-dark(#1F6FD1,#4FB0FF)}
.sp-breadth{display:flex;align-items:center;gap:8px;height:26px;padding:0 11px;flex:none;border-radius:999px;background:var(--pn2);border:1px solid var(--line);font:600 12px 'IBM Plex Mono',monospace}
.sp-b-up,.sp-b-dn{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
.sp-b-up{color:var(--up)}.sp-b-dn{color:var(--dn)}
.sp-breadth em{font-style:normal}
.sp-b-bar{display:flex;gap:2px;width:90px;height:6px}
.sp-b-bar i{display:block;border-radius:99px;flex-basis:0;min-width:4px}
.sp-b-bar i:first-child{background:var(--up)}.sp-b-bar i:last-child{background:var(--dn)}
/* nine to a row on wide screens, so each group of nine fits on one line */
.sp-grid{display:grid;grid-template-columns:repeat(9,minmax(0,1fr));gap:8px}
@media(max-width:1280px){.sp-grid{grid-template-columns:repeat(6,minmax(0,1fr))}}
@media(max-width:900px){.sp-grid{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media(max-width:620px){.sp-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}

/* bullish / bearish groups */
.sp-group+.sp-group{margin-top:10px}
.sp-gh{display:flex;align-items:center;gap:8px;margin:0 0 6px}
.sp-gt{flex:none;white-space:nowrap;font:700 12px 'Archivo Narrow',sans-serif;letter-spacing:.08em;text-transform:uppercase}
.sp-g-bull .sp-gt{color:var(--up)}.sp-g-bear .sp-gt{color:var(--dn)}
.sp-gc{min-width:22px;height:20px;padding:0 7px;border-radius:999px;display:inline-flex;align-items:center;justify-content:center;font:600 11.5px 'IBM Plex Mono',monospace;color:#fff}
.sp-g-bull .sp-gc{background:var(--up)}.sp-g-bear .sp-gc{background:var(--dn)}
.sp-gl{flex:1;height:1px;background:var(--line)}

/* Sensibull-style cards. The same 6-tier rule picks the colour:
   bullish 0–0.25% / 0.25–0.70% / above 0.70%, bearish the same bands */
.sp-p1{--c:#A3B820}.sp-p2{--c:#7BA22A}.sp-p3{--c:#3B7A1E}
.sp-n1{--c:#E8891C}.sp-n2{--c:#DD5A10}.sp-n3{--c:#C81212}
.sp .sp-card{--pad:6px;--in:8px;display:flex;flex-direction:column;width:100%;padding:var(--pad) var(--pad) 8px;border:0;border-radius:10px;background:var(--c);color:#fff;text-align:left;cursor:pointer;
  font-family:Roboto,-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Arial,sans-serif;line-height:1.2;
  box-shadow:0 1px 2px rgba(0,0,0,.12);transition:transform .15s cubic-bezier(.2,.8,.2,1),box-shadow .15s,filter .15s}
.sp .sp-card:hover{transform:translateY(-2px);filter:brightness(1.05);box-shadow:0 10px 20px -12px var(--c)}
.sp .sp-card:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
.sp-box{--lg:clamp(20px,calc(100cqi - 60px),34px);position:relative;container-type:inline-size;display:flex;flex-direction:column;gap:3px;padding:6px var(--in) 6px;border-radius:7px;background:rgba(0,0,0,.15)}
.sp-row{display:flex;align-items:center;justify-content:flex-end;font-size:11px;line-height:1.25}
/* the logo sits in the empty left side of the box, outside the text flow, so the card keeps its size */
.sp-logo{position:absolute;left:var(--in);top:50%;translate:0 -50%;width:var(--lg);height:var(--lg);border-radius:23.5%;box-shadow:0 1px 3px rgba(0,0,0,.35);transition:scale .15s cubic-bezier(.2,.8,.2,1)}
.sp .sp-card:hover .sp-logo{scale:1.07}
.sp-ad{display:inline-flex;align-items:center;justify-content:flex-end;gap:3px;height:15px;font-size:12px;font-weight:700;white-space:nowrap;font-variant-numeric:tabular-nums}
.sp-ad .sp-fa{display:block;font-size:10px}
.sp-pct{display:flex;white-space:nowrap;font-size:16px;line-height:1.2;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:.01em}
/* the change stays centred in the box; only where the logo would touch it does it move right, by just that much.
   In the smallest boxes the logo goes up beside the rank instead */
.sp-pct::before,.sp-pct::after{content:"";flex:1 1 0}
.sp-pct::before{min-width:calc(var(--lg) + 6px)}
@container (max-width:77px){.sp-logo{top:4px;translate:none}.sp-pct::before{min-width:0}}
/* lower part: the name on the left, centred against the stacked up / down counts on the right */
.sp-low{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-rows:auto auto;align-items:center;column-gap:6px;row-gap:1px;margin:6px var(--in) 0}
.sp-low .sp-name{grid-row:1 / span 2;line-height:1.2}
.sp-name{font-size:13px;font-weight:800;letter-spacing:.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sp-info{display:inline-flex;align-items:center;align-self:center;margin-left:3px;font-size:11.5px;opacity:.95;flex:none}
.sp-rk{display:inline-flex;align-items:center;gap:3px;height:15px;font-variant-numeric:tabular-nums}
.sp-rk b{font-size:12px;font-weight:700}
.sp-rk small{font-size:9.5px;line-height:1;font-weight:600;opacity:.95}
.sp-fa{display:inline-block;height:1em;vertical-align:-0.125em;flex:none;overflow:visible}

/* Sector Flux board and Sector Scope */
.sx-flux{margin-top:20px}
.sx-scope{margin-top:12px;border-top:1px solid var(--line);scroll-margin-top:8px}
/* parts that are off screen skip layout and paint until they come near, so opening, resizing and full screen stay quick */
/* not on .sx-flux: its sector drawer is position:fixed, and content-visibility would trap it inside the board
   (taller than the screen, so the bottom of the drawer was cut off) */
.sx-scope{content-visibility:auto;contain-intrinsic-size:auto 2600px}
/* back to top (same look as Sector Scope's button); Scope's own one is replaced by it on this page */
.sx{position:relative;flex-shrink:0}   /* in a flex column (the app's <main>) it must keep its full height, not shrink to the screen */
.sx .ss-topwrap{display:none!important}
.sx-top{position:fixed;right:20px;bottom:20px;z-index:60;width:40px;height:40px;padding:0;border:0;border-radius:50%;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;
  background:light-dark(#4338ca,#8a90ff);color:light-dark(#fff,#080b16);box-shadow:0 0 0 3px var(--bg),0 8px 20px -6px rgba(0,0,0,.45);
  opacity:0;transform:translateY(8px) scale(.9);pointer-events:none;transition:opacity .2s,transform .2s}
.sx-rail{position:absolute;top:0;right:0;bottom:0;width:1px;pointer-events:none;visibility:hidden}.sx-rail>i{position:absolute;left:0;width:1px;height:100px}
.sx:has(.drawer) .sx-top{display:none}
/* the sector drawer: a centred window that fits the screen, not wall-to-wall on big monitors */
.sx .drawer{width:min(1360px,100%);height:min(100%,900px)}
/* the chart card never cuts off its bottom row (Lowest / Start-Now / Highest): it takes at least its content's
   height and the drawer body scrolls if the screen is short; the chart gives up some height first */
.sx .chartcard{flex:1 0 auto}
@media (max-height:820px){.sx .drawer .cbox{min-height:260px}}
.sx-top.is-on{opacity:1;transform:none;pointer-events:auto}
.sx-top:hover{filter:brightness(1.1)}
.sx-top:focus-visible{outline:2px solid var(--acc);outline-offset:3px}
@media(max-width:640px){.sx-top{right:14px;bottom:14px;width:36px;height:36px}}
@media(prefers-reduced-motion:reduce){.sx-top{transition:none}}
/* Sector Scope stock rows: long NSE symbols (SHRIRAMFIN, TATACONSUM…) were cut to "SHRIRAM…".
   The two small action icons get a snug column and the avatar and pills get a little tighter on narrow cards, so every symbol shows in full */
.sx .ss-sym{gap:8px}.sx .ss-sym b{letter-spacing:-.01em}.sx .ss-av{width:24px;height:24px}
.sx .ss-tbl{--cols:22px minmax(0,1fr) 52px 92px 92px}
.sx .ss-tbl.has-spark{--cols:22px minmax(0,1fr) 52px 60px 92px 92px}
.sx .ss-tbl.has-vol{--cols:22px minmax(0,1fr) 52px 92px 92px 66px}
.sx .ss-tbl.has-spark.has-vol{--cols:22px minmax(0,1fr) 52px 60px 92px 92px 66px}
@container sc (max-width:560px){.sx .ss-tbl,.sx .ss-tbl.has-spark,.sx .ss-tbl.has-vol,.sx .ss-tbl.has-spark.has-vol{--cols:22px minmax(0,1fr) 52px 92px 92px}}
@container sc (max-width:480px){.sx .ss-tbl,.sx .ss-tbl.has-spark,.sx .ss-tbl.has-vol,.sx .ss-tbl.has-spark.has-vol{--cols:20px minmax(0,1fr) 50px 76px 76px}}
@container sc (max-width:400px){.sx .ss-tbl,.sx .ss-tbl.has-spark,.sx .ss-tbl.has-vol,.sx .ss-tbl.has-spark.has-vol{--cols:20px minmax(0,1fr) 72px 72px}.sx .ss-sym{gap:6px}.sx .ss-av{width:22px;height:22px;font-size:9px}.sx .ss-sym b{font-size:12.5px}.sx .ss-pill{min-width:64px;padding:5px 6px}}
@container sc (max-width:320px){.sx .ss-av{display:none}}
.sp .sp-grid{align-content:start}   /* rows keep their own height; the reserved room stays below them */
/* Market breadth header: the mood tag changes length ("Mixed tape" / "Mild risk-on"), which made the spread wrap
   onto a second line and back on phones, moving the page. On narrow screens it always has its own line. */
@media(max-width:560px){.sx .bhd small{flex-basis:100%;margin-left:0}}
/* scroll anchoring: the browser keeps one element under the reader still when content above changes. When it picks
   a card or row that then moves to a new rank, it scrolls the page after it (jumps of a whole row on every update).
   Items that re-sort never serve as the anchor; their stable containers do. */
.sx .sp-card,.sx .sx-flux .tr,.sx .sx-flux .hc,.sx .sx-flux .gc,.sx .sx-flux .rrow,.sx .sx-scope .ss-row,.sx .sx-scope [id^="sector-"],.sx .sx-scope .ss-rank li,.sx .sx-scope .ss-chartcard svg{overflow-anchor:none}
.sp-none{grid-column:1/-1;align-self:center;justify-self:center;font:600 12.5px Inter,sans-serif;color:var(--ink-3)}
.sx-scope-wait{min-height:1200px;display:flex;justify-content:center;padding-top:60px;color:var(--ink-3);font:600 14px Inter,sans-serif;background:linear-gradient(var(--pn2),var(--bg) 600px)}
.sx-disc{max-width:1440px;margin:0 auto;padding:16px var(--gut) 28px;font-size:12.5px;color:var(--faint)}

/* loading / error / empty */
.sx-state{display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;margin-top:40px;padding:36px 20px;border:1px dashed var(--line);border-radius:16px;background:var(--pn2);color:var(--ink-3);font-size:13px}
.sx-state b{color:var(--ink);font-size:15px}
.sx-state button{margin-top:6px;border:0;font:700 13px 'Archivo Narrow',sans-serif;color:var(--on);background:var(--acc);padding:9px 16px;border-radius:10px;cursor:pointer}
.sx-skel{border-radius:16px;background:linear-gradient(90deg,var(--pn2) 25%,var(--pn3) 37%,var(--pn2) 63%);background-size:400% 100%;animation:sx-shim 1.4s ease infinite}

@keyframes sx-pulse{0%{box-shadow:0 0 0 0 color-mix(in srgb,currentColor 55%,transparent)}70%{box-shadow:0 0 0 7px transparent}100%{box-shadow:0 0 0 0 transparent}}
@keyframes sx-shim{0%{background-position:100% 50%}100%{background-position:0 50%}}
@media(max-width:640px){.sx{--gut:14px}}
@media(max-width:560px){.sp{padding:10px}.sp-breadth em{display:none}.sp-b-bar{width:40px}.sx-brand p{display:none}}
/* card text sizes per width (after the base rules so they apply) */
.sp-name.sp-long{font-size:11px;letter-spacing:0}
@media(min-width:1281px) and (max-width:1500px){.sp-name{font-size:12px}.sp-name.sp-long{font-size:10px}}
@media(max-width:460px){.sp-grid{gap:6px}.sp-info{display:none}.sp-name{font-size:11px;letter-spacing:0}.sp-name.sp-long{font-size:9.5px}.sp-pct{font-size:15px}.sp .sp-card{--pad:5px;--in:6px}.sp-low{margin-top:5px;grid-template-columns:minmax(0,1fr) auto auto;row-gap:2px}.sp-low .sp-name{grid-row:auto;grid-column:1 / -1}.sp-low .sp-ad:nth-of-type(2){grid-column:2}.sp-low .sp-ad:nth-of-type(3){grid-column:3}.sp-ad{font-size:11px}}
@media(prefers-reduced-motion:reduce){.sx-bar *,.sp *,.sp .sp-card{animation:none!important;transition:none!important}}`;
