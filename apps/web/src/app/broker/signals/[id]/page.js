"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import SignalReport from "@/components/signals/SignalReport";

export default function BrokerSignalDetail() {
  const { id } = useParams();
  return (
    <AppShell roles={["broker"]}>
      <Link href="/broker/signals" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"><ArrowLeft className="size-4" />Signal reports</Link>
      <SignalReport id={id} />
    </AppShell>
  );
}
