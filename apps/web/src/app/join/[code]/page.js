"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import AgreeTerms from "@/components/shell/AgreeTerms";
import AuthLayout from "@/components/shell/AuthLayout";
import { PASSWORD_HINT } from "@/components/shell/PasswordFields";
import { Alert, Button, Checkbox, Field, Input, Skeleton } from "@/components/ui";
import { get, post } from "@/lib/api";
import { homeFor, useAuth } from "@/lib/auth";

export default function JoinWithCodePage() {
  const { code } = useParams();
  const router = useRouter();
  const { acceptTokens } = useAuth();
  const [ap, setAp] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [f, setF] = useState({ full_name: "", email: "", phone: "", password: "", accept_terms: false, accept_risk_disclosure: false });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    get(`/api/auth/join/${encodeURIComponent(code)}`).then(setAp).catch(setLoadError);
  }, [code]);

  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const who = await acceptTokens(await post("/api/auth/join", { ...f, code: decodeURIComponent(code), phone: f.phone || null }));
      router.replace(homeFor(who));
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  if (loadError) {
    return <AuthLayout title="Code not accepted" footer={<Link href="/join" className="font-semibold text-brand-600">Enter another code</Link>}><Alert tone="warn">{loadError.message}</Alert></AuthLayout>;
  }
  if (!ap) return <AuthLayout title="Checking your code"><div className="space-y-3"><Skeleton className="h-10" /><Skeleton className="h-24" /></div></AuthLayout>;
  return (
    <AuthLayout wide title={`Connect to ${ap.ap_name}`} subtitle={[ap.stockbroker && `Broker: ${ap.stockbroker}`, ap.reg_no && `AP registration: ${ap.reg_no}`].filter(Boolean).join(". ")}
      footer={<>Already have an account? <Link href="/login" className="font-semibold text-brand-600">Sign in</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert tone="danger">{error.message}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" required htmlFor="n"><Input id="n" required minLength={2} value={f.full_name} onChange={set("full_name")} autoComplete="name" /></Field>
          <Field label="Phone" htmlFor="p"><Input id="p" type="tel" value={f.phone} onChange={set("phone")} autoComplete="tel" /></Field>
        </div>
        <Field label="Email" required htmlFor="e"><Input id="e" type="email" required value={f.email} onChange={set("email")} autoComplete="email" /></Field>
        <Field label="Create a password" required htmlFor="pw" hint={PASSWORD_HINT}>
          <Input id="pw" type="password" required minLength={10} value={f.password} onChange={set("password")} autoComplete="new-password" />
        </Field>
        <div className="rounded-md border border-line bg-surface p-4">
          <p className="text-[13px] font-semibold text-ink">Risk disclosure</p>
          <p className="mt-1.5 max-h-36 overflow-y-auto text-[13px] leading-relaxed text-ink-2 scrollbar-thin">{ap.risk_disclosure}</p>
        </div>
        <Checkbox checked={f.accept_risk_disclosure} onChange={set("accept_risk_disclosure")} label="I have read and understood the risk disclosure." />
        <Checkbox checked={f.accept_terms} onChange={set("accept_terms")} label={<AgreeTerms />}
          description="Trade Pulsar never asks for your trading password, OTP or money." />
        <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!f.accept_terms || !f.accept_risk_disclosure}>Send request</Button>
        <p className="text-center text-[12.5px] text-muted">{ap.ap_name} approves new clients before they can see anything.</p>
      </form>
    </AuthLayout>
  );
}
