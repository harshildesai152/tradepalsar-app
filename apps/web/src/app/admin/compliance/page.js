"use client";

import Link from "next/link";
import AppShell from "@/components/shell/AppShell";
import { Alert, Badge, Card, ErrorState, LoadingList, PageHeader, SectionTitle, Stat, Table } from "@/components/ui";
import { fmtDate, relTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";

function Inner() {
  const { data: d, error, loading, reload } = useApi("/api/admin/compliance");
  if (loading) return <LoadingList rows={4} />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <div className="space-y-5">
      <Alert tone="warn" title="Regulatory review comes first">
        Before enabling live commercial signal distribution, obtain a securities-law and regulatory review. Trade Pulsar does not assume any sub-broker is authorised to publish recommendations.
      </Alert>
      <div className="grid grid-cols-3 gap-3">
        <Stat label="Publishing off" value={d.publishing_modes.disabled || 0} />
        <Stat label="Pilot" value={d.publishing_modes.pilot || 0} />
        <Stat label="Live" value={d.publishing_modes.live || 0} />
      </div>
      <section>
        <SectionTitle title="Publisher registrations" subtitle="Verify or reject from the sub-broker's page." />
        <Table rows={d.authorizations} empty={<Card><p className="py-4 text-center text-sm text-muted">No registrations submitted.</p></Card>} columns={[
          { key: "t", label: "Sub-broker", render: (a) => <Link className="font-medium text-brand-700" href={`/admin/brokers/${a.tenant_id}`}>{a.tenant}</Link> },
          { key: "r", label: "Registration", render: (a) => <span>{a.registration_type.replace("_", " ")} <span className="num">{a.registration_number || ""}</span></span> },
          { key: "v", label: "Valid until", render: (a) => (a.valid_until ? fmtDate(a.valid_until) : "—") },
          { key: "s", label: "Status", render: (a) => <Badge tone={a.status === "verified" ? "buy" : a.status === "rejected" ? "sell" : "warn"}>{a.status}</Badge> },
          { key: "c", label: "Submitted", render: (a) => relTime(a.created_at) },
        ]} />
      </section>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <SectionTitle title="Consent records" />
          <ul className="space-y-1 text-sm">
            {Object.entries(d.consents).map(([k, v]) => <li key={k} className="flex justify-between"><span className="capitalize">{k.replace("_", " ")}</span><span className="num">{v}</span></li>)}
            {!Object.keys(d.consents).length && <li className="text-muted">None yet.</li>}
          </ul>
        </Card>
        <Card>
          <SectionTitle title="Complaints" action={<Link href="/admin/support" className="text-[13px] font-semibold text-brand-600">Open inbox</Link>} />
          <ul className="divide-y divide-line text-sm">
            {d.complaints.slice(0, 8).map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2 py-2"><span className="truncate">{c.tenant}: {c.subject}</span><Badge tone={c.status === "resolved" ? "buy" : "warn"}>{c.status.replace("_", " ")}</Badge></li>
            ))}
            {!d.complaints.length && <li className="py-2 text-muted">No complaints recorded.</li>}
          </ul>
        </Card>
      </div>
      <Card><SectionTitle title="Retention" /><p className="text-sm text-ink-2">{d.retention}</p></Card>
    </div>
  );
}

export default function CompliancePage() {
  return (
    <AppShell roles={["admin"]} wide>
      <PageHeader title="Compliance" />
      <Inner />
    </AppShell>
  );
}
