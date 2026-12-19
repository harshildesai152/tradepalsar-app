"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, UserPlus, Users } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import InviteModal from "@/components/broker/InviteModal";
import {
  Avatar, Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Input, LoadingList, PageHeader, Select, Table, Tabs,
} from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { get, patch, post, qs } from "@/lib/api";
import { fmtDate, relTime } from "@/lib/format";
import { useApi, useDebounced } from "@/lib/hooks";

const STATUS_TONE = { active: "buy", pending: "warn", suspended: "neutral" };

function Invitations() {
  const toast = useToast();
  const { data, error, loading, reload } = useApi("/api/broker/invitations");
  const [revoke, setRevoke] = useState(null);
  if (loading) return <LoadingList rows={2} />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data.length) return <Card><EmptyState icon={UserPlus} title="No invitations yet" /></Card>;
  return (
    <>
      <Table rows={data} columns={[
        { key: "full_name", label: "Name", render: (i) => <div><div className="font-medium">{i.full_name}</div><div className="text-[12px] text-muted">{i.email}</div></div> },
        { key: "role", label: "Role", render: (i) => <span className="capitalize">{i.role}</span> },
        { key: "status", label: "Status", render: (i) => <Badge tone={i.status === "accepted" ? "buy" : i.status === "pending" ? "brand" : "neutral"}>{i.status}</Badge> },
        { key: "expires_at", label: "Expires", className: "hidden sm:table-cell", render: (i) => fmtDate(i.expires_at) },
        { key: "a", label: "", render: (i) => i.status === "pending" && <Button size="sm" variant="ghost" onClick={() => setRevoke(i)}>Revoke</Button> },
      ]} />
      <ConfirmDialog open={!!revoke} onClose={() => setRevoke(null)} tone="danger" title="Revoke invitation?" confirmLabel="Revoke"
        onConfirm={async () => { try { await post(`/api/broker/invitations/${revoke.id}/revoke`); toast("Invitation revoked."); setRevoke(null); reload(true); } catch (e) { toast(e.message, "error"); } }}>
        The link sent to {revoke?.email} will stop working.
      </ConfirmDialog>
    </>
  );
}

