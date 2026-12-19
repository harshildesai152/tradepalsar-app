"use client";

import { useEffect, useState } from "react";
import { ShieldCheck, UserPlus } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import InviteModal from "@/components/broker/InviteModal";
import NotificationPreferences from "@/components/notifications/Preferences";
import { ChangePassword } from "@/components/shared/AccountForms";
import {
  Alert, Badge, Button, Card, ErrorState, Field, Input, LoadingList, PageHeader, SectionTitle, Select, Table, Tabs, Textarea, Toggle,
} from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { patch, post } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate } from "@/lib/format";
import { useApi } from "@/lib/hooks";

const MODE = {
  disabled: ["neutral", "Off", "You can't publish signals yet. Trade Pulsar enables publishing after reviewing your registration."],
  pilot: ["warn", "Pilot", "You can publish. Signals are labelled Pilot until your registration is verified."],
  live: ["buy", "Live", "Your registration is verified and live publishing is on."],
};

function Workspace({ s, owner, reload }) {
  const toast = useToast();
  const [f, setF] = useState({ name: s.name, contact_email: s.contact_email || "", contact_phone: s.contact_phone || "", default_risk_disclosure: s.default_risk_disclosure });
  const [busy, setBusy] = useState(false);
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await patch("/api/broker/settings", { ...f, contact_email: f.contact_email || null, contact_phone: f.contact_phone || null });
      toast("Settings saved.");
      reload(true);
    } catch (e2) {
      toast(e2.message, "error");
    } finally {
      setBusy(false);
    }
  }
  const [tone, label, text] = MODE[s.publishing_mode];
  return (
    <div className="space-y-5">
      <Card>
        <SectionTitle title="Plan and publishing" />
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-muted">Plan</dt><dd className="font-medium capitalize">{s.plan} · {s.subscription_status.replace("_", " ")}</dd></div>
          <div><dt className="text-muted">Client seats</dt><dd className="font-medium">{s.max_clients}</dd></div>
          <div><dt className="text-muted">Renews</dt><dd className="font-medium">{s.subscription_renews_on ? fmtDate(s.subscription_renews_on) : "—"}</dd></div>
        </dl>
        <div className="mt-4 flex items-start gap-3 rounded-md bg-surface p-3"><Badge tone={tone}>Publishing: {label}</Badge><p className="text-[13px] text-ink-2">{text}</p></div>
      </Card>
      <Card>
        <SectionTitle title="Workspace details" subtitle={owner ? null : "Only the workspace owner can change these."} />
        <form onSubmit={save} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Business name"><Input value={f.name} disabled={!owner} onChange={(e) => setF((x) => ({ ...x, name: e.target.value }))} /></Field>
            <Field label="Contact email"><Input type="email" value={f.contact_email} disabled={!owner} onChange={(e) => setF((x) => ({ ...x, contact_email: e.target.value }))} /></Field>
            <Field label="Contact phone"><Input value={f.contact_phone} disabled={!owner} onChange={(e) => setF((x) => ({ ...x, contact_phone: e.target.value }))} /></Field>
          </div>
          <Field label="Default risk disclosure" hint="Shown with every signal unless you write a specific one.">
            <Textarea value={f.default_risk_disclosure} disabled={!owner} onChange={(e) => setF((x) => ({ ...x, default_risk_disclosure: e.target.value }))} />
          </Field>
          {owner && <Button type="submit" loading={busy}>Save changes</Button>}
        </form>
      </Card>
    </div>
  );
}

