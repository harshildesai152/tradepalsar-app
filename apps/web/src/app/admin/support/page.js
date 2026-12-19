"use client";

import AppShell from "@/components/shell/AppShell";
import { SupportInbox } from "@/components/shared/PublisherShared";
import { PageHeader } from "@/components/ui";

export default function AdminSupport() {
  return (
    <AppShell roles={["admin"]} wide>
      <PageHeader title="Support and complaints" subtitle="Every ticket across all sub-brokers." />
      <SupportInbox />
    </AppShell>
  );
}
