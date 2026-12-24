"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import PARTS from "@/components/desk/Account";
import TradePulsar from "@/components/desk/TradePulsar";
import { Waiting } from "@/components/shell/Waiting";
import { homeFor, useAuth } from "@/lib/auth";
import { createDesk } from "@/lib/desk";
import { keepPush } from "@/lib/push";

const KIND = { ap: "broker", client: "client", review: "admin" };

/** Signed-in entry to the AP app, client app or review screen. Anyone else goes to their own home. */
export default function DeskPage({ app }) {
  const { me, ready, loadMe, logout } = useAuth();
  const router = useRouter();
  const query = useSearchParams();
  const [start] = useState(() => ({ page: query.get("page"), tradeId: query.get("trade"), channelId: query.get("channel"), clientId: query.get("chat") }));
  const home = homeFor(me);
  const allowed = Boolean(me) && me.kind === KIND[app] && home !== "/mfa" && home !== "/pending";
  const id = !allowed ? null : app === "ap" ? me.tenant.id : me.user.id;

  useEffect(() => {
    if (!ready || allowed) return;
    const { search } = window.location;
    router.replace(!me && search ? `/login?next=${encodeURIComponent(`/open${search}`)}` : home);
  }, [ready, allowed, me, home, router]);
  // The link has done its work: a refresh should open the home screen, not the same trade again.
  useEffect(() => {
    if (id && window.location.search) window.history.replaceState(null, "", window.location.pathname);
  }, [id]);
  useEffect(() => { if (id) keepPush(); }, [id]);

  const backend = useMemo(() => (id ? createDesk(app, id, () => loadMe().catch(() => {})) : null), [app, id, loadMe]);
  const name = me?.user.full_name;
  const choices = me?.user.ui;
  const owner = me?.member_role !== "staff";
  const mayPublish = me?.can_publish !== false;
  const user = useMemo(() => (id ? { id, name, choices, owner, mayPublish } : null), [id, name, choices, owner, mayPublish]);

  if (!ready || !backend) return <Waiting />;
  const signOut = async () => {
    await logout();
    router.replace("/login");
  };
  return <TradePulsar app={app} user={user} backend={backend} start={start} parts={app === "review" ? undefined : PARTS} onSignOut={app === "review" ? null : signOut} />;
}
