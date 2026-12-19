"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, Search } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import { Badge, Card, EmptyState, ErrorState, Input, LoadingList, PageHeader, Table, Tabs } from "@/components/ui";
import { qs } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import { useApi, useDebounced } from "@/lib/hooks";

const TENANT_TONE = { active: "buy", pending: "warn", suspended: "sell", rejected: "neutral" };
const MODE_TONE = { disabled: "neutral", pilot: "warn", live: "buy" };

function Inner() {
  const router = useRouter();
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  useEffect(() => { setStatus(new URLSearchParams(window.location.search).get("status") || ""); }, []);
  const { data, error, loading, reload } = useApi(`/api/admin/tenants${qs({ status, q: dq })}`);
  return (
    <>
      <PageHeader title="Sub-brokers" />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs value={status} onChange={setStatus} tabs={[["", "All"], ["pending", "Pending"], ["active", "Active"], ["suspended", "Suspended"], ["rejected", "Rejected"]].map(([value, label]) => ({ value, label }))} />
        <div className="relative sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input className="pl-9" placeholder="Name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search sub-brokers" />
        </div>
      </div>
      {loading ? <LoadingList rows={4} /> : error ? <ErrorState error={error} onRetry={reload} /> : !data.length ? (
        <Card><EmptyState icon={Building2} title="No sub-brokers here" /></Card>
      ) : (
        <>
          <div className="space-y-2 lg:hidden">
            {data.map((t) => (
              <Card key={t.id} as={Link} href={`/admin/brokers/${t.id}`} className="block">
                <div className="flex items-center justify-between gap-2"><span className="font-medium">{t.name}</span><Badge tone={TENANT_TONE[t.status]}>{t.status}</Badge></div>
                <p className="text-[12.5px] text-muted">{t.contact_email} · {t.clients}/{t.max_clients} clients · publishing {t.publishing_mode}</p>
              </Card>
            ))}
          </div>
          <div className="hidden lg:block">
            <Table rows={data} onRowClick={(t) => router.push(`/admin/brokers/${t.id}`)} columns={[
              { key: "n", label: "Sub-broker", render: (t) => <div><div className="font-medium">{t.name}</div><div className="text-[12px] text-muted">{t.contact_email}</div></div> },
              { key: "s", label: "Status", render: (t) => <Badge tone={TENANT_TONE[t.status]}>{t.status}</Badge> },
              { key: "p", label: "Publishing", render: (t) => <Badge tone={MODE_TONE[t.publishing_mode]}>{t.publishing_mode}</Badge> },
              { key: "v", label: "Registration", render: (t) => t.verified_publisher ? <Badge tone="buy">Verified</Badge> : <span className="text-faint">Not verified</span> },
              { key: "c", label: "Clients", render: (t) => <span className="num">{t.clients} / {t.max_clients}</span> },
              { key: "d", label: "Applied", render: (t) => fmtDate(t.created_at) },
            ]} />
          </div>
        </>
      )}
    </>
  );
}

export default function BrokersPage() {
  return <AppShell roles={["admin"]} wide><Inner /></AppShell>;
}
