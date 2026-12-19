"use client";

import AppShell from "@/components/shell/AppShell";
import SignalFeed from "@/components/client/SignalFeed";
import { PageHeader } from "@/components/ui";

export default function HistoryPage() {
  return (
    <AppShell roles={["client"]}>
      <PageHeader title="History" subtitle="Every signal you received that has closed, with its full version history." />
      <SignalFeed scope="history" />
    </AppShell>
  );
}
