"use client";

import AppShell from "@/components/shell/AppShell";
import { SupportInbox } from "@/components/shared/PublisherShared";
import { Alert, PageHeader } from "@/components/ui";

export default function BrokerSupport() {
  return (
    <AppShell roles={["broker"]}>
      <PageHeader title="Support and complaints" subtitle="Questions and complaints from your clients." />
      <Alert tone="info" className="mb-4">Complaints are part of your compliance record and are visible to Trade Pulsar. Reply and resolve each one.</Alert>
      <SupportInbox />
    </AppShell>
  );
}
