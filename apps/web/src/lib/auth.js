"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { get, onTokenChange, post, refreshSession, setAccessToken } from "./api";
import { forgetDevice } from "./push";

const AuthCtx = createContext(null);

export function homeFor(me) {
  if (!me) return "/login";
  if (me.mfa_required && !me.mfa_satisfied) return "/mfa";
  if (me.kind === "admin") return "/admin";
  // A waiting AP lands in the app too: that is where the verification documents are sent.
  if (me.kind === "broker") return ["active", "pending"].includes(me.tenant?.status) && me.member_status === "active" ? "/ap" : "/pending";
  if (me.kind === "client") return me.member_status === "active" ? "/client" : "/pending";
  return "/pending";
}

/** Tabs of one browser share the session: signing out in one signs out all of them. */
const tabs = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("tp-session");

export function AuthProvider({ children }) {
  const [me, setMe] = useState(null);
  const [ready, setReady] = useState(false);
  const [unreachable, setUnreachable] = useState(false);

  /** Who is signed in, or null. Throws when the server can't be reached. */
  const loadMe = useCallback(async () => {
    try {
      const data = await get("/api/auth/me");
      setMe(data);
      return data;
    } catch (e) {
      if (e.status !== 401) throw e;
      setMe(null);
      return null;
    }
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer;
    let wait = 2000;
    const start = async () => {
      try {
        if (await refreshSession()) await loadMe();
        if (stopped) return;
        setUnreachable(false);
        setReady(true);
      } catch {
        if (stopped) return;
        setUnreachable(true);
        timer = setTimeout(start, wait);
        wait = Math.min(wait * 1.5, 15000);
      }
    };
    start();
    return () => { stopped = true; clearTimeout(timer); };
  }, [loadMe]);

  // The session ended while a page was open (signed out in another tab, password changed, account paused):
  // show nothing of it any more. The pages send everyone without `me` to the sign-in page.
  useEffect(() => {
    const off = onTokenChange((token) => { if (!token) setMe(null); });
    const ended = () => setAccessToken(null);
    tabs?.addEventListener("message", ended);
    return () => { off(); tabs?.removeEventListener("message", ended); };
  }, []);

  const acceptTokens = useCallback(
    async (data) => {
      setAccessToken(data.access_token);
      return loadMe();
    },
    [loadMe],
  );

  const logout = useCallback(async () => {
    await forgetDevice(); // the next person on this phone must not get this person's notifications
    try {
      await post("/api/auth/logout");
    } catch {
      /* already signed out */
    }
    tabs?.postMessage("ended");
    setAccessToken(null);
  }, []);

  const value = useMemo(() => ({ me, ready, unreachable, loadMe, acceptTokens, logout }), [me, ready, unreachable, loadMe, acceptTokens, logout]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth() {
  return useContext(AuthCtx);
}

/** Gate a page to platform admins. Everyone else goes to their own home. */
export function useRequireAdmin() {
  const { me, ready } = useAuth();
  const router = useRouter();
  const allowed = me?.kind === "admin" && homeFor(me) === "/admin";
  useEffect(() => {
    if (!ready || allowed) return;
    const { pathname, search } = window.location;
    router.replace(me ? homeFor(me) : `/login?next=${encodeURIComponent(pathname + search)}`);
  }, [ready, me, allowed, router]);
  return { me, ready: ready && allowed };
}
