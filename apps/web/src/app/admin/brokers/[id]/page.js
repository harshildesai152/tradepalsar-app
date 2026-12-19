"use client";

import Link from "next/link";
import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, MessageSquare } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import {
  Alert, Badge, Button, Card, ConfirmDialog, ErrorState, Field, Input, LoadingList, SectionTitle, Select, Table, Textarea, Toggle,
} from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { patch, post, put } from "@/lib/api";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";

const TENANT_TONE = { active: "buy", pending: "warn", suspended: "sell", rejected: "neutral" };
const MODE_TEXT = {
  disabled: "Publishing off. The sub-broker can't send signals.",
  pilot: "Pilot. They can publish; every signal is labelled Pilot.",
  live: "Live. Allowed only with a verified, unexpired registration.",
};

function Subscription({ t, reload }) {
  const toast = useToast();
  const [f, setF] = useState({ plan: t.plan, max_clients: t.max_clients, subscription_status: t.subscription_status, renews_on: t.subscription_renews_on || "" });
  const [busy, setBusy] = useState(false);
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await put(`/api/admin/tenants/${t.id}/subscription`, { ...f, max_clients: Number(f.max_clients), renews_on: f.renews_on || null });
      toast("Subscription updated.");
      reload(true);
    } catch (e2) {
      toast(e2.message, "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <SectionTitle title="Subscription" />
      <form onSubmit={save} className="grid gap-3 sm:grid-cols-4">
        <Field label="Plan"><Input value={f.plan} onChange={(e) => setF((x) => ({ ...x, plan: e.target.value }))} /></Field>
        <Field label="Client seats"><Input type="number" min={1} value={f.max_clients} onChange={(e) => setF((x) => ({ ...x, max_clients: e.target.value }))} /></Field>
        <Field label="Status"><Select value={f.subscription_status} onChange={(e) => setF((x) => ({ ...x, subscription_status: e.target.value }))}>
          {["trial", "active", "past_due", "cancelled"].map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
        </Select></Field>
        <Field label="Renews on"><Input type="date" value={f.renews_on} onChange={(e) => setF((x) => ({ ...x, renews_on: e.target.value }))} /></Field>
        <div className="sm:col-span-4"><Button type="submit" variant="secondary" loading={busy}>Save subscription</Button></div>
      </form>
      {t.subscriptions.length > 0 && (
        <p className="mt-3 text-[12.5px] text-muted">History: {t.subscriptions.map((x) => `${x.plan} · ${x.max_clients} seats · ${x.status} (${fmtDate(x.created_at)})`).join("; ")}</p>
      )}
    </Card>
  );
}

function Inner() {
  const { id } = useParams();
  const router = useRouter();
  const toast = useToast();
  const { data: t, error, loading, reload } = useApi(`/api/admin/tenants/${id}`);
  const [action, setAction] = useState(null); // {status} | {publishing_mode}
  const [reason, setReason] = useState("");
  const [review, setReview] = useState(null); // {auth, status}
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  if (loading) return <LoadingList rows={4} />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  async function apply() {
    setBusy(true);
    try {
      await patch(`/api/admin/tenants/${id}`, { ...action, reason: reason || null });
      toast("Sub-broker updated. The owner has been notified.");
      setAction(null);
      reload(true);
    } catch (e) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  }
  async function doReview() {
    setBusy(true);
    try {
      await post(`/api/admin/authorizations/${review.auth.id}/review`, { status: review.status, review_notes: notes || null });
      toast(review.status === "verified" ? "Registration verified." : "Registration rejected.");
      setReview(null);
      reload(true);
    } catch (e) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  }
  async function message() {
    try {
      const r = await post(`/api/admin/tenants/${id}/conversation`);
      router.push(`/chat/${r.conversation_id}`);
    } catch (e) {
      toast(e.message, "error");
    }
  }
  const needsReason = action && (action.status === "rejected" || action.status === "suspended");

  return (
    <div className="space-y-5">
      <Link href="/admin/brokers" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"><ArrowLeft className="size-4" />Sub-brokers</Link>
      <Card>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center gap-2"><h1 className="font-display text-xl font-semibold">{t.name}</h1><Badge tone={TENANT_TONE[t.status]}>{t.status}</Badge></div>
            <p className="text-sm text-muted">{t.contact_email}{t.contact_phone ? ` · ${t.contact_phone}` : ""}</p>
            <p className="text-[12.5px] text-muted">Applied {fmtDate(t.created_at)}{t.approved_at ? ` · approved ${fmtDate(t.approved_at)}` : ""} · {t.signals_published} signals published · clients {Object.entries(t.clients).map(([k, v]) => `${v} ${k}`).join(", ") || "none"}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {t.status !== "pending" && <Button variant="secondary" size="sm" icon={MessageSquare} onClick={message}>Message owner</Button>}
            {t.status === "pending" && <><Button size="sm" onClick={() => { setReason(""); setAction({ status: "active" }); }}>Approve</Button><Button size="sm" variant="secondary" onClick={() => { setReason(""); setAction({ status: "rejected" }); }}>Reject</Button></>}
            {t.status === "active" && <Button size="sm" variant="danger" onClick={() => { setReason(""); setAction({ status: "suspended" }); }}>Suspend</Button>}
            {(t.status === "suspended" || t.status === "rejected") && <Button size="sm" onClick={() => { setReason(""); setAction({ status: "active" }); }}>Reactivate</Button>}
          </div>
        </div>
      </Card>

      <Card>
        <SectionTitle title="Signal publishing" />
        <div className="grid gap-2 sm:grid-cols-3">
          {["disabled", "pilot", "live"].map((mode) => (
            <button key={mode} type="button" disabled={t.publishing_mode === mode}
              onClick={() => { setReason(""); setAction({ publishing_mode: mode }); }}
              className={`rounded-md border px-3 py-3 text-left text-sm ${t.publishing_mode === mode ? "border-brand-500 bg-brand-50" : "border-line hover:border-line-strong"}`}>
              <div className="font-semibold capitalize">{mode}{t.publishing_mode === mode && " · current"}</div>
              <div className="mt-0.5 text-[12.5px] text-muted">{MODE_TEXT[mode]}</div>
            </button>
          ))}
        </div>
      </Card>

      <Card>
        <SectionTitle title="Publisher registrations" />
        <Table rows={t.authorizations} empty={<p className="py-3 text-sm text-muted">No registration submitted.</p>} columns={[
          { key: "t", label: "Type", render: (a) => a.registration_type.replace("_", " ") },
          { key: "n", label: "Number", render: (a) => <span className="num">{a.registration_number || "—"}</span> },
          { key: "h", label: "Holder", render: (a) => a.holder_name || "—" },
          { key: "v", label: "Valid until", render: (a) => (a.valid_until ? fmtDate(a.valid_until) : "—") },
          { key: "s", label: "Status", render: (a) => <Badge tone={a.status === "verified" ? "buy" : a.status === "rejected" ? "sell" : "warn"}>{a.status}</Badge> },
          { key: "x", label: "", render: (a) => a.status === "pending" && (
            <div className="flex gap-1.5">
              <Button size="sm" onClick={() => { setNotes(""); setReview({ auth: a, status: "verified" }); }}>Verify</Button>
              <Button size="sm" variant="ghost" onClick={() => { setNotes(""); setReview({ auth: a, status: "rejected" }); }}>Reject</Button>
            </div>
          ) },
        ]} />
        <p className="mt-2 text-[12.5px] text-muted">Check the number against the regulator&apos;s public register before verifying.</p>
      </Card>

      <Subscription key={t.plan + t.max_clients} t={t} reload={reload} />

      <Card>
        <SectionTitle title="Team" />
        <ul className="divide-y divide-line">
          {t.team.map((u) => (
            <li key={u.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center">
              <div className="flex-1">
                <div className="flex items-center gap-2"><span className="font-medium">{u.full_name}</span><Badge tone={u.role === "owner" ? "brand" : "neutral"}>{u.role}</Badge></div>
                <div className="text-[12.5px] text-muted">{u.email} · two-factor {u.mfa_enabled ? "on" : "off"}</div>
              </div>
              {u.role === "staff" && <div className="w-48"><Toggle checked={u.can_publish} label="Can publish" onChange={async (v) => {
                try { await patch(`/api/admin/tenants/${id}/members/${u.id}`, { can_publish: v }); toast("Permission updated."); reload(true); } catch (e) { toast(e.message, "error"); }
              }} /></div>}
            </li>
          ))}
        </ul>
      </Card>

      <ConfirmDialog open={!!action} onClose={() => setAction(null)} onConfirm={apply} loading={busy} disabled={needsReason && reason.trim().length < 3}
        tone={action?.status === "suspended" || action?.status === "rejected" ? "danger" : "primary"}
        title={action?.publishing_mode ? `Set publishing to ${action.publishing_mode}?` : action?.status === "active" ? `Activate ${t.name}?` : action?.status === "rejected" ? `Reject ${t.name}?` : `Suspend ${t.name}?`}
        confirmLabel="Confirm">
        <p>{action?.publishing_mode ? MODE_TEXT[action.publishing_mode] : action?.status === "suspended" ? "The team and all their clients lose access until you reactivate the workspace." : action?.status === "rejected" ? "The applicant can't use the workspace." : "The team can sign in and manage clients."}</p>
        {action?.publishing_mode === "live" && <Alert tone="warn" className="mt-3">Confirm a securities-law review has been done before live commercial distribution.</Alert>}
        <Field label={needsReason ? "Reason (required, shared with the owner)" : "Note to the owner (optional)"}>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} className="mt-2 min-h-16" />
        </Field>
      </ConfirmDialog>
      <ConfirmDialog open={!!review} onClose={() => setReview(null)} onConfirm={doReview} loading={busy} tone={review?.status === "rejected" ? "danger" : "primary"}
        title={review?.status === "verified" ? "Verify this registration?" : "Reject this registration?"} confirmLabel={review?.status === "verified" ? "Verify" : "Reject"}>
        <p>{review?.auth.registration_type.replace("_", " ")} <span className="num">{review?.auth.registration_number}</span></p>
        <Field label="Review note"><Input value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-2" /></Field>
      </ConfirmDialog>
      <p className="text-[12px] text-faint">Last loaded {fmtDateTime(new Date().toISOString())}</p>
    </div>
  );
}

export default function BrokerDetailPage() {
  return <AppShell roles={["admin"]} wide><Inner /></AppShell>;
}
