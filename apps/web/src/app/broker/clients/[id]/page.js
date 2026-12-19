"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, MessageSquare } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import {
  Avatar, Badge, Button, Card, ConfirmDialog, DirectionPill, ErrorState, LoadingList, SectionTitle, Stat, Table, Textarea, cx,
} from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { patch, post } from "@/lib/api";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";

function Inner() {
  const { id } = useParams();
  const router = useRouter();
  const toast = useToast();
  const { data: c, error, loading, reload } = useApi(`/api/broker/clients/${id}`);
  const groups = useApi("/api/broker/groups");
  const [notes, setNotes] = useState("");
  const [sel, setSel] = useState([]);
  const [confirm, setConfirm] = useState(null);
  useEffect(() => {
    if (c) {
      setNotes(c.notes || "");
      setSel(c.groups.map((g) => g.id));
    }
  }, [c]);

  if (loading) return <LoadingList rows={3} />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  async function save(body, msg) {
    try {
      await patch(`/api/broker/clients/${id}`, body);
      toast(msg);
      reload(true);
    } catch (e) {
      toast(e.message, "error");
    }
  }
  async function message() {
    try {
      const r = await post("/api/chat/direct", { client_id: id });
      router.push(`/chat/${r.conversation_id}`);
    } catch (e) {
      toast(e.message, "error");
    }
  }
  const groupsChanged = JSON.stringify([...sel].sort()) !== JSON.stringify(c.groups.map((g) => g.id).sort());

  return (
    <div className="space-y-5">
      <Link href="/broker/clients" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"><ArrowLeft className="size-4" />Clients</Link>
      <Card className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <Avatar name={c.full_name} size={56} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-xl font-semibold">{c.full_name}</h1>
            <Badge tone={c.status === "active" ? "buy" : c.status === "pending" ? "warn" : "neutral"}>{c.status === "pending" ? "Waiting approval" : c.status}</Badge>
          </div>
          <p className="text-sm text-muted">{c.email}{c.phone ? ` · ${c.phone}` : ""}</p>
          <p className="text-[12.5px] text-muted">Joined {fmtDate(c.joined_at)}{c.approved_at ? ` · approved ${fmtDate(c.approved_at)}` : ""}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {c.status === "active" && <Button variant="secondary" icon={MessageSquare} onClick={message}>Message</Button>}
          {c.status === "pending" && <Button onClick={() => setConfirm("active")}>Approve</Button>}
          {c.status === "active" && <Button variant="ghost" onClick={() => setConfirm("suspended")}>Pause</Button>}
          {c.status === "suspended" && <Button variant="secondary" onClick={() => setConfirm("active")}>Reactivate</Button>}
        </div>
      </Card>

      <div className="grid grid-cols-3 gap-3">
        <Stat label="Signals received" value={c.activity.signals_received} />
        <Stat label="Opened" value={c.activity.opened} />
        <Stat label="Acknowledged" value={c.activity.acknowledged} />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <SectionTitle title="Groups" subtitle="Groups decide which group signals and chats they get." />
          <div className="flex flex-wrap gap-2">
            {(groups.data || []).map((g) => (
              <button key={g.id} type="button" onClick={() => setSel((s) => (s.includes(g.id) ? s.filter((x) => x !== g.id) : [...s, g.id]))}
                className={cx("rounded-full border px-3 py-1.5 text-[13px]", sel.includes(g.id) ? "border-brand-500 bg-brand-600 text-white" : "border-line")}>{g.name}</button>
            ))}
            {groups.data && !groups.data.length && <p className="text-sm text-muted">No groups yet. <Link className="text-brand-600" href="/broker/groups">Create one</Link>.</p>}
          </div>
          {groupsChanged && <Button size="sm" className="mt-3" onClick={() => save({ group_ids: sel }, "Groups updated.")}>Save groups</Button>}
        </Card>
        <Card>
          <SectionTitle title="Private notes" subtitle="Only your team can see these." />
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} className="min-h-24" aria-label="Private notes" />
          {notes !== (c.notes || "") && <Button size="sm" className="mt-3" onClick={() => save({ notes }, "Notes saved.")}>Save notes</Button>}
        </Card>
      </div>

      <section>
        <SectionTitle title="Recent signals" />
        <Table rowKey="ref" rows={c.recent_signals} empty={<Card><p className="py-4 text-center text-sm text-muted">No signals received yet.</p></Card>} columns={[
          { key: "i", label: "Signal", render: (r) => <span className="flex items-center gap-2"><DirectionPill direction={r.direction} />{r.instrument}<span className="num text-[12px] text-faint">{r.ref}</span></span> },
          { key: "p", label: "Sent", render: (r) => fmtDateTime(r.published_at) },
          { key: "o", label: "Opened", render: (r) => r.opened_at ? fmtDateTime(r.opened_at) : <span className="text-faint">—</span> },
          { key: "a", label: "Acknowledged", render: (r) => r.acknowledged_at ? fmtDateTime(r.acknowledged_at) : <span className="text-faint">—</span> },
        ]} />
      </section>

      <Card>
        <SectionTitle title="Consent records" />
        <ul className="space-y-1 text-sm">
          {c.consents.map((x, i) => <li key={i} className="text-ink-2">{x.kind === "risk_disclosure" ? "Risk disclosure" : x.kind === "terms" ? "Terms of service" : x.kind} v{x.version} · accepted {fmtDateTime(x.accepted_at)}</li>)}
          {!c.consents.length && <li className="text-muted">None recorded.</li>}
        </ul>
      </Card>

      <ConfirmDialog open={!!confirm} onClose={() => setConfirm(null)} tone={confirm === "suspended" ? "danger" : "primary"}
        title={confirm === "suspended" ? "Pause this client?" : c.status === "pending" ? "Approve this client?" : "Reactivate this client?"}
        confirmLabel={confirm === "suspended" ? "Pause client" : c.status === "pending" ? "Approve" : "Reactivate"}
        onConfirm={async () => { await save({ status: confirm }, confirm === "suspended" ? "Client paused." : "Client is active."); setConfirm(null); }}>
        {confirm === "suspended" ? "They stop receiving signals and can't open the app until you reactivate them." : "They'll receive signals sent to all clients and to their groups."}
      </ConfirmDialog>
    </div>
  );
}

export default function ClientDetail() {
  return <AppShell roles={["broker"]}><Inner /></AppShell>;
}
