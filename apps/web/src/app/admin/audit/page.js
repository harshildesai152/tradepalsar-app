"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight, ShieldCheck } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import { Button, Card, EmptyState, ErrorState, Input, LoadingList, PageHeader, Select, cx } from "@/components/ui";
import { get, qs } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";
import { useDebounced } from "@/lib/hooks";

const KINDS = [["", "Everything"], ["auth.", "Sign-ins and passwords"], ["admin.", "Platform admins"], ["verification.", "Verification"], ["signal.", "Trades"], ["client.", "Clients"], ["group.", "Channels"],
  ["invitation.", "Invitations"], ["team.", "Teams"], ["announcement.", "Announcements"], ["support.", "Questions and complaints"], ["market.", "Market data"], ["tenant.", "Workspace settings"]];

function Inner() {
  const [prefix, setPrefix] = useState("");
  const [custom, setCustom] = useState("");
  const action = useDebounced(custom || prefix);
  const [rows, setRows] = useState([]);
  const [st, setSt] = useState({ loading: true, error: null, more: false, done: false });
  const [open, setOpen] = useState(null);

  const newest = useRef(0);
  const load = useCallback(async () => {
    const mine = ++newest.current;
    setSt({ loading: true, error: null, more: false, done: false });
    try {
      const d = await get(`/api/admin/audit-logs${qs({ action, limit: 100 })}`);
      if (mine !== newest.current) return; // the choice changed in the meantime
      setRows(d);
      setSt({ loading: false, error: null, more: false, done: d.length < 100 });
    } catch (error) {
      if (mine === newest.current) setSt({ loading: false, error, more: false, done: true });
    }
  }, [action]);
  useEffect(() => { load(); }, [load]);

  async function more() {
    const mine = newest.current;
    setSt((s) => ({ ...s, more: true }));
    try {
      const d = await get(`/api/admin/audit-logs${qs({ action, limit: 100, before: rows.at(-1).created_at })}`);
      if (mine !== newest.current) return;
      setRows((x) => [...x, ...d]);
      setSt((s) => ({ ...s, more: false, done: d.length < 100 }));
    } catch {
      setSt((s) => ({ ...s, more: false }));
    }
  }

  return (
    <>
      <PageHeader title="Audit log" subtitle="Sign-ins and important actions. Entries can't be changed or deleted." />
      <div className="mb-4 grid gap-2 sm:grid-cols-[220px_1fr]">
        <Select value={prefix} onChange={(e) => { setPrefix(e.target.value); setCustom(""); }} aria-label="Action type">
          {KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
        <Input placeholder="Or type an action, for example signal.cancel" value={custom} onChange={(e) => setCustom(e.target.value)} aria-label="Action" />
      </div>
      {st.loading ? <LoadingList rows={5} /> : st.error ? <ErrorState error={st.error} onRetry={load} /> : !rows.length ? (
        <Card><EmptyState icon={ShieldCheck} title="No entries" /></Card>
      ) : (
        <Card padded={false}>
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id}>
                <button className="flex w-full items-start gap-3 px-4 py-3 text-left text-sm hover:bg-surface" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
                  <ChevronRight className={cx("mt-0.5 size-4 shrink-0 text-faint transition-transform", open === r.id && "rotate-90")} />
                  <span className="min-w-0 flex-1">
                    <span className="font-mono text-[12.5px] font-semibold text-ink">{r.action}</span>
                    <span className="block text-[12.5px] text-muted">{r.actor_email || "system"}{r.target_type ? ` → ${r.target_type} ${r.target_id?.slice(0, 8) || ""}` : ""}{r.ip ? ` · ${r.ip}` : ""}</span>
                  </span>
                  <span className="whitespace-nowrap text-[12px] text-muted">{fmtDateTime(r.created_at)}</span>
                </button>
                {open === r.id && r.data && <pre className="mx-4 mb-3 overflow-x-auto rounded-md bg-surface p-3 text-[12px]">{JSON.stringify(r.data, null, 2)}</pre>}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {!st.loading && !st.done && <Button variant="secondary" className="mt-3 w-full" loading={st.more} onClick={more}>Load older entries</Button>}
    </>
  );
}

export default function AuditPage() {
  return <AppShell><Inner /></AppShell>;
}
