"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Minus, Plus, Search, Users } from "lucide-react";
import { Alert, Badge, Button, Card, Checkbox, DirectionPill, Field, Input, Modal, SectionTitle, Select, Textarea, cx } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { get, post, put, qs } from "@/lib/api";
import { fromISTInputValue, price, uid } from "@/lib/format";
import { useDebounced } from "@/lib/hooks";

const SEGMENTS = ["EQUITY", "FUTURES", "OPTIONS", "INDEX", "COMMODITY", "CURRENCY"];
const VALIDITIES = [["INTRADAY", "Intraday"], ["BTST", "BTST"], ["SWING", "Swing"], ["POSITIONAL", "Positional"]];
const cap = (s) => s.charAt(0) + s.slice(1).toLowerCase();

const EMPTY = {
  instrument: "", segment: "OPTIONS", contract: "", expiry: "", direction: "BUY", entry_low: "", entry_high: "",
  stop_loss: "", targets: [""], validity: "INTRADAY", valid_until: "", analysis: "", risk_disclosure: "",
};

/** Client-side mirror of the server's level checks, for instant feedback. The server re-checks. */
function levelProblems(f) {
  const lo = Number(f.entry_low), hi = Number(f.entry_high || f.entry_low), sl = Number(f.stop_loss);
  const ts = f.targets.filter((t) => t !== "").map(Number);
  if (!lo || !sl || !ts.length) return null;
  if (lo > hi) return "Entry low can't be above entry high.";
  if (f.direction === "BUY") {
    if (sl >= lo) return "For BUY, the stop loss must be below the entry.";
    if (ts.some((t) => t <= hi)) return "For BUY, every target must be above the entry.";
    if (ts.some((t, i) => i && t < ts[i - 1])) return "List BUY targets nearest first (ascending).";
  } else {
    if (sl <= hi) return "For SELL, the stop loss must be above the entry.";
    if (ts.some((t) => t >= lo)) return "For SELL, every target must be below the entry.";
    if (ts.some((t, i) => i && t > ts[i - 1])) return "List SELL targets nearest first (descending).";
  }
  return null;
}

function toPayload(f) {
  return {
    instrument: f.instrument.trim(), segment: f.segment, contract: f.contract.trim() || null, expiry: f.expiry || null,
    direction: f.direction, entry_low: f.entry_low, entry_high: f.entry_high || f.entry_low, stop_loss: f.stop_loss,
    targets: f.targets.filter((t) => t !== ""), validity: f.validity, valid_until: fromISTInputValue(f.valid_until),
    analysis: f.analysis.trim() || null, risk_disclosure: f.risk_disclosure.trim() || null,
  };
}

