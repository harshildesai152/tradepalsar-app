"use client";

import { useCallback, useEffect, useState } from "react";
import { Search, Users } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, Input, LoadingList, PageHeader, Select, Table } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { get, patch, qs } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, relTime } from "@/lib/format";
import { useDebounced } from "@/lib/hooks";

function Inner() {
  const { me } = useAuth();
  const toast = useToast();
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  const [role, setRole] = useState("");
  const [list, setList] = useState({ items: [], total: 0 });
  const [st, setSt] = useState({ loading: true, error: null, more: false });
  const [target, setTarget] = useState(null);
  const [reason, setReason] = useState("");

  const load = useCallback(async () => {
    setSt({ loading: true, error: null, more: false });
    try {
      setList(await get(`/api/admin/users${qs({ q: dq, role, limit: 100 })}`));
      setSt({ loading: false, error: null, more: false });
    } catch (error) {
      setSt({ loading: false, error, more: false });
    }
  }, [dq, role]);
  useEffect(() => { load(); }, [load]);

  async function more() {
    setSt((s) => ({ ...s, more: true }));
    try {
      const d = await get(`/api/admin/users${qs({ q: dq, role, limit: 100, offset: list.items.length })}`);
      setList((x) => ({ ...x, items: [...x.items, ...d.items] }));
    } finally {
      setSt((s) => ({ ...s, more: false }));
    }
  }

  async function apply() {
    const status = target.status === "active" ? "suspended" : "active";
    try {
      await patch(`/api/admin/users/${target.id}`, { status, reason: reason || null });
      toast(status === "suspended" ? `${target.full_name} suspended and signed out.` : `${target.full_name} reactivated.`);
      setTarget(null);
      load();
    } catch (e) {
      toast(e.message, "error");
    }
  }

  return (
    <>
      <PageHeader title="Users" subtitle={`${list.total} accounts`} />
      <div className="mb-4 grid gap-2 sm:grid-cols-[1fr_200px]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input className="pl-9" placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search users" />
        </div>
        <Select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Role">
          <option value="">All roles</option><option value="admin">Admins</option><option value="owner">Broker owners</option><option value="staff">Broker staff</option><option value="client">Clients</option>
        </Select>
      </div>
      {st.loading ? <LoadingList rows={4} /> : st.error ? <ErrorState error={st.error} onRetry={load} /> : !list.items.length ? (
        <Card><EmptyState icon={Users} title="No users match" /></Card>
      ) : (
        <div className="space-y-3">
          <Table rows={list.items} columns={[
            { key: "n", label: "User", render: (u) => <div><div className="font-medium">{u.full_name}</div><div className="text-[12px] text-muted">{u.email}</div></div> },
            { key: "r", label: "Role", render: (u) => <span className="capitalize">{u.role || "none"}</span> },
            { key: "t", label: "Sub-broker", className: "hidden md:table-cell", render: (u) => u.tenant || <span className="text-faint">—</span> },
            { key: "s", label: "Status", render: (u) => <Badge tone={u.status === "active" ? "buy" : "sell"}>{u.status}</Badge> },
            { key: "m", label: "2FA", className: "hidden md:table-cell", render: (u) => (u.mfa_enabled ? "On" : "Off") },
            { key: "l", label: "Last sign-in", className: "hidden lg:table-cell", render: (u) => (u.last_login_at ? relTime(u.last_login_at) : `joined ${fmtDate(u.created_at)}`) },
            { key: "a", label: "", render: (u) => u.id !== me.user.id && (
              <Button size="sm" variant={u.status === "active" ? "ghost" : "secondary"} onClick={() => { setReason(""); setTarget(u); }}>{u.status === "active" ? "Suspend" : "Reactivate"}</Button>
            ) },
          ]} />
          {list.items.length < list.total && <Button variant="secondary" className="w-full" loading={st.more} onClick={more}>Load more</Button>}
        </div>
      )}
      <ConfirmDialog open={!!target} onClose={() => setTarget(null)} onConfirm={apply} tone={target?.status === "active" ? "danger" : "primary"}
        title={target?.status === "active" ? `Suspend ${target?.full_name}?` : `Reactivate ${target?.full_name}?`} confirmLabel={target?.status === "active" ? "Suspend" : "Reactivate"}>
        <p>{target?.status === "active" ? "They're signed out on every device and can't sign in until reactivated." : "They can sign in again."}</p>
        <Field label="Reason (recorded in the audit log)"><Input className="mt-2" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </ConfirmDialog>
    </>
  );
}

export default function UsersPage() {
  return <AppShell roles={["admin"]} wide><Inner /></AppShell>;
}
