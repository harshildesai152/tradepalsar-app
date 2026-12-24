"use client";

import Link from "next/link";
import { AlertTriangle, Building2, CheckCircle2, ChevronRight, MessageSquare, Signal, Users } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import { Card, ErrorState, LoadingList, PageHeader, SectionTitle, Stat } from "@/components/ui";
import { useApi } from "@/lib/hooks";
import { useRealtime } from "@/lib/realtime";

function Inner() {
  const { data: d, error, loading, reload } = useApi("/api/admin/overview");
  useRealtime("notification.new", () => reload(true));
  if (loading) return <LoadingList rows={4} />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const a = d.attention;
  const items = [
    [a.documents_to_review, "verification documents to check", "/admin/verification"],
    [a.open_complaints, "open complaints from clients", "/admin/support"],
    [a.open_questions, "questions from APs", "/admin/support"],
    [a.instruments_old && 1, "instrument list is not up to date", "/admin/market"],
    [a.dead_events, "background tasks that failed", "/admin/monitoring"],
    [a.lagging_events, "background tasks waiting longer than 2 minutes", "/admin/monitoring"],
    [a.failed_push_7d, "push notifications that failed this week", "/admin/monitoring"],
  ].filter(([n]) => n > 0);
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Active APs" value={d.tenants.active} icon={Building2} hint={`${d.tenants.pending} waiting, ${d.tenants.suspended} suspended`} />
        <Stat label="Clients" value={d.users.clients} icon={Users} hint={`${d.users.brokers} in AP teams`} />
        <Stat label="Trades, last 24 h" value={d.trades.published_24h} icon={Signal} hint={`${d.trades.live} live now`} />
        <Stat label="Messages, last 24 h" value={d.messages_24h} icon={MessageSquare} />
      </div>
      <Card>
        <SectionTitle title="Needs attention" />
        {items.length ? (
          <ul className="divide-y divide-line">
            {items.map(([n, label, href]) => (
              <li key={label}><Link href={href} className="flex items-center gap-3 py-3 text-sm hover:text-brand-700">
                <AlertTriangle className="size-4 text-warn" aria-hidden /><span className="flex-1"><b className="num">{n}</b> {label}</span><ChevronRight className="size-4 text-faint" aria-hidden />
              </Link></li>
            ))}
          </ul>
        ) : <p className="flex items-center gap-2 py-3 text-sm text-buy"><CheckCircle2 className="size-4" aria-hidden />Nothing needs attention right now.</p>}
      </Card>
    </div>
  );
}

export default function AdminOverview() {
  return <AppShell><PageHeader title="Overview" /><Inner /></AppShell>;
}
