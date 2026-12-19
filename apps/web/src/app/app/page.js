"use client";

import Link from "next/link";
import { useState } from "react";
import { BellRing, ChevronRight, Megaphone, MessageSquare, Signal } from "lucide-react";
import AppShell, { useCounts } from "@/components/shell/AppShell";
import { Badge, Card, EmptyState, ErrorState, LoadingList, SectionTitle, cx } from "@/components/ui";
import { SignalCard } from "@/components/signals/SignalParts";
import { post } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { relTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { useRealtime } from "@/lib/realtime";

function Announcements() {
  const { data, loading } = useApi("/api/announcements?limit=3");
  const [open, setOpen] = useState(null);
  if (loading || !data?.length) return null;
  return (
    <section>
      <SectionTitle title="Announcements" />
      <div className="space-y-2">
        {data.slice(0, 3).map((a) => (
          <Card key={a.id} as="button" className={cx("w-full text-left", a.priority === "important" && "border-warn/40 bg-warn-bg/40")}
            onClick={() => { setOpen(open === a.id ? null : a.id); if (!a.read) post(`/api/announcements/${a.id}/read`).catch(() => {}); }}>
            <div className="flex items-start gap-3">
              <Megaphone className={cx("mt-0.5 size-4 shrink-0", a.priority === "important" ? "text-warn" : "text-brand-600")} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{a.title}</span>
                  {a.priority === "important" && <Badge tone="warn">Important</Badge>}
                  {!a.read && <span className="size-2 rounded-full bg-brand-600" aria-label="Unread" />}
                </div>
                <p className={cx("mt-0.5 text-sm text-ink-2", open !== a.id && "line-clamp-2")}>{a.body}</p>
                <p className="mt-1 text-[12px] text-muted">{a.from} · {relTime(a.created_at)}</p>
              </div>
            </div>
          </Card>
        ))}
      </div>
    </section>
  );
}

export default function ClientHome() {
  return <AppShell roles={["client"]}><Home /></AppShell>;
}

function Home() {
  const { me } = useAuth();
  const counts = useCounts();
  const live = useApi("/api/feed/signals?scope=live&limit=5");
  useRealtime("signal.new", () => live.reload(true));
  useRealtime("signal.updated", () => live.reload(true));
  useRealtime("connected", () => live.reload(true));
  const first = me.user.full_name.split(" ")[0];
  const needAck = (live.data?.items || []).filter((s) => s.my?.needs_ack);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-[24px] font-semibold tracking-tight">Hello, {first}</h1>
        <p className="text-sm text-muted">Your sub-broker: <span className="font-medium text-ink-2">{me.tenant?.name}</span></p>
      </div>

      {needAck.length > 0 && (
        <Link href={`/app/signals/${needAck[0].id}`} className="flex items-center gap-3 rounded-lg border border-brand-200 bg-brand-50 px-4 py-3">
          <Signal className="size-5 text-brand-600" />
          <span className="flex-1 text-sm text-brand-900">
            {needAck.length === 1 ? "1 signal is waiting for your acknowledgement." : `${needAck.length} signals are waiting for your acknowledgement.`}
          </span>
          <ChevronRight className="size-4 text-brand-600" />
        </Link>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Link href="/chat"><Card className="flex items-center gap-3">
          <MessageSquare className="size-5 text-brand-600" />
          <div><div className="num text-xl font-semibold">{counts.chat}</div><div className="text-[12.5px] text-muted">Unread messages</div></div>
        </Card></Link>
        <Link href="/notifications"><Card className="flex items-center gap-3">
          <BellRing className="size-5 text-brand-600" />
          <div><div className="num text-xl font-semibold">{counts.notifications}</div><div className="text-[12.5px] text-muted">Notifications</div></div>
        </Card></Link>
      </div>

      <section>
        <SectionTitle title="Active signals" action={<Link href="/app/signals" className="text-[13px] font-semibold text-brand-600">View all</Link>} />
        {live.loading ? <LoadingList rows={2} /> : live.error ? <ErrorState error={live.error} onRetry={live.reload} /> :
          live.data.items.length ? (
            <div className="space-y-3">{live.data.items.map((s) => <SignalCard key={s.id} s={s} showMy href={`/app/signals/${s.id}`} />)}</div>
          ) : (
            <Card><EmptyState icon={Signal} title="No active signals right now" body={`New signals from ${me.tenant?.name || "your sub-broker"} will appear here instantly.`} /></Card>
          )}
      </section>

      <Announcements />
    </div>
  );
}
