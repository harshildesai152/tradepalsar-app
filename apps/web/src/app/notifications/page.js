"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck, Megaphone, MessageSquare, Signal, UserCog, XCircle, RefreshCw } from "lucide-react";
import AppShell, { useCounts } from "@/components/shell/AppShell";
import { Badge, Button, Card, EmptyState, ErrorState, LoadingList, PageHeader, Tabs, cx } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { get, post, qs } from "@/lib/api";
import { fmtDateTime, relTime } from "@/lib/format";
import { useRealtime } from "@/lib/realtime";

const ICON = { signal: Signal, signal_update: RefreshCw, signal_cancel: XCircle, message: MessageSquare, announcement: Megaphone, account: UserCog };
const TABS = [
  ["all", "All"], ["signals", "New signals", "signal"], ["updates", "Updates", "signal_update"], ["cancellations", "Cancellations", "signal_cancel"],
  ["messages", "Messages", "message"], ["announcements", "Announcements", "announcement"], ["account", "Account", "account"],
];

function isToday(iso) {
  const d = new Date(iso), n = new Date();
  return d.toDateString() === n.toDateString();
}

function Inner() {
  const router = useRouter();
  const toast = useToast();
  const counts = useCounts();
  const [tab, setTab] = useState("all");
  const [data, setData] = useState({ items: [], next: null, unread: {} });
  const [state, setState] = useState({ loading: true, error: null, more: false });

  const load = useCallback(async (silent = false) => {
    if (!silent) setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const d = await get(`/api/notifications${qs({ category: tab === "all" ? null : tab })}`);
      setData({ items: d.items, next: d.next_before, unread: d.unread });
      setState({ loading: false, error: null, more: false });
    } catch (error) {
      setState({ loading: false, error, more: false });
    }
  }, [tab]);
  useEffect(() => { load(); }, [load]);
  useRealtime("notification.new", () => load(true));
  useRealtime("signal.new", () => setTimeout(() => load(true), 600));
  useRealtime("signal.updated", () => setTimeout(() => load(true), 600));
  useRealtime("connected", () => load(true));

  async function more() {
    setState((s) => ({ ...s, more: true }));
    try {
      const d = await get(`/api/notifications${qs({ category: tab === "all" ? null : tab, before: data.next })}`);
      setData((x) => ({ ...x, items: [...x.items, ...d.items], next: d.next_before }));
    } finally {
      setState((s) => ({ ...s, more: false }));
    }
  }

  async function open(n) {
    if (!n.read) {
      post(`/api/notifications/${n.id}/read`).then(counts.refresh).catch(() => {});
      setData((x) => ({ ...x, items: x.items.map((i) => (i.id === n.id ? { ...i, read: true } : i)) }));
    }
    if (n.link) router.push(n.link);
  }

  async function readAll() {
    try {
      await post("/api/notifications/read-all");
      toast("All notifications marked as read.");
      counts.refresh();
      load(true);
    } catch (e) {
      toast(e.message, "error");
    }
  }

  const groups = [["Today", data.items.filter((n) => isToday(n.created_at))], ["Earlier", data.items.filter((n) => !isToday(n.created_at))]];

  return (
    <>
      <PageHeader title="Notifications" actions={data.unread.total > 0 && <Button variant="secondary" size="sm" icon={CheckCheck} onClick={readAll}>Mark all read</Button>} />
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={TABS.map(([v, l, cat]) => ({ value: v, label: l, count: cat ? data.unread[cat] : null }))} />
      {state.loading ? <LoadingList rows={4} /> : state.error ? <ErrorState error={state.error} onRetry={() => load()} /> : data.items.length ? (
        <div className="space-y-5">
          {groups.filter(([, xs]) => xs.length).map(([label, xs]) => (
            <section key={label}>
              <h2 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-faint">{label}</h2>
              <Card padded={false}>
                <ul className="divide-y divide-line">
                  {xs.map((n) => {
                    const Icon = ICON[n.category] || Bell;
                    return (
                      <li key={n.id}>
                        <button onClick={() => open(n)} className={cx("flex w-full items-start gap-3 px-4 py-3.5 text-left hover:bg-surface", !n.read && "bg-brand-50/40")}>
                          <span className={cx("mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-full",
                            n.category === "signal_cancel" ? "bg-sell-bg text-sell" : "bg-brand-50 text-brand-600")}><Icon className="size-4" /></span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <span className={cx("text-sm", !n.read ? "font-semibold text-ink" : "text-ink-2")}>{n.title}</span>
                              {!n.read && <span className="size-2 shrink-0 rounded-full bg-brand-600" aria-label="Unread" />}
                            </span>
                            {n.body && <span className="mt-0.5 block text-[13px] text-muted line-clamp-2">{n.body}</span>}
                            <span className="mt-1 block text-[12px] text-faint" title={fmtDateTime(n.created_at)}>{relTime(n.created_at)}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            </section>
          ))}
          {data.next && <Button variant="secondary" className="w-full" loading={state.more} onClick={more}>Load more</Button>}
        </div>
      ) : (
        <Card><EmptyState icon={Bell} title="You're all caught up" body="New signals, updates, messages and announcements will show up here." /></Card>
      )}
      {tab === "announcements" && <p className="mt-3 text-[12.5px] text-muted"><Badge tone="outline">Tip</Badge> Announcements also appear on your home screen.</p>}
    </>
  );
}

export default function NotificationsPage() {
  return <AppShell roles={["client", "broker", "admin"]}><Inner /></AppShell>;
}