function AudiencePicker({ mode, audience, setAudience }) {
  const [groups, setGroups] = useState([]);
  const [tenants, setTenants] = useState([]);
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  const [clients, setClients] = useState([]);
  const [picked, setPicked] = useState({}); // id -> name

  useEffect(() => {
    if (mode === "broker") get("/api/broker/groups").then(setGroups).catch(() => {});
    else get("/api/admin/tenants?status=active").then(setTenants).catch(() => {});
  }, [mode]);
  useEffect(() => {
    if (mode === "broker" && audience.kind === "CLIENTS")
      get(`/api/broker/clients${qs({ q: dq, status: "active", limit: 30 })}`).then((d) => setClients(d.items)).catch(() => {});
  }, [mode, audience.kind, dq]);

  const options = mode === "broker"
    ? [["ALL_CLIENTS", "All my active clients"], ["GROUPS", "Selected groups"], ["CLIENTS", "Selected clients"]]
    : [["ALL_CLIENTS", "All clients of all sub-brokers"], ["TENANTS", "Clients of selected sub-brokers"]];
  const toggle = (key, id) =>
    setAudience((a) => ({ ...a, [key]: a[key].includes(id) ? a[key].filter((x) => x !== id) : [...a[key], id] }));

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-3">
        {options.map(([k, label]) => (
          <button type="button" key={k} onClick={() => setAudience((a) => ({ ...a, kind: k }))}
            className={cx("rounded-md border px-3 py-2.5 text-left text-sm transition-colors",
              audience.kind === k ? "border-brand-500 bg-brand-50 text-brand-700 font-medium" : "border-line hover:border-line-strong")}>
            {label}
          </button>
        ))}
      </div>
      {audience.kind === "GROUPS" && (
        groups.length ? (
          <div className="flex flex-wrap gap-2">
            {groups.map((g) => (
              <button type="button" key={g.id} onClick={() => toggle("group_ids", g.id)}
                className={cx("rounded-full border px-3 py-1.5 text-[13px]", audience.group_ids.includes(g.id) ? "border-brand-500 bg-brand-600 text-white" : "border-line hover:border-line-strong")}>
                {g.name} <span className="opacity-70">· {g.member_count}</span>
              </button>
            ))}
          </div>
        ) : <Alert tone="info">You have no groups yet. Create them in Groups.</Alert>
      )}
      {audience.kind === "TENANTS" && (
        <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-line p-2 scrollbar-thin">
          {tenants.map((t) => (
            <Checkbox key={t.id} checked={audience.tenant_ids.includes(t.id)} onChange={() => toggle("tenant_ids", t.id)}
              label={`${t.name}`} description={`${t.clients} clients`} className="rounded px-2 py-1.5 hover:bg-surface" />
          ))}
          {!tenants.length && <p className="p-2 text-sm text-muted">No active sub-brokers yet.</p>}
        </div>
      )}
      {audience.kind === "CLIENTS" && (
        <div className="space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
            <Input placeholder="Search clients by name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
          </div>
          {Object.keys(picked).length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(picked).map(([id, name]) => (
                <button type="button" key={id} className="rounded-full bg-brand-600 px-2.5 py-1 text-[12.5px] text-white"
                  onClick={() => { toggle("client_ids", id); setPicked((p) => { const n = { ...p }; delete n[id]; return n; }); }}>
                  {name} ✕
                </button>
              ))}
            </div>
          )}
          <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-line p-2 scrollbar-thin">
            {clients.map((c) => (
              <Checkbox key={c.id} checked={audience.client_ids.includes(c.id)} label={c.full_name} description={c.email}
                className="rounded px-2 py-1.5 hover:bg-surface"
                onChange={() => { toggle("client_ids", c.id); setPicked((p) => { const n = { ...p }; if (n[c.id]) delete n[c.id]; else n[c.id] = c.full_name; return n; }); }} />
            ))}
            {!clients.length && <p className="p-2 text-sm text-muted">No matching active clients.</p>}
          </div>
        </div>
      )}
    </div>
  );
}