function Registration({ s, owner, reload }) {
  const toast = useToast();
  const [f, setF] = useState({ registration_type: "SEBI_RA", registration_number: "", holder_name: s.name, valid_until: "" });
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await post("/api/broker/authorizations", { ...f, valid_until: f.valid_until || null });
      toast("Registration submitted for review.");
      reload(true);
    } catch (e2) {
      toast(e2.message, "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-5">
      <Alert tone="info">Trade Pulsar verifies your securities-advice registration before turning on live publishing. You are responsible for holding the registrations the law requires.</Alert>
      <Table rows={s.authorizations} empty={<Card><p className="py-4 text-center text-sm text-muted">No registration submitted yet.</p></Card>} columns={[
        { key: "t", label: "Type", render: (a) => a.registration_type.replace("_", " ") },
        { key: "n", label: "Number", render: (a) => <span className="num">{a.registration_number || "—"}</span> },
        { key: "s", label: "Status", render: (a) => <Badge tone={a.status === "verified" ? "buy" : a.status === "rejected" ? "sell" : "warn"}>{a.status}</Badge> },
        { key: "r", label: "Review note", render: (a) => a.review_notes || <span className="text-faint">—</span> },
      ]} />
      {owner && (
        <Card>
          <SectionTitle title="Submit a registration" />
          <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
            <Field label="Type"><Select value={f.registration_type} onChange={(e) => setF((x) => ({ ...x, registration_type: e.target.value }))}>
              <option value="SEBI_RA">SEBI Research Analyst</option><option value="SEBI_IA">SEBI Investment Adviser</option><option value="OTHER">Other</option>
            </Select></Field>
            <Field label="Registration number" required><Input required minLength={3} value={f.registration_number} onChange={(e) => setF((x) => ({ ...x, registration_number: e.target.value }))} /></Field>
            <Field label="Registered holder name" required><Input required value={f.holder_name} onChange={(e) => setF((x) => ({ ...x, holder_name: e.target.value }))} /></Field>
            <Field label="Valid until"><Input type="date" value={f.valid_until} onChange={(e) => setF((x) => ({ ...x, valid_until: e.target.value }))} /></Field>
            <div className="sm:col-span-2"><Button type="submit" icon={ShieldCheck} loading={busy}>Submit for review</Button></div>
          </form>
        </Card>
      )}
    </div>
  );
}

function Team({ owner }) {
  const toast = useToast();
  const { data, error, loading, reload } = useApi("/api/broker/team");
  const [invite, setInvite] = useState(false);
  if (loading) return <LoadingList rows={2} />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  async function update(u, body) {
    try {
      await patch(`/api/broker/team/${u.id}`, body);
      toast("Team member updated.");
      reload(true);
    } catch (e) {
      toast(e.message, "error");
    }
  }
  return (
    <div className="space-y-4">
      {owner && <Button icon={UserPlus} onClick={() => setInvite(true)}>Invite team member</Button>}
      <Card padded={false}>
        <ul className="divide-y divide-line">
          {data.map((u) => (
            <li key={u.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
              <div className="flex-1">
                <div className="flex items-center gap-2"><span className="font-medium">{u.full_name}</span><Badge tone={u.role === "owner" ? "brand" : "neutral"}>{u.role}</Badge>{u.status !== "active" && <Badge>paused</Badge>}</div>
                <div className="text-[12.5px] text-muted">{u.email} · two-factor {u.mfa_enabled ? "on" : "off"}</div>
              </div>
              {owner && u.role === "staff" && (
                <div className="flex items-center gap-4">
                  <div className="w-48"><Toggle checked={u.can_publish} onChange={(v) => update(u, { can_publish: v })} label="Can publish" /></div>
                  <Button size="sm" variant="ghost" onClick={() => update(u, { status: u.status === "active" ? "suspended" : "active" })}>{u.status === "active" ? "Pause" : "Reactivate"}</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </Card>
      <InviteModal open={invite} onClose={() => { setInvite(false); reload(true); }} role="staff" />
    </div>
  );
}

function Inner() {
  const { me } = useAuth();
  const owner = me.member_role === "owner";
  const [tab, setTab] = useState("workspace");
  const { data, error, loading, reload } = useApi("/api/broker/settings");
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t) setTab(t);
  }, []);
  return (
    <>
      <PageHeader title="Settings" />
      <Tabs className="mb-5" value={tab} onChange={setTab} tabs={[
        { value: "workspace", label: "Workspace" }, { value: "registration", label: "Registration" }, { value: "team", label: "Team" },
        { value: "notifications", label: "Notifications" }, { value: "security", label: "Security" },
      ]} />
      {tab === "team" ? <Team owner={owner} /> : tab === "notifications" ? <NotificationPreferences /> : tab === "security" ? (
        <div className="space-y-5">
          <Alert tone={me.user.mfa_enabled ? "success" : "warn"}>Two-factor authentication is {me.user.mfa_enabled ? "on" : "off"} for your account.</Alert>
          <ChangePassword />
        </div>
      ) : loading ? <LoadingList rows={3} /> : error ? <ErrorState error={error} onRetry={reload} /> :
        tab === "registration" ? <Registration s={data} owner={owner} reload={reload} /> : <Workspace key={data.name} s={data} owner={owner} reload={reload} />}
    </>
  );
}

export default function SettingsPage() {
  return <AppShell roles={["broker"]}><Inner /></AppShell>;
}
