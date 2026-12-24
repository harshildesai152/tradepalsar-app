"use client";

import { useEffect, useRef, useState } from "react";
import { RefreshCw, Trash2 } from "lucide-react";
import { useDo } from "@/components/admin/Forms";
import AppShell from "@/components/shell/AppShell";
import { Alert, Badge, Button, Card, Checkbox, ErrorState, Field, Input, LoadingList, PageHeader, SectionTitle, Stat, Table } from "@/components/ui";
import { del, post, put } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";

const SOURCE = { upstox: "Upstox", angel: "Angel One", exchange: "NSE circular", broker: "Broker's list", admin: "Entered here" };
const longDay = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function Instruments({ d, reload }) {
  const [run, busy] = useDo();
  const [reading, setReading] = useState(false);
  const before = useRef(null);
  // Reading the list takes up to a minute on the server: look again until it shows a new time or an error.
  useEffect(() => {
    if (!reading) return undefined;
    const look = setInterval(() => reload(true), 4000);
    const stop = setTimeout(() => setReading(false), 120000);
    return () => { clearInterval(look); clearTimeout(stop); };
  }, [reading, reload]);
  const now = JSON.stringify([d.list?.loaded_at, d.last_error]);
  useEffect(() => { if (reading && before.current !== now) setReading(false); }, [reading, now]);
  const refresh = async () => {
    before.current = now;
    if (await run(() => post("/api/admin/market/refresh"))) setReading(true);
  };
  return (
    <Card>
      <SectionTitle title="Instruments, lot sizes, expiries and strikes" subtitle={d.next_update ? `Read every trading day. Next time ${fmtDateTime(d.next_update)}.` : "Read from a broker's public list every trading day."}
        action={<Button size="sm" variant="secondary" icon={RefreshCw} loading={busy || reading} onClick={refresh}>{reading ? "Reading" : "Read now"}</Button>} />
      {d.last_error && <Alert tone="danger" className="mb-3" title="The last try failed">{d.last_error}</Alert>}
      {d.list ? (
        <>
          <p className="mb-3 flex flex-wrap items-center gap-2 text-sm text-ink-2"><Badge tone={d.list.fresh ? "buy" : "warn"}>{d.list.fresh ? "Up to date" : "Old"}</Badge>From {SOURCE[d.list.source] || d.list.source}, {fmtDateTime(d.list.loaded_at)}</p>
          <div className="grid grid-cols-3 gap-3"><Stat label="Shares" value={d.list.shares} /><Stat label="With F&O" value={d.list.underlyings} /><Stat label="Expiries" value={d.list.expiries} /></div>
        </>
      ) : <p className="py-3 text-sm text-muted">Not loaded yet. Until then APs type the strike and lot size, and new lots are not checked.</p>}
    </Card>
  );
}

function Days({ days, reload }) {
  const [run, busy] = useDo();
  const [f, setF] = useState({ day: "", name: "", is_open: false });
  const add = async (e) => {
    e.preventDefault();
    if (await run(() => put(`/api/admin/market/days/${f.day}`, { name: f.name.trim(), is_open: f.is_open }), "Saved. Open apps get it now.")) { setF({ day: "", name: "", is_open: false }); reload(true); }
  };
  const remove = async (d) => { if (await run(() => del(`/api/admin/market/days/${d.day}`), "Removed.")) reload(true); };
  return (
    <Card>
      <SectionTitle title="Holidays and special days" subtitle="Weekdays without trading, and weekend days with trading." />
      <form onSubmit={add} className="mb-4 grid items-end gap-3 rounded-md bg-surface p-3 sm:grid-cols-[170px_1fr_auto]">
        <Field label="Day" htmlFor="dd"><Input id="dd" type="date" required value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} /></Field>
        <Field label="Name" htmlFor="dn"><Input id="dn" required minLength={3} maxLength={120} placeholder="Election day in Maharashtra" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Button type="submit" loading={busy}>Add</Button>
        <Checkbox className="sm:col-span-3" checked={f.is_open} onChange={(e) => setF({ ...f, is_open: e.target.checked })} label="The market is open on this weekend day" />
      </form>
      <Table rows={days} rowKey="day" empty={<p className="py-3 text-sm text-muted">No days listed.</p>} columns={[
        { key: "d", label: "Day", render: (d) => <span className="whitespace-nowrap font-medium">{longDay(d.day)}</span> },
        { key: "n", label: "Name", render: (d) => d.name },
        { key: "o", label: "Market", render: (d) => <Badge tone={d.is_open ? "buy" : "neutral"}>{d.is_open ? "Open" : "Closed"}</Badge> },
        { key: "s", label: "Source", className: "hidden sm:table-cell", render: (d) => SOURCE[d.source] || d.source },
        { key: "x", label: "", render: (d) => <Button size="sm" variant="ghost" icon={Trash2} disabled={busy} onClick={() => remove(d)} aria-label={`Remove ${d.name}`} /> },
      ]} />
    </Card>
  );
}

function Inner() {
  const { data, error, loading, reload } = useApi("/api/admin/market");
  if (loading) return <LoadingList rows={4} />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return <div className="space-y-5"><Instruments d={data} reload={reload} /><Days days={data.days} reload={reload} /></div>;
}

export default function MarketPage() {
  return <AppShell><PageHeader title="Market data" subtitle="Live prices need a licensed provider and are not connected." /><Inner /></AppShell>;
}
