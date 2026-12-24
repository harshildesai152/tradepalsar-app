"use client";

import { post } from "./api";

function b64ToBytes(base64) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export function pushSupport() {
  if (typeof window === "undefined") return { supported: false };
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  return { supported, permission: supported ? Notification.permission : "unsupported", needsInstall: ios && !standalone };
}

export async function currentSubscription() {
  if (!("serviceWorker" in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

const register = (sub) => {
  const { endpoint, keys } = sub.toJSON();
  return post("/api/push/devices", { endpoint, p256dh: keys.p256dh, auth: keys.auth });
};

/** Ask permission, subscribe this browser and register it with the API. */
export async function enablePush(vapidPublicKey) {
  if (!vapidPublicKey) throw new Error("Push notifications are not set up on the server yet.");
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications are blocked. Allow them for this site in your browser settings.");
  const reg = (await navigator.serviceWorker.getRegistration()) || (await navigator.serviceWorker.register("/sw.js"));
  await navigator.serviceWorker.ready;
  const key = b64ToBytes(vapidPublicKey);
  let sub = await reg.pushManager.getSubscription();
  const old = sub?.options?.applicationServerKey;
  if (old && String(new Uint8Array(old)) !== String(key)) { await sub.unsubscribe(); sub = null; } // made for an earlier key of the server
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await register(sub);
}

export async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return;
  await post("/api/push/devices/remove", { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}

/** At every start: a browser that allows push belongs to whoever is signed in now. */
export async function keepPush() {
  try {
    const sub = Notification.permission === "granted" && (await currentSubscription());
    if (sub) await register(sub);
  } catch {
    /* no push in this browser, or offline: tried again at the next start */
  }
}

/** Before signing out. The browser stays subscribed, so push continues after the next sign-in. */
export async function forgetDevice() {
  try {
    const sub = await currentSubscription();
    if (sub) await post("/api/push/devices/remove", { endpoint: sub.endpoint });
  } catch {
    /* offline or already signed out */
  }
}
