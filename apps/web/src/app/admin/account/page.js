"use client";

import { useState } from "react";
import { useDo } from "@/components/admin/Forms";
import AppShell from "@/components/shell/AppShell";
import PasswordFields from "@/components/shell/PasswordFields";
import RecoveryCodes from "@/components/shell/RecoveryCodes";
import { Alert, Badge, Button, Card, ErrorState, Field, Input, LoadingList, PageHeader, SectionTitle } from "@/components/ui";
import { post } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { deviceName, relTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";

function Password() {
  const { acceptTokens } = useAuth();
  const [run, busy] = useDo();
  const [old, setOld] = useState("");
  const [f, setF] = useState({ password: "", again: "" });
  const [error, setError] = useState(null);
  const save = async (e) => {
    e.preventDefault();
    setError(f.password === f.again ? null : "The two new passwords are not the same.");
    if (f.password !== f.again) return;
    const r = await run(() => post("/api/auth/password", { current_password: old, new_password: f.password }), "Password changed. Other devices were signed out.");
    if (!r) return;
    await acceptTokens(r).catch(() => {});
    setOld("");
    setF({ password: "", again: "" });
  };
  return (
    <Card>
      <SectionTitle title="Password" />
      <form onSubmit={save} className="space-y-4">
        <Field label="Current password" required htmlFor="old"><Input id="old" type="password" required autoComplete="current-password" value={old} onChange={(e) => setOld(e.target.value)} /></Field>
        <PasswordFields value={f} onChange={setF} error={error} />
        <Button type="submit" variant="secondary" loading={busy}>Change password</Button>
      </form>
    </Card>
  );
}

function Codes() {
  const { me, loadMe } = useAuth();
  const [run, busy] = useDo();
  const [password, setPassword] = useState("");
  const [codes, setCodes] = useState(null);
  const make = async (e) => {
    e.preventDefault();
    const r = await run(() => post("/api/auth/mfa/recovery-codes", { password }));
    if (!r) return;
    setCodes(r.recovery_codes);
    setPassword("");
    loadMe().catch(() => {});
  };
  return (
    <Card>
      <SectionTitle title="Recovery codes" subtitle={`${me.user.recovery_codes_left} left. One of them lets you in if you lose your phone.`} />
      {codes ? <><Alert tone="warn" className="mb-3">Save these now. They are not shown again, and older codes no longer work.</Alert><RecoveryCodes codes={codes} /></> : (
        <form onSubmit={make} className="space-y-4">
          <Field label="Your password" required htmlFor="cpw"><Input id="cpw" type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <Button type="submit" variant="secondary" loading={busy}>Make new codes</Button>
        </form>
      )}
    </Card>
  );
}

function Devices() {
  const { acceptTokens } = useAuth();
  const { data, error, loading, reload } = useApi("/api/auth/sessions");
  const [run, busy] = useDo();
  const end = async () => {
    const r = await run(() => post("/api/auth/sessions/end-others"), "Every other device was signed out.");
    if (r) { await acceptTokens(r).catch(() => {}); reload(true); }
  };
  return (
    <Card>
      <SectionTitle title="Where you are signed in" action={data?.length > 1 && <Button size="sm" variant="secondary" loading={busy} onClick={end}>Sign out the others</Button>} />
      {loading ? <LoadingList rows={1} /> : error ? <ErrorState error={error} onRetry={reload} /> : (
        <ul className="divide-y divide-line">
          {data.map((x) => <li key={x.id} className="flex items-center gap-3 py-2.5 text-sm"><span className="min-w-0 flex-1"><span className="block truncate">{deviceName(x.user_agent || undefined)}</span><span className="block text-[12.5px] text-muted">{relTime(x.last_used)}, from {x.ip}</span></span>{x.here && <Badge tone="brand">This device</Badge>}</li>)}
        </ul>
      )}
    </Card>
  );
}

export default function AccountPage() {
  return (
    <AppShell>
      <PageHeader title="My account" />
      <div className="grid items-start gap-5 lg:grid-cols-2"><Password /><div className="min-w-0 space-y-5"><Codes /><Devices /></div></div>
    </AppShell>
  );
}
