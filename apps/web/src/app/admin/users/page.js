"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Users } from "lucide-react";
import { SearchInput, useDo } from "@/components/admin/Forms";
import AppShell from "@/components/shell/AppShell";
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, Input, LoadingList, Modal, PageHeader, Select, Table } from "@/components/ui";
import { get, patch, post, qs } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, relTime } from "@/lib/format";
import { useDebounced } from "@/lib/hooks";

const ROLES = { admin: "Platform admin", owner: "AP", staff: "AP team", client: "Client" };

/** Everything that can be done for one account. The person asking may not be who they say: check first. */
function UserModal({ user, onClose, onDone }) {
  const [run, busy] = useDo();
  const [reason, setReason] = useState("");
  const [link, setLink] = useState(null);
  const active = user.status === "active";
  const path = `/api/admin/users/${user.id}`;
  const after = (r) => { if (r) { onDone(); onClose(); } };
  const sendLink = async () => {
    const r = await run(() => post(`${path}/password-link`));
    if (r?.emailed) after(await run(async () => true, `A link went to ${user.email}.`));
    else if (r) setLink(r.link);
  };
  const row = "flex flex-col gap-2 border-t border-line py-4 sm:flex-row sm:items-center sm:justify-between";
  return (
    <Modal open onClose={onClose} title={user.full_name}>
      <p className="pb-4 text-sm text-muted">{user.email}{user.tenant && `, ${user.tenant}`}</p>
      {link ? (
        <Alert tone="warn" title="Emails are not set up">Send this link to {user.full_name} yourself. It lets anyone who has it choose the password, for 60 minutes.
          <Input readOnly className="mt-2" value={link} onFocus={(e) => e.target.select()} aria-label="Link to choose a password" /></Alert>
      ) : (
        <>
          <Alert tone="info">Call the number on file before you help someone who can&apos;t sign in.</Alert>
          <div className="mt-4">
            {active && <div className={row}><div className="text-sm"><b className="font-medium">Forgot the password</b><p className="text-[12.5px] text-muted">Sends a link to their email address.</p></div><Button size="sm" variant="secondary" loading={busy} onClick={sendLink}>Send link</Button></div>}
            {active && user.mfa_enabled && <div className={row}><div className="text-sm"><b className="font-medium">Lost the phone and the recovery codes</b><p className="text-[12.5px] text-muted">Turns off the second step. They set it up again at the next sign-in.</p></div><Button size="sm" variant="secondary" loading={busy} onClick={async () => after(await run(() => post(`${path}/reset-mfa`), "The second step was turned off. All devices were signed out."))}>Reset 2FA</Button></div>}
            <div className={row}>
              <div className="flex-1 text-sm"><b className="font-medium">{active ? "Suspend this account" : "Let them sign in again"}</b>
                <Field label="Reason (kept in the audit log)" htmlFor="rs"><Input id="rs" maxLength={500} className="mt-1" value={reason} onChange={(e) => setReason(e.target.value)} /></Field></div>
              <Button size="sm" variant={active ? "danger" : "primary"} loading={busy} disabled={active && reason.trim().length < 3}
                onClick={async () => after(await run(() => patch(path, { status: active ? "suspended" : "active", reason: reason.trim() || null }), active ? "Suspended and signed out." : "They can sign in again."))}>{active ? "Suspend" : "Activate"}</Button>
            </div>
          </div>
        </>
      )}
    </Modal>
  );
}

function Inner() {
  const { me } = useAuth();
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  const [role, setRole] = useState("");
  const [list, setList] = useState({ items: [], total: 0 });
  const [st, setSt] = useState({ loading: true });
  const [chosen, setChosen] = useState(null);
  useEffect(() => { setQ(new URLSearchParams(window.location.search).get("q") || ""); }, []);

  const newest = useRef(0);
  const load = useCallback(async (offset = 0) => {
    const mine = ++newest.current;
    setSt(offset ? { more: true } : { loading: true });
    try {
      const d = await get(`/api/admin/users${qs({ q: dq, role, limit: 100, offset })}`);
      if (mine !== newest.current) return; // the search changed in the meantime
      setList((x) => ({ total: d.total, items: offset ? [...x.items, ...d.items] : d.items }));
      setSt({});
    } catch (error) {
      if (mine === newest.current) setSt({ error });
    }
  }, [dq, role]);
  useEffect(() => { load(); }, [load]);

  return (
    <>
      <PageHeader title="Users" subtitle={`${list.total} accounts`} />
      <div className="mb-4 grid gap-2 sm:grid-cols-[1fr_200px]">
        <SearchInput placeholder="Name or email" value={q} onChange={setQ} />
        <Select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Role"><option value="">Everyone</option>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      </div>
      {st.loading ? <LoadingList rows={4} /> : st.error ? <ErrorState error={st.error} onRetry={() => load()} /> : !list.items.length ? (
        <Card><EmptyState icon={Users} title="Nobody found" /></Card>
      ) : (
        <div className="space-y-3">
          <Table rows={list.items} columns={[
            { key: "n", label: "Person", render: (u) => <div><div className="font-medium">{u.full_name}</div><div className="text-[12px] text-muted">{u.email}</div></div> },
            { key: "r", label: "Role", className: "hidden sm:table-cell", render: (u) => ROLES[u.role] || "None" },
            { key: "t", label: "AP", className: "hidden md:table-cell", render: (u) => u.tenant || "—" },
            { key: "s", label: "Account", render: (u) => <Badge tone={u.status === "active" ? "buy" : "sell"}>{u.status}</Badge> },
            { key: "m", label: "2FA", className: "hidden md:table-cell", render: (u) => (u.mfa_enabled ? "On" : "Off") },
            { key: "l", label: "Last sign-in", className: "hidden lg:table-cell", render: (u) => (u.last_login_at ? relTime(u.last_login_at) : `never, joined ${fmtDate(u.created_at)}`) },
            { key: "a", label: "", render: (u) => u.id !== me.user.id && <Button size="sm" variant="secondary" onClick={() => setChosen(u)}>Manage</Button> },
          ]} />
          {list.items.length < list.total && <Button variant="secondary" className="w-full" loading={st.more} onClick={() => load(list.items.length)}>Show more</Button>}
        </div>
      )}
      {chosen && <UserModal user={chosen} onClose={() => setChosen(null)} onDone={() => load()} />}
    </>
  );
}

export default function UsersPage() {
  return <AppShell><Inner /></AppShell>;
}
