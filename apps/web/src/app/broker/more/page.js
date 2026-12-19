"use client";

import { Bell, LifeBuoy, Megaphone, Settings, UsersRound } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import { MoreMenu } from "@/components/shared/PublisherShared";
import { PageHeader } from "@/components/ui";

export default function BrokerMore() {
  return (
    <AppShell roles={["broker"]}>
      <PageHeader title="More" />
      <MoreMenu links={[
        ["/broker/groups", "Groups", UsersRound], ["/broker/announcements", "Announcements", Megaphone],
        ["/notifications", "Notifications", Bell], ["/broker/support", "Support and complaints", LifeBuoy],
        ["/broker/settings", "Settings", Settings],
      ]} />
    </AppShell>
  );
}
