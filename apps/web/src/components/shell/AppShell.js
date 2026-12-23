"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  Bell, Building2, ClipboardList, FileCheck2, Gauge, History, Home, LayoutDashboard, LogOut, Megaphone,
  MessageSquare, Send, Settings, ShieldCheck, Signal, User, Users, UsersRound, Activity,
} from "lucide-react";
import { useAuth, useRequireRole } from "@/lib/auth";
import { get } from "@/lib/api";
import { useConnectionState, useRealtime, useRealtimeConnection } from "@/lib/realtime";
import { Avatar, Skeleton, cx } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import Logo from "./Logo";

const NAV = {
  client: [
    { href: "/app", label: "Home", icon: Home, exact: true },
    { href: "/app/signals", label: "Signals", icon: Signal },
    { href: "/chat", label: "Trade Chat", icon: MessageSquare, badge: "chat" },
    { href: "/notifications", label: "Notifications", icon: Bell, badge: "notifications" },
    { href: "/app/history", label: "History", icon: History, desktopOnly: true },
    { href: "/app/profile", label: "Profile", icon: User },
  ],
  broker: [
    { href: "/broker", label: "Dashboard", icon: LayoutDashboard, exact: true },
    { href: "/broker/clients", label: "Clients", icon: Users },
    { href: "/broker/publish", label: "Publish signal", icon: Send, primary: true },
    { href: "/broker/signals", label: "Signal reports", icon: ClipboardList },
    { href: "/broker/groups", label: "Groups", icon: UsersRound, desktopOnly: true },
    { href: "/chat", label: "Trade Chat", icon: MessageSquare, badge: "chat" },
    { href: "/broker/announcements", label: "Announcements", icon: Megaphone, desktopOnly: true },
    { href: "/notifications", label: "Notifications", icon: Bell, badge: "notifications", desktopOnly: true },
    { href: "/broker/settings", label: "Settings", icon: Settings, desktopOnly: true },
  ],
  admin: [
    { href: "/admin", label: "Overview", icon: Gauge, exact: true },
    { href: "/admin/brokers", label: "Sub-brokers", icon: Building2 },
    { href: "/review", label: "AP verification", icon: ShieldCheck, desktopOnly: true },
    { href: "/admin/users", label: "Users", icon: Users },
    { href: "/admin/signals", label: "Signals", icon: Signal },
    { href: "/admin/announcements", label: "Announcements", icon: Megaphone, desktopOnly: true },
    { href: "/admin/compliance", label: "Compliance", icon: FileCheck2, desktopOnly: true },
    { href: "/admin/audit", label: "Audit log", icon: ShieldCheck, desktopOnly: true },
    { href: "/admin/monitoring", label: "Monitoring", icon: Activity },
    { href: "/chat", label: "Broker chat", icon: MessageSquare, badge: "chat", desktopOnly: true },
  ],
};

const MOBILE_EXTRA = {
  broker: { href: "/broker/more", label: "More", icon: Settings },
  admin: { href: "/admin/more", label: "More", icon: Settings },
};

const CountsCtx = createContext({ chat: 0, notifications: 0, refresh: () => {} });
export const useCounts = () => useContext(CountsCtx);

function isActive(pathname, item) {
  return item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(item.href + "/");
}

function ConnectionDot() {
  const s = useConnectionState();
  if (s === "online") return null;
  const label = s === "connecting" ? "Connecting…" : s === "offline" ? "Reconnecting…" : null;
  if (!label) return null;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-warn-bg px-2 py-0.5 text-[11.5px] font-medium text-warn" role="status">
      <span className="size-1.5 rounded-full bg-warn animate-[var(--animate-pulse-dot)]" />
      {label}
    </span>
  );
}

