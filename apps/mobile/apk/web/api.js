// The Trade Pulsar website's own backend (Render) and its database (Neon). Its address is in
// res/values/app.xml ("api_host"); this page runs on that address, so a path is enough:
//
//   import { api } from "./api.js";
//   const { user } = await api.get("/api/auth/me");
//
// Every call is sent as the person who is signed in. An expired session leads back to the login page.

const KEPT = "tradepulsar:signed-in"; // only says that a session may exist; the session itself is a cookie that scripts cannot read
const LEAVING = "tradepulsar:sign-out"; // signed out on this phone, but the server has not heard of it: the cookie is still here
const WAKING = [502, 503, 504]; // Render's answers while a sleeping server starts, which takes about a minute
const PATIENCE = 100000;
const ONE_TRY = 60000; // for a page that asks again by itself

let token = null;
let checkedAt = 0;
let refreshing = null;
let leaving = null;
let ended = () => {};
let restUntil = 0; // "too many requests": the server asked for a pause

export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

function explain(status, detail) {
  if (typeof detail === "string" && detail) return detail;
  if (typeof detail?.message === "string") return detail.message;
  if (status === 422) return "Check what you typed and try again.";
  if (status === 429) return "Too many tries. Wait a minute and try again.";
  return "The server had a problem. Please try again.";
}

async function send(method, path, body, auth, once = false, blob = false) {
  const mayRepeat = !once && (method === "GET" || path.startsWith("/api/auth/")); // anything else could be saved twice
  const until = Date.now() + (once ? ONE_TRY : PATIENCE);
  for (let tries = 1; ; tries += 1) {
    if (navigator.onLine === false) throw new ApiError("No internet connection.");
    let res = null;
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), Math.max(1000, until - Date.now()));
    try {
      res = await fetch(path, {
        method,
        headers: { ...(body === undefined || body instanceof FormData ? {} : { "Content-Type": "application/json" }), ...(auth && token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined || body instanceof FormData ? body : JSON.stringify(body),
        cache: once ? "no-cache" : "no-store", // no-cache: the server only says "unchanged" when it is
        signal: stop.signal,
      });
      if (!WAKING.includes(res.status)) {
        const data = blob && res.ok ? await res.blob() : await res.json().catch(() => null);
        if (once && res.status === 429) restUntil = Date.now() + Math.min(60, Number(res.headers.get("Retry-After")) || 5) * 1000;
        if (!res.ok) throw new ApiError(explain(res.status, data?.detail), res.status);
        return data;
      }
      if (once) throw new ApiError("The server did not answer.", res.status);
      if (!mayRepeat) throw new ApiError("The server did not answer. Check whether it was saved before you try again.", res.status);
    } catch (e) {
      if (e instanceof ApiError) throw e;
      if (once) throw new ApiError("Can't reach the server.");
      if (!mayRepeat) throw new ApiError("The connection was lost. Check whether it was saved before you try again.");
      if (!res && tries >= 3 && Date.now() < until) throw new ApiError("Can't reach the server. Check your internet and try again.");
    } finally {
      clearTimeout(timer);
    }
    if (Date.now() + 3000 > until) throw new ApiError("The server is not answering. Try again in a minute.");
    await wait(3000);
  }
}

/** Small notes that stay on the phone. Where that is switched off, the person signs in each time. */
const note = (what, ...args) => {
  try {
    return localStorage[what](...args);
  } catch {
    return null;
  }
};
const start = (data) => {
  token = data.access_token;
  checkedAt = Date.now();
  note("setItem", KEPT, "1");
  note("removeItem", LEAVING);
  return data.user;
};
const end = () => {
  token = null;
  note("clear"); // also the demo work of whoever was signed in
  ended();
};

/** Is the person still signed in? Returns the user, or null for "show the login page". Throws when the server can't be reached. */
export async function restore() {
  if (!note("getItem", KEPT)) {
    if (note("getItem", LEAVING)) leave();
    else fetch("/api/health").catch(() => {}); // wakes the server while the person types
    return null;
  }
  try {
    return await refresh();
  } catch (e) {
    if (e.status === 401) return null;
    throw e;
  }
}

function refresh() {
  refreshing ??= send("POST", "/api/auth/refresh")
    .then((data) => {
      if (leaving) throw new ApiError("You signed out.", 401); // while the answer was on its way
      return start(data);
    }, (e) => {
      if (e.status === 401) end();
      throw e;
    })
    .finally(() => { refreshing = null; });
  return refreshing;
}

export async function signIn(email, password) {
  await leaving; // the answer to a sign-out removes the session cookie: coming later, it would end the new session
  return start(await send("POST", "/api/auth/login", { email: email.trim(), password }));
}

export function signOut() {
  const renewal = refreshing; // the answer to it would bring the session back, so the sign-out comes after it
  end();
  note("setItem", LEAVING, "1");
  leave(renewal);
}

/** Tells the server. Without internet, that waits until the app is opened again. */
function leave(after) {
  leaving ??= Promise.resolve(after).catch(() => {})
    .then(() => send("POST", "/api/auth/logout"))
    .then(() => note("removeItem", LEAVING), (e) => { if (e.status) note("removeItem", LEAVING); })
    .finally(() => { leaving = null; });
  return leaving;
}

/** `fn` runs whenever the session is over: signed out, expired after 7 days, or the account was disabled. */
export function onEnd(fn) {
  ended = fn;
  // Back on the screen after a while: ask the server again whether this person may still be here.
  const look = () => !document.hidden && token && Date.now() - checkedAt > 10 * 60e3 && refresh().catch(() => {});
  document.addEventListener("visibilitychange", look);
  return () => document.removeEventListener("visibilitychange", look);
}

async function call(method, path, body, once, blob) {
  try {
    return await send(method, path, body, true, once, blob);
  } catch (e) {
    if (e.status !== 401) throw e;
    await refresh(); // the access token lives 15 minutes
    return send(method, path, body, true, once, blob);
  }
}

export const accessToken = () => token;

export const api = {
  /** Any request: `body` can be a form with files, and with `blob` the answer is a file. */
  request: (method, path, body, blob) => call(method, path, body, false, blob),
  get: (path) => call("GET", path),
  /** For a page that asks again by itself every few seconds: one try each time, and a pause when the server wants one. */
  poll: async (path) => {
    if (restUntil > Date.now()) await wait(restUntil - Date.now());
    return call("GET", path, undefined, true);
  },
  post: (path, body = {}) => call("POST", path, body),
  put: (path, body = {}) => call("PUT", path, body),
  patch: (path, body = {}) => call("PATCH", path, body),
  delete: (path) => call("DELETE", path),
};
