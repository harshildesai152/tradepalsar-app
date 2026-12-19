"use client";

import Link from "next/link";
import { Activity, Clock, MessageSquare, Send, Signal, UserPlus, Users } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import { Alert, Button, Card, ErrorState, Funnel, LoadingList, PageHeader, SectionTitle, Stat } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { relTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { useRealtime } from "@/lib/realtime";

const ACTION = {
  "signal.publish": "published a signal", "signal.modify": "modified a signal", "signal.cancel": "cancelled a signal",
  "signal.outcome": "recorded a signal outcome", "signal.draft": "saved a draft", "client.update": "updated a client",
  "invitation.create": "sent an invitation", "invitation.accepted": "accepted an invitation", "invitation.revoke": "revoked an invitation",
  "group.create": "created a group", "group.update": "edited a group", "group.members": "changed group members", "group.archive": "archived a group",
  "announcement.publish": "sent an announcement", "team.update": "changed team permissions", "tenant.settings": "changed workspace settings",
  "support.complaint": "raised a complaint", "support.support": "asked for help", "support.update": "updated a ticket",
  "authorization.submit": "submitted a registration", "admin.tenant_update": "Trade Pulsar updated your workspace",
};

function Inner() {
  const { me } = useAuth();
  const { data: d, error, loading, reload } = useApi("/api/broker/dashboard");
  useRealtime("connected", () => reload(true));
  useRealtime("message.new", () => reload(true));
  if (loading) return <LoadingList rows={4} />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <div className="space-y-6">
      {me.tenant?.publishing_mode === "disabled" && (
        <Alert tone="warn" title="Signal publishing is off">
          Trade Pulsar turns publishing on after reviewing your publisher registration. <Link href="/broker/settings?tab=registration" className="font-semibold underline">Check your registration</Link>.
        </Alert>
      )}
      {d.clients.pending > 0 && (
        <Alert tone="info">
          {d.clients.pending} client{d.clients.pending === 1 ? " is" : "s are"} waiting for your approval. <Link href="/broker/clients?status=pending" className="font-semibold underline">Review</Link>
        </Alert>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Total clients" value={d.clients.total} icon={Users} hint={`${d.clients.new_this_week} new this week`} />
        <Stat label="Active clients" value={d.clients.active} icon={Activity} hint={d.clients.suspended ? `${d.clients.suspended} paused` : null} />
        <Stat label="Signals today" value={d.signals.published_today} icon={Send} hint={`${d.signals.active} active now`} />
        <Stat label="Unread messages" value={d.unread_messages} icon={MessageSquare} />
      </div>
      <Card>
        <SectionTitle title="Signal distribution, last 7 days" subtitle="Acknowledged means the client confirmed the latest version." />
        <Funnel data={d.distribution_7d} />
      </Card>
      <div className="grid gap-5 lg:grid-cols-[1fr_280px]">
        <Card>
          <SectionTitle title="Recent activity" />
          {d.recent_activity.length ? (
            <ul className="divide-y divide-line">
              {d.recent_activity.map((a, i) => (
                <li key={i} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <span className="text-ink-2"><span className="font-medium text-ink">{a.actor || "System"}</span> {ACTION[a.action] || a.action}</span>
                  <span className="whitespace-nowrap text-[12px] text-muted"><Clock className="mr-1 inline size-3" />{relTime(a.at)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="py-4 text-sm text-muted">Activity in your workspace will appear here.</p>}
        </Card>
        <Card className="space-y-2">
          <SectionTitle title="Quick actions" />
          <Link href="/broker/publish" className="block"><Button className="w-full" icon={Signal}>Publish signal</Button></Link>
          <Link href="/broker/clients?invite=1" className="block"><Button variant="secondary" className="w-full" icon={UserPlus}>Invite client</Button></Link>
          <Link href="/chat" className="block"><Button variant="secondary" className="w-full" icon={MessageSquare}>Open Trade Chat</Button></Link>
        </Card>
      </div>
    </div>
  );
}

export default function BrokerDashboard() {
  return (
    <AppShell roles={["broker"]}>
      <DashHeader />
      <Inner />
    </AppShell>
  );
}

function DashHeader() {
  const { me } = useAuth();
  return <PageHeader title="Dashboard" subtitle={me.tenant?.name} />;
}
