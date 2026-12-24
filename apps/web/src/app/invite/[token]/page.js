"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import AgreeTerms from "@/components/shell/AgreeTerms";
import AuthLayout from "@/components/shell/AuthLayout";
import { PASSWORD_HINT } from "@/components/shell/PasswordFields";
import { Alert, Button, Checkbox, Field, Input, Skeleton } from "@/components/ui";
import { get, post } from "@/lib/api";
import { homeFor, useAuth } from "@/lib/auth";

export default function InvitePage() {
  const { token } = useParams();
  const router = useRouter();
  const { acceptTokens } = useAuth();
  const [invite, setInvite] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [f, setF] = useState({ full_name: "", phone: "", password: "", accept_terms: false, accept_risk_disclosure: false });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    get(`/api/auth/invitations/${encodeURIComponent(token)}`)
      .then((d) => { setInvite(d); setF((x) => ({ ...x, full_name: d.full_name })); })
      .catch(setLoadError);
  }, [token]);

  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data = await post(`/api/auth/invitations/${encodeURIComponent(token)}/accept`, { ...f, phone: f.phone || null });
      const who = await acceptTokens(data);
      router.replace(homeFor(who));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  if (loadError) {
    return <AuthLayout title="Invitation unavailable"><Alert tone="warn">{loadError.message}</Alert></AuthLayout>;
  }
  if (!invite) {
    return <AuthLayout title="Loading invitation…"><div className="space-y-3"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-24" /></div></AuthLayout>;
  }
  const staff = invite.role === "staff";
  return (
    <AuthLayout wide title={`Join ${invite.broker_name} on Trade Pulsar`}
      subtitle={staff ? "Create your account to work in this AP's team." : "Create your account to see your AP's trades and to chat with them."}>
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert tone="danger">{error.message}</Alert>}
        <Field label="Email"><Input value={invite.email} disabled /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" required htmlFor="n"><Input id="n" required value={f.full_name} onChange={set("full_name")} autoComplete="name" /></Field>
          <Field label="Phone" htmlFor="p"><Input id="p" type="tel" value={f.phone} onChange={set("phone")} autoComplete="tel" /></Field>
        </div>
        <Field label="Create a password" required htmlFor="pw" hint={PASSWORD_HINT}
          error={error?.code === "WEAK_PASSWORD" ? error.message : null}>
          <Input id="pw" type="password" required minLength={10} value={f.password} onChange={set("password")} autoComplete="new-password" />
        </Field>
        <div className="rounded-md border border-line bg-surface p-4">
          <p className="text-[13px] font-semibold text-ink">Risk disclosure</p>
          <p className="mt-1.5 max-h-36 overflow-y-auto text-[13px] leading-relaxed text-ink-2 scrollbar-thin">{invite.risk_disclosure}</p>
        </div>
        <Checkbox checked={f.accept_risk_disclosure} onChange={set("accept_risk_disclosure")}
          label="I have read and understood the risk disclosure." />
        <Checkbox checked={f.accept_terms} onChange={set("accept_terms")} label={<AgreeTerms />}
          description="Trade Pulsar never asks for your trading password, OTP or money." />
        <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!f.accept_terms || !f.accept_risk_disclosure}>
          Create account
        </Button>
      </form>
    </AuthLayout>
  );
}
