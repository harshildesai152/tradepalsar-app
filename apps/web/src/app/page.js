"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { BellRing, MessageSquare, ShieldCheck, Signal } from "lucide-react";
import { homeFor, useAuth } from "@/lib/auth";
import Logo from "@/components/shell/Logo";
import { Button, Skeleton } from "@/components/ui";

const FEATURES = [
  { icon: Signal, title: "Signals you can trust", body: "Every change is versioned. See the original call, every update and why it changed." },
  { icon: MessageSquare, title: "Trade Chat", body: "Talk to your sub-broker directly, in groups, or on a specific signal." },
  { icon: BellRing, title: "Instant alerts", body: "Push notifications on your phone, with the full detail always in the app." },
  { icon: ShieldCheck, title: "Private by design", body: "Each sub-broker's clients, signals and conversations are isolated." },
];

export default function Home() {
  const { me, ready } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (ready && me) router.replace(homeFor(me));
  }, [ready, me, router]);

  if (!ready || me) {
    return <div className="mx-auto max-w-md p-10 space-y-3"><Skeleton className="h-8 w-40" /><Skeleton className="h-40" /></div>;
  }
  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
        <Logo />
        <div className="flex gap-2">
          <Link href="/apply" className="hidden sm:block"><Button variant="ghost">For sub-brokers</Button></Link>
          <Link href="/login"><Button>Sign in</Button></Link>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-5 sm:px-8">
        <section className="grid gap-10 py-10 sm:py-16 lg:grid-cols-2 lg:items-center">
          <div>
            <p className="mb-3 inline-flex rounded-full bg-brand-50 px-3 py-1 text-[12.5px] font-semibold text-brand-700">Signals · Trade Chat · Client management</p>
            <h1 className="font-display text-[34px] sm:text-[46px] font-bold leading-[1.08] tracking-tight">
              The professional channel between sub-brokers and their clients.
            </h1>
            <p className="mt-4 max-w-lg text-[16px] text-ink-2 leading-relaxed">
              Publish trade signals to exactly the right clients, track who received and acknowledged them, and keep every conversation in one secure place.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href="/login"><Button size="lg">Sign in</Button></Link>
              <Link href="/apply"><Button size="lg" variant="secondary">Apply as a sub-broker</Button></Link>
            </div>
            <p className="mt-4 text-[13px] text-muted">Clients join by invitation from their sub-broker.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {FEATURES.map((f) => (
              <div key={f.title} className="rounded-lg border border-line bg-canvas p-5 shadow-[var(--shadow-card)]">
                <span className="mb-3 inline-flex size-9 items-center justify-center rounded-md bg-brand-50 text-brand-600"><f.icon className="size-[18px]" /></span>
                <h3 className="font-display text-[15px] font-semibold">{f.title}</h3>
                <p className="mt-1 text-sm text-muted leading-relaxed">{f.body}</p>
              </div>
            ))}
          </div>
        </section>
      </main>
      <footer className="mx-auto max-w-6xl px-5 py-8 text-[12.5px] text-faint sm:px-8">
        Investments in securities markets are subject to market risks. Signals are the responsibility of the publishing sub-broker.
      </footer>
    </div>
  );
}
