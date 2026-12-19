"use client";

import { useEffect, useState } from "react";
import { Download, LifeBuoy, Lock } from "lucide-react";
import { Alert, Badge, Button, Card, Field, Input, SectionTitle, Select, Textarea } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { post } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";

export function ChangePassword() {
  const toast = useToast();
  const [f, setF] = useState({ current_password: "", new_password: "", confirm: "" });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    if (f.new_password !== f.confirm) return setErr("The new passwords don't match.");
    setBusy(true);
    setErr(null);
    try {
      await post("/api/auth/password", { current_password: f.current_password, new_password: f.new_password });
      toast("Password changed. Other devices have been signed out.");
      setF({ current_password: "", new_password: "", confirm: "" });
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  }
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <Card>
      <SectionTitle title="Password" />
      <form onSubmit={submit} className="space-y-3">
        {err && <Alert tone="danger">{err}</Alert>}
        <Field label="Current password" htmlFor="cp"><Input id="cp" type="password" autoComplete="current-password" required value={f.current_password} onChange={set("current_password")} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="New password" htmlFor="np" hint="10+ characters, upper and lower case and a number."><Input id="np" type="password" autoComplete="new-password" required minLength={10} value={f.new_password} onChange={set("new_password")} /></Field>
          <Field label="Repeat new password" htmlFor="np2"><Input id="np2" type="password" autoComplete="new-password" required value={f.confirm} onChange={set("confirm")} /></Field>
        </div>
        <Button type="submit" variant="secondary" icon={Lock} loading={busy}>Change password</Button>
      </form>
    </Card>
  );
}

export function InstallApp() {
  const [prompt, setPrompt] = useState(null);
  const [standalone, setStandalone] = useState(true);
  const [ios, setIos] = useState(false);
  useEffect(() => {
    setStandalone(window.matchMedia("(display-mode: standalone)").matches || !!navigator.standalone);
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent));
    const h = (e) => { e.preventDefault(); setPrompt(e); };
    window.addEventListener("beforeinstallprompt", h);
    return () => window.removeEventListener("beforeinstallprompt", h);
  }, []);
  if (standalone) return null;
  return (
    <Card>
      <SectionTitle title="Install Trade Pulsar" subtitle="Open it like an app and get alerts on this device." />
      {prompt ? (
        <Button icon={Download} onClick={async () => { prompt.prompt(); await prompt.userChoice; setPrompt(null); }}>Install app</Button>
      ) : ios ? (
        <p className="text-sm text-ink-2">On iPhone or iPad: tap <b>Share</b> in Safari, then <b>Add to Home Screen</b>.</p>
      ) : (
        <p className="text-sm text-ink-2">Use your browser menu and choose <b>Install app</b> or <b>Add to Home screen</b>.</p>
      )}
    </Card>
  );
}

export function SupportRequests() {
  const toast = useToast();
  const { data, reload } = useApi("/api/support/tickets");
  const [f, setF] = useState({ kind: "support", subject: "", body: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await post("/api/support/tickets", f);
      toast(f.kind === "complaint" ? "Complaint recorded. Your sub-broker has been told." : "Request sent to your sub-broker.");
      setF({ kind: "support", subject: "", body: "" });
      reload(true);
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <SectionTitle title="Get help" subtitle="Questions or complaints go to your sub-broker. Complaints are also visible to Trade Pulsar." />
      <form onSubmit={submit} className="space-y-3">
        {err && <Alert tone="danger">{err}</Alert>}
        <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
          <Field label="Type" htmlFor="tk"><Select id="tk" value={f.kind} onChange={(e) => setF((x) => ({ ...x, kind: e.target.value }))}><option value="support">Question</option><option value="complaint">Complaint</option></Select></Field>
          <Field label="Subject" htmlFor="ts"><Input id="ts" required minLength={3} value={f.subject} onChange={(e) => setF((x) => ({ ...x, subject: e.target.value }))} /></Field>
        </div>
        <Field label="Details" htmlFor="tb"><Textarea id="tb" required minLength={5} value={f.body} onChange={(e) => setF((x) => ({ ...x, body: e.target.value }))} /></Field>
        <Button type="submit" variant="secondary" icon={LifeBuoy} loading={busy}>Send</Button>
      </form>
      {data?.length > 0 && (
        <ul className="mt-5 divide-y divide-line border-t border-line">
          {data.map((t) => (
            <li key={t.id} className="py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{t.subject}</span>
                <Badge tone={t.status === "resolved" ? "buy" : t.status === "in_progress" ? "brand" : "neutral"}>{t.status.replace("_", " ")}</Badge>
                {t.kind === "complaint" && <Badge tone="warn">Complaint</Badge>}
              </div>
              <p className="text-[12.5px] text-muted">{fmtDateTime(t.created_at)}</p>
              {t.resolution && <p className="mt-1 text-ink-2">Reply: {t.resolution}</p>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
