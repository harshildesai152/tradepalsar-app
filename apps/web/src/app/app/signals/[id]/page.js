"use client";

import Link from "next/link";
import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, CheckCircle2, MessageSquare } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import { Alert, Badge, Button, Card, DirectionPill, ErrorState, LoadingList, SectionTitle, StatusBadge } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { Levels, OutcomeList, RiskDisclosure, SignalMeta, VersionHistory } from "@/components/signals/SignalParts";
import { post } from "@/lib/api";
import { LIVE, fmtDateTime, price } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { useRealtime } from "@/lib/realtime";

function Changes({ s }) {
  const o = s.original;
  if (!o || s.version < 2) return null;
  const rows = [
    ["Entry", o.entry_low === o.entry_high ? price(o.entry_low) : `${price(o.entry_low)} – ${price(o.entry_high)}`,
      s.entry_low === s.entry_high ? price(s.entry_low) : `${price(s.entry_low)} – ${price(s.entry_high)}`],
    ["Stop loss", price(o.stop_loss), price(s.stop_loss)],
    ["Targets", o.targets.map(price).join(" / "), s.targets.map(price).join(" / ")],
    ["Valid until", o.valid_until ? fmtDateTime(o.valid_until) : "—", s.valid_until ? fmtDateTime(s.valid_until) : "—"],
  ].filter(([, a, b]) => a !== b);
  const latest = s.versions[s.versions.length - 1];
  return (
    <Card className="border-warn/40">
      <SectionTitle title={`What changed since the original (now v${s.version})`} subtitle={latest?.reason ? `Latest reason: ${latest.reason}` : null} />
      <div className="divide-y divide-line rounded-md border border-line">
        {rows.map(([k, a, b]) => (
          <div key={k} className="grid grid-cols-[90px_1fr] gap-2 px-3 py-2 text-sm sm:grid-cols-[110px_1fr_1fr]">
            <span className="text-muted">{k}</span>
            <span className="num text-faint line-through sm:no-underline sm:text-muted">{a}</span>
            <span className="num col-start-2 font-semibold text-ink sm:col-start-auto">{b}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}

function Detail() {
  const { id } = useParams();
  const router = useRouter();
  const toast = useToast();
  const { data: s, error, loading, reload } = useApi(`/api/feed/signals/${id}`);
  const [busy, setBusy] = useState(false);

  useRealtime("signal.updated", (d) => {
    if (d.id === id) {
      reload(true);
      toast(`This signal was updated: ${d.label}`, "info");
    }
  });
  useRealtime("connected", () => reload(true));

  if (loading) return <LoadingList rows={3} />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const live = LIVE.includes(s.status);

  async function acknowledge() {
    setBusy(true);
    try {
      await post(`/api/feed/signals/${id}/acknowledge`, { version: s.version });
      toast(`Acknowledged version ${s.version}.`);
      reload(true);
    } catch (e) {
      if (e.code === "STALE_VERSION") {
        toast("This signal just changed. Review the new version before acknowledging.", "info");
        reload(true);
      } else toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function discuss() {
    try {
      const r = await post(`/api/feed/signals/${id}/discussion`);
      router.push(`/chat/${r.conversation_id}`);
    } catch (e) {
      toast(e.message, "error");
    }
  }

  return (
    <div className="space-y-5 pb-24 lg:pb-0">
      <Link href="/app/signals" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"><ArrowLeft className="size-4" />Signals</Link>
      {!live && (
        <Alert tone={s.status === "TARGET_HIT" ? "success" : s.status === "SL_HIT" || s.status === "CANCELLED" ? "danger" : "info"}
          title={s.status === "CANCELLED" ? "This signal was cancelled" : "This signal is closed"}>
          {s.closed_at ? `Closed ${fmtDateTime(s.closed_at)}. ` : ""}Don&apos;t act on it any further.
        </Alert>
      )}
      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <DirectionPill direction={s.direction} size="lg" />
          <h1 className="font-display text-[26px] font-semibold tracking-tight">{s.instrument}</h1>
          <StatusBadge status={s.status} />
          {s.is_pilot && <Badge tone="outline">Pilot</Badge>}
        </div>
        <div className="mt-2"><SignalMeta s={s} /></div>
        <p className="mt-1 text-[12.5px] text-muted">From {s.publisher_name} · {fmtDateTime(s.published_at)} · <span className="num">{s.ref}</span> · v{s.version}</p>
        <div className="mt-4"><Levels s={s} /></div>
        {s.analysis && (
          <div className="mt-4">
            <div className="text-[12.5px] font-semibold text-muted">Analysis</div>
            <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink-2">{s.analysis}</p>
          </div>
        )}
        {!s.is_platform && (
          <Button variant="secondary" size="sm" icon={MessageSquare} className="mt-4" onClick={discuss}>Discuss this signal</Button>
        )}
      </Card>

      <Changes s={s} />
      {s.outcomes.length > 0 && <Card><SectionTitle title="Updates from your sub-broker" /><OutcomeList outcomes={s.outcomes} /></Card>}
      <Card><SectionTitle title="Version history" subtitle="Published signals are never overwritten." /><VersionHistory versions={s.versions} /></Card>
      <RiskDisclosure text={s.risk_disclosure} />

      <div className="fixed inset-x-0 bottom-16 z-30 border-t border-line bg-canvas/95 px-4 py-3 backdrop-blur lg:static lg:border-0 lg:bg-transparent lg:p-0 safe-bottom">
        <div className="mx-auto max-w-5xl">
          {s.my.needs_ack ? (
            <Button className="w-full lg:w-auto" size="lg" icon={CheckCircle2} loading={busy} onClick={acknowledge}>
              I&apos;ve read version {s.version}
            </Button>
          ) : s.my.acknowledged_at ? (
            <p className="flex items-center gap-2 text-sm text-buy"><CheckCircle2 className="size-4" />Acknowledged v{s.my.acknowledged_version} at {fmtDateTime(s.my.acknowledged_at)}</p>
          ) : (
            <p className="text-sm text-muted">This signal is no longer live.</p>
          )}
        </div>
      </div>
    </div>
  );
}

export default function SignalDetailPage() {
  return <AppShell roles={["client"]}><Detail /></AppShell>;
}
