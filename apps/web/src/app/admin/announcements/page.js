"use client";

import { useState } from "react";
import { Megaphone, Send } from "lucide-react";
import { people, useAnnouncement } from "@/components/admin/Forms";
import AppShell from "@/components/shell/AppShell";
import { Button, Card, Checkbox, EmptyState, ErrorState, Field, LoadingList, PageHeader, SectionTitle, Select } from "@/components/ui";
import { fmtDateTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";

const TO = { ALL_USERS: "Everyone", ALL_BROKERS: "All APs and their teams", ALL_CLIENTS: "All clients", TENANTS: "Chosen APs with their clients", TEAMS: "Chosen APs without their clients" };
const chosen = (kind) => kind === "TENANTS" || kind === "TEAMS";

function Write({ onSent }) {
  const [kind, setKind] = useState("ALL_USERS");
  const [ids, setIds] = useState([]);
  const tenants = useApi(chosen(kind) ? "/api/admin/tenants" : null);
  const { fields, review, confirm, busy } = useAnnouncement({ audience_kind: kind, tenant_ids: chosen(kind) ? ids : [] }, onSent);
  const toggle = (id) => setIds(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  return (
    <Card>
      <SectionTitle title="New announcement" />
      <form onSubmit={review} className="space-y-4">
        {fields}
        <Field label="To" htmlFor="to"><Select id="to" value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(TO).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
        {chosen(kind) && (
          <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-line p-2">
            {(tenants.data || []).filter((t) => kind === "TEAMS" || t.status === "active").map((t) => <Checkbox key={t.id} checked={ids.includes(t.id)} onChange={() => toggle(t.id)} label={t.name} className="rounded px-2 py-1 hover:bg-surface" />)}
          </div>
        )}
        <Button type="submit" icon={Send} loading={busy} disabled={chosen(kind) && !ids.length}>Review and send</Button>
      </form>
      {confirm}
    </Card>
  );
}

function Inner() {
  const list = useApi("/api/announcements");
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Write onSent={() => list.reload(true)} />
      <div>
        <SectionTitle title="Sent" />
        {list.loading ? <LoadingList rows={2} /> : list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : list.data.length ? (
          <div className="space-y-2">
            {list.data.map((a) => (
              <Card key={a.id}>
                <p className="font-medium">{a.title}</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-ink-2">{a.body}</p>
                <p className="mt-1.5 text-[12px] text-muted">{fmtDateTime(a.created_at)}, {a.tenants.length ? a.tenants.join(", ") : TO[a.audience_kind]}, {people(a.recipient_count)}</p>
              </Card>
            ))}
          </div>
        ) : <Card><EmptyState icon={Megaphone} title="Nothing sent yet" /></Card>}
      </div>
    </div>
  );
}

export default function AdminAnnouncements() {
  return <AppShell><PageHeader title="Announcements" subtitle="Messages from Trade Pulsar. They arrive as a notification in the app." /><Inner /></AppShell>;
}
