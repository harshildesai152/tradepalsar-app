"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Clock } from "lucide-react";
import AuthLayout from "@/components/shell/AuthLayout";
import { Button } from "@/components/ui";
import { homeFor, useAuth } from "@/lib/auth";

export default function PendingPage() {
  const { me, ready, loadMe, logout } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!ready) return;
    if (!me) router.replace("/login");
    else if (homeFor(me) !== "/pending") router.replace(homeFor(me));
  }, [ready, me, router]);

  const broker = me?.kind === "broker";
  const status = broker ? me?.tenant?.status : me?.member_status;
  const title = status === "suspended" ? "Your account is paused" : status === "rejected" ? "Application not approved" : "Waiting for approval";
  const body = broker
    ? status === "suspended"
      ? "Trade Pulsar has suspended this workspace. Contact support to restore access."
      : status === "rejected"
        ? "Trade Pulsar did not approve this application. Contact support if you think this is a mistake."
        : "Trade Pulsar is reviewing your application. You'll get access as soon as it's approved."
    : status === "suspended"
      ? "Your sub-broker has paused your account. Contact them to restore access."
      : `${me?.tenant?.name || "Your sub-broker"} needs to approve your account before you can see signals.`;

  return (
    <AuthLayout title={title}>
      <div className="flex flex-col items-center text-center">
        <span className="mb-4 inline-flex size-12 items-center justify-center rounded-full bg-brand-50 text-brand-600"><Clock className="size-5" /></span>
        <p className="text-sm text-ink-2 leading-relaxed">{body}</p>
        <div className="mt-6 flex w-full flex-col gap-2">
          <Button onClick={async () => { const who = await loadMe(); if (who && homeFor(who) !== "/pending") router.replace(homeFor(who)); }}>Check again</Button>
          <Button variant="ghost" onClick={async () => { await logout(); router.replace("/login"); }}>Sign out</Button>
        </div>
      </div>
    </AuthLayout>
  );
}
