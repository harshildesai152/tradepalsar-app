"use client";

/**
 * API client. The access token lives only in memory; the refresh token is an
 * httpOnly cookie the browser sends to /api/auth/refresh. A 401 triggers one
 * shared refresh and a single retry of the original request.
 */

let accessToken = null;
let refreshing = null;
const listeners = new Set();

export function setAccessToken(token) {
  accessToken = token;
  listeners.forEach((fn) => fn(token));
}
export function getAccessToken() {
  return accessToken;
}
export function onTokenChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export class ApiError extends Error {
  constructor(status, code, message, field) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

async function parseError(res) {
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error */
  }
  const d = body?.detail;
  if (d && typeof d === "object" && d.message) return new ApiError(res.status, d.code, d.message, d.field);
  if (typeof d === "string") return new ApiError(res.status, "ERROR", d);
  if (res.status >= 500) return new ApiError(res.status, "SERVER_ERROR", "The server had a problem. Please try again.");
  return new ApiError(res.status, "ERROR", "Request failed.");
}

const offline = () => new ApiError(0, "NETWORK", "You appear to be offline. Check your connection.");

/**
 * A new access token, or null when the person is signed out. Throws when the server can't be
 * reached or is restarting: that says nothing about the session, so nobody is signed out for it.
 */
export function refreshSession() {
  refreshing ??= (async () => {
    try {
      const res = await fetch("/api/auth/refresh", { method: "POST", credentials: "include", headers: { "X-Requested-With": "tradepulsar" } })
        .catch(() => { throw offline(); });
      if (res.status !== 401 && !res.ok) throw await parseError(res);
      const token = res.ok ? (await res.json()).access_token : null;
      setAccessToken(token);
      return token;
    } finally {
      setTimeout(() => (refreshing = null), 0);
    }
  })();
  return refreshing;
}

export async function api(path, { method = "GET", body, headers = {}, raw = false, retry = true, form } = {}) {
  const h = { ...headers };
  if (accessToken) h.Authorization = `Bearer ${accessToken}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    h["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, { method, headers: h, body: payload, credentials: "include" });
  } catch {
    throw offline();
  }
  if (res.status === 401 && retry && !path.startsWith("/api/auth/login") && !path.startsWith("/api/auth/mfa/verify")) {
    const t = await refreshSession();
    if (t) return api(path, { method, body, headers, raw, retry: false, form });
  }
  if (!res.ok) throw await parseError(res);
  if (raw) return res;
  if (res.status === 204) return null;
  return res.json();
}

export const get = (p) => api(p);
export const post = (p, body, opts = {}) => api(p, { method: "POST", body, ...opts });
export const put = (p, body) => api(p, { method: "PUT", body });
export const patch = (p, body) => api(p, { method: "PATCH", body });
export const del = (p) => api(p, { method: "DELETE" });

export function qs(params) {
  const s = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") s.set(k, v);
  });
  const str = s.toString();
  return str ? `?${str}` : "";
}
