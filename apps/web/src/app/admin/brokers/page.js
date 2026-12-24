"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2 } from "lucide-react";
import { SearchInput, TENANT_TONE } from "@/components/admin/Forms";
import AppShell from "@/components/shell/AppShell";
import { Badge, Card, EmptyState, ErrorState, LoadingList, PageHeader, Table, Tabs } from "@/components/ui";
import { qs } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import { useApi, useDebounced } from "@/lib/hooks";

const MODE_TONE = { disabled: "neutral", pilot: "warn", live: "buy" };
const TABS = [["", "All"], ["pending", "Waiting"], ["active", "Active"], ["suspended", "Suspended"], ["rejected", "Rejected"]].map(([value, label]) => ({ value, label }));

function Inner() {
  const router = useRouter();
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  useEffect(() => { setStatus(new URLSearchParams(window.location.search).get("status") || ""); }, []);
  const { data, error, loading, reload } = useApi(`/api/admin/tenants${qs({ status, q: dq })}`);
  return (
    <>
      <PageHeader title="Authorised Persons" />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs value={status} onChange={setStatus} tabs={TABS} />
        <SearchInput className="sm:w-64" placeholder="Name or email" value={q} onChange={setQ} />
      </div>
      {loading ? <LoadingList rows={4} /> : error ? <ErrorState error={error} onRetry={reload} /> : !data.length ? (
        <Card><EmptyState icon={Building2} title="No APs here" /></Card>
      ) : (
        <>
          <div className="space-y-2 lg:hidden">
            {data.map((t) => (
              <Card key={t.id} as={Link} href={`/admin/brokers/${t.id}`} className="block">
                <div className="flex items-center justify-between gap-2"><span className="font-medium">{t.name}</span><Badge tone={TENANT_TONE[t.status]}>{t.status}</Badge></div>
                <p className="text-[12.5px] text-muted">{t.contact_email}, {t.clients} of {t.max_clients} clients, publishing {t.publishing_mode === "disabled" ? "off" : t.publishing_mode}</p>
              </Card>
            ))}
          </div>
          <div className="hidden lg:block">
            <Table rows={data} onRowClick={(t) => router.push(`/admin/brokers/${t.id}`)} columns={[
              { key: "n", label: "AP", render: (t) => <Link href={`/admin/brokers/${t.id}`} className="block"><span className="block font-medium">{t.name}</span><span className="block text-[12px] text-muted">{t.contact_email}</span></Link> },
              { key: "s", label: "Workspace", render: (t) => <Badge tone={TENANT_TONE[t.status]}>{t.status}</Badge> },
              { key: "v", label: "Documents", render: (t) => (t.verified ? <Badge tone="buy">Verified</Badge> : <span className="text-muted">Not complete</span>) },
              { key: "p", label: "Publishing", render: (t) => <Badge tone={MODE_TONE[t.publishing_mode]}>{t.publishing_mode === "disabled" ? "off" : t.publishing_mode}</Badge> },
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
  return <AppShell><Inner /></AppShell>;
}
