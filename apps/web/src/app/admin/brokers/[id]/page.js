"use client";

import Link from "next/link";
import { useState } from "react";
import { useParams } from "next/navigation";
import { ArrowLeft, MessageSquare, ShieldCheck } from "lucide-react";
import { MessageTeam, TENANT_TONE, useDo } from "@/components/admin/Forms";
import AppShell from "@/components/shell/AppShell";
import { Badge, Button, Card, ConfirmDialog, ErrorState, Field, Input, LoadingList, SectionTitle, Select, Textarea } from "@/components/ui";
import { patch, put } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import { useApi } from "@/lib/hooks";

const MODES = {
  disabled: ["Off", "The AP can't publish trades."],
  pilot: ["Pilot", "The AP can publish. Every trade is marked as a pilot."],
  live: ["Live", "Only with a verified broker approval or an RA registration."],
};
const STATUS_ASK = {
  active: ["Activate", "The team can work and their clients get access."],
  suspended: ["Suspend", "The team and all their clients lose access until you activate the workspace again."],
  rejected: ["Reject", "The applicant can't use the workspace."],
};

function Subscription({ t, reload }) {
  const [f, setF] = useState({ plan: t.plan, max_clients: t.max_clients, subscription_status: t.subscription_status, renews_on: t.subscription_renews_on || "" });
  const [run, busy] = useDo();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async (e) => {
    e.preventDefault();
    if (await run(() => put(`/api/admin/tenants/${t.id}/subscription`, { ...f, max_clients: Number(f.max_clients), renews_on: f.renews_on || null }), "Plan saved.")) reload(true);
  };
  return (
    <Card>
      <SectionTitle title="Plan" />
      <form onSubmit={save} className="grid gap-3 sm:grid-cols-4">
        <Field label="Name" htmlFor="pl"><Input id="pl" required minLength={2} maxLength={32} value={f.plan} onChange={set("plan")} /></Field>
        <Field label="Clients allowed" htmlFor="mc"><Input id="mc" type="number" required min={1} max={100000} value={f.max_clients} onChange={set("max_clients")} /></Field>
        <Field label="Status" htmlFor="ss"><Select id="ss" value={f.subscription_status} onChange={set("subscription_status")}>{["trial", "active", "past_due", "cancelled"].map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}</Select></Field>
        <Field label="Renews on" htmlFor="ro"><Input id="ro" type="date" value={f.renews_on} onChange={set("renews_on")} /></Field>
        <div className="sm:col-span-4"><Button type="submit" variant="secondary" loading={busy}>Save plan</Button></div>
      </form>
      {t.subscriptions.length > 0 && <p className="mt-3 text-[12.5px] text-muted">Before: {t.subscriptions.map((x) => `${x.plan}, ${x.max_clients} clients, ${x.status} (${fmtDate(x.created_at)})`).join("; ")}</p>}
    </Card>
  );
}

