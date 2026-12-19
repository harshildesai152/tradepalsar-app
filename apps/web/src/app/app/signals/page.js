"use client";

import AppShell from "@/components/shell/AppShell";
import SignalFeed from "@/components/client/SignalFeed";
import { PageHeader } from "@/components/ui";
import { useAuth } from "@/lib/auth";

function Inner() {
  const { me } = useAuth();
  return (
    <>
      <PageHeader title="Signals" subtitle="Live signals from your sub-broker. Tap one for the full details." />
      <SignalFeed scope="live" brokerName={me.tenant?.name} />
    </>
  );
}

export default function SignalsPage() {
  return <AppShell roles={["client"]}><Inner /></AppShell>;
}
