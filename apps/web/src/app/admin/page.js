"use client";

import Link from "next/link";
import { AlertTriangle, Building2, CheckCircle2, ChevronRight, MessageSquare, Send, Signal, Users } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import { Card, ErrorState, LoadingList, PageHeader, SectionTitle, Stat } from "@/components/ui";
import { useApi } from "@/lib/hooks";

function Inner() {
  const { data: d, error, loading, reload } = useApi("/api/admin/overview");
  if (loading) return <LoadingList rows={4} />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const a = d.attention;
  const items = [
    [a.pending_brokers, "sub-broker applications waiting for review", "/admin/brokers?status=pending"],
    [a.pending_authorizations, "publisher registrations to verify", "/admin/compliance"],
    [a.open_complaints, "open client complaints", "/admin/support"],
    [a.dead_events, "failed background events", "/admin/monitoring"],
    [a.lagging_events, "events waiting more than 2 minutes", "/admin/monitoring"],
    [a.failed_push_7d, "push notifications that failed this week", "/admin/monitoring"],
  ].filter(([n]) => n > 0);
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Active sub-brokers" value={d.tenants.active} icon={Building2} hint={`${d.tenants.pending} pending · ${d.tenants.suspended} suspended`} />
        <Stat label="Clients" value={d.users.clients} icon={Users} hint={`${d.users.brokers} broker team members`} />
        <Stat label="Signals, last 24 h" value={d.signals.published_24h} icon={Send} hint={`${d.signals.live} live now`} />
        <Stat label="Messages, last 24 h" value={d.messages_24h} icon={MessageSquare} />
      </div>
      <Card>
        <SectionTitle title="Needs attention" />
        {items.length ? (
          <ul className="divide-y divide-line">
            {items.map(([n, label, href]) => (
              <li key={label}><Link href={href} className="flex items-center gap-3 py-3 text-sm hover:text-brand-700">
                <AlertTriangle className="size-4 text-warn" /><span className="flex-1"><b className="num">{n}</b> {label}</span><ChevronRight className="size-4 text-faint" />
              </Link></li>
            ))}
          </ul>
        ) : <p className="flex items-center gap-2 py-3 text-sm text-buy"><CheckCircle2 className="size-4" />Nothing needs attention right now.</p>}
      </Card>
      <div className="grid gap-3 sm:grid-cols-3">
        <Link href="/admin/signals/new"><Card className="flex items-center gap-3 hover:shadow-[var(--shadow-raised)]"><Signal className="size-5 text-brand-600" /><span className="text-sm font-medium">Publish platform signal</span></Card></Link>
        <Link href="/admin/announcements"><Card className="flex items-center gap-3 hover:shadow-[var(--shadow-raised)]"><Send className="size-5 text-brand-600" /><span className="text-sm font-medium">Send announcement</span></Card></Link>
        <Link href="/admin/brokers"><Card className="flex items-center gap-3 hover:shadow-[var(--shadow-raised)]"><Building2 className="size-5 text-brand-600" /><span className="text-sm font-medium">Manage sub-brokers</span></Card></Link>
      </div>
    </div>
  );
}

export default function AdminOverview() {
  return (
    <AppShell roles={["admin"]} wide>
      <PageHeader title="Platform overview" />
      <Inner />
    </AppShell>
  );
}
