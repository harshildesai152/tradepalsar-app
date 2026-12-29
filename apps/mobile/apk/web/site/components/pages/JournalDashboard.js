"use client";

/*
 * /journal page: the Trade Journal Pro component inside the site layout, with all
 * data read from and written to the backend journal API (/api/journal/*).
 *
 * Server data          → journal page
 *   trades + legs        trades (strategy = first tag, mistake = first mistake)
 *   notes                notes  (type tag, pin and linked trade in store key note:ID)
 *   setups               Setup → strategies
 *   store  settings      Setup → emotions, mistakes, rules, day types, risk limits, charges
 *   store  day:DATE      daily journal entries
 *   store  review:...    weekly and monthly reviews
 *   store  trade:ID      charges estimated automatically for that trade, expiry of its contract
 *   live                 price and running P&L of open positions, calculated by the backend
 *   images               screenshots on journal days and trades
 *
 * If the backend does not have /store yet (older deployment), daily entries,
 * reviews and settings are kept in this browser and copied to the server the
 * first time it has /store.
 */

import React, { useEffect, useMemo, useState } from "react";
import { Sidebar } from "@/components/ui/Sidebar";
import { Header } from "@/components/sectorscope/Header";
import { useTheme } from "@/lib/ThemeContext";
import { apiClient } from "@/lib/api";
import { useAuthStore } from "@/store/useAuthStore";
import TradeJournalPro, { getJournalImage } from "@/components/journal/TradeJournalPro";

const J = "/api/journal";
const MARKET_IN = { STOCK: "Equity", OPTION: "Option", FUTURES: "Futures", COMMODITY: "Commodity", CURRENCY: "Currency" };
const MARKET_OUT = { Equity: "STOCK", Option: "OPTION", Futures: "FUTURES", Commodity: "COMMODITY", Currency: "CURRENCY" };
const DEFAULT_EMOTIONS = ["Neutral", "Confident", "Fearful", "Greedy", "Anxious"];
const DEFAULT_MISTAKES = ["None", "Moved stop-loss", "FOMO entry", "Oversized", "Early exit", "Revenge trade"];

const r2 = (v) => Math.round(v * 100) / 100;
const r4 = (v) => Math.round(v * 10000) / 10000;
const isSrv = (id) => String(id).startsWith("srv:");
const statusOf = (e) => (e && e.status) || 0; // apiClient puts the HTTP status on the error itself
const payload = (r, key) => {
  const d = r && r.data;
  if (d && d.data && d.data[key] !== undefined) return d.data[key];
  return d ? d[key] : undefined;
};

/* "2026-11-18T09:32:00+05:30" (or any ISO time) → { date: "2026-11-18", time: "09:32" } in IST */
function istParts(iso) {
  if (!iso) return { date: null, time: null };
  const m = String(iso).match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?\+05:?30$/);
  if (m) return { date: m[1], time: m[2] };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: null, time: null };
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(d);
  const g = (t) => parts.find((p) => p.type === t).value;
  return { date: `${g("year")}-${g("month")}-${g("day")}`, time: `${g("hour")}:${g("minute")}` };
}

