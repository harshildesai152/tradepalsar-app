"use client";

import Link from "next/link";
import { useState } from "react";
import AuthLayout from "@/components/shell/AuthLayout";
import { Alert, Button, Field, Input } from "@/components/ui";
import { post } from "@/lib/api";

export default function ForgotPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post("/api/auth/password/forgot", { email: email.trim() });
      setSent(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const back = <Link href="/login" className="font-semibold text-brand-600">Back to sign in</Link>;
  if (sent) {
    return (
      <AuthLayout title="Check your email" footer={back}>
        <p className="text-sm leading-relaxed text-ink-2">If <b>{email.trim()}</b> has an account, a link to choose a new password is on its way. It works once, for 60 minutes.</p>
        <p className="mt-3 text-sm leading-relaxed text-muted">Nothing there after a few minutes? Look in the spam folder, or <button type="button" className="font-medium text-brand-600" onClick={() => setSent(false)}>try again</button>.</p>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout title="Forgot your password?" subtitle="We send a link to your email address. With it you choose a new password." footer={back}>
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Email" htmlFor="email">
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        </Field>
        <Button type="submit" className="w-full" size="lg" loading={busy}>Send the link</Button>
      </form>
    </AuthLayout>
  );
}
