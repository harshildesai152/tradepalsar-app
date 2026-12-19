"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Alert, Button, Field, Input, Modal, cx } from "@/components/ui";
import { post } from "@/lib/api";
import { useApi } from "@/lib/hooks";

export default function InviteModal({ open, onClose, onDone, role = "client" }) {
  const groups = useApi(open && role === "client" ? "/api/broker/groups" : null);
  const [f, setF] = useState({ full_name: "", email: "", phone: "", group_ids: [] });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(false);

  function close() {
    setF({ full_name: "", email: "", phone: "", group_ids: [] });
    setResult(null);
    setErr(null);
    onClose();
  }
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const r = await post("/api/broker/invitations", { ...f, phone: f.phone || null, role });
      setResult(r);
      onDone?.();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  }
  const title = role === "staff" ? "Invite a team member" : "Invite a client";
  return (
    <Modal open={open} onClose={close} title={title} footer={result ? <Button onClick={close}>Done</Button> : <>
      <Button variant="secondary" onClick={close}>Cancel</Button>
      <Button form="invite-form" type="submit" loading={busy}>Create invitation</Button>
    </>}>
      {result ? (
        <div className="space-y-3">
          <Alert tone="success" title={result.emailed ? "Invitation emailed" : "Invitation created"}>
            {result.emailed ? `We emailed ${f.email} a link to join.` : "Email isn't set up yet, so send this link to them yourself (WhatsApp, SMS or email). It works once and expires in 7 days."}
          </Alert>
          <div className="flex gap-2">
            <Input readOnly value={result.invite_link} onFocus={(e) => e.target.select()} aria-label="Invitation link" />
            <Button variant="secondary" icon={copied ? Check : Copy} onClick={async () => { await navigator.clipboard.writeText(result.invite_link); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          {role === "client" && <p className="text-[12.5px] text-muted">After they sign up, approve them in Clients before they receive signals.</p>}
        </div>
      ) : (
        <form id="invite-form" onSubmit={submit} className="space-y-4">
          {err && <Alert tone="danger">{err}</Alert>}
          <Field label="Full name" required htmlFor="if"><Input id="if" required minLength={2} value={f.full_name} onChange={(e) => setF((x) => ({ ...x, full_name: e.target.value }))} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Email" required htmlFor="ie"><Input id="ie" type="email" required value={f.email} onChange={(e) => setF((x) => ({ ...x, email: e.target.value }))} /></Field>
            <Field label="Phone" htmlFor="ip"><Input id="ip" type="tel" value={f.phone} onChange={(e) => setF((x) => ({ ...x, phone: e.target.value }))} /></Field>
          </div>
          {role === "client" && groups.data?.length > 0 && (
            <Field label="Add to groups">
              <div className="flex flex-wrap gap-2">
                {groups.data.map((g) => (
                  <button type="button" key={g.id}
                    onClick={() => setF((x) => ({ ...x, group_ids: x.group_ids.includes(g.id) ? x.group_ids.filter((v) => v !== g.id) : [...x.group_ids, g.id] }))}
                    className={cx("rounded-full border px-3 py-1.5 text-[13px]", f.group_ids.includes(g.id) ? "border-brand-500 bg-brand-600 text-white" : "border-line")}>{g.name}</button>
                ))}
              </div>
            </Field>
          )}
        </form>
      )}
    </Modal>
  );
}
