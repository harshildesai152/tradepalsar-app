"use client";

import Link from "next/link";
import { useState } from "react";
import { useParams } from "next/navigation";
import AuthLayout from "@/components/shell/AuthLayout";
import { Alert, Button } from "@/components/ui";
import { post } from "@/lib/api";
import { homeFor, useAuth } from "@/lib/auth";

/** One tap instead of confirming by itself: mail scanners open links before people do, and each link works once. */
export default function VerifyPage() {
  const { token } = useParams();
  const { me, loadMe } = useAuth();
  const [state, setState] = useState("ask"); // ask | busy | done | error text
  const go = <Link href={me ? homeFor(me) : "/login"}><Button size="lg" className="w-full">{me ? "Open Trade Pulsar" : "Sign in"}</Button></Link>;

  async function confirm() {
    setState("busy");
    try {
      await post("/api/auth/email/confirm", { token: decodeURIComponent(token) });
      if (me) await loadMe().catch(() => {});
      setState("done");
    } catch (err) {
      setState(err.message);
    }
  }

  if (state === "done") return <AuthLayout title="Your email is confirmed"><p className="mb-6 text-sm leading-relaxed text-ink-2">Thank you. We can now reach you about your account.</p>{go}</AuthLayout>;
  if (state !== "ask" && state !== "busy") {
    return (
      <AuthLayout title="This link no longer works">
        <Alert tone="warn">{state}</Alert>
        <p className="my-4 text-sm leading-relaxed text-muted">Is your email confirmed already? Your account page shows it, and can send a new link.</p>
        {go}
      </AuthLayout>
    );
  }
  return (
    <AuthLayout title="Confirm your email" subtitle="This shows that messages about your account reach you.">
      <Button size="lg" className="w-full" loading={state === "busy"} onClick={confirm}>Confirm</Button>
    </AuthLayout>
  );
}
