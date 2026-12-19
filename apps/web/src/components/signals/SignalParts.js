"use client";

import Link from "next/link";
import { ChevronRight, Clock, PenLine, ShieldAlert } from "lucide-react";
import { Badge, Card, DirectionPill, StatusBadge, cx } from "@/components/ui";
import { LIVE, entryText, fmtDateTime, price, relTime } from "@/lib/format";

export function Levels({ s, compact = false }) {
  const cells = [
    ["Entry", entryText(s)],
    ["Stop loss", price(s.stop_loss), "text-sell"],
    ...s.targets.map((t, i) => [`Target ${i + 1}`, price(t), "text-buy"]),
  ];
  return (
    <dl className={cx("grid gap-2", compact ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-4")}>
      {cells.slice(0, compact ? 3 : cells.length).map(([k, v, tone]) => (
        <div key={k} className="rounded-md bg-surface px-3 py-2">
          <dt className="text-[11.5px] font-medium text-muted">{k}</dt>
          <dd className={cx("num mt-0.5 text-[15px] font-semibold", tone || "text-ink")}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SignalMeta({ s }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted">
      <span>{s.segment.charAt(0) + s.segment.slice(1).toLowerCase()}</span>
      {s.contract && <span className="text-ink-2">{s.contract}</span>}
      {s.expiry && <span>Exp {s.expiry}</span>}
      <span>{s.validity.charAt(0) + s.validity.slice(1).toLowerCase()}</span>
      {s.valid_until && <span className="inline-flex items-center gap-1"><Clock className="size-3" />till {fmtDateTime(s.valid_until)}</span>}
    </div>
  );
}

export function SignalCard({ s, href, showMy = false, footer }) {
  const live = LIVE.includes(s.status);
  const inner = (
    <Card className={cx("group transition-shadow hover:shadow-[var(--shadow-raised)]", !live && "bg-surface/40")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <DirectionPill direction={s.direction} />
            <h3 className="font-display text-[17px] font-semibold tracking-tight truncate">{s.instrument}</h3>
            {s.is_modified && <Badge tone="warn"><PenLine className="size-3" />v{s.version}</Badge>}
            {s.is_pilot && <Badge tone="outline">Pilot</Badge>}
          </div>
          <div className="mt-1.5"><SignalMeta s={s} /></div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <StatusBadge status={s.status} />
          {showMy && s.my?.needs_ack && <Badge tone="brand">Acknowledge</Badge>}
          {showMy && s.my?.unseen_update && s.version > 1 && <Badge tone="warn">Updated</Badge>}
        </div>
      </div>
      <div className="mt-3"><Levels s={s} compact /></div>
      <div className="mt-3 flex items-center justify-between text-[12.5px] text-muted">
        <span className="truncate">{s.publisher_name ? `${s.publisher_name} · ` : ""}{relTime(s.published_at || s.created_at)} <span className="num text-faint">· {s.ref}</span></span>
        {href && <ChevronRight className="size-4 text-faint group-hover:text-ink" />}
      </div>
      {footer}
    </Card>
  );
  return href ? <Link href={href} className="block">{inner}</Link> : inner;
}

export function VersionHistory({ versions }) {
  if (!versions?.length) return null;
  return (
    <ol className="relative space-y-4 border-l border-line pl-5">
      {[...versions].reverse().map((v, i) => (
        <li key={v.version} className="relative">
          <span className={cx("absolute -left-[26px] top-1 size-3 rounded-full border-2 border-canvas", i === 0 ? "bg-brand-600" : "bg-line-strong")} />
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">Version {v.version}{v.version === 1 && " · original"}</span>
            <span className="text-[12.5px] text-muted">{fmtDateTime(v.created_at)}</span>
          </div>
          {v.reason && <p className="mt-0.5 text-[13px] text-ink-2">Reason: {v.reason}</p>}
          <p className="num mt-1 text-[12.5px] text-muted">
            Entry {v.entry_low === v.entry_high ? price(v.entry_low) : `${price(v.entry_low)}–${price(v.entry_high)}`} · SL {price(v.stop_loss)} · T {v.targets.map(price).join(" / ")}
          </p>
        </li>
      ))}
    </ol>
  );
}

export function RiskDisclosure({ text }) {
  return (
    <div className="flex gap-3 rounded-md border border-line bg-surface px-4 py-3">
      <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" />
      <p className="text-[12.5px] leading-relaxed text-ink-2">{text}</p>
    </div>
  );
}

export function OutcomeList({ outcomes }) {
  if (!outcomes?.length) return null;
  const label = (o) => (o.kind === "TARGET" ? `Target ${o.target_index} achieved` : o.kind === "STOP_LOSS" ? "Stop loss hit" : "Exited");
  return (
    <ul className="space-y-2">
      {outcomes.map((o, i) => (
        <li key={i} className="flex items-start justify-between gap-3 rounded-md bg-surface px-3 py-2 text-sm">
          <div>
            <span className={cx("font-medium", o.kind === "STOP_LOSS" ? "text-sell" : o.kind === "TARGET" ? "text-buy" : "text-ink")}>{label(o)}</span>
            {o.price && <span className="num ml-2 text-ink-2">@ {price(o.price)}</span>}
            {o.note && <p className="text-[12.5px] text-muted">{o.note}</p>}
          </div>
          <span className="text-[12px] text-muted whitespace-nowrap">{fmtDateTime(o.created_at)}</span>
        </li>
      ))}
    </ul>
  );
}
