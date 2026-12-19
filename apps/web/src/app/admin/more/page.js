"use client";

import { Activity, FileCheck2, LifeBuoy, Megaphone, MessageSquare, ShieldCheck } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import { MoreMenu } from "@/components/shared/PublisherShared";
import { PageHeader } from "@/components/ui";

export default function AdminMore() {
  return (
    <AppShell roles={["admin"]}>
      <PageHeader title="More" />
      <MoreMenu links={[
        ["/admin/announcements", "Announcements", Megaphone], ["/admin/compliance", "Compliance", FileCheck2],
        ["/admin/audit", "Audit log", ShieldCheck], ["/admin/support", "Support and complaints", LifeBuoy],
        ["/chat", "Broker chat", MessageSquare], ["/admin/monitoring", "Monitoring", Activity],
      ]} />
    </AppShell>
  );
}
