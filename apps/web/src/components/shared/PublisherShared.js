"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight, ClipboardList, LogOut, Megaphone, Search, Send, Trash2 } from "lucide-react";
import {
  Alert, Badge, Button, Card, Checkbox, ConfirmDialog, EmptyState, ErrorState, Field, Input, LoadingList,
  SectionTitle, Select, Tabs, Textarea, cx,
} from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { SignalCard } from "@/components/signals/SignalParts";
import { del, get, patch, post, qs } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDateTime, relTime } from "@/lib/format";
import { useApi, useDebounced } from "@/lib/hooks";

/* ---------------------------------------------------------------- signal list */

export function PublisherSignalList({ base }) {
  const toast = useToast();
  const [tab, setTab] = useState("live");
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  const [items, setItems] = useState([]);
  const [next, setNext] = useState(null);
  const [st, setSt] = useState({ loading: true, error: null, more: false });
  const [toDelete, setToDelete] = useState(null);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t) setTab(t);
  }, []);

  const load = useCallback(async () => {
    setSt({ loading: true, error: null, more: false });
    try {
      const d = await get(`/api/signals${qs({ status: tab, q: dq })}`);
      setItems(d.items);
      setNext(d.next_before);
      setSt({ loading: false, error: null, more: false });
    } catch (error) {
      setSt({ loading: false, error, more: false });
    }
  }, [tab, dq]);
  useEffect(() => { load(); }, [load]);

  async function more() {
    setSt((s) => ({ ...s, more: true }));
    try {
      const d = await get(`/api/signals${qs({ status: tab, q: dq, before: next })}`);
      setItems((x) => [...x, ...d.items]);
      setNext(d.next_before);
    } finally {
      setSt((s) => ({ ...s, more: false }));
    }
  }

  async function remove() {
    try {
      await del(`/api/signals/${toDelete.id}`);
      toast("Draft deleted.");
      setToDelete(null);
      load();
    } catch (e) {
      toast(e.message, "error");
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs value={tab} onChange={setTab} tabs={[{ value: "live", label: "Live" }, { value: "closed", label: "Closed" }, { value: "draft", label: "Drafts" }, { value: "all", label: "All" }]} />
        <div className="relative sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input className="pl-9" placeholder="Instrument or ref" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search signals" />
        </div>
      </div>
      {st.loading ? <LoadingList rows={3} /> : st.error ? <ErrorState error={st.error} onRetry={load} /> : items.length ? (
        <div className="space-y-3">
          {items.map((s) => s.status === "DRAFT" ? (
            <SignalCard key={s.id} s={s} footer={
              <div className="mt-3 flex gap-2 border-t border-line pt-3">
                <Button variant="ghost" size="sm" icon={Trash2} onClick={() => setToDelete(s)}>Delete draft</Button>
              </div>
            } />
          ) : (
            <SignalCard key={s.id} s={s} href={`${base}/${s.id}`} footer={s.funnel && (
              <p className="num mt-2 text-[12px] text-muted">
                {s.funnel.recipients} sent · {s.funnel.delivered} delivered · {s.funnel.opened} opened · {s.funnel.acknowledged} acknowledged
              </p>
            )} />
          ))}
          {next && <Button variant="secondary" className="w-full" loading={st.more} onClick={more}>Load more</Button>}
        </div>
      ) : (
        <Card><EmptyState icon={ClipboardList} title={tab === "draft" ? "No drafts" : "No signals here yet"} body="Signals you publish appear here with their delivery report." /></Card>
      )}
      <ConfirmDialog open={!!toDelete} onClose={() => setToDelete(null)} onConfirm={remove} tone="danger" title="Delete this draft?" confirmLabel="Delete draft">
        Drafts were never sent to clients, so deleting one removes it completely.
      </ConfirmDialog>
    </div>
  );
}

/* ---------------------------------------------------------------- announcements */

