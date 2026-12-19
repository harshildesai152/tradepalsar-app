"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import AuthLayout from "@/components/shell/AuthLayout";
import { Alert, Button, Checkbox, Field, Input, Select } from "@/components/ui";
import { post } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export default function ApplyPage() {
  const router = useRouter();
  const { acceptTokens } = useAuth();
  const [f, setF] = useState({ full_name: "", email: "", phone: "", password: "", business_name: "",
    registration_type: "SEBI_RA", registration_number: "", accept_terms: false });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await post("/api/auth/broker-application", { ...f, phone: f.phone || null, registration_number: f.registration_number || null });
      const data = await post("/api/auth/login", { email: f.email, password: f.password });
      await acceptTokens(data);
      router.replace("/mfa");
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout wide title="Apply as a sub-broker" subtitle="Create your workspace. Trade Pulsar reviews every application before it goes live."
      footer={<>Already have an account? <Link href="/login" className="font-semibold text-brand-600">Sign in</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert tone="danger">{error.message}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Your full name" required htmlFor="n"><Input id="n" required value={f.full_name} onChange={set("full_name")} autoComplete="name" /></Field>
          <Field label="Business name" required htmlFor="b"><Input id="b" required value={f.business_name} onChange={set("business_name")} autoComplete="organization" /></Field>
          <Field label="Work email" required htmlFor="e"><Input id="e" type="email" required value={f.email} onChange={set("email")} autoComplete="email" /></Field>
          <Field label="Phone" htmlFor="p"><Input id="p" type="tel" value={f.phone} onChange={set("phone")} autoComplete="tel" /></Field>
        </div>
        <Field label="Password" required htmlFor="pw" hint="At least 10 characters with upper and lower case letters and a number."
          error={error?.code === "WEAK_PASSWORD" ? error.message : null}>
          <Input id="pw" type="password" required minLength={10} value={f.password} onChange={set("password")} autoComplete="new-password" />
        </Field>
        <div className="rounded-md border border-line bg-surface p-4 space-y-3">
          <p className="text-[13px] font-semibold text-ink">Publisher registration</p>
          <p className="text-[12.5px] text-muted -mt-2">Publishing signals stays off until Trade Pulsar verifies your registration.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Registration type" htmlFor="rt">
              <Select id="rt" value={f.registration_type} onChange={set("registration_type")}>
                <option value="SEBI_RA">SEBI Research Analyst</option>
                <option value="SEBI_IA">SEBI Investment Adviser</option>
                <option value="OTHER">Other</option>
                <option value="NONE">Not registered yet</option>
              </Select>
            </Field>
            <Field label="Registration number" htmlFor="rn">
              <Input id="rn" value={f.registration_number} onChange={set("registration_number")} placeholder="INH000000000" disabled={f.registration_type === "NONE"} />
            </Field>
          </div>
        </div>
        <Checkbox checked={f.accept_terms} onChange={set("accept_terms")} label="I agree to the Trade Pulsar terms of service and privacy policy."
          description="You are responsible for any recommendation you publish and for holding the registrations the law requires." />
        <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!f.accept_terms}>Create workspace</Button>
      </form>
    </AuthLayout>
  );
}
