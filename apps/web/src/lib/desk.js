"use client";

import { api, get, patch, post, put } from "./api";
import { smaller } from "./image";
import { isConnected, keepConnected, listen, send, watchConnection } from "./realtime";

/**
 * Connects <TradePulsar> to the API. `send(action)` calls the matching endpoint, then returns the
 * records that changed. The socket only says *what* changed; the records are always read again from
 * the API, so a person can never receive something the server would not show them.
 */
const TRADE = ["trades", "messages", "audit"];
const LIVE = {
  ap: ["aps", "clients", "channels", "trades", "convos", "notices", "grievances", "audit"],
  client: ["aps", "clients", "channels", "trades", "notices", "grievances"],
  review: ["aps"],
};
const POLL_MS = 15000; // some networks block sockets: then the app asks for updates itself
const money = (v) => Number(v).toFixed(2);
const newId = () => crypto.randomUUID();
const iso = (ms) => new Date(ms).toISOString();

const INDICES = ["NIFTY", "BANKNIFTY", "SENSEX", "FINNIFTY", "MIDCPNIFTY", "BANKEX", "NIFTYNXT50", "SENSEX50"];
/** The server's list in the form that configureMarket() in TradePulsar.jsx takes: indices, F&O shares, all other shares */
function toInstruments({ underlyings, shares }) {
  const places = new Map(shares.map(([symbol, , at]) => [symbol, [...at].map((x) => (x === "N" ? "NSE" : "BSE"))]));
  const rank = (u) => (INDICES.indexOf(u.symbol) + 1 || (u.kind === "index" ? 50 : 99));
  const fno = underlyings.map((u) => ({ symbol: u.symbol, name: u.name, kind: u.kind, exchanges: (u.kind === "stock" && places.get(u.symbol)) || [u.exchange], fno: u.exchange, contracts: u.contracts }))
    .sort((a, b) => rank(a) - rank(b) || a.symbol.localeCompare(b.symbol));
  const done = new Set(fno.map((u) => u.symbol));
  return [...fno, ...shares.filter(([symbol]) => !done.has(symbol)).map(([symbol, name]) => ({ symbol, name, kind: "stock", exchanges: places.get(symbol), fno: null }))];
}