function Inner() {
  const { id } = useParams();
  const { data: t, error, loading, reload } = useApi(`/api/admin/tenants/${id}`);
  const [ask, setAsk] = useState(null); // { status } | { publishing_mode }
  const [reason, setReason] = useState("");
  const [writing, setWriting] = useState(false);
  const [run, busy] = useDo();
  if (loading) return <LoadingList rows={4} />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const open = (next) => { setReason(""); setAsk(next); };
  const apply = async () => {
    if (await run(() => patch(`/api/admin/tenants/${id}`, { ...ask, reason: reason.trim() || null }), "Saved. The AP was told.")) { setAsk(null); reload(true); }
  };
  const mustExplain = ask?.status === "rejected" || ask?.status === "suspended";
  const [verb, text] = ask?.status ? STATUS_ASK[ask.status] : ask ? [`Set publishing to ${MODES[ask.publishing_mode][0].toLowerCase()}`, MODES[ask.publishing_mode][1]] : ["", ""];
  const clients = Object.entries(t.clients).map(([k, v]) => `${v} ${k}`).join(", ");
  return (
    <div className="space-y-5">
      <Link href="/admin/brokers" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"><ArrowLeft className="size-4" aria-hidden />All APs</Link>
      <Card>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center gap-2"><h1 className="font-display text-xl font-semibold">{t.name}</h1><Badge tone={TENANT_TONE[t.status]}>{t.status}</Badge></div>
            <p className="text-sm text-muted">{t.contact_email}{t.contact_phone && `, ${t.contact_phone}`}</p>
            <p className="text-[12.5px] text-muted">Applied {fmtDate(t.created_at)}{t.approved_at && `, approved ${fmtDate(t.approved_at)}`}. {t.trades_published} {t.trades_published === 1 ? "trade" : "trades"} published. Clients: {clients || "none"}.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/admin/verification"><Button variant="secondary" size="sm" icon={ShieldCheck}>Documents</Button></Link>
            <Button variant="secondary" size="sm" icon={MessageSquare} onClick={() => setWriting(true)}>Message</Button>
            {t.status !== "active" && <Button size="sm" onClick={() => open({ status: "active" })}>{t.status === "pending" ? "Approve" : "Activate"}</Button>}
            {t.status === "pending" && <Button size="sm" variant="secondary" onClick={() => open({ status: "rejected" })}>Reject</Button>}
            {t.status === "active" && <Button size="sm" variant="danger" onClick={() => open({ status: "suspended" })}>Suspend</Button>}
          </div>
        </div>
      </Card>

      <Card>
        <SectionTitle title="Publishing trades" />
        <div className="grid gap-2 sm:grid-cols-3">
          {Object.entries(MODES).map(([mode, [label, note]]) => {
            const on = t.publishing_mode === mode;
            return (
              <button key={mode} type="button" disabled={on} onClick={() => open({ publishing_mode: mode })} className={`rounded-md border px-3 py-3 text-left text-sm ${on ? "border-brand-500 bg-brand-50" : "border-line hover:border-line-strong"}`}>
                <span className="block font-semibold">{label}{on && " (now)"}</span><span className="mt-0.5 block text-[12.5px] text-muted">{note}</span>
              </button>
            );
          })}
        </div>
      </Card>

      <Subscription key={`${t.plan}${t.max_clients}${t.subscription_status}`} t={t} reload={reload} />

      <Card>
        <SectionTitle title="Team" subtitle="The owner manages the team in the AP app." />
        <ul className="divide-y divide-line">
          {t.team.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
              <div className="min-w-0 flex-1"><span className="font-medium">{u.full_name}</span><span className="block text-[12.5px] text-muted">{u.email}</span></div>
              <Badge tone={u.role === "owner" ? "brand" : "neutral"}>{u.role}</Badge>
              {u.status !== "active" && <Badge tone="sell">removed</Badge>}
              {u.role === "staff" && u.status === "active" && <Badge>{u.can_publish ? "can publish" : "can't publish"}</Badge>}
              <Badge tone={u.mfa_enabled ? "buy" : "warn"}>2FA {u.mfa_enabled ? "on" : "off"}</Badge>
              <Link href={`/admin/users?q=${encodeURIComponent(u.email)}`} className="text-[13px] font-semibold text-brand-600">Account</Link>
            </li>
          ))}
        </ul>
      </Card>

      <ConfirmDialog open={Boolean(ask)} onClose={() => setAsk(null)} onConfirm={apply} loading={busy} disabled={mustExplain && reason.trim().length < 3} tone={mustExplain ? "danger" : "primary"} title={`${verb}?`} confirmLabel={verb}>
        <p>{text}</p>
        {ask?.publishing_mode === "live" && <p className="mt-2">Check first that the stockbroker agreed in writing and that a securities lawyer has reviewed the platform.</p>}
        <Field label={mustExplain ? "Reason (the AP sees it)" : "Note to the AP (optional)"} htmlFor="why"><Textarea id="why" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-2 min-h-16" /></Field>
      </ConfirmDialog>
      {writing && <MessageTeam tenant={t} onClose={() => setWriting(false)} />}
    </div>
  );
}

export default function BrokerDetailPage() {
  return <AppShell><Inner /></AppShell>;
}
