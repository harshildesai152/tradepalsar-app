"use client";

import { useEffect } from "react";
import { RotateCw } from "lucide-react";
import { useDo } from "@/components/admin/Forms";
import AppShell from "@/components/shell/AppShell";
import { Badge, Button, Card, ErrorState, LoadingList, PageHeader, SectionTitle, Stat, Table } from "@/components/ui";
import { post } from "@/lib/api";
import { relTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";

function Ready({ label, ok, note }) {
  return (
    <li className="py-2.5">
      <div className="flex items-center justify-between gap-3 text-sm"><span>{label}</span><Badge tone={ok ? "buy" : "warn"}>{ok ? "Ready" : "Not set up"}</Badge></div>
      {note && <p className="mt-0.5 text-[12.5px] text-muted">{note}</p>}
    </li>
  );
}

function Inner() {
  const health = useApi("/api/admin/health");
  const failures = useApi("/api/admin/failures");
  const [run, busy] = useDo();
  const { reload: again } = health;
  const { reload: failuresAgain } = failures;
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) { again(true); failuresAgain(true); } }, 30000);
    return () => clearInterval(t);
  }, [again, failuresAgain]);
  if (health.loading || failures.loading) return <LoadingList rows={4} />;
  if (health.error) return <ErrorState error={health.error} onRetry={health.reload} />;
  const h = health.data;
  const mails = h.emails_24h;
  const full = h.database_mb / h.database_limit_mb;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Database size" value={`${h.database_mb} MB`} hint={full > 0.8 ? "Nearly full: get more space or remove files" : `New files stop at ${h.database_limit_mb} MB`} />
        <Stat label="Database answers in" value={`${h.database_ms} ms`} />
        <Stat label="People connected" value={h.websocket_connections} />
        <Stat label="Tasks waiting" value={h.outbox_pending} hint={h.oldest_pending_at ? `oldest ${relTime(h.oldest_pending_at)}` : "none"} />
      </div>
      <Card>
        <SectionTitle title="Services" />
        <ul className="divide-y divide-line">
          <Ready label="Push notifications" ok={h.push_configured} note={h.push_configured ? `${h.failures.failed_push_7d} failed in the last 7 days` : "Trades still arrive inside the app, but not on a locked phone."} />
          <Ready label="Emails (Brevo)" ok={h.email_configured} note={h.email_configured ? `Last 24 hours: ${mails.sent || 0} sent, ${mails.failed || 0} failed, ${mails.skipped || 0} left out to stay inside the daily limit` : "APs send invitation links themselves, and people can't reset a forgotten password alone."} />
        </ul>
      </Card>
      <section>
        <SectionTitle title="Background tasks that failed or are tried again" />
        {failures.error ? <ErrorState error={failures.error} onRetry={failures.reload} /> : (
          <Table rows={failures.data.events} empty={<Card><p className="py-4 text-center text-sm text-muted">None</p></Card>} columns={[
            { key: "t", label: "Task", render: (e) => <span className="font-mono text-[12.5px]">{e.event_type}</span> },
            { key: "s", label: "Status", render: (e) => <Badge tone={e.status === "dead" ? "sell" : "warn"}>{e.status === "dead" ? "failed" : "trying again"}</Badge> },
            { key: "a", label: "Tries", render: (e) => <span className="num">{e.attempts}</span> },
            { key: "e", label: "Last error", render: (e) => <span className="line-clamp-2 text-[12.5px] text-muted">{e.last_error}</span> },
            { key: "r", label: "", render: (e) => e.status === "dead" && <Button size="sm" variant="secondary" icon={RotateCw} disabled={busy} onClick={async () => { await run(() => post(`/api/admin/failures/events/${e.id}/retry`), "It runs again now."); failures.reload(true); }}>Try again</Button> },
          ]} />
        )}
      </section>
      {failures.data?.push.length > 0 && (
        <section>
          <SectionTitle title="Push notifications that failed" />
          <Table rows={failures.data.push} columns={[
            { key: "u", label: "Person", render: (d) => d.user },
            { key: "s", label: "Status", render: (d) => <Badge tone={d.status === "dead" ? "sell" : "warn"}>{d.status === "dead" ? "gave up" : "trying again"}</Badge> },
            { key: "a", label: "Tries", render: (d) => <span className="num">{d.attempts}</span> },
            { key: "e", label: "Last error", render: (d) => <span className="line-clamp-2 text-[12.5px] text-muted">{d.last_error}</span> },
          ]} />
        </section>
      )}
    </div>
  );
}

export default function MonitoringPage() {
  return <AppShell><PageHeader title="Monitoring" subtitle="Refreshes every 30 seconds." /><Inner /></AppShell>;
}
