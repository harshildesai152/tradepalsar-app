"use client";

import AppShell from "@/components/shell/AppShell";
import SignalComposer from "@/components/signals/SignalComposer";
import { Alert, PageHeader } from "@/components/ui";

export default function NewPlatformSignal() {
  return (
    <AppShell roles={["admin"]} wide>
      <PageHeader title="Publish platform signal" />
      <Alert tone="info" className="mb-5">Platform signals go out under the Trade Pulsar name to the active clients of the sub-brokers you choose. They have no client discussion thread.</Alert>
      <SignalComposer mode="admin" reportHref={(id) => `/admin/signals/${id}`} />
    </AppShell>
  );
}
