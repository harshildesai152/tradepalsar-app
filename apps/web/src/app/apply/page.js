"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import AgreeTerms from "@/components/shell/AgreeTerms";
import AuthLayout from "@/components/shell/AuthLayout";
import { PASSWORD_HINT } from "@/components/shell/PasswordFields";
import { Alert, Button, Checkbox, Field, Input } from "@/components/ui";
import { post } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export default function ApplyPage() {
  const router = useRouter();
  const { acceptTokens } = useAuth();
  const [f, setF] = useState({ full_name: "", email: "", phone: "", password: "", business_name: "", accept_terms: false });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await post("/api/auth/broker-application", { ...f, email: f.email.trim(), phone: f.phone || null });
      await acceptTokens(await post("/api/auth/login", { email: f.email.trim(), password: f.password }));
      router.replace("/mfa");
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <AuthLayout wide title="Create your AP workspace" subtitle="For Authorised Persons registered with the exchange under a stockbroker."
      footer={<>Already have an account? <Link href="/login" className="font-semibold text-brand-600">Sign in</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        {error && error.code !== "WEAK_PASSWORD" && <Alert tone="danger">{error.message}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Your full name" required htmlFor="n"><Input id="n" required minLength={2} maxLength={120} value={f.full_name} onChange={set("full_name")} autoComplete="name" /></Field>
          <Field label="Business name" required htmlFor="b" hint="Your clients see this name."><Input id="b" required minLength={2} maxLength={120} value={f.business_name} onChange={set("business_name")} autoComplete="organization" /></Field>
          <Field label="Email" required htmlFor="e"><Input id="e" type="email" required value={f.email} onChange={set("email")} autoComplete="email" /></Field>
          <Field label="Phone" htmlFor="p"><Input id="p" type="tel" maxLength={32} value={f.phone} onChange={set("phone")} autoComplete="tel" /></Field>
        </div>
        <Field label="Password" required htmlFor="pw" hint={PASSWORD_HINT} error={error?.code === "WEAK_PASSWORD" ? error.message : null}>
          <Input id="pw" type="password" required minLength={10} maxLength={128} value={f.password} onChange={set("password")} autoComplete="new-password" />
        </Field>
        <div className="rounded-md border border-line bg-surface p-4 text-[13px] leading-relaxed text-ink-2">
          <p className="font-semibold text-ink">What happens next</p>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5">
            <li>Turn on two-factor sign-in with an app on your phone.</li>
            <li>Send your identity, PAN, exchange and broker documents.</li>
            <li>After a reviewer approves them you can invite clients and publish trades.</li>
          </ol>
        </div>
        <Checkbox checked={f.accept_terms} onChange={set("accept_terms")} label={<AgreeTerms />}
          description="You are responsible for every trade you publish and for the registrations and approvals the law requires." />
        <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!f.accept_terms}>Create workspace</Button>
      </form>
    </AuthLayout>
  );
}