export function AnnouncementCenter({ mode }) {
  const toast = useToast();
  const list = useApi("/api/announcements");
  const groups = useApi(mode === "broker" ? "/api/broker/groups" : null);
  const tenants = useApi(mode === "admin" ? "/api/admin/tenants?status=active" : null);
  const blank = { title: "", body: "", priority: "normal", audience_kind: mode === "admin" ? "ALL_USERS" : "ALL_CLIENTS", group_ids: [], tenant_ids: [] };
  const [f, setF] = useState(blank);
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const kinds = mode === "admin"
    ? [["ALL_USERS", "Everyone"], ["ALL_BROKERS", "All sub-broker teams"], ["ALL_CLIENTS", "All clients"], ["TENANTS", "Selected sub-brokers (team and clients)"]]
    : [["ALL_CLIENTS", "All my clients"], ["GROUPS", "Selected groups"]];
  const toggle = (k, id) => setF((x) => ({ ...x, [k]: x[k].includes(id) ? x[k].filter((v) => v !== id) : [...x[k], id] }));

  async function review(e) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const p = await post("/api/announcements/preview", { ...f, confirm_recipient_count: 1 });
      setConfirm(p.recipient_count);
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  }
  async function send() {
    setBusy(true);
    try {
      const r = await post("/api/announcements", { ...f, confirm_recipient_count: confirm });
      toast(`Announcement sent to ${r.recipient_count} people.`);
      setConfirm(null);
      setF(blank);
      list.reload(true);
    } catch (e) {
      setConfirm(null);
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_1fr]">
      <Card>
        <SectionTitle title="New announcement" />
        <form onSubmit={review} className="space-y-4">
          {err && <Alert tone="danger">{err}</Alert>}
          <Field label="Title" required htmlFor="at"><Input id="at" required minLength={3} maxLength={160} value={f.title} onChange={(e) => setF((x) => ({ ...x, title: e.target.value }))} /></Field>
          <Field label="Message" required htmlFor="ab"><Textarea id="ab" required minLength={3} maxLength={4000} value={f.body} onChange={(e) => setF((x) => ({ ...x, body: e.target.value }))} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Priority" htmlFor="ap"><Select id="ap" value={f.priority} onChange={(e) => setF((x) => ({ ...x, priority: e.target.value }))}><option value="normal">Normal</option><option value="important">Important</option></Select></Field>
            <Field label="Audience" htmlFor="aa"><Select id="aa" value={f.audience_kind} onChange={(e) => setF((x) => ({ ...x, audience_kind: e.target.value }))}>{kinds.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          </div>
          {f.audience_kind === "GROUPS" && (
            <div className="flex flex-wrap gap-2">
              {(groups.data || []).map((g) => (
                <button type="button" key={g.id} onClick={() => toggle("group_ids", g.id)}
                  className={cx("rounded-full border px-3 py-1.5 text-[13px]", f.group_ids.includes(g.id) ? "border-brand-500 bg-brand-600 text-white" : "border-line")}>{g.name} · {g.member_count}</button>
              ))}
              {groups.data && !groups.data.length && <p className="text-sm text-muted">No groups yet.</p>}
            </div>
          )}
          {f.audience_kind === "TENANTS" && (
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-line p-2">
              {(tenants.data || []).map((t) => <Checkbox key={t.id} checked={f.tenant_ids.includes(t.id)} onChange={() => toggle("tenant_ids", t.id)} label={t.name} className="rounded px-2 py-1 hover:bg-surface" />)}
            </div>
          )}
          <Button type="submit" icon={Send} loading={busy && confirm === null}>Review and send</Button>
        </form>
      </Card>
      <div>
        <SectionTitle title="Recent announcements" />
        {list.loading ? <LoadingList rows={2} /> : list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : list.data.length ? (
          <div className="space-y-2">
            {list.data.map((a) => (
              <Card key={a.id}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{a.title}</span>
                  {a.priority === "important" && <Badge tone="warn">Important</Badge>}
                  <Badge tone={a.mine ? "brand" : "neutral"}>{a.mine ? "Sent by you" : `From ${a.from}`}</Badge>
                </div>
                <p className="mt-1 whitespace-pre-wrap text-sm text-ink-2">{a.body}</p>
                <p className="mt-1.5 text-[12px] text-muted">{fmtDateTime(a.created_at)}{a.mine && a.recipient_count != null ? ` · ${a.recipient_count} recipients` : ""}</p>
              </Card>
            ))}
          </div>
        ) : <Card><EmptyState icon={Megaphone} title="No announcements yet" /></Card>}
      </div>
      <ConfirmDialog open={confirm !== null} onClose={() => setConfirm(null)} onConfirm={send} loading={busy} title="Send announcement?" confirmLabel={`Send to ${confirm}`}>
        “{f.title}” goes to <b>{confirm}</b> {confirm === 1 ? "person" : "people"} immediately, with a notification.
      </ConfirmDialog>
    </div>
  );
}

