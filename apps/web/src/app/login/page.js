"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AuthLayout from "@/components/shell/AuthLayout";
import { Alert, Button, Field, Input } from "@/components/ui";
import { post } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { afterSignIn } from "@/lib/next";

export default function LoginPage() {
  const { me, ready, acceptTokens } = useAuth();
  const router = useRouter();
  const [step, setStep] = useState("password"); // password | code | recovery
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [mfaToken, setMfaToken] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (ready && me) router.replace(afterSignIn(me));
  }, [ready, me, router]);

  const show = (next) => { setStep(next); setCode(""); setError(null); };

  async function submitPassword(e) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const data = await post("/api/auth/login", { email: email.trim(), password });
      if (!data.mfa_required) return await acceptTokens(data);
      setMfaToken(data.mfa_token);
      show("code");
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
      await acceptTokens(await post("/api/auth/mfa/verify", { mfa_token: mfaToken, code: code.trim() }));
    } catch (err) {
      if (err.code === "MFA_TOKEN_INVALID") show("password");
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (step !== "password") {
    const recovery = step === "recovery";
    const typed = code.replace(/[\s-]/g, "").length;
    return (
      <AuthLayout title="Two-factor verification" subtitle={recovery ? "Enter one of the recovery codes you saved. Each one works once." : "Enter the 6-digit code from your authenticator app."}>
        <form onSubmit={submitCode} className="space-y-4">
          {error && <Alert tone="danger">{error}</Alert>}
          <Field label={recovery ? "Recovery code" : "Authentication code"} htmlFor="code">
            {recovery
              ? <Input key="recovery" id="code" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={13} autoFocus value={code} onChange={(e) => setCode(e.target.value)} className="num text-lg uppercase tracking-[0.12em]" placeholder="ABCDE-23456" />
              : <Input key="code" id="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]*" maxLength={7} autoFocus value={code} onChange={(e) => setCode(e.target.value)} className="num text-lg tracking-[0.3em]" placeholder="000000" />}
          </Field>
          <Button type="submit" className="w-full" size="lg" loading={busy} disabled={typed !== (recovery ? 10 : 6)}>Verify</Button>
          <button type="button" onClick={() => show(recovery ? "code" : "recovery")} className="w-full text-center text-sm font-medium text-brand-600 hover:text-brand-700">{recovery ? "Use the authenticator app" : "I can't use my phone: enter a recovery code"}</button>
          <button type="button" onClick={() => show("password")} className="w-full text-center text-sm text-muted hover:text-ink">Use a different account</button>
        </form>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Sign in to Trade Pulsar" subtitle="For Authorised Persons and their clients."
      footer={<><p>New here as an AP? <Link href="/apply" className="font-semibold text-brand-600">Create your workspace</Link></p><p className="mt-1.5">Client with a code from your AP? <Link href="/join" className="font-semibold text-brand-600">Connect</Link></p></>}>
      <form onSubmit={submitPassword} className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Email" htmlFor="email">
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        </Field>
        <Field label="Password" htmlFor="password">
          <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" className="w-full" size="lg" loading={busy}>Sign in</Button>
        <p className="text-center"><Link href="/forgot" className="text-sm font-medium text-brand-600 hover:text-brand-700">Forgot your password?</Link></p>
      </form>
    </AuthLayout>
  );
}
