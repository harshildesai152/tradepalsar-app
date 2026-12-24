"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import AuthLayout from "@/components/shell/AuthLayout";
import PasswordFields from "@/components/shell/PasswordFields";
import { Alert, Button, Skeleton } from "@/components/ui";
import { get, post } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export default function ResetPage() {
  const { token } = useParams();
  const { me, logout } = useAuth();
  const [account, setAccount] = useState(null);
  const [ended, setEnded] = useState(null);
  const [f, setF] = useState({ password: "", again: "" });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    get(`/api/auth/password/reset/${encodeURIComponent(token)}`).then(setAccount).catch(setEnded);
  }, [token]);

  async function submit(e) {
    e.preventDefault();
    setError(f.password === f.again ? null : { message: "The two passwords are not the same." });
    if (f.password !== f.again) return;
    setBusy(true);
    try {
      await post("/api/auth/password/reset", { token: decodeURIComponent(token), new_password: f.password });
      if (me) await logout(); // the reset ended every session, this one too
      setDone(true);
    } catch (err) {
      if (err.code === "LINK_INVALID") setEnded(err);
      else setError(err);
    } finally {
      setBusy(false);
    }
  }

  const signIn = <Link href="/login"><Button size="lg" className="w-full">Sign in</Button></Link>;
  if (done) {
    return <AuthLayout title="Your password is changed"><p className="mb-6 text-sm leading-relaxed text-ink-2">Every device was signed out. Sign in with the new password.</p>{signIn}</AuthLayout>;
  }
  if (ended) {
    return (
      <AuthLayout title="This link no longer works" footer={<Link href="/login" className="font-semibold text-brand-600">Back to sign in</Link>}>
        <Alert tone="warn">{ended.message}</Alert>
        {ended.code === "LINK_INVALID" && <Link href="/forgot"><Button size="lg" className="mt-4 w-full">Ask for a new link</Button></Link>}
      </AuthLayout>
    );
  }
  if (!account) return <AuthLayout title="Checking your link"><div className="space-y-3"><Skeleton className="h-10" /><Skeleton className="h-10" /></div></AuthLayout>;
  return (
    <AuthLayout title="Choose a new password" subtitle={`For ${account.email}`}>
      <form onSubmit={submit} className="space-y-4">
        {error && error.code !== "WEAK_PASSWORD" && <Alert tone="danger">{error.message}</Alert>}
        <PasswordFields value={f} onChange={setF} error={error?.code === "WEAK_PASSWORD" ? error.message : null} />
        <Button type="submit" className="w-full" size="lg" loading={busy}>Save the new password</Button>
      </form>
    </AuthLayout>
  );
}
