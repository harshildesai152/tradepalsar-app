"use client";

import AppShell from "@/components/shell/AppShell";
import { AnnouncementCenter } from "@/components/shared/PublisherShared";
import { PageHeader } from "@/components/ui";

export default function AdminAnnouncements() {
  return (
    <AppShell roles={["admin"]} wide>
      <PageHeader title="Platform announcements" subtitle="Notices from Trade Pulsar to sub-brokers and clients." />
      <AnnouncementCenter mode="admin" />
    </AppShell>
  );
}