function ClientsInner() {
  const router = useRouter();
  const toast = useToast();
  const [view, setView] = useState("clients");
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  const [status, setStatus] = useState("");
  const [group, setGroup] = useState("");
  const [inviteOpen, setInviteOpen] = useState(false);
  const groups = useApi("/api/broker/groups");
  const [list, setList] = useState({ items: [], total: 0 });
  const [st, setSt] = useState({ loading: true, error: null, more: false });
  const [confirm, setConfirm] = useState(null); // {client, status}

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get("status")) setStatus(p.get("status"));
    if (p.get("invite")) setInviteOpen(true);
  }, []);

  const load = useCallback(async () => {
    setSt({ loading: true, error: null, more: false });
    try {
      const d = await get(`/api/broker/clients${qs({ q: dq, status, group_id: group, limit: 50 })}`);
      setList(d);
      setSt({ loading: false, error: null, more: false });
    } catch (error) {
      setSt({ loading: false, error, more: false });
    }
  }, [dq, status, group]);
  useEffect(() => { load(); }, [load]);

  async function more() {
    setSt((s) => ({ ...s, more: true }));
    try {
      const d = await get(`/api/broker/clients${qs({ q: dq, status, group_id: group, limit: 50, offset: list.items.length })}`);
      setList((x) => ({ ...x, items: [...x.items, ...d.items] }));
    } finally {
      setSt((s) => ({ ...s, more: false }));
    }
  }

  async function setClientStatus() {
    const { client, status: s } = confirm;
    try {
      await patch(`/api/broker/clients/${client.id}`, { status: s });
      toast(s === "active" ? `${client.full_name} is active.` : `${client.full_name} is paused and won't receive signals.`);
      setConfirm(null);
      load();
    } catch (e) {
      toast(e.message, "error");
    }
  }

  const actions = (c) => (
    <div className="flex justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
      {c.status === "pending" && <Button size="sm" onClick={() => setConfirm({ client: c, status: "active" })}>Approve</Button>}
      {c.status === "active" && <Button size="sm" variant="ghost" onClick={() => setConfirm({ client: c, status: "suspended" })}>Pause</Button>}
      {c.status === "suspended" && <Button size="sm" variant="secondary" onClick={() => setConfirm({ client: c, status: "active" })}>Reactivate</Button>}
    </div>
  );

  return (
    <>
      <PageHeader title="Clients" subtitle={`${list.total} client${list.total === 1 ? "" : "s"}`}
        actions={<Button icon={UserPlus} onClick={() => setInviteOpen(true)}>Invite client</Button>} />
      <Tabs className="mb-4 w-fit" value={view} onChange={setView} tabs={[{ value: "clients", label: "Clients" }, { value: "invitations", label: "Invitations" }]} />
      {view === "invitations" ? <Invitations /> : (
        <div className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-[1fr_160px_180px]">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
              <Input className="pl-9" placeholder="Search name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search clients" />
            </div>
            <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
              <option value="">All statuses</option><option value="active">Active</option><option value="pending">Waiting approval</option><option value="suspended">Paused</option>
            </Select>
            <Select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Group">
              <option value="">All groups</option>{(groups.data || []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </Select>
          </div>
          {st.loading ? <LoadingList rows={4} /> : st.error ? <ErrorState error={st.error} onRetry={load} /> : !list.items.length ? (
            <Card><EmptyState icon={Users} title={q || status || group ? "No clients match" : "No clients yet"} body={q || status || group ? "Try a different search or filter." : "Invite your first client. They'll appear here once they accept."}
              action={!q && !status && !group && <Button icon={UserPlus} onClick={() => setInviteOpen(true)}>Invite client</Button>} /></Card>
          ) : (
            <>
              <div className="space-y-2 lg:hidden">
                {list.items.map((c) => (
                  <Card key={c.id} as={Link} href={`/broker/clients/${c.id}`} className="flex items-center gap-3">
                    <Avatar name={c.full_name} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2"><span className="truncate font-medium">{c.full_name}</span><Badge tone={STATUS_TONE[c.status]}>{c.status === "pending" ? "Waiting" : c.status}</Badge></div>
                      <div className="truncate text-[12.5px] text-muted">{c.email}</div>
                    </div>
                    {actions(c)}
                  </Card>
                ))}
              </div>
              <div className="hidden lg:block">
                <Table rows={list.items} onRowClick={(c) => router.push(`/broker/clients/${c.id}`)} columns={[
                  { key: "n", label: "Client", render: (c) => <div className="flex items-center gap-3"><Avatar name={c.full_name} size={32} /><div><div className="font-medium">{c.full_name}</div><div className="text-[12px] text-muted">{c.email}</div></div></div> },
                  { key: "s", label: "Status", render: (c) => <Badge tone={STATUS_TONE[c.status]}>{c.status === "pending" ? "Waiting approval" : c.status}</Badge> },
                  { key: "g", label: "Groups", render: (c) => c.groups.length ? c.groups.map((g) => g.name).join(", ") : <span className="text-faint">—</span> },
                  { key: "j", label: "Joined", render: (c) => relTime(c.joined_at) },
                  { key: "a", label: "", render: actions },
                ]} />
              </div>
              {list.items.length < list.total && <Button variant="secondary" className="w-full" loading={st.more} onClick={more}>Load more</Button>}
            </>
          )}
        </div>
      )}
      <InviteModal open={inviteOpen} onClose={() => setInviteOpen(false)} onDone={() => setView((v) => v)} />
      <ConfirmDialog open={!!confirm} onClose={() => setConfirm(null)} onConfirm={setClientStatus} tone={confirm?.status === "suspended" ? "danger" : "primary"}
        title={confirm?.status === "suspended" ? `Pause ${confirm?.client.full_name}?` : `Activate ${confirm?.client.full_name}?`}
        confirmLabel={confirm?.status === "suspended" ? "Pause client" : confirm?.client.status === "pending" ? "Approve" : "Reactivate"}>
        {confirm?.status === "suspended"
          ? "They stay in your client list but stop receiving signals and can't open the app until you reactivate them."
          : "They'll start receiving signals sent to all clients and to their groups, and they're notified now."}
      </ConfirmDialog>
    </>
  );
}

export default function ClientsPage() {
  return <AppShell roles={["broker"]} wide><ClientsInner /></AppShell>;
}
