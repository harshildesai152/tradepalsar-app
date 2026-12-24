"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { getAccessToken, onTokenChange, refreshSession } from "./api";

/**
 * One shared WebSocket per tab. Authenticates with the first frame, pings every
 * 25s, reconnects with backoff, and tells subscribers when it (re)connects so
 * they can refetch anything they may have missed.
 */

const WS_URL =
  process.env.NEXT_PUBLIC_WS_URL ||
  (typeof window !== "undefined" ? `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws` : "");

const handlers = new Map(); // event -> Set(fn)
const stateListeners = new Set();
let socket = null;
let state = "idle"; // idle | connecting | online | offline
let attempts = 0;
let pingTimer = null;
let retryTimer = null;
let answerTimer = null;
let refCount = 0;

function setState(s) {
  state = s;
  stateListeners.forEach((fn) => fn());
}

function emit(event, data) {
  (handlers.get(event) || []).forEach((fn) => {
    try {
      fn(data);
    } catch (e) {
      console.error(e);
    }
  });
}

/** The connection is gone, or as good as gone: say so and try again */
async function lost(ws, code) {
  if (socket !== ws) return;
  ws.onclose = ws.onmessage = ws.onerror = null;
  try {
    ws.close(); // on a dead line the browser would only report this much later
  } catch {
    /* it never opened */
  }
  clearInterval(pingTimer);
  clearTimeout(answerTimer);
  socket = null;
  if (refCount === 0) return setState("idle");
  setState("offline");
  if (code === 4000) emit("access.changed", {}); // the server ended it: password changed, removed or paused
  if (code === 4401) await refreshSession().catch(() => {}); // token expired: get a new one first
  scheduleRetry();
}

function expectAnswer(ws, wait) {
  clearTimeout(answerTimer);
  answerTimer = setTimeout(() => lost(ws), wait);
}

/**
 * A phone that changes from Wi-Fi to mobile data, or wakes up, often keeps a socket that looks open and carries
 * nothing. Prices of a stop loss would stay old without a sign. So every ping must be answered.
 */
function ping(wait) {
  const ws = socket;
  if (state !== "online" || ws?.readyState !== 1) return;
  ws.send('{"type":"ping"}');
  expectAnswer(ws, wait);
}

function connect() {
  if (socket || typeof window === "undefined" || !getAccessToken()) return;
  clearTimeout(retryTimer);
  setState("connecting");
  let ws;
  try {
    ws = new WebSocket(WS_URL);
  } catch {
    scheduleRetry();
    return;
  }
  socket = ws;
  expectAnswer(ws, 20000);
  ws.onopen = () => ws.send(JSON.stringify({ type: "auth", token: getAccessToken() }));
  ws.onmessage = (ev) => {
    clearTimeout(answerTimer); // anything that arrives proves the line works
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (msg.event === "ready") {
      const wasReconnect = attempts > 0 || state === "offline";
      attempts = 0;
      setState("online");
      clearInterval(pingTimer);
      pingTimer = setInterval(() => ping(8000), 25000);
      emit("connected", { reconnect: wasReconnect, spread: msg.data?.spread || 0 });
      return;
    }
    if (msg.event !== "pong") emit(msg.event, msg.data);
  };
  ws.onclose = (ev) => lost(ws, ev.code);
  ws.onerror = () => lost(ws);
}

function scheduleRetry() {
  clearTimeout(retryTimer);
  attempts += 1;
  // Spread out: after a restart of the server, everyone is on the way back at the same moment.
  const delay = Math.min(30000, 1000 * 2 ** Math.min(attempts, 5)) * (0.5 + Math.random());
  retryTimer = setTimeout(connect, delay);
}

export function send(msg) {
  if (socket && socket.readyState === 1) socket.send(JSON.stringify(msg));
}

if (typeof window !== "undefined") {
  onTokenChange((t) => {
    if (t && refCount > 0) connect();
    if (!t && socket) socket.close();
  });
  // Back online or back on the screen: do not wait for the next try, and check a line that seems open.
  const wake = () => {
    if (refCount === 0) return;
    if (!socket) connect();
    else ping(4000);
  };
  window.addEventListener("online", wake);
  window.addEventListener("offline", () => socket && lost(socket));
  document.addEventListener("visibilitychange", () => !document.hidden && wake());
}

/** For code outside React: hold the socket open, and listen to an event. Both return an undo function. */
export function keepConnected() {
  refCount += 1;
  connect();
  return () => {
    refCount -= 1;
    if (refCount === 0 && socket) socket.close();
  };
}
export function listen(event, fn) {
  if (!handlers.has(event)) handlers.set(event, new Set());
  handlers.get(event).add(fn);
  return () => handlers.get(event).delete(fn);
}

export const isConnected = () => state === "online";
export function watchConnection(fn) {
  stateListeners.add(fn);
  return () => stateListeners.delete(fn);
}

/** Keep the socket open while a signed-in shell is mounted. */
export function useRealtimeConnection() {
  useEffect(() => keepConnected(), []);
}

export function useRealtime(event, handler) {
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => {
    return listen(event, (d) => ref.current(d));
  }, [event]);
}

export function useConnectionState() {
  return useSyncExternalStore(
    (cb) => {
      stateListeners.add(cb);
      return () => stateListeners.delete(cb);
    },
    () => state,
    () => "idle",
  );
}