export default function SignalComposer({ mode = "broker", defaultRisk, pilot, reportHref }) {
  const router = useRouter();
  const toast = useToast();
  const [f, setF] = useState(EMPTY);
  const [audience, setAudience] = useState({ kind: "ALL_CLIENTS", group_ids: [], client_ids: [], tenant_ids: [] });
  const [error, setError] = useState(null);
  const [review, setReview] = useState(null); // { draft, preview }
  const [busy, setBusy] = useState(false);
  const [ack, setAck] = useState(false);
  const [idemKey, setIdemKey] = useState(uid);

  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const problem = useMemo(() => levelProblems(f), [f]);
  const needsExpiry = ["OPTIONS", "FUTURES"].includes(f.segment);
  const audienceEmpty =
    (audience.kind === "GROUPS" && !audience.group_ids.length) ||
    (audience.kind === "CLIENTS" && !audience.client_ids.length) ||
    (audience.kind === "TENANTS" && !audience.tenant_ids.length);
  const canReview = f.instrument && f.entry_low && f.stop_loss && f.targets.some((t) => t) && !problem && (!needsExpiry || f.expiry) && !audienceEmpty;

  async function openReview(e) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const payload = toPayload(f);
      const draft = review?.draft ? await put(`/api/signals/${review.draft.id}`, payload) : await post("/api/signals", payload);
      const preview = await post("/api/signals/audience-preview", audience);
      setReview({ draft, preview });
      setAck(false);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    setBusy(true);
    setError(null);
    try {
      const res = await post(`/api/signals/${review.draft.id}/publish`, { audience, confirm_recipient_count: review.preview.recipient_count },
        { headers: { "Idempotency-Key": idemKey } });
      toast(`Signal ${res.ref} published to ${res.recipient_count} client${res.recipient_count === 1 ? "" : "s"}.`);
      setIdemKey(uid());
      router.push(reportHref(res.id));
    } catch (err) {
      if (err.code === "AUDIENCE_CHANGED") {
        const preview = await post("/api/signals/audience-preview", audience).catch(() => null);
        if (preview) setReview((r) => ({ ...r, preview }));
      }
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft() {
    setBusy(true);
    setError(null);
    try {
      const payload = toPayload(f);
      if (review?.draft) await put(`/api/signals/${review.draft.id}`, payload);
      else await post("/api/signals", payload);
      toast("Draft saved.");
      router.push(mode === "admin" ? "/admin/signals?tab=draft" : "/broker/signals?tab=draft");
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const tgt = (i) => (e) => setF((x) => ({ ...x, targets: x.targets.map((t, j) => (j === i ? e.target.value : t)) }));

  return (
    <form onSubmit={openReview} className="grid gap-5 lg:grid-cols-[1fr_340px]">
      <div className="space-y-5">
        {pilot && <Alert tone="warn" title="Pilot publishing">Signals from your workspace are labelled “Pilot” until Trade Pulsar verifies your publisher registration.</Alert>}
        {error && !review && <Alert tone="danger">{error.message}</Alert>}
        <Card>
          <SectionTitle title="Instrument" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Instrument" required htmlFor="ins" hint="Symbol, e.g. NIFTY, RELIANCE">
              <Input id="ins" required value={f.instrument} onChange={(e) => setF((x) => ({ ...x, instrument: e.target.value.toUpperCase() }))} autoComplete="off" />
            </Field>
            <Field label="Segment" htmlFor="seg">
              <Select id="seg" value={f.segment} onChange={set("segment")}>{SEGMENTS.map((s) => <option key={s} value={s}>{cap(s)}</option>)}</Select>
            </Field>
            <Field label="Contract" htmlFor="con" hint="e.g. NIFTY 24500 CE">
              <Input id="con" value={f.contract} onChange={set("contract")} />
            </Field>
            <Field label="Expiry" htmlFor="exp" required={needsExpiry}>
              <Input id="exp" type="date" value={f.expiry} onChange={set("expiry")} required={needsExpiry} />
            </Field>
          </div>
        </Card>

        <Card>
          <SectionTitle title="Trade levels" />
          <div className="mb-4 grid grid-cols-2 gap-2" role="radiogroup" aria-label="Direction">
            {["BUY", "SELL"].map((d) => (
              <button type="button" role="radio" aria-checked={f.direction === d} key={d} onClick={() => setF((x) => ({ ...x, direction: d }))}
                className={cx("h-11 rounded-md border text-sm font-bold tracking-wider transition-colors",
                  f.direction === d ? (d === "BUY" ? "border-buy bg-buy text-white" : "border-sell bg-sell text-white") : "border-line text-ink-2 hover:border-line-strong")}>
                {d}
              </button>
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Entry from" required htmlFor="el"><Input id="el" className="num" inputMode="decimal" required value={f.entry_low} onChange={set("entry_low")} /></Field>
            <Field label="Entry to" htmlFor="eh" hint="Leave empty for a single price"><Input id="eh" className="num" inputMode="decimal" value={f.entry_high} onChange={set("entry_high")} /></Field>
            <Field label="Stop loss" required htmlFor="sl"><Input id="sl" className="num" inputMode="decimal" required value={f.stop_loss} onChange={set("stop_loss")} /></Field>
          </div>
          <div className="mt-4 space-y-2">
            <div className="text-[13px] font-medium text-ink-2">Targets <span className="text-sell">*</span></div>
            {f.targets.map((t, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="w-8 text-[12.5px] font-medium text-muted">T{i + 1}</span>
                <Input className="num" inputMode="decimal" value={t} onChange={tgt(i)} aria-label={`Target ${i + 1}`} required={i === 0} />
                {f.targets.length > 1 && (
                  <Button type="button" variant="ghost" size="sm" aria-label={`Remove target ${i + 1}`}
                    onClick={() => setF((x) => ({ ...x, targets: x.targets.filter((_, j) => j !== i) }))}><Minus className="size-4" /></Button>
                )}
              </div>
            ))}
            {f.targets.length < 5 && (
              <Button type="button" variant="ghost" size="sm" icon={Plus} onClick={() => setF((x) => ({ ...x, targets: [...x.targets, ""] }))}>Add target</Button>
            )}
          </div>
          {problem && <Alert tone="warn" className="mt-4">{problem}</Alert>}
        </Card>

        <Card>
          <SectionTitle title="Validity and analysis" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Validity" htmlFor="val">
              <Select id="val" value={f.validity} onChange={set("validity")}>{VALIDITIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
            </Field>
            <Field label="Valid until (IST)" htmlFor="vu" hint="Signal expires automatically after this time">
              <Input id="vu" type="datetime-local" value={f.valid_until} onChange={set("valid_until")} />
            </Field>
          </div>
          <div className="mt-4 space-y-4">
            <Field label="Analysis" htmlFor="an" hint="Why this trade. Clients see this with the signal.">
              <Textarea id="an" value={f.analysis} onChange={set("analysis")} maxLength={4000} />
            </Field>
            <Field label="Risk disclosure" htmlFor="rd" hint="Leave empty to use your default disclosure.">
              <Textarea id="rd" value={f.risk_disclosure} onChange={set("risk_disclosure")} placeholder={defaultRisk || ""} maxLength={4000} className="min-h-20" />
            </Field>
          </div>
        </Card>
      </div>

      <div className="space-y-5 lg:sticky lg:top-4 lg:self-start">
        <Card>
          <SectionTitle title="Audience" subtitle="Only active clients receive signals." />
          <AudiencePicker mode={mode} audience={audience} setAudience={setAudience} />
        </Card>
        <div className="flex flex-col gap-2">
          <Button type="submit" size="lg" loading={busy && !review} disabled={!canReview} icon={Users}>Review recipients</Button>
          <Button type="button" variant="secondary" onClick={saveDraft} disabled={!f.instrument || busy}>Save as draft</Button>
        </div>
      </div>

      <Modal open={!!review} onClose={() => !busy && setReview(null)} title="Confirm and publish" size="md"
        footer={<>
          <Button variant="secondary" onClick={() => setReview(null)} disabled={busy}>Back to edit</Button>
          <Button onClick={publish} loading={busy} disabled={!ack || !review?.preview?.recipient_count} icon={CheckCircle2}>
            Publish to {review?.preview?.recipient_count ?? 0}
          </Button>
        </>}>
        {review && (
          <div className="space-y-4">
            {error && <Alert tone="danger">{error.message}</Alert>}
            <div className="rounded-md border border-line p-4">
              <div className="flex items-center gap-2">
                <DirectionPill direction={f.direction} />
                <span className="font-display text-lg font-semibold">{review.draft.instrument}</span>
                {review.draft.contract && <span className="text-sm text-muted">{review.draft.contract}</span>}
              </div>
              <p className="num mt-2 text-sm text-ink-2">
                Entry {review.draft.entry_low === review.draft.entry_high ? price(review.draft.entry_low) : `${price(review.draft.entry_low)} – ${price(review.draft.entry_high)}`}
                {" · "}SL {price(review.draft.stop_loss)}{" · "}Targets {review.draft.targets.map(price).join(" / ")}
              </p>
            </div>
            <div className="rounded-md bg-brand-50 p-4">
              <p className="text-sm text-brand-900">
                This goes to <span className="font-semibold">{review.preview.recipient_count} client{review.preview.recipient_count === 1 ? "" : "s"}</span>
                {audience.kind === "ALL_CLIENTS" ? (mode === "admin" ? " across all sub-brokers." : ", all your active clients.") : "."}
              </p>
              {review.preview.breakdown?.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">{review.preview.breakdown.map((b) => <Badge key={b.label} tone="brand">{b.label}{b.count != null ? ` · ${b.count}` : ""}</Badge>)}</div>
              )}
              {review.preview.sample_names?.length > 0 && (
                <p className="mt-2 text-[12.5px] text-brand-900/80">Including {review.preview.sample_names.slice(0, 5).join(", ")}{review.preview.recipient_count > 5 ? "…" : ""}</p>
              )}
            </div>
            {!review.preview.recipient_count && <Alert tone="warn">No active clients match this audience.</Alert>}
            <Checkbox checked={ack} onChange={(e) => setAck(e.target.checked)}
              label="I've checked the levels and the audience."
              description="Published signals can't be deleted. Changes create a new version that clients see." />
          </div>
        )}
      </Modal>
    </form>
  );
}
