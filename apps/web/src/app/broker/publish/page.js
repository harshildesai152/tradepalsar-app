"use client";

import Link from "next/link";
import { Lock } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import SignalComposer from "@/components/signals/SignalComposer";
import { Button, Card, EmptyState, ErrorState, LoadingList, PageHeader } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";

function Inner() {
  const { me } = useAuth();
  const { data, error, loading, reload } = useApi("/api/broker/settings");
  if (loading) return <LoadingList rows={3} />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (data.publishing_mode === "disabled") {
    return <Card><EmptyState icon={Lock} title="Publishing isn't enabled yet"
      body="Trade Pulsar enables signal publishing after reviewing your publisher registration. You can submit or check it in Settings."
      action={<Link href="/broker/settings?tab=registration"><Button variant="secondary">Open settings</Button></Link>} /></Card>;
  }
  if (!me.can_publish) {
    return <Card><EmptyState icon={Lock} title="You can't publish signals" body="Ask your workspace owner to give you publishing permission." /></Card>;
  }
  return <SignalComposer mode="broker" pilot={data.publishing_mode === "pilot"} defaultRisk={data.default_risk_disclosure} reportHref={(id) => `/broker/signals/${id}`} />;
}

export default function PublishPage() {
  return (
    <AppShell roles={["broker"]} wide>
      <PageHeader title="Publish signal" subtitle="Check the levels and the audience. You'll confirm the exact recipient count before anything is sent." />
      <Inner />
    </AppShell>
  );
}
