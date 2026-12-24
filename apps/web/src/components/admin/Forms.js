"use client";

import { useState } from "react";
import { Search, Send } from "lucide-react";
import { Alert, Button, ConfirmDialog, Field, Input, Modal, Textarea } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { post } from "@/lib/api";

export const TENANT_TONE = { active: "buy", pending: "warn", suspended: "sell", rejected: "neutral" };
export const people = (n) => `${n} ${n === 1 ? "person" : "people"}`;

export function SearchInput({ value, onChange, placeholder, className = "" }) {
  return (
    <div className={`relative ${className}`}>
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden />
      <Input type="search" className="pl-9" placeholder={placeholder} aria-label={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/** Runs an action, shows how it ended, and says whether it worked. */
export function useDo() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (job, done) => {
    setBusy(true);
    try {
      const r = await job();
      if (done) toast(done);
      return r ?? true;
    } catch (e) {
      toast(e.message, "error");
      return null;
    } finally {
      setBusy(false);
    }
  };
  return [run, busy];
}

/** Writes an announcement, counts who gets it, then asks once more before sending. `audience` = { audience_kind, tenant_ids } */
export function useAnnouncement(audience, onSent) {
  const toast = useToast();
  const [f, setF] = useState({ title: "", body: "" });
  const [count, setCount] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const body = { ...f, title: f.title.trim(), body: f.body.trim(), ...audience };
  const step = async (job) => {
    setBusy(true);
    setError(null);
    try { await job(); } catch (e) { setCount(null); setError(e.message); } finally { setBusy(false); }
  };
  const review = (e) => { e.preventDefault(); step(async () => {
    const n = (await post("/api/announcements/preview", body)).recipient_count;
    if (n) setCount(n); else setError("Nobody matches this choice yet.");
  }); };
  const send = () => step(async () => {
    const r = await post("/api/announcements", { ...body, confirm_recipient_count: count });
    toast(`Sent to ${people(r.recipient_count)}.`);
    setCount(null);
    setF({ title: "", body: "" });
    onSent?.();
  });
  const fields = (
    <>
      {error && <Alert tone="danger">{error}</Alert>}
      <Field label="Title" required htmlFor="at"><Input id="at" required minLength={3} maxLength={160} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
      <Field label="Message" required htmlFor="ab" hint={`${1500 - f.body.length} characters left`}><Textarea id="ab" required minLength={3} maxLength={1500} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
    </>
  );
  const confirm = (
    <ConfirmDialog open={count !== null} onClose={() => setCount(null)} onConfirm={send} loading={busy} title="Send this message?" confirmLabel={`Send to ${people(count)}`}>
      “{f.title}” arrives as a notification at once. It can&apos;t be taken back.
    </ConfirmDialog>
  );
  return { fields, review, confirm, busy: busy && count === null };
}

/** A message to one AP's team */
export function MessageTeam({ tenant, onClose }) {
  const { fields, review, confirm, busy } = useAnnouncement({ audience_kind: "TEAMS", tenant_ids: [tenant.id] }, onClose);
  return (
    <>
      <Modal open onClose={onClose} title={`Message ${tenant.name}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button form="message-team" type="submit" icon={Send} loading={busy}>Review and send</Button></>}>
        <form id="message-team" onSubmit={review} className="space-y-4">{fields}<p className="text-[12.5px] text-muted">The AP and their team get it as a notification. They answer under Settings, Ask Trade Pulsar.</p></form>
      </Modal>
      {confirm}
    </>
  );
}
