"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Waiting } from "@/components/shell/Waiting";
import { homeFor, useAuth } from "@/lib/auth";

/** Notifications and emails link here, for example /open?trade=<id>. Everyone goes on to their own app. */
export default function OpenPage() {
  const { me, ready } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!ready) return;
    const { search } = window.location;
    const home = homeFor(me);
    if (!me) router.replace(`/login?next=${encodeURIComponent(`/open${search}`)}`);
    else router.replace(home === "/ap" || home === "/client" ? `${home}${search}` : home);
  }, [ready, me, router]);
  return <Waiting />;
}
