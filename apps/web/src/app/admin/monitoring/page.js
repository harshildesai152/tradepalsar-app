"use client";

import { useEffect, useState } from "react";
import { RotateCw } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import { Badge, Button, Card, ErrorState, LoadingList, PageHeader, SectionTitle, Stat, Table } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { post } from "@/lib/api";
import { relTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";

function Inner() {
  const toast = useToast();
  const health = useApi("/api/admin/health");
  const failures = useApi("/api/admin/failures");
  const [at, setAt] = useState(() => new Date().toISOString());
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => { health.reload(true); failures.reload(true); setAt(new Date().toISOString()); }, 30000);
    const r = setInterval(() => tick((n) => n + 1), 10000);
    return () => { clearInterval(t); clearInterval(r); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (health.loading || failures.loading) return <LoadingList rows={4} />;
  if (health.error) return <ErrorState error={health.error} onRetry={health.reload} />;
  const h = health.data;
  async function retry(id) {
    try {
      await post(`/api/admin/failures/events/${id}/retry`);
      toast("Event queued again.");
      failures.reload(true);
    } catch (e) {
      toast(e.message, "error");
    }
  }
  return (
    <div className="space-y-5">
      <p className="text-[12.5px] text-muted">Updated {relTime(at)} · refreshes every 30 seconds</p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Database latency" value={`${h.database_ms} ms`} />
        <Stat label="Events waiting" value={h.outbox_pending} hint={h.oldest_pending_at ? `oldest ${relTime(h.oldest_pending_at)}` : "queue is clear"} />
        <Stat label="Live connections" value={h.websocket_connections} />
        <Stat label="Failed push, 7 days" value={h.failures.failed_push_7d} />
      </div>
      <Card>
        <SectionTitle title="Integrations" />
        <ul className="space-y-2 text-sm">
          <li className="flex items-center justify-between gap-3"><span>Web Push (VAPID keys)</span><Badge tone={h.push_configured ? "buy" : "warn"}>{h.push_configured ? "Configured" : "Not configured"}</Badge></li>
          {!h.push_configured && <li className="text-[12.5px] text-muted">Without VAPID keys, signals still reach the in-app feed and notification centre, but phones get no push alerts.</li>}
          <li className="flex items-center justify-between gap-3"><span>Invitation email (Brevo)</span><Badge tone={h.email_configured ? "buy" : "warn"}>{h.email_configured ? "Configured" : "Not configured"}</Badge></li>
          {!h.email_configured && <li className="text-[12.5px] text-muted">Without email, sub-brokers share the invitation link themselves.</li>}
        </ul>
      </Card>
      <section>
        <SectionTitle title="Background events that failed or are retrying" />
        {failures.error ? <ErrorState error={failures.error} onRetry={failures.reload} /> : (
          <Table rows={failures.data.events} empty={<Card><p className="py-4 text-center text-sm text-muted">No failed events.</p></Card>} columns={[
            { key: "t", label: "Event", render: (e) => <span className="font-mono text-[12.5px]">{e.event_type}</span> },
            { key: "s", label: "Status", render: (e) => <Badge tone={e.status === "dead" ? "sell" : "warn"}>{e.status === "dead" ? "failed" : "retrying"}</Badge> },
            { key: "a", label: "Attempts", render: (e) => <span className="num">{e.attempts}</span> },
            { key: "e", label: "Last error", render: (e) => <span className="line-clamp-2 text-[12.5px] text-muted">{e.last_error}</span> },
            { key: "r", label: "", render: (e) => e.status === "dead" && <Button size="sm" variant="secondary" icon={RotateCw} onClick={() => retry(e.id)}>Retry</Button> },
          ]} />
        )}
      </section>
      <section>
        <SectionTitle title="Push deliveries that failed" />
        {!failures.error && (
          <Table rows={failures.data.push} empty={<Card><p className="py-4 text-center text-sm text-muted">No failed push deliveries.</p></Card>} columns={[
            { key: "u", label: "User", render: (d) => d.user },
            { key: "s", label: "Status", render: (d) => <Badge tone={d.status === "dead" ? "sell" : "warn"}>{d.status === "dead" ? "gave up" : "retrying"}</Badge> },
            { key: "a", label: "Attempts", render: (d) => <span className="num">{d.attempts}</span> },
            { key: "e", label: "Last error", render: (d) => <span className="line-clamp-2 text-[12.5px] text-muted">{d.last_error}</span> },
          ]} />
        )}
      </section>
    </div>
  );
}

export default function MonitoringPage() {
  return (
    <AppShell roles={["admin"]} wide>
      <PageHeader title="Monitoring" />
      <Inner />
    </AppShell>
  );
}