/** onDenied: called when the server says that this account has no access any more */
export function createDesk(app, myId, onDenied) {
  const seen = { messages: new Map(), trades: new Map(), channels: new Map(), clients: new Map(), convos: new Map(), aps: new Map() };
  const keyOf = (ref) => (ref.channelId ? `c:${ref.channelId}` : `d:${ref.clientId || myId}`);
  const conversations = new Map(); // "c:<channel>" or "d:<client>" -> conversation id
  const publishKeys = new Map(); // same trade tapped again -> same key, so it is published once

  const remember = (data) => {
    Object.keys(seen).forEach((k) => {
      if (!data[k]) return;
      if (data.full?.includes(k)) seen[k].clear();
      data[k].forEach((x) => seen[k].set(x.id, x));
    });
    (data.messages || []).forEach((x) => conversations.set(keyOf(x), x.cid));
    return data;
  };
  // Reads run one after another. Side by side, a slow older answer could arrive last and undo a newer one.
  let line = Promise.resolve();
  const inOrder = (job) => {
    const mine = line.then(job);
    line = mine.catch(() => {});
    return mine;
  };
  // What can be traded, and when. Only an AP needs the long list; the browser keeps it and asks whether it changed.
  let marketAt = 0;
  const market = async () => {
    const [days, list] = await Promise.all([get("/api/market/calendar"), app === "ap" ? get("/api/market/instruments").catch(() => null) : null]);
    marketAt = Date.now();
    return { holidays: days.closed, openDays: days.open, instruments: list && toInstruments(list) };
  };
  // A client's trades: all of them once, then only what changed since.
  let tradesAt = 0;
  const read = (...parts) => inOrder(async () => {
    const since = app === "client" && tradesAt && parts.includes("trades") ? `&since=${tradesAt}` : "";
    const data = remember(await get(`/api/desk/state?parts=${parts.join(",")}${since}`));
    if (data.trades) tradesAt = data.at;
    return data;
  });
  const refQuery = (ref) => (ref.channelId ? `channel_id=${ref.channelId}` : ref.clientId && ref.clientId !== myId ? `client_id=${ref.clientId}` : "");
  const conversation = async (ref) => {
    const key = keyOf(ref);
    if (!conversations.has(key)) conversations.set(key, (await get(`/api/desk/conversation?${refQuery(ref)}`)).conversation_id);
    return conversations.get(key);
  };
  const latest = (id) => inOrder(async () => remember({ messages: (await get(`/api/desk/messages?conversation_id=${id}&limit=30`)).messages }));

  const outcome = async (id, kind, price, index) => {
    await post(`/api/signals/${id}/outcome`, { kind, target_index: index ?? null, price: price ? money(price) : null });
    return read(...TRADE);
  };
  const tradeBody = (t) => ({
    id: t.id || null, exchange: t.exchange, segment: t.segment, symbol: t.symbol, expiry: t.expiry || null, strike: t.strike ? money(t.strike) : null,
    option_type: t.optionType || null, side: t.side, holding: t.holding, lots: t.lots, lot_size: t.lotSize, entry: money(t.entry), stop_loss: money(t.sl),
    targets: t.targets.map(money), rationale: t.rationale || "", category: t.category, channel_ids: t.channelIds,
  });

  const actions = {
    /* trades */
    "trade.save": async (a) => { await post("/api/desk/trades", tradeBody(a.trade)); return read("trades", "audit"); },
    "trade.publish": async (a) => {
      const body = { ...tradeBody(a.trade), agreed: a.agreed };
      const text = JSON.stringify(body);
      if (!publishKeys.has(text)) publishKeys.set(text, newId());
      await post("/api/desk/trades/publish", body, { headers: { "Idempotency-Key": publishKeys.get(text) } });
      publishKeys.delete(text);
      return read(...TRADE);
    },
    "trade.discard": async (a) => { await api(`/api/signals/${a.id}`, { method: "DELETE" }); return read("trades"); },
    "trade.modify": async (a) => {
      const entry = seen.trades.get(a.id)?.status === "PUBLISHED" ? { entry_low: money(a.entry), entry_high: money(a.entry) } : {};
      await post(`/api/signals/${a.id}/modify`, { ...entry, stop_loss: money(a.sl), targets: a.targets.filter((x) => Number(x) > 0).map(money), reason: "Changed by AP" });
      return read(...TRADE);
    },
    "trade.record": (a) => outcome(a.id, a.event, a.price, a.index),
    "trade.book": (a) => outcome(a.id, "BOOK", a.price),
    "trade.close": (a) => outcome(a.id, "EXIT", a.price),
    "trade.cancel": async (a) => { await post(`/api/signals/${a.id}/cancel`, { reason: "Cancelled by AP" }); return read(...TRADE); },

    /* channels and clients */
    "channel.save": async (a) => {
      const body = { name: a.name.trim(), description: a.about.trim() || null, clients_can_post: a.replies, category: a.category };
      if (a.id) await patch(`/api/broker/groups/${a.id}`, body);
      else await post("/api/broker/groups", body);
      return read("channels", "audit");
    },
    "channel.archive": async (a) => { await post(`/api/broker/groups/${a.id}/archive?archived=${!seen.channels.get(a.id)?.archived}`); return read("channels", "audit"); },
    "channel.default": async (a) => { await post(`/api/broker/groups/${a.id}/default?on=${Boolean(a.on)}`); return read("channels"); },
    "channel.members": async (a) => {
      const old = seen.channels.get(a.id)?.memberIds || [];
      await post(`/api/broker/groups/${a.id}/members`, { add: a.memberIds.filter((x) => !old.includes(x)), remove: old.filter((x) => !a.memberIds.includes(x)) });
      return read("channels", "audit");
    },
    "client.approve": async (a) => { await patch(`/api/broker/clients/${a.id}`, { status: "active" }); return read("clients", "audit"); },
    "client.status": async (a) => {
      await patch(`/api/broker/clients/${a.id}`, { status: seen.clients.get(a.id)?.status === "active" ? "suspended" : "active" });
      return read("clients", "channels", "audit");
    },
    "client.channels": async (a) => { await patch(`/api/broker/clients/${a.id}`, { group_ids: a.channelIds }); return read("channels", "audit"); },
    "invite.new": async () => { await post("/api/broker/join-code"); return read("aps", "audit"); },

    /* messages */
    "message.send": async (a) => {
      const id = await conversation(a);
      const attachment_ids = [];
      if (a.image) {
        const form = new FormData();
        form.append("file", await smaller(a.image, 1600));
        attachment_ids.push((await api(`/api/chat/conversations/${id}/attachments`, { method: "POST", form })).id);
      }
      await post(`/api/chat/conversations/${id}/messages`, {
        body: a.text || "", client_msg_id: newId(), reply_to_id: a.replyTo || null, attachment_ids, signal_id: a.tradeId || null, announcement: Boolean(a.announcement),
      });
      return latest(id);
    },
    "message.seen": async (a) => {
      const groups = new Map();
      a.ids.map((id) => seen.messages.get(id)).filter(Boolean).forEach((m) => {
        const key = m.channelId || `d:${m.clientId}`;
        groups.set(key, { ref: m, at: Math.max(m.at, groups.get(key)?.at || 0) });
      });
      await Promise.all([...groups.values()].map(async ({ ref, at }) => {
        const id = await conversation(ref);
        if (a.field === "delivered" && isConnected()) { send({ type: "chat.delivered", conversation_id: id }); return; }
        await (a.field === "read" ? post(`/api/chat/conversations/${id}/read`, { up_to: iso(at + 1) }) : post(`/api/chat/conversations/${id}/delivered`));
      }));
      const mark = (m) => ({ ...m, delivered: [...new Set([...m.delivered, myId])], read: a.field === "read" ? [...new Set([...m.read, myId])] : m.read });
      return remember({ messages: a.ids.map((id) => seen.messages.get(id)).filter(Boolean).map(mark) });
    },
    "message.older": async (a) => {
      const id = await conversation(a);
      const page = await get(`/api/desk/messages?conversation_id=${id}&before=${encodeURIComponent(iso(a.before + 1))}`);
      return { ...remember({ messages: page.messages, older: true }), more: page.has_more };
    },
    "message.pin": async (a) => {
      const m = seen.messages.get(a.id);
      await post(`/api/chat/conversations/${await conversation(m)}/messages/${a.id}/pin?pinned=${!m.pinned}`);
      return remember({ messages: [{ ...m, pinned: !m.pinned }] });
    },
    "convo.flag": async (a) => {
      await patch(`/api/chat/conversations/${await conversation({ clientId: a.clientId })}/flags`, { [a.flag]: !seen.convos.get(a.clientId)?.[a.flag] });
      return read("convos");
    },

    /* verification */
    "verify.profile": async (a) => { await put("/api/broker/registration", { name: a.name, broker: a.broker, reg_no: a.regNo, kinds: a.kinds, segments: a.segments }); return read("aps", "audit"); },
    "verify.submit": async (a) => {
      const form = new FormData();
      form.append("value", a.value);
      form.append("file", await smaller(a.file, 2200));
      await api(`/api/broker/verification/${a.step}`, { method: "POST", form });
      return read("aps", "audit");
    },
    "verify.decide": async (a) => {
      await post(`/api/admin/verification/${seen.aps.get(a.apId)?.checks[a.step]?.id}/decide`, { approve: a.approve, note: a.note });
      return read("aps");
    },
    "tenant.mode": async (a) => { await patch(`/api/admin/tenants/${a.apId}`, { publishing_mode: a.mode }); return read("aps"); },

    /* complaints and notifications */
    "grievance.raise": async (a) => { await post("/api/support/tickets", { kind: "complaint", subject: a.subject, body: a.text }); return read("grievances"); },
    "grievance.reply": async (a) => { await post(`/api/support/tickets/${a.id}/replies`, { body: a.text, resolve: a.resolve }); return read("grievances", "audit"); },
    "notice.read": async (a) => { await post(a.id ? `/api/notifications/${a.id}/read` : "/api/notifications/read-all"); return read("notices"); },
  };

  const openBlob = async (path) => URL.createObjectURL(await (await api(path, { raw: true })).blob());

  return {
    async load(tries = 6) {
      try {
        return await this.loadOnce();
      } catch (e) {
        // Right after a restart, or when everyone opens the app at 9:15, the server may ask for a moment.
        if (e?.status === 401 || e?.status === 403 || tries <= 1) throw e;
        await new Promise((done) => setTimeout(done, 1000 + Math.random() * 1500 * (7 - tries)));
        return this.load(tries - 1);
      }
    },
    async loadOnce() {
      if (app === "review") return read("aps");
      const [data, days] = await Promise.all([read(...LIVE.ap, "messages"), market().catch(() => null)]);
      return days ? { ...data, market: days } : data;
    },
    async send(action) {
      const run = actions[action.type];
      if (!run) throw Object.assign(new Error("This is not available yet."), { userMessage: "This is not available yet." });
      try {
        return await run(action);
      } catch (e) {
        if (e?.status !== undefined) e.userMessage = e.message; // written for people by the API
        throw e;
      }
    },
    subscribe(cb) {
      const parts = new Set();
      const convs = new Set();
      let timer = null;
      let stopped = false;
      const flush = async () => {
        timer = null;
        const wanted = [...parts];
        const ids = [...convs];
        parts.clear();
        convs.clear();
        try {
          if (wanted.length) { const d = await read(...wanted); if (!stopped) cb(d); }
          for (const id of ids) { const d = await latest(id); if (!stopped) cb(d); }
        } catch (e) {
          // Offline or a server hiccup: ask again, so an update is never lost. Without access there is nothing to ask for.
          if (stopped || e?.status === 401) return;
          if (e?.status === 403) { cb({ denied: e.message }); onDenied?.(); return; }
          want(wanted, null, 5000);
          ids.forEach((id) => convs.add(id));
        }
      };
      // Several events close together (1,000 clients reading a post) become one request.
      const want = (list, conv, wait = 250) => {
        list.forEach((x) => parts.add(x));
        if (conv) convs.add(conv);
        timer ??= setTimeout(flush, wait);
      };
      const all = [...LIVE[app], ...(app === "review" ? [] : ["messages"])];
      const renewMarket = (wait) => app !== "review" && setTimeout(async () => {
        const next = stopped ? null : await market().catch(() => null);
        if (next && !stopped) cb({ market: next });
      }, wait);
      // Events that everyone gets at the same moment carry what changed, so nobody has to ask for it.
      const show = (d, ...otherwise) => {
        if (!d.patch) { want(...otherwise); return; }
        inOrder(async () => remember(d.patch)).then((data) => !stopped && cb(data));
        if (app === "client" && d.patch.trades) send({ type: "signal.delivered", ids: d.patch.trades.map((t) => t.id) });
      };
      // For the few that do not: everyone asks at a moment of their own.
      const soon = (list, conv, { spread = 0 }) => setTimeout(() => !stopped && want(list, conv), Math.random() * 1000 * spread);
      const undo = [
        keepConnected(),
        listen("connected", (d) => { want(all, null, 250 + Math.random() * 1000 * d.spread); if (marketAt && Date.now() - marketAt > 6 * 3600e3) renewMarket(0); }),
        listen("market.changed", () => renewMarket(Math.random() * 20000)), // everyone gets this at once: spread the answers
        listen("message.new", (d) => show(d, ["notices"], d.conversation_id)),
        listen("message.read", (d) => want([], d.conversation_id, 1500)),
        listen("message.pinned", (d) => soon([], d.conversation_id, d)),
        listen("signal.new", (d) => show(d, ["trades", "messages", "notices"])),
        listen("signal.updated", (d) => show(d, ["trades", "messages", "notices"])),
        listen("desk.patch", (d) => show(d, ["trades", "messages"])),
        listen("desk.refresh", (d) => want(d.parts)),
        listen("notification.new", () => want(all)),
        listen("announcement.new", (d) => soon(["notices"], null, d)),
        listen("access.changed", (d) => soon(["aps"], null, d)), // the answer shows at once whether this device may still read
      ];
      const poll = setInterval(() => { if (!isConnected() && !document.hidden) want(all); }, POLL_MS);
      return () => { stopped = true; clearTimeout(timer); clearInterval(poll); undo.forEach((fn) => fn()); };
    },
    isConnected,
    watchConnection,
    openFile: (id) => openBlob(`/api/chat/attachments/${id}`),
    openDocument: (id) => openBlob(`/api/admin/verification/${id}/document`),
    getPrefs: () => get("/api/notification-preferences"),
    async setPrefs(next) {
      const keys = ["push_signals", "push_signal_updates", "push_messages", "push_announcements", "show_details_in_push", "email_updates"];
      await put("/api/notification-preferences", Object.fromEntries(keys.map((k) => [k, Boolean(next[k])])));
    },
    keepChoice: (name, value) => put("/api/auth/ui", { name, value }).catch(() => {}), // only a display choice: nothing is lost if it fails
  };
}

