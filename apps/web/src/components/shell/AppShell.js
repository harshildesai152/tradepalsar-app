"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Activity, Building2, CalendarDays, Gauge, LifeBuoy, LogOut, Megaphone, Menu, ScrollText, ShieldCheck, UserCog, Users } from "lucide-react";
import { Avatar, cx } from "@/components/ui";
import { get } from "@/lib/api";
import { useAuth, useRequireAdmin } from "@/lib/auth";
import { useConnectionState, useRealtime, useRealtimeConnection } from "@/lib/realtime";
import Logo from "./Logo";
import { Waiting } from "./Waiting";

/** `badge` = numbers from /api/admin/overview that wait for someone */
export const NAV = [
  { href: "/admin", label: "Overview", icon: Gauge, exact: true },
  { href: "/admin/verification", label: "Verification", icon: ShieldCheck, badge: ["documents_to_review"] },
  { href: "/admin/brokers", label: "APs", icon: Building2 },
  { href: "/admin/support", label: "Questions", icon: LifeBuoy, badge: ["open_complaints", "open_questions"] },
  { href: "/admin/users", label: "Users", icon: Users },
  { href: "/admin/announcements", label: "Announcements", icon: Megaphone },
  { href: "/admin/market", label: "Market data", icon: CalendarDays },
  { href: "/admin/audit", label: "Audit log", icon: ScrollText },
  { href: "/admin/monitoring", label: "Monitoring", icon: Activity },
  { href: "/admin/account", label: "My account", icon: UserCog },
];
const QUICK = 4; // on phones: the first ones, then "More"

function ConnectionDot() {
  const s = useConnectionState();
  if (s !== "connecting" && s !== "offline") return null;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-warn-bg px-2 py-0.5 text-[11.5px] font-medium text-warn" role="status">
      <span className="size-1.5 animate-[var(--animate-pulse-dot)] rounded-full bg-warn" />{s === "connecting" ? "Connecting…" : "Reconnecting…"}
    </span>
  );
}

/** The frame of the platform admin's console. APs and clients have their own app, see components/desk. */
export default function AppShell({ children }) {
  const { me, ready } = useRequireAdmin();
  const { logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [waiting, setWaiting] = useState({});
  useRealtimeConnection();

  const refresh = useCallback(() => get("/api/admin/overview").then((d) => setWaiting(d.attention)).catch(() => {}), []);
  useEffect(() => { if (ready) refresh(); }, [ready, refresh, pathname]);
  useRealtime("connected", refresh);
  useRealtime("notification.new", refresh);
  useRealtime("access.changed", refresh);

  if (!ready) return <Waiting />;
  const active = (x) => (x.exact ? pathname === x.href : pathname.startsWith(x.href));
  const count = (x) => (x.badge || []).reduce((n, k) => n + (waiting[k] || 0), 0);
  const signOut = async () => { await logout(); router.replace("/login"); };
  const quick = [...NAV.slice(0, QUICK), { href: "/admin/more", label: "More", icon: Menu }];

  return (
    <div className="min-h-dvh bg-canvas lg:flex">
      <aside className="sticky top-0 hidden h-dvh lg:flex lg:w-60 lg:shrink-0 lg:flex-col lg:border-r lg:border-line lg:bg-surface/60">
        <div className="px-5 pb-4 pt-5"><Logo href="/admin" /></div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 scrollbar-thin" aria-label="Main">
          {NAV.map((x) => (
            <Link key={x.href} href={x.href} aria-current={active(x) ? "page" : undefined}
              className={cx("flex items-center gap-3 rounded-md px-3 py-2 text-[14px] font-medium transition-colors", active(x) ? "bg-brand-50 text-brand-700" : "text-ink-2 hover:bg-surface-2")}>
              <x.icon className="size-[18px]" aria-hidden /><span className="flex-1">{x.label}</span>
              {count(x) > 0 && <span className="rounded-full bg-brand-600 px-1.5 text-[11px] font-semibold text-white">{count(x)}</span>}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-3 border-t border-line p-4">
          <Avatar name={me.user.full_name} size={34} />
          <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{me.user.full_name}</div><div className="truncate text-[12px] text-muted">{me.user.email}</div></div>
          <button onClick={signOut} className="rounded-md p-2 text-muted hover:bg-surface-2 hover:text-ink" aria-label="Sign out" title="Sign out"><LogOut className="size-4" /></button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-line bg-canvas/95 px-4 backdrop-blur lg:hidden"><Logo compact href="/admin" /><ConnectionDot /></header>
        <div className="hidden h-12 items-center justify-end px-8 pt-2 lg:flex"><ConnectionDot /></div>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-28 pt-4 sm:px-6 lg:px-8 lg:pb-10 lg:pt-0">{children}</main>
      </div>

      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-line bg-canvas/95 backdrop-blur lg:hidden" aria-label="Quick">
        <div className="mx-auto grid max-w-lg grid-cols-5">
          {quick.map((x) => {
            const on = x.label === "More" ? !NAV.slice(0, QUICK).some(active) : active(x);
            return (
              <Link key={x.href} href={x.href} aria-current={on ? "page" : undefined} className={cx("relative flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium", on ? "text-brand-600" : "text-muted")}>
                <x.icon className="size-[21px]" aria-hidden /><span className="max-w-full truncate px-1">{x.label}</span>
                {count(x) > 0 && <span className="absolute right-[calc(50%-20px)] top-1 min-w-4 rounded-full bg-brand-600 px-1 text-center text-[10px] font-semibold text-white">{count(x) > 9 ? "9+" : count(x)}</span>}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
