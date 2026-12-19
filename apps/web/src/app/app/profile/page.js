"use client";

import { useRouter } from "next/navigation";
import { LogOut, ShieldCheck } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import NotificationPreferences from "@/components/notifications/Preferences";
import { ChangePassword, InstallApp, SupportRequests } from "@/components/shared/AccountForms";
import { Avatar, Button, Card, PageHeader } from "@/components/ui";
import { useAuth } from "@/lib/auth";

function Inner() {
  const { me, logout } = useAuth();
  const router = useRouter();
  return (
    <div className="space-y-5">
      <PageHeader title="Profile" />
      <Card className="flex items-center gap-4">
        <Avatar name={me.user.full_name} size={52} />
        <div className="min-w-0">
          <div className="font-display text-lg font-semibold">{me.user.full_name}</div>
          <div className="truncate text-sm text-muted">{me.user.email}{me.user.phone ? ` · ${me.user.phone}` : ""}</div>
          <div className="mt-1 text-[13px] text-ink-2">Sub-broker: <span className="font-medium">{me.tenant?.name}</span></div>
        </div>
      </Card>
      <div className="flex gap-3 rounded-md border border-line bg-surface px-4 py-3 text-[13px] text-ink-2">
        <ShieldCheck className="size-4 shrink-0 text-buy" />
        Trade Pulsar and your sub-broker will never ask for your trading account password, OTP or money.
      </div>
      <InstallApp />
      <NotificationPreferences />
      <SupportRequests />
      <ChangePassword />
      <Button variant="secondary" icon={LogOut} className="w-full sm:w-auto" onClick={async () => { await logout(); router.replace("/login"); }}>Sign out</Button>
    </div>
  );
}

export default function ProfilePage() {
  return <AppShell roles={["client"]}><Inner /></AppShell>;
}
