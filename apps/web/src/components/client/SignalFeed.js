"use client";

import { useCallback, useEffect, useState } from "react";
import { History, Search, Signal } from "lucide-react";
import { Button, Card, EmptyState, ErrorState, Input, LoadingList, Tabs } from "@/components/ui";
import { SignalCard } from "@/components/signals/SignalParts";
import { get, qs } from "@/lib/api";
import { useRealtime } from "@/lib/realtime";

/** Paged client feed. scope: live | history */
export default function SignalFeed({ scope, brokerName }) {
  const [items, setItems] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState({ loading: true, error: null, more: false });
  const [filter, setFilter] = useState("all");
  const [q, setQ] = useState("");
  const [fresh, setFresh] = useState(new Set());

  const load = useCallback(async (silent = false) => {
    if (!silent) setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const d = await get(`/api/feed/signals${qs({ scope, limit: 20 })}`);
      setItems((prev) => {
        const old = new Set(prev.map((x) => x.id));
        if (silent && prev.length) setFresh(new Set(d.items.filter((x) => !old.has(x.id)).map((x) => x.id)));
        return d.items;
      });
      setNext(d.next_before);
      setState({ loading: false, error: null, more: false });
    } catch (error) {
      setState({ loading: false, error, more: false });
    }
  }, [scope]);

  useEffect(() => { load(); }, [load]);
  useRealtime("signal.new", () => load(true));
  useRealtime("signal.updated", () => load(true));
  useRealtime("connected", () => load(true));

  async function more() {
    setState((s) => ({ ...s, more: true }));
    try {
      const d = await get(`/api/feed/signals${qs({ scope, limit: 20, before: next })}`);
      setItems((x) => [...x, ...d.items.filter((i) => !x.some((y) => y.id === i.id))]);
      setNext(d.next_before);
    } finally {
      setState((s) => ({ ...s, more: false }));
    }
  }

  let shown = items;
  if (filter === "ack") shown = shown.filter((s) => s.my?.needs_ack);
  if (filter === "updated") shown = shown.filter((s) => s.version > 1);
  if (q.trim()) shown = shown.filter((s) => `${s.instrument} ${s.contract || ""} ${s.ref}`.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <div className="space-y-4">
      {scope === "live" ? (
        <Tabs value={filter} onChange={setFilter} tabs={[
          { value: "all", label: "All" },
          { value: "ack", label: "Needs acknowledgement", count: items.filter((s) => s.my?.needs_ack).length },
          { value: "updated", label: "Updated" },
        ]} />
      ) : (
        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input className="pl-9" placeholder="Filter by instrument" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter by instrument" />
        </div>
      )}
      {state.loading ? <LoadingList rows={3} /> : state.error ? <ErrorState error={state.error} onRetry={() => load()} /> : shown.length ? (
        <div className="space-y-3">
          {shown.map((s) => (
            <div key={s.id} className={fresh.has(s.id) ? "rounded-lg ring-2 ring-brand-200 animate-in" : ""}>
              <SignalCard s={s} showMy={scope === "live"} href={`/app/signals/${s.id}`} />
            </div>
          ))}
          {next && <Button variant="secondary" className="w-full" loading={state.more} onClick={more}>Load more</Button>}
        </div>
      ) : (
        <Card>
          {scope === "live"
            ? <EmptyState icon={Signal} title={filter === "all" ? "No active signals right now" : "Nothing here"} body={filter === "all" ? `New signals from ${brokerName || "your sub-broker"} will appear here instantly.` : "No signals match this filter."} />
            : <EmptyState icon={History} title="No past signals yet" body="Closed, cancelled and expired signals are kept here with their full history." />}
        </Card>
      )}
    </div>
  );
}
