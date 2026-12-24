"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, LogOut } from "lucide-react";
import AppShell, { NAV } from "@/components/shell/AppShell";
import { Button, Card, PageHeader } from "@/components/ui";
import { useAuth } from "@/lib/auth";

export default function AdminMore() {
  const { logout } = useAuth();
  const router = useRouter();
  return (
    <AppShell>
      <PageHeader title="More" />
      <Card padded={false}>
        <ul className="divide-y divide-line">
          {NAV.slice(4).map((x) => <li key={x.href}><Link href={x.href} className="flex items-center gap-3 px-4 py-3.5 text-sm hover:bg-surface"><x.icon className="size-[18px] text-muted" aria-hidden /><span className="flex-1">{x.label}</span><ChevronRight className="size-4 text-faint" aria-hidden /></Link></li>)}
        </ul>
      </Card>
      <Button variant="secondary" className="mt-4 w-full" icon={LogOut} onClick={async () => { await logout(); router.replace("/login"); }}>Sign out</Button>
    </AppShell>
  );
}
