"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { get, post, refreshSession, setAccessToken } from "./api";

const AuthCtx = createContext(null);

export function homeFor(me) {
  if (!me) return "/login";
  if (me.mfa_required && !me.mfa_satisfied) return "/mfa";
  if (me.kind === "admin") return "/admin";
  if (me.kind === "broker") return me.tenant?.status === "active" ? "/broker" : "/pending";
  if (me.kind === "client") return me.member_status === "active" ? "/app" : "/pending";
  return "/pending";
}

export function AuthProvider({ children }) {
  const [me, setMe] = useState(null);
  const [ready, setReady] = useState(false);

  const loadMe = useCallback(async () => {
    try {
      const data = await get("/api/auth/me");
      setMe(data);
      return data;
    } catch {
      setMe(null);
      return null;
    }
  }, []);

  useEffect(() => {
    (async () => {
      const token = await refreshSession();
      if (token) await loadMe();
      setReady(true);
    })();
  }, [loadMe]);

  const acceptTokens = useCallback(
    async (data) => {
      setAccessToken(data.access_token);
      return loadMe();
    },
    [loadMe],
  );

  const logout = useCallback(async () => {
    try {
      await post("/api/auth/logout");
    } catch {
      /* already signed out */
    }
    setAccessToken(null);
    setMe(null);
  }, []);

  const value = useMemo(() => ({ me, ready, loadMe, acceptTokens, logout }), [me, ready, loadMe, acceptTokens, logout]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth() {
  return useContext(AuthCtx);
}

/** Gate a page to roles. Redirects anyone else to their own home. */
export function useRequireRole(kinds) {
  const { me, ready } = useAuth();
  const router = useRouter();
  const allowed = !!me && kinds.includes(me.kind) && homeFor(me) !== "/mfa" && homeFor(me) !== "/pending";
  useEffect(() => {
    if (!ready) return;
    if (!me) router.replace("/login");
    else if (!allowed) router.replace(homeFor(me));
  }, [ready, me, allowed, router]);
  return { me, ready: ready && allowed };
}
