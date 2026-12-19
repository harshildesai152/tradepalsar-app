"use client";

import Link from "next/link";
import { Send } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import { PublisherSignalList } from "@/components/shared/PublisherShared";
import { Button, PageHeader } from "@/components/ui";

export default function AdminSignals() {
  return (
    <AppShell roles={["admin"]} wide>
      <PageHeader title="Platform signals" subtitle="Signals published under the Trade Pulsar name."
        actions={<Link href="/admin/signals/new"><Button icon={Send}>Publish platform signal</Button></Link>} />
      <PublisherSignalList base="/admin/signals" />
    </AppShell>
  );
}
