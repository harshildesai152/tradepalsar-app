"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Clock } from "lucide-react";
import AuthLayout from "@/components/shell/AuthLayout";
import { Button } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { homeFor, useAuth } from "@/lib/auth";

export default function PendingPage() {
  const { me, ready, loadMe, logout } = useAuth();
  const router = useRouter();
  const toast = useToast();
  useEffect(() => {
    if (!ready) return;
    if (!me) router.replace("/login");
    else if (homeFor(me) !== "/pending") router.replace(homeFor(me));
  }, [ready, me, router]);
  // The approval usually comes while this page is open: look every half minute, and when the person comes back to it.
  useEffect(() => {
    const look = () => !document.hidden && loadMe().catch(() => {});
    const timer = setInterval(look, 30000);
    document.addEventListener("visibilitychange", look);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", look); };
  }, [loadMe]);

  const broker = me?.kind === "broker";
  const status = broker ? me?.tenant?.status : me?.member_status;
  const title = status === "suspended" ? "Your account is paused" : status === "rejected" ? "Application not approved" : "Waiting for approval";
  const body = broker
    ? status === "suspended"
      ? "Trade Pulsar has suspended this workspace. Contact support to restore access."
      : status === "rejected"
        ? "Trade Pulsar did not approve this application. Contact support if you think this is a mistake."
        : "Trade Pulsar is reviewing your application. You'll get access as soon as it's approved."
    : me?.tenant && me.tenant.status !== "active"
      ? `${me.tenant.name} is paused on Trade Pulsar at the moment. You get access again as soon as it is open.`
    : status === "suspended"
      ? "Your AP ended your access. Contact them if you think this is a mistake."
      : `${me?.tenant?.name || "Your AP"} needs to approve you before you can see trades. We tell you as soon as that happens.`;

  return (
    <AuthLayout title={title}>
      <div className="flex flex-col items-center text-center">
        <span className="mb-4 inline-flex size-12 items-center justify-center rounded-full bg-brand-50 text-brand-600"><Clock className="size-5" /></span>
        <p className="text-sm text-ink-2 leading-relaxed">{body}</p>
        <div className="mt-6 flex w-full flex-col gap-2">
          <Button onClick={() => loadMe().catch((e) => toast(e.message, "error"))}>Check again</Button>
          <Button variant="ghost" onClick={async () => { await logout(); router.replace("/login"); }}>Sign out</Button>
        </div>
      </div>
    </AuthLayout>
  );
}
