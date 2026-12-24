"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronRight, LifeBuoy } from "lucide-react";
import { useDo } from "@/components/admin/Forms";
import AppShell from "@/components/shell/AppShell";
import { Badge, Button, Card, EmptyState, ErrorState, Field, LoadingList, PageHeader, Tabs, Textarea, cx } from "@/components/ui";
import { patch } from "@/lib/api";
import { relTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { useRealtime } from "@/lib/realtime";

const STATUS = { open: ["warn", "Open"], in_progress: ["brand", "In progress"], resolved: ["buy", "Answered"] };

function Ticket({ t, open, onToggle, reload }) {
  const [text, setText] = useState(t.resolution || "");
  const [run, busy] = useDo();
  const update = async (status, done) => { if (await run(() => patch(`/api/support/tickets/${t.id}`, { status, resolution: text.trim() || null }), done)) reload(true); };
  const [tone, label] = STATUS[t.status];
  return (
    <Card>
      <button className="flex w-full items-start justify-between gap-3 text-left" onClick={onToggle} aria-expanded={open}>
        <span>
          <span className="flex flex-wrap items-center gap-2"><span className="font-medium">{t.subject}</span>{t.kind === "complaint" && <Badge tone="sell">Complaint</Badge>}<Badge tone={tone}>{label}</Badge></span>
          <span className="block text-[12.5px] text-muted">{t.from}{t.tenant && t.tenant !== t.from && `, ${t.tenant}`}, {relTime(t.created_at)}</span>
        </span>
        <ChevronRight className={cx("size-4 shrink-0 text-faint transition-transform", open && "rotate-90")} aria-hidden />
      </button>
      {open && (
        <div className="mt-3 space-y-3 border-t border-line pt-3">
          <p className="whitespace-pre-wrap text-sm text-ink-2">{t.body}</p>
          <Field label={t.kind === "complaint" ? "Answer (the client and the AP see it)" : "Answer (the AP sees it)"} htmlFor={`a-${t.id}`}><Textarea id={`a-${t.id}`} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} className="min-h-20" /></Field>
          <div className="flex flex-wrap gap-2">
            {t.status !== "resolved" && <Button size="sm" loading={busy} disabled={text.trim().length < 2} onClick={() => update("resolved", `${t.from} was told.`)}>Answer and close</Button>}
            {t.status === "open" && <Button size="sm" variant="secondary" loading={busy} onClick={() => update("in_progress", "Marked as in progress.")}>In progress</Button>}
            {t.status === "resolved" && <Button size="sm" variant="secondary" loading={busy} onClick={() => update("open", "Open again.")}>Open again</Button>}
            <Link href={`/admin/brokers/${t.tenant_id}`} className="ml-auto self-center text-[13px] font-semibold text-brand-600">Open {t.tenant}</Link>
          </div>
        </div>
      )}
    </Card>
  );
}

function Inner() {
  const [tab, setTab] = useState("waiting");
  const [open, setOpen] = useState(null);
  const { data, error, loading, reload } = useApi("/api/support/tickets");
  useRealtime("notification.new", () => reload(true));
  if (loading) return <LoadingList rows={3} />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const groups = { waiting: data.filter((t) => t.status !== "resolved"), complaint: data.filter((t) => t.kind === "complaint"), support: data.filter((t) => t.kind === "support"), done: data.filter((t) => t.status === "resolved") };
  return (
    <div className="space-y-4">
      <Tabs value={tab} onChange={setTab} tabs={[["waiting", "Waiting"], ["complaint", "Complaints"], ["support", "Questions"], ["done", "Closed"]].map(([value, label]) => ({ value, label, count: value === "waiting" ? groups.waiting.length : 0 }))} />
      {groups[tab].length ? <div className="space-y-2">{groups[tab].map((t) => <Ticket key={t.id} t={t} open={open === t.id} onToggle={() => setOpen(open === t.id ? null : t.id)} reload={reload} />)}</div>
        : <Card><EmptyState icon={LifeBuoy} title="Nothing here" /></Card>}
    </div>
  );
}

export default function AdminSupport() {
  return <AppShell><PageHeader title="Questions and complaints" subtitle="Clients' complaints go to their AP and here. APs' questions come only here." /><Inner /></AppShell>;
}