/* the logged-in user's id from the access token, used to keep browser fallback data per account */
function userKey() {
  try {
    const tok = useAuthStore.getState().accessToken || "";
    const p = JSON.parse(atob(tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return String(p.sub || p.user_id || p.uid || p.email || "me");
  } catch (e) {
    return "me";
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  });
}

/* server trade → journal page trade */
function toLocalTrade(t, meta) {
  const side = t.direction === "SHORT" ? "SELL" : "BUY";
  const legs = (t.legs || [])
    .map((l) => { const p = istParts(l.datetime); return { action: l.action, date: p.date, time: p.time, qty: Number(l.qty) || 0, price: Number(l.price) || 0, fee: Number(l.fee) || 0 }; })
    .sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
  let ent = legs.filter((l) => l.action === side);
  const ext = legs.filter((l) => l.action !== side);
  if (!ent.length) ent = legs; // a trade saved with only one kind of leg still shows its price
  const eq = ent.reduce((a, l) => a + l.qty, 0), ec = ent.reduce((a, l) => a + l.qty * l.price, 0);
  const xq = ent === legs ? 0 : ext.reduce((a, l) => a + l.qty, 0);
  const xc = ent === legs ? 0 : ext.reduce((a, l) => a + l.qty * l.price, 0);
  const fee = legs.reduce((a, l) => a + l.fee, 0);
  const first = legs[0] || istParts(t.createdAt);
  const feeAuto = !!(meta && meta.feeAuto);
  return {
    id: t.id,
    date: first.date || istParts(t.createdAt).date,
    time: first.time || null,
    symbol: t.symbol,
    market: MARKET_IN[t.market] || "Option",
    side,
    qty: eq,
    cq: xq > 0 && xq !== eq ? xq : null,
    entry: eq ? r4(ec / eq) : 0,
    exit: xq > 0 ? r4(xc / xq) : null,
    stop: t.stopLoss != null ? t.stopLoss : null,
    target: t.target != null ? t.target : null,
    fee: r2(fee),
    feeAuto,
    // auto charges are kept off the legs on screen, so the form can recalculate them
    legs: legs.map((l) => (feeAuto ? { ...l, fee: 0 } : l)),
    strategy: (t.tags || [])[0] || "",
    emotion: t.emotion || "",
    mistake: (t.mistakes || [])[0] || "None",
    notes: t.notes || "",
    images: (t.screenshots || []).map((u) => "srv:" + u),
    expiry: (meta && meta.expiry) || null,
    _srv: { tags: t.tags || [], mistakes: t.mistakes || [], confidence: t.confidence != null ? t.confidence : null },
  };
}

/* journal page trade → server body. Keeps tags, mistakes and confidence the page does not edit. */
function toServerTrade(t, prev, screenshots) {
  const side = t.side === "SELL" ? "SELL" : "BUY";
  const flip = side === "BUY" ? "SELL" : "BUY";
  let legs = t.legs && t.legs.length
    ? t.legs.map((l) => ({ ...l }))
    : [
      { action: side, date: t.date, time: t.time, qty: t.qty, price: t.entry, fee: 0 },
      ...(t.exit != null ? [{ action: flip, date: t.date, time: t.time, qty: t.cq != null ? t.cq : t.qty, price: t.exit, fee: 0 }] : []),
    ];
  // an option can be closed at 0 (it expired worthless); every other price must be above 0
  legs = legs.filter((l) => Number(l.qty) > 0 && (Number(l.price) > 0 || (t.market === "Option" && l.action === flip && Number(l.price) === 0)));
  // a trade-level charge (typed or estimated) is spread over the legs by value, so the server's P&L matches the page
  const legFees = legs.reduce((a, l) => a + (Number(l.fee) || 0), 0);
  const extra = r2((Number(t.fee) || 0) - legFees);
  if (extra > 0.004 && legs.length) {
    const tot = legs.reduce((a, l) => a + l.qty * l.price, 0) || 1;
    let left = extra;
    legs.forEach((l, i) => {
      const part = i === legs.length - 1 ? r2(left) : r2((extra * l.qty * l.price) / tot);
      l.fee = r2((Number(l.fee) || 0) + part);
      left = r2(left - part);
    });
  }
  const src = (prev && prev._srv) || t._srv || { tags: [], mistakes: [], confidence: null };
  const prevStrategy = prev ? prev.strategy : (t._srv && t._srv.tags[0]) || "";
  const prevMistake = prev ? prev.mistake : (t._srv && t._srv.mistakes[0]) || "None";
  const otherTags = (src.tags || []).filter((x) => x !== prevStrategy && x !== t.strategy);
  const otherMistakes = (src.mistakes || []).filter((x) => x !== prevMistake && x !== t.mistake);
  const clip = (list) => list.filter(Boolean).map((x) => String(x).slice(0, 60)).slice(0, 10);
  return {
    market: MARKET_OUT[t.market] || "OPTION",
    symbol: String(t.symbol || "").trim().toUpperCase().slice(0, 64),
    direction: side === "SELL" ? "SHORT" : "LONG",
    target: t.target != null ? Number(t.target) : null,
    stopLoss: t.stop != null ? Number(t.stop) : null,
    legs: legs.map((l) => ({
      action: l.action,
      datetime: `${l.date || t.date}T${String(l.time || t.time || "09:15").slice(0, 5)}:00+05:30`,
      qty: Math.max(1, Math.round(Number(l.qty))),
      price: Number(l.price),
      fee: r2(Number(l.fee) || 0),
    })),
    tags: clip([t.strategy, ...otherTags]),
    emotion: t.emotion ? String(t.emotion).slice(0, 32) : null,
    confidence: src.confidence != null ? src.confidence : null,
    mistakes: clip([t.mistake && t.mistake !== "None" ? t.mistake : null, ...otherMistakes]),
    notes: t.notes ? String(t.notes).slice(0, 10000) : null,
    screenshots,
  };
}

function createIo() {
  const caps = { store: true };
  const uploaded = new Map(); // image id in this browser → "srv:/api/journal/images/ID"
  // page id → server id of a record that was created but whose extras could not be saved, so trying again updates it
  const created = { trade: new Map(), note: new Map() };

  const fbKey = () => `tradepalsar-journal-pro-${userKey()}`;
  const fbRead = () => { try { return JSON.parse(window.localStorage.getItem(fbKey()) || "{}") || {}; } catch (e) { return {}; } };
  const fbWrite = (o) => { try { window.localStorage.setItem(fbKey(), JSON.stringify(o)); } catch (e) { /* storage full */ } };

  async function putKey(key, value) {
    if (caps.store) {
      const url = `${J}/store/${encodeURIComponent(key)}`;
      if (value == null) await apiClient.delete(url);
      else await apiClient.put(url, { value });
      return;
    }
    const o = fbRead();
    if (value == null) delete o[key]; else o[key] = value;
    fbWrite(o);
  }

  async function postImage(url, dataUrl) {
    const blob = await (await fetch(dataUrl)).blob();
    const fd = new FormData();
    fd.append("file", blob, "screenshot.jpg");
    const r = await apiClient.post(url, fd, { headers: { "Content-Type": "multipart/form-data" } });
    return payload(r, "url");
  }

  // uploads an image kept in this browser (once) and returns its server id
  async function uploadImg(localId) {
    if (uploaded.has(localId)) return uploaded.get(localId);
    const data = await getJournalImage(localId);
    if (!data) return null;
    const url = await postImage(`${J}/images`, data);
    if (!url) return null;
    const sid = "srv:" + url;
    uploaded.set(localId, sid);
    return sid;
  }
  const asSrv = (id) => (isSrv(id) ? id : uploaded.get(id) || null);

  async function deleteServerImage(url, tradeId) {
    try {
      let m = String(url).match(/^\/api\/journal\/images\/(\d+)$/);
      if (m && caps.store) { await apiClient.delete(`${J}/images/${m[1]}`); return; }
      m = String(url).match(/^\/api\/journal\/screenshots\/(\d+)$/);
      if (m && tradeId > 0) await apiClient.delete(`${J}/trades/${tradeId}/screenshots/${m[1]}`);
    } catch (e) { /* already gone */ }
  }

  return {
    async load() {
      const tradesPage = async (page) => { const r = await apiClient.get(`${J}/trades`, { params: { page, limit: 500 } }); return (r.data && r.data.data) || r.data || {}; };
      const storeItems = async () => {
        try {
          const items = payload(await apiClient.get(`${J}/store`), "items") || {};
          caps.store = true;
          return items;
        } catch (e) {
          if (statusOf(e) !== 404 && statusOf(e) !== 405) throw e;
          caps.store = false;
          return fbRead();
        }
      };
      const [first, notesR, setupsR, items] = await Promise.all([tradesPage(1), apiClient.get(`${J}/notes`), apiClient.get(`${J}/setups`), storeItems()]);
      const trades = [...(first.trades || [])];
      const pages = (first.pagination && first.pagination.totalPages) || 1;
      for (let page = 2; page <= pages; page += 1) trades.push(...((await tradesPage(page)).trades || []));
      if (caps.store) {
        // copy anything kept in this browser while the server could not store it
        const fb = fbRead();
        const keys = Object.keys(fb);
        for (const k of keys) {
          if (k in items) continue;
          try { await putKey(k, fb[k]); items[k] = fb[k]; } catch (e) { /* keep it for next time */ }
        }
        if (keys.length && keys.every((k) => k in items)) { try { window.localStorage.removeItem(fbKey()); } catch (e) { /* ignore */ } }
      }

      const local = trades.map((t) => toLocalTrade(t, items[`trade:${t.id}`]));
      const notes = (payload(notesR, "notes") || []).map((n) => {
        const meta = items[`note:${n.id}`] || {};
        const p = istParts(n.createdAt);
        return { id: n.id, date: p.date, time: p.time, title: n.title || "", text: n.text || "", tag: meta.tag || "", pinned: !!meta.pinned, tradeId: meta.tradeId != null ? meta.tradeId : null };
      });
      const journal = {}, reviews = {};
      Object.keys(items).forEach((k) => {
        if (k.startsWith("day:")) journal[k.slice(4)] = items[k];
        else if (k.startsWith("review:")) reviews[k.slice(7)] = items[k];
      });
      const setups = payload(setupsR, "setups") || [];
      const used = (f) => local.map(f).filter((x) => x && x !== "None");
      const uniq = (list) => [...new Set(list)];
      const settings = items.settings || {};
      const cfg = {
        ...settings,
        strategies: setups.length ? setups : uniq(used((t) => t.strategy)),
        emotions: settings.emotions || uniq([...DEFAULT_EMOTIONS, ...used((t) => t.emotion)]),
        mistakes: settings.mistakes || uniq([...DEFAULT_MISTAKES, ...used((t) => t.mistake)]),
      };
      return { trades: local, notes, journal, reviews, cfg };
    },

    async live() { return (await apiClient.get(`${J}/live`)).data.data; },
    async contract(market, symbol) { return (await apiClient.get(`${J}/contract`, { params: { market: MARKET_OUT[market], symbol } })).data.data; },

    async loadImage(id) {
      const r = await apiClient.get(String(id).slice(4), { responseType: "blob" });
      return blobToDataUrl(r.data);
    },

    async saveTrade(t, prev) {
      const srv = [];
      const onlyHere = [];
      for (const id of t.images || []) {
        if (isSrv(id)) srv.push(id);
        else if (caps.store) { const sid = await uploadImg(id); if (sid) srv.push(sid); }
        else onlyHere.push(id);
      }
      const body = toServerTrade(t, prev, srv.map((x) => x.slice(4)));
      const srvId = prev ? t.id : created.trade.get(t.id);
      let r = srvId ? await apiClient.put(`${J}/trades/${srvId}`, body) : await apiClient.post(`${J}/trades`, body);
      let saved = payload(r, "trade");
      if (!prev) created.trade.set(t.id, saved.id);
      if (onlyHere.length) {
        // older backend: screenshots are uploaded to the trade itself
        const urls = [...body.screenshots];
        for (const id of onlyHere) {
          try { const data = await getJournalImage(id); if (data) urls.push(await postImage(`${J}/trades/${saved.id}/screenshots`, data)); } catch (e) { /* skip one image */ }
        }
        r = await apiClient.put(`${J}/trades/${saved.id}`, { ...body, screenshots: urls.filter(Boolean) });
        saved = payload(r, "trade");
      }
      const keep = new Set(saved.screenshots || []);
      for (const id of (prev && prev.images) || []) {
        const sid = asSrv(id);
        if (sid && !keep.has(sid.slice(4))) await deleteServerImage(sid.slice(4), saved.id);
      }
      const extra = { ...(t.feeAuto ? { feeAuto: true } : {}), ...(t.expiry ? { expiry: t.expiry } : {}) };
      const any = Object.keys(extra).length > 0;
      if (any || (prev && (prev.feeAuto || prev.expiry))) await putKey(`trade:${saved.id}`, any ? extra : null);
      created.trade.delete(t.id);
      return toLocalTrade(saved, extra);
    },

    async deleteTrade(t) {
      try { await apiClient.delete(`${J}/trades/${t.id}`); } catch (e) { if (statusOf(e) !== 404) throw e; }
      if (!caps.store) await putKey(`trade:${t.id}`, null);
    },

    async clearTrades() {
      await apiClient.delete(`${J}/trades`, { data: { confirm: true } });
      if (!caps.store) { const o = fbRead(); Object.keys(o).forEach((k) => { if (k.startsWith("trade:")) delete o[k]; }); fbWrite(o); }
    },

    async saveNote(n, prev) {
      const body = { title: n.title ? String(n.title).slice(0, 120) : null, text: String(n.text || "").slice(0, 10000) };
      if (!caps.store && !body.text) body.text = body.title || "-"; // older backend needs some text
      const srvId = prev ? n.id : created.note.get(n.id);
      const r = srvId ? await apiClient.put(`${J}/notes/${srvId}`, body) : await apiClient.post(`${J}/notes`, body);
      const saved = payload(r, "note");
      if (!prev) created.note.set(n.id, saved.id);
      await putKey(`note:${saved.id}`, { tag: n.tag || "", pinned: !!n.pinned, tradeId: n.tradeId != null && n.tradeId > 0 ? n.tradeId : null });
      created.note.delete(n.id);
      return { ...n, id: saved.id };
    },

    async deleteNote(n) {
      try { await apiClient.delete(`${J}/notes/${n.id}`); } catch (e) { if (statusOf(e) !== 404) throw e; }
      if (!caps.store) await putKey(`note:${n.id}`, null);
    },

    async putDay(date, entry, prev) {
      const before = ((prev && prev.images) || []).map(asSrv).filter(Boolean);
      if (!entry) {
        await putKey(`day:${date}`, null);
        for (const sid of before) await deleteServerImage(sid.slice(4));
        return;
      }
      let images = entry.images || [];
      if (caps.store) images = await Promise.all(images.map(async (id) => (isSrv(id) ? id : (await uploadImg(id).catch(() => null)) || id)));
      const { updated, ...rest } = entry; // eslint-disable-line no-unused-vars
      await putKey(`day:${date}`, { ...rest, images });
      const now = new Set(images);
      for (const sid of before) if (!now.has(sid)) await deleteServerImage(sid.slice(4));
    },

    async putReview(key, value) {
      if (!value) { await putKey(`review:${key}`, null); return; }
      const { updated, ...rest } = value; // eslint-disable-line no-unused-vars
      await putKey(`review:${key}`, rest);
    },

    async saveSettings(cfg, prevCfg) {
      await putKey("settings", { emotions: cfg.emotions, mistakes: cfg.mistakes, rules: cfg.rules, dayTags: cfg.dayTags, risk: cfg.risk, charges: cfg.charges });
      const before = new Set((prevCfg && prevCfg.strategies) || []);
      const after = new Set(cfg.strategies || []);
      for (const name of cfg.strategies || []) {
        if (before.has(name)) continue;
        try { await apiClient.post(`${J}/setups`, { name: String(name).slice(0, 60) }); } catch (e) { if (statusOf(e) !== 409) throw e; }
      }
      for (const name of before) {
        if (after.has(name)) continue;
        try { await apiClient.delete(`${J}/setups/${encodeURIComponent(name)}`); } catch (e) { if (statusOf(e) !== 404) throw e; }
      }
    },
  };
}

export default function JournalDashboard() {
  const { theme } = useTheme();
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [activeSidebarTab, setActiveSidebarTab] = useState("Journal");
  const [mounted, setMounted] = useState(false);
  const io = useMemo(() => createIo(), []);
  useEffect(() => { setMounted(true); }, []); // the journal uses browser APIs, so it renders only in the browser

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <Sidebar currentPage="journal" activeSidebarTab={activeSidebarTab} setActiveSidebarTab={setActiveSidebarTab} isCollapsed={isCollapsed} setIsCollapsed={setIsCollapsed} />
      <main className="flex-1 flex flex-col overflow-hidden">
        <Header title="Trade Journal" subtitle="Track · Analyze · Improve" isCollapsed={isCollapsed} setIsCollapsed={setIsCollapsed} showTimeframe={false} showNotifications={false} indicatorText="J" />
        <div className="flex-1 overflow-auto">
          {mounted ? <TradeJournalPro io={io} embedded theme={theme === "dark" ? "dark" : "light"} /> : null}
        </div>
      </main>
    </div>
  );
}
