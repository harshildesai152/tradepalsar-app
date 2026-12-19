"use client";

import { useState } from "react";
import { Ban, Flag, PenLine } from "lucide-react";
import {
  Alert, Badge, Button, Card, Checkbox, ConfirmDialog, DirectionPill, ErrorState, Field, Funnel, Input, LoadingList,
  Modal, SectionTitle, Select, StatusBadge, Table, Tabs, Textarea,
} from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { post, qs } from "@/lib/api";
import { LIVE, fmtDateTime, fromISTInputValue, price, toISTInputValue } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import { useRealtime } from "@/lib/realtime";
import { Levels, OutcomeList, RiskDisclosure, SignalMeta, VersionHistory } from "./SignalParts";

function ModifyModal({ s, open, onClose, onDone }) {
  const toast = useToast();
  const [f, setF] = useState(() => ({
    entry_low: s.entry_low, entry_high: s.entry_high, stop_loss: s.stop_loss, targets: [...s.targets],
    valid_until: s.valid_until ? toISTInputValue(s.valid_until) : "", analysis: s.analysis || "", reason: "",
  }));
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const body = { reason: f.reason };
      if (f.entry_low !== s.entry_low) body.entry_low = f.entry_low;
      if (f.entry_high !== s.entry_high) body.entry_high = f.entry_high;
      if (f.stop_loss !== s.stop_loss) body.stop_loss = f.stop_loss;
      if (JSON.stringify(f.targets) !== JSON.stringify(s.targets)) body.targets = f.targets.filter(Boolean);
      const vu = fromISTInputValue(f.valid_until);
      if (vu && vu !== s.valid_until) body.valid_until = vu;
      if ((f.analysis || null) !== (s.analysis || null)) body.analysis = f.analysis;
      const r = await post(`/api/signals/${s.id}/modify`, body);
      toast(`Version ${r.version} sent to ${s.recipient_count} clients.`);
      onDone();
      onClose();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="Modify signal" footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button onClick={save} loading={busy} disabled={f.reason.trim().length < 3}>Send update</Button>
    </>}>
      <div className="space-y-4">
        <Alert tone="info">Clients keep the original values and see exactly what changed and why.</Alert>
        {err && <Alert tone="danger">{err.message}</Alert>}
        <div className="grid grid-cols-3 gap-3">
          <Field label="Entry from"><Input className="num" value={f.entry_low} onChange={set("entry_low")} /></Field>
          <Field label="Entry to"><Input className="num" value={f.entry_high} onChange={set("entry_high")} /></Field>
          <Field label="Stop loss"><Input className="num" value={f.stop_loss} onChange={set("stop_loss")} /></Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          {f.targets.map((t, i) => (
            <Field key={i} label={`Target ${i + 1}`}>
              <Input className="num" value={t} onChange={(e) => setF((x) => ({ ...x, targets: x.targets.map((v, j) => (j === i ? e.target.value : v)) }))} />
            </Field>
          ))}
        </div>
        <Field label="Valid until (IST)"><Input type="datetime-local" value={f.valid_until} onChange={set("valid_until")} /></Field>
        <Field label="Analysis"><Textarea value={f.analysis} onChange={set("analysis")} className="min-h-20" /></Field>
        <Field label="Reason for change" required hint="Clients see this."><Input value={f.reason} onChange={set("reason")} placeholder="e.g. Trail stop loss to cost" /></Field>
      </div>
    </Modal>
  );
}

