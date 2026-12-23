"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import AuthLayout from "@/components/shell/AuthLayout";
import { Button, Field, Input } from "@/components/ui";

export default function JoinPage() {
  const router = useRouter();
  const [code, setCode] = useState("");
  return (
    <AuthLayout title="Connect to your AP" subtitle="Enter the invitation code your Authorised Person gave you.">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); router.push(`/join/${encodeURIComponent(code.trim().toUpperCase())}`); }}>
        <Field label="Invitation code" required htmlFor="c"><Input id="c" required value={code} onChange={(e) => setCode(e.target.value)} placeholder="TP-ABCD-1234" autoCapitalize="characters" /></Field>
        <Button type="submit" size="lg" className="w-full" disabled={!code.trim()}>Continue</Button>
      </form>
    </AuthLayout>
  );
}