export default function AppShell({ roles, children, wide = false }) {
  const { me, ready } = useRequireRole(roles);
  const { logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const toast = useToast();
  const [counts, setCounts] = useState({ chat: 0, notifications: 0 });
  useRealtimeConnection();

  const refresh = useCallback(async () => {
    try {
      const [n, convs] = await Promise.all([get("/api/notifications?limit=1"), get("/api/chat/conversations")]);
      setCounts({ notifications: n.unread?.total || 0, chat: convs.reduce((a, c) => a + (c.unread || 0), 0) });
    } catch {
      /* counts are best-effort */
    }
  }, []);

  useEffect(() => {
    if (ready) refresh();
  }, [ready, refresh, pathname]);
  useRealtime("connected", refresh);
  useRealtime("message.new", refresh);
  useRealtime("notification.new", refresh);
  useRealtime("announcement.new", (d) => { refresh(); toast(`Announcement: ${d.title}`, "info"); });
  useRealtime("signal.new", (d) => {
    refresh();
    toast(`New signal: ${d.direction} ${d.instrument}`, "info", { action: { label: "View", onClick: () => router.push(`/app/signals/${d.id}`) } });
  });
  useRealtime("signal.updated", (d) => {
    refresh();
    if (me?.kind === "client") toast(`${d.label}: ${d.instrument}`, "info", { action: { label: "View", onClick: () => router.push(`/app/signals/${d.id}`) } });
  });

  if (!ready || !me) {
    return (
      <div className="mx-auto max-w-5xl p-6 space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-28 w-full" />
      </div>
    );
  }

  const nav = NAV[me.kind] || [];
  const mobileNav = [...nav.filter((i) => !i.desktopOnly).slice(0, 4), MOBILE_EXTRA[me.kind] || nav.find((i) => i.href.endsWith("profile"))]
    .filter(Boolean)
    .filter((v, i, a) => a.findIndex((x) => x.href === v.href) === i)
    .slice(0, 5);

  const onLogout = async () => {
    await logout();
    router.replace("/login");
  };

  return (
    <CountsCtx.Provider value={{ ...counts, refresh }}>
      <div className="min-h-dvh bg-canvas lg:flex">
        {/* Desktop sidebar */}
        <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-line lg:bg-surface/60 sticky top-0 h-dvh">
          <div className="px-5 pt-5 pb-4"><Logo /></div>
          {me.tenant && me.kind !== "admin" && (
            <div className="mx-4 mb-3 rounded-md border border-line bg-canvas px-3 py-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-faint">{me.kind === "client" ? "Your sub-broker" : "Workspace"}</div>
              <div className="truncate text-sm font-medium text-ink">{me.tenant.name}</div>
            </div>
          )}
          <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 scrollbar-thin" aria-label="Main">
            {nav.map((item) => {
              const active = isActive(pathname, item);
              const n = item.badge ? counts[item.badge] : 0;
              return (
                <Link key={item.href} href={item.href}
                  className={cx("flex items-center gap-3 rounded-md px-3 py-2 text-[14px] font-medium transition-colors",
                    active ? "bg-brand-50 text-brand-700" : "text-ink-2 hover:bg-surface-2",
                    item.primary && !active && "text-brand-700")}>
                  <item.icon className="size-[18px]" aria-hidden />
                  <span className="flex-1">{item.label}</span>
                  {n > 0 && <span className="rounded-full bg-brand-600 px-1.5 text-[11px] font-semibold text-white">{n > 99 ? "99+" : n}</span>}
                </Link>
              );
            })}
          </nav>
          <div className="border-t border-line p-3">
            <div className="flex items-center gap-3 rounded-md px-2 py-2">
              <Avatar name={me.user.full_name} size={34} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{me.user.full_name}</div>
                <div className="truncate text-[12px] text-muted">{me.user.email}</div>
              </div>
              <button onClick={onLogout} className="rounded-md p-2 text-muted hover:bg-surface-2 hover:text-ink" aria-label="Sign out" title="Sign out">
                <LogOut className="size-4" />
              </button>
            </div>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          {/* Mobile / tablet header */}
          <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-line bg-canvas/95 px-4 backdrop-blur lg:hidden">
            <Logo compact />
            <div className="flex items-center gap-2">
              <ConnectionDot />
              <Link href="/notifications" className="relative rounded-md p-2 text-ink-2 hover:bg-surface-2" aria-label="Notifications">
                <Bell className="size-5" />
                {counts.notifications > 0 && <span className="absolute right-1 top-1 size-2 rounded-full bg-sell" />}
              </Link>
            </div>
          </header>
          <div className="hidden lg:flex h-12 items-center justify-end gap-3 px-8 pt-2">
            <ConnectionDot />
          </div>
          <main className={cx("mx-auto w-full flex-1 px-4 pb-28 pt-4 sm:px-6 lg:px-8 lg:pb-10 lg:pt-0", wide ? "max-w-7xl" : "max-w-5xl")}>
            {children}
          </main>
        </div>

        {/* Mobile bottom navigation */}
        <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-canvas/95 backdrop-blur lg:hidden safe-bottom" aria-label="Main">
          <div className="mx-auto grid max-w-lg" style={{ gridTemplateColumns: `repeat(${mobileNav.length}, minmax(0, 1fr))` }}>
            {mobileNav.map((item) => {
              const active = isActive(pathname, item);
              const n = item.badge ? counts[item.badge] : 0;
              return (
                <Link key={item.href} href={item.href} className={cx("relative flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium", active ? "text-brand-600" : "text-muted")}>
                  <item.icon className="size-[21px]" aria-hidden />
                  <span className="truncate max-w-full px-1">{item.label.replace("Publish signal", "Publish").replace("Signal reports", "Reports")}</span>
                  {n > 0 && <span className="absolute right-[calc(50%-18px)] top-1 min-w-4 rounded-full bg-brand-600 px-1 text-center text-[10px] font-semibold text-white">{n > 9 ? "9+" : n}</span>}
                </Link>
              );
            })}
          </div>
        </nav>
      </div>
    </CountsCtx.Provider>
  );
}