function OutcomeModal({ s, open, onClose, onDone }) {
  const toast = useToast();
  const [f, setF] = useState({ kind: "TARGET", target_index: "1", price: "", note: "", close: false });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      await post(`/api/signals/${s.id}/outcome`, {
        kind: f.kind, target_index: f.kind === "TARGET" ? Number(f.target_index) : null, price: f.price || null,
        note: f.note || null, close: f.kind === "TARGET" ? f.close : true,
      });
      toast("Update sent to clients.");
      onDone();
      onClose();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="Record what happened" size="sm" footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button onClick={save} loading={busy}>Send update</Button>
    </>}>
      <div className="space-y-4">
        {err && <Alert tone="danger">{err.message}</Alert>}
        <Field label="Outcome">
          <Select value={f.kind} onChange={(e) => setF((x) => ({ ...x, kind: e.target.value }))}>
            <option value="TARGET">Target achieved</option>
            <option value="STOP_LOSS">Stop loss hit (closes signal)</option>
            <option value="EXIT">Exit / close signal</option>
          </Select>
        </Field>
        {f.kind === "TARGET" && (
          <Field label="Which target">
            <Select value={f.target_index} onChange={(e) => setF((x) => ({ ...x, target_index: e.target.value }))}>
              {s.targets.map((t, i) => <option key={i} value={i + 1}>Target {i + 1} · {price(t)}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Price (optional)"><Input className="num" value={f.price} onChange={(e) => setF((x) => ({ ...x, price: e.target.value }))} /></Field>
        <Field label="Note (optional)"><Input value={f.note} onChange={(e) => setF((x) => ({ ...x, note: e.target.value }))} /></Field>
        {f.kind === "TARGET" && <Checkbox checked={f.close} onChange={(e) => setF((x) => ({ ...x, close: e.target.checked }))} label="Close the signal as Target hit" />}
        <p className="text-[12.5px] text-muted">Outcomes are recorded exactly as you report them. Trade Pulsar never calculates or edits results.</p>
      </div>
    </Modal>
  );
}

const EVENT_LABEL = {
  PUBLISHED: "Published", DISPATCHED: "Dispatched to devices", MODIFIED: "Modified", CANCELLED: "Cancelled",
  TARGET_ACHIEVED: "Target achieved", TARGET_HIT: "Closed: target hit", SL_HIT: "Closed: stop loss hit", CLOSED: "Closed",
  EXPIRED: "Expired", ACKNOWLEDGED: "Acknowledged by a client",
};

export default function SignalReport({ id }) {
  const toast = useToast();
  const { data: s, error, loading, reload } = useApi(`/api/signals/${id}`);
  const [tab, setTab] = useState("recipients");
  const [filter, setFilter] = useState("all");
  const rec = useApi(s && s.status !== "DRAFT" ? `/api/signals/${id}/recipients${qs({ filter })}` : null, [s?.status]);
  const [modal, setModal] = useState(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  useRealtime("connected", () => reload(true));

  if (loading) return <LoadingList rows={3} />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const live = LIVE.includes(s.status);

  async function cancel() {
    setBusy(true);
    try {
      await post(`/api/signals/${id}/cancel`, { reason });
      toast("Signal cancelled. Clients have been notified.");
      setModal(null);
      reload();
    } catch (e) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <DirectionPill direction={s.direction} size="lg" />
              <h1 className="font-display text-2xl font-semibold tracking-tight">{s.instrument}</h1>
              <StatusBadge status={s.status} />
              {s.is_pilot && <Badge tone="outline">Pilot</Badge>}
            </div>
            <div className="mt-2"><SignalMeta s={s} /></div>
            <p className="mt-1 text-[12.5px] text-muted">
              <span className="num">{s.ref}</span> · v{s.version} · {s.published_at ? `published ${fmtDateTime(s.published_at)}` : "draft"} · {s.recipient_count} recipients
            </p>
          </div>
          {live && (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" icon={PenLine} onClick={() => setModal("modify")}>Modify</Button>
              <Button variant="secondary" size="sm" icon={Flag} onClick={() => setModal("outcome")}>Record outcome</Button>
              <Button variant="danger" size="sm" icon={Ban} onClick={() => { setReason(""); setModal("cancel"); }}>Cancel</Button>
            </div>
          )}
        </div>
        <div className="mt-4"><Levels s={s} /></div>
        {s.analysis && <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-ink-2">{s.analysis}</p>}
      </Card>

      {s.funnel && (
        <Card>
          <SectionTitle title="Delivery" subtitle="Each stage is tracked separately. Acknowledged means the client confirmed the latest version." />
          <Funnel data={s.funnel} />
        </Card>
      )}

      <Tabs value={tab} onChange={setTab} tabs={[
        { value: "recipients", label: "Recipients" }, { value: "versions", label: `Versions (${s.versions.length})` },
        { value: "events", label: "Activity" }, { value: "outcomes", label: "Outcomes" },
      ]} />

      {tab === "recipients" && (
        <div className="space-y-3">
          <Select value={filter} onChange={(e) => setFilter(e.target.value)} className="max-w-xs">
            <option value="all">All recipients</option>
            <option value="unopened">Not opened yet</option>
            <option value="unacknowledged">Not acknowledged</option>
          </Select>
          {rec.loading ? <LoadingList rows={2} /> : rec.error ? <ErrorState error={rec.error} onRetry={rec.reload} /> : (
            <Table rowKey="user_id" rows={rec.data || []} empty={<p className="py-6 text-center text-sm text-muted">No recipients match.</p>} columns={[
              { key: "full_name", label: "Client", render: (r) => <div><div className="font-medium">{r.full_name}</div><div className="text-[12px] text-muted">{r.email}</div></div> },
              { key: "delivered_at", label: "Delivered", render: (r) => r.delivered_at ? fmtDateTime(r.delivered_at) : <span className="text-faint">—</span> },
              { key: "opened_at", label: "Opened", render: (r) => r.opened_at ? fmtDateTime(r.opened_at) : <span className="text-faint">—</span> },
              { key: "acknowledged_at", label: "Acknowledged", render: (r) => r.acknowledged_at
                ? <span>{fmtDateTime(r.acknowledged_at)} {r.acknowledged_version !== s.version && <Badge tone="warn">v{r.acknowledged_version}</Badge>}</span>
                : <span className="text-faint">—</span> },
            ]} />
          )}
        </div>
      )}
      {tab === "versions" && <Card><VersionHistory versions={s.versions} /></Card>}
      {tab === "events" && (
        <Card padded={false}>
          <ul className="divide-y divide-line">
            {s.events.map((e, i) => (
              <li key={i} className="flex items-start justify-between gap-3 px-4 py-3 text-sm">
                <div>
                  <div className="font-medium">{EVENT_LABEL[e.type] || e.type}{e.version ? ` · v${e.version}` : ""}</div>
                  {e.data?.reason && <div className="text-[12.5px] text-muted">{e.data.reason}</div>}
                  {e.data?.recipients != null && <div className="text-[12.5px] text-muted">{e.data.recipients} recipients</div>}
                </div>
                <span className="whitespace-nowrap text-[12px] text-muted">{fmtDateTime(e.created_at)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {tab === "outcomes" && (s.outcomes.length ? <OutcomeList outcomes={s.outcomes} /> : <p className="py-6 text-center text-sm text-muted">No outcomes recorded yet.</p>)}

      <RiskDisclosure text={s.risk_disclosure} />

      {modal === "modify" && <ModifyModal s={s} open onClose={() => setModal(null)} onDone={reload} />}
      {modal === "outcome" && <OutcomeModal s={s} open onClose={() => setModal(null)} onDone={reload} />}
      <ConfirmDialog open={modal === "cancel"} onClose={() => setModal(null)} onConfirm={cancel} loading={busy} tone="danger"
        title="Cancel this signal?" confirmLabel="Cancel signal" disabled={reason.trim().length < 3}>
        <p>All {s.recipient_count} recipients are notified immediately. This can&apos;t be undone.</p>
        <Field label="Reason (clients see this)" htmlFor="cr">
          <Input id="cr" className="mt-2" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Market conditions changed" />
        </Field>
        {reason.trim().length < 3 && <p className="mt-1 text-[12px] text-muted">Add a short reason to continue.</p>}
      </ConfirmDialog>
    </div>
  );
}
