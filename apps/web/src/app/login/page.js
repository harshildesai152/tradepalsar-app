"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AuthLayout from "@/components/shell/AuthLayout";
import { Alert, Button, Field, Input } from "@/components/ui";
import { post } from "@/lib/api";
import { homeFor, useAuth } from "@/lib/auth";

export default function LoginPage() {
  const { me, ready, acceptTokens } = useAuth();
  const router = useRouter();
  const [step, setStep] = useState("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [mfaToken, setMfaToken] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (ready && me) router.replace(homeFor(me));
  }, [ready, me, router]);

  async function submitPassword(e) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const data = await post("/api/auth/login", { email, password });
      if (data.mfa_required) {
        setMfaToken(data.mfa_token);
        setStep("mfa");
      } else {
        const who = await acceptTokens(data);
        router.replace(homeFor(who));
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const data = await post("/api/auth/mfa/verify", { mfa_token: mfaToken, code });
      const who = await acceptTokens(data);
      router.replace(homeFor(who));
    } catch (err) {
      setError(err.message);
      if (err.code === "MFA_TOKEN_INVALID") setStep("password");
    } finally {
      setBusy(false);
    }
  }

  if (step === "mfa") {
    return (
      <AuthLayout title="Two-factor verification" subtitle="Enter the 6-digit code from your authenticator app.">
        <form onSubmit={submitCode} className="space-y-4">
          {error && <Alert tone="danger">{error}</Alert>}
          <Field label="Authentication code" htmlFor="code">
            <Input id="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]*" maxLength={7} autoFocus
              value={code} onChange={(e) => setCode(e.target.value)} className="num text-lg tracking-[0.3em]" placeholder="000000" />
          </Field>
          <Button type="submit" className="w-full" size="lg" loading={busy} disabled={code.replace(/\s/g, "").length !== 6}>Verify</Button>
          <button type="button" onClick={() => setStep("password")} className="w-full text-center text-sm text-muted hover:text-ink">Use a different account</button>
        </form>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Sign in to Trade Pulsar" subtitle="Welcome back."
      footer={<>New sub-broker? <Link href="/apply" className="font-semibold text-brand-600">Apply here</Link>. Clients join by invitation.</>}>
      <form onSubmit={submitPassword} className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Email" htmlFor="email">
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        </Field>
        <Field label="Password" htmlFor="password">
          <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" className="w-full" size="lg" loading={busy}>Sign in</Button>
      </form>
    </AuthLayout>
  );
}
