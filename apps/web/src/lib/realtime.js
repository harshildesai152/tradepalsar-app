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

function connect() {
  if (socket || typeof window === "undefined" || !getAccessToken()) return;
  setState("connecting");
  let ws;
  try {
    ws = new WebSocket(WS_URL);
  } catch {
    scheduleRetry();
    return;
  }
  socket = ws;
  ws.onopen = () => ws.send(JSON.stringify({ type: "auth", token: getAccessToken() }));
  ws.onmessage = (ev) => {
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
      pingTimer = setInterval(() => ws.readyState === 1 && ws.send('{"type":"ping"}'), 25000);
      emit("connected", { reconnect: wasReconnect });
      return;
    }
    if (msg.event !== "pong") emit(msg.event, msg.data);
  };
  ws.onclose = async (ev) => {
    clearInterval(pingTimer);
    socket = null;
    if (refCount === 0) return setState("idle");
    setState("offline");
    if (ev.code === 4000) emit("access.changed", {}); // the server ended it: password changed, removed or paused
    if (ev.code === 4401) await refreshSession().catch(() => {}); // token expired: get a new one first
    scheduleRetry();
  };
  ws.onerror = () => {
    try {
      ws.close();
    } catch {
      /* closing anyway */
    }
  };
}

function scheduleRetry() {
  clearTimeout(retryTimer);
  attempts += 1;
  const delay = Math.min(30000, 1000 * 2 ** Math.min(attempts, 5)) + Math.random() * 500;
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
  window.addEventListener("online", () => refCount > 0 && !socket && connect());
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
