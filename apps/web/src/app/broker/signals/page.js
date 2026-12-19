"use client";

import Link from "next/link";
import { Send } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import { PublisherSignalList } from "@/components/shared/PublisherShared";
import { Button, PageHeader } from "@/components/ui";

export default function BrokerSignals() {
  return (
    <AppShell roles={["broker"]}>
      <PageHeader title="Signal reports" subtitle="Delivery, opens and acknowledgements for every signal you publish."
        actions={<Link href="/broker/publish"><Button icon={Send}>Publish signal</Button></Link>} />
      <PublisherSignalList base="/broker/signals" />
    </AppShell>
  );
}
