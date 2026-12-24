"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { BellRing, MessageSquare, ShieldCheck, Signal } from "lucide-react";
import { homeFor, useAuth } from "@/lib/auth";
import Logo from "@/components/shell/Logo";
import { Waiting } from "@/components/shell/Waiting";
import { Button } from "@/components/ui";

const FEATURES = [
  { icon: Signal, title: "Trades with a full record", body: "Entry, targets and stop loss in one place. Every change stays on record with its time." },
  { icon: MessageSquare, title: "Private channels and chat", body: "An AP reaches the right clients in channels, and answers each client in a private chat." },
  { icon: BellRing, title: "Alerts on the phone", body: "New trades, a moved stop loss or a hit target arrive at once. Details stay hidden on the lock screen." },
  { icon: ShieldCheck, title: "Verified APs only", body: "Exchange and broker papers are checked before an AP can invite clients or publish." },
];

export default function Home() {
  const { me, ready } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (ready && me) router.replace(homeFor(me));
  }, [ready, me, router]);

  if (!ready || me) return <Waiting />;
  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
        <Logo />
        <div className="flex gap-2">
          <Link href="/join" className="hidden sm:block"><Button variant="ghost">I have a client code</Button></Link>
          <Link href="/login"><Button>Sign in</Button></Link>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-5 sm:px-8">
        <section className="grid gap-10 py-10 sm:py-16 lg:grid-cols-2 lg:items-center">
          <div>
            <h1 className="font-display text-[34px] font-bold leading-[1.08] tracking-tight sm:text-[46px]">
              One private place for Authorised Persons and their clients.
            </h1>
            <p className="mt-4 max-w-lg text-[16px] leading-relaxed text-ink-2">
              Exchange-approved APs under a registered stockbroker share trades with their own clients, follow each trade to its end and keep every conversation on record.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href="/login"><Button size="lg">Sign in</Button></Link>
              <Link href="/apply"><Button size="lg" variant="secondary">Create an AP workspace</Button></Link>
            </div>
            <p className="mt-4 text-[13px] text-muted">Clients join with a code or an invitation from their AP. <Link href="/join" className="font-medium text-brand-600">Enter a code</Link></p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {FEATURES.map((f) => (
              <div key={f.title} className="rounded-lg border border-line bg-canvas p-5 shadow-[var(--shadow-card)]">
                <span className="mb-3 inline-flex size-9 items-center justify-center rounded-md bg-brand-50 text-brand-600"><f.icon className="size-[18px]" /></span>
                <h2 className="font-display text-[15px] font-semibold">{f.title}</h2>
                <p className="mt-1 text-sm leading-relaxed text-muted">{f.body}</p>
              </div>
            ))}
          </div>
        </section>
      </main>
      <footer className="mx-auto flex max-w-6xl flex-col gap-2 px-5 py-8 text-[12.5px] text-muted sm:flex-row sm:justify-between sm:px-8">
        <p>Investments in the securities market are subject to market risks. Each AP is responsible for the trades they publish.</p>
        <p className="shrink-0 space-x-4"><Link href="/terms" className="hover:text-ink">Terms</Link><Link href="/privacy" className="hover:text-ink">Privacy</Link></p>
      </footer>
    </div>
  );
}
