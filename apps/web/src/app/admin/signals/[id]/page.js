"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import SignalReport from "@/components/signals/SignalReport";

export default function AdminSignalDetail() {
  const { id } = useParams();
  return (
    <AppShell roles={["admin"]} wide>
      <Link href="/admin/signals" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"><ArrowLeft className="size-4" />Platform signals</Link>
      <SignalReport id={id} />
    </AppShell>
  );
}