/* ---------------------------------------------------------------- support inbox */

export function SupportInbox() {
  const toast = useToast();
  const [status, setStatus] = useState("");
  const { data, error, loading, reload } = useApi(`/api/support/tickets${qs({ status })}`);
  const [open, setOpen] = useState(null);
  const [draft, setDraft] = useState({});
  async function update(t, newStatus) {
    try {
      await patch(`/api/support/tickets/${t.id}`, { status: newStatus, resolution: draft[t.id] ?? t.resolution ?? null });
      toast(newStatus === "resolved" ? "Ticket resolved. The client has been notified." : "Ticket updated.");
      reload(true);
    } catch (e) {
      toast(e.message, "error");
    }
  }
  return (
    <div className="space-y-4">
      <Select value={status} onChange={(e) => setStatus(e.target.value)} className="max-w-xs" aria-label="Filter by status">
        <option value="">All tickets</option><option value="open">Open</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option>
      </Select>
      {loading ? <LoadingList rows={3} /> : error ? <ErrorState error={error} onRetry={reload} /> : data.length ? (
        <div className="space-y-2">
          {data.map((t) => (
            <Card key={t.id}>
              <button className="flex w-full items-start justify-between gap-3 text-left" onClick={() => setOpen(open === t.id ? null : t.id)} aria-expanded={open === t.id}>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{t.subject}</span>
                    {t.kind === "complaint" && <Badge tone="warn">Complaint</Badge>}
                    <Badge tone={t.status === "resolved" ? "buy" : t.status === "in_progress" ? "brand" : "neutral"}>{t.status.replace("_", " ")}</Badge>
                  </div>
                  <p className="text-[12.5px] text-muted">{t.from ? `${t.from} · ` : ""}{relTime(t.created_at)}</p>
                </div>
                <ChevronRight className={cx("size-4 text-faint transition-transform", open === t.id && "rotate-90")} />
              </button>
              {open === t.id && (
                <div className="mt-3 space-y-3 border-t border-line pt-3">
                  <p className="whitespace-pre-wrap text-sm text-ink-2">{t.body}</p>
                  <Field label="Reply / resolution (the client sees this)">
                    <Textarea value={draft[t.id] ?? t.resolution ?? ""} onChange={(e) => setDraft((d) => ({ ...d, [t.id]: e.target.value }))} className="min-h-20" />
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    {t.status !== "in_progress" && t.status !== "resolved" && <Button size="sm" variant="secondary" onClick={() => update(t, "in_progress")}>Mark in progress</Button>}
                    {t.status !== "resolved" && <Button size="sm" onClick={() => update(t, "resolved")}>Resolve</Button>}
                    {t.status === "resolved" && <Button size="sm" variant="secondary" onClick={() => update(t, "open")}>Reopen</Button>}
                  </div>
                </div>
              )}
            </Card>
          ))}
        </div>
      ) : <Card><EmptyState title="No tickets" body="Client questions and complaints appear here." /></Card>}
    </div>
  );
}

/* ---------------------------------------------------------------- mobile "more" menu */

export function MoreMenu({ links }) {
  const { logout } = useAuth();
  const router = useRouter();
  return (
    <div className="space-y-4">
      <Card padded={false}>
        <ul className="divide-y divide-line">
          {links.map(([href, label, Icon]) => (
            <li key={href}><Link href={href} className="flex items-center gap-3 px-4 py-3.5 text-sm hover:bg-surface"><Icon className="size-[18px] text-muted" /><span className="flex-1">{label}</span><ChevronRight className="size-4 text-faint" /></Link></li>
          ))}
        </ul>
      </Card>
      <Button variant="secondary" className="w-full" icon={LogOut} onClick={async () => { await logout(); router.replace("/login"); }}>Sign out</Button>
    </div>
  );
}
