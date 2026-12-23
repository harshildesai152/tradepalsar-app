"use client";

import { useEffect, useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import TradePulsar from "@/components/desk/TradePulsar";
import { Skeleton } from "@/components/ui";
import { homeFor, useAuth } from "@/lib/auth";
import { createDesk } from "@/lib/desk";

const KIND = { ap: "broker", client: "client", review: "admin" };

/** Signed-in entry to the AP app, client app or review screen. Anyone else goes to their own home. */
export default function DeskPage({ app }) {
  const { me, ready, logout } = useAuth();
  const router = useRouter();
  const page = useSearchParams().get("page");
  const home = homeFor(me);
  const allowed = Boolean(me) && me.kind === KIND[app] && home !== "/mfa" && home !== "/pending";
  const id = !allowed ? null : app === "ap" ? me.tenant.id : me.user.id;

  useEffect(() => {
    if (ready && !allowed) router.replace(home);
  }, [ready, allowed, home, router]);

  const backend = useMemo(() => (id ? createDesk(app, id) : null), [app, id]);
  const name = me?.user.full_name;
  const user = useMemo(() => (id ? { id, name } : null), [id, name]);

  if (!ready || !backend) return <div className="mx-auto max-w-5xl space-y-4 p-6"><Skeleton className="h-8 w-48" /><Skeleton className="h-28 w-full" /></div>;
  const signOut = async () => {
    await logout();
    router.replace("/login");
  };
  return <TradePulsar app={app} user={user} backend={backend} startPage={page} onSignOut={signOut} />;
}
