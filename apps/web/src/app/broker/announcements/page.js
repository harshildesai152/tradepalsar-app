"use client";

import AppShell from "@/components/shell/AppShell";
import { AnnouncementCenter } from "@/components/shared/PublisherShared";
import { PageHeader } from "@/components/ui";

export default function BrokerAnnouncements() {
  return (
    <AppShell roles={["broker"]} wide>
      <PageHeader title="Announcements" subtitle="Notices for your clients. They also get a notification." />
      <AnnouncementCenter mode="broker" />
    </AppShell>
  );
}
