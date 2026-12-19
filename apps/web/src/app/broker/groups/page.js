"use client";

import Link from "next/link";
import { useState } from "react";
import { MessageSquare, Pencil, Plus, Trash2, UsersRound, X } from "lucide-react";
import AppShell from "@/components/shell/AppShell";
import {
  Alert, Avatar, Badge, Button, Card, Checkbox, ConfirmDialog, EmptyState, ErrorState, Field, Input, LoadingList, Modal, PageHeader, Textarea,
} from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { del, patch, post, qs } from "@/lib/api";
import { useApi, useDebounced } from "@/lib/hooks";

function GroupForm({ group, onClose, onDone }) {
  const toast = useToast();
  const [f, setF] = useState({ name: group?.name || "", description: group?.description || "", clients_can_post: group?.clients_can_post || false });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      if (group) await patch(`/api/broker/groups/${group.id}`, f);
      else await post("/api/broker/groups", f);
      toast(group ? "Group updated." : "Group created.");
      onDone();
      onClose();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={group ? "Edit group" : "New group"} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="group-form" loading={busy}>{group ? "Save" : "Create group"}</Button>
    </>}>
      <form id="group-form" onSubmit={submit} className="space-y-4">
        {err && <Alert tone="danger">{err}</Alert>}
        <Field label="Name" required htmlFor="gn" hint="e.g. NIFTY OPTIONS, PREMIUM CLIENTS"><Input id="gn" required minLength={2} maxLength={80} value={f.name} onChange={(e) => setF((x) => ({ ...x, name: e.target.value }))} /></Field>
        <Field label="Description" htmlFor="gd"><Textarea id="gd" maxLength={280} value={f.description} onChange={(e) => setF((x) => ({ ...x, description: e.target.value }))} className="min-h-16" /></Field>
        <Checkbox checked={f.clients_can_post} onChange={(e) => setF((x) => ({ ...x, clients_can_post: e.target.checked }))}
          label="Clients can reply in the group chat" description="Off makes the group chat a one-way channel from your team." />
      </form>
    </Modal>
  );
}

function Members({ group, onClose, onDone }) {
  const toast = useToast();
  const members = useApi(`/api/broker/groups/${group.id}/members`);
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  const search = useApi(dq ? `/api/broker/clients${qs({ q: dq, limit: 20 })}` : null, [dq]);
  const [add, setAdd] = useState([]);
  async function change(body, msg) {
    try {
      await post(`/api/broker/groups/${group.id}/members`, body);
      toast(msg);
      setAdd([]);
      members.reload(true);
      onDone();
    } catch (e) {
      toast(e.message, "error");
    }
  }
  const memberIds = new Set((members.data || []).map((m) => m.id));
  return (
    <Modal open onClose={onClose} title={`${group.name} · members`} size="lg">
      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <p className="mb-2 text-[13px] font-semibold">In this group ({members.data?.length ?? "…"})</p>
          {members.loading ? <LoadingList rows={2} /> : (
            <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-md border border-line">
              {members.data.map((m) => (
                <li key={m.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                  <Avatar name={m.full_name} size={28} /><span className="flex-1 truncate">{m.full_name}</span>
                  <button className="rounded p-1 text-faint hover:text-sell" aria-label={`Remove ${m.full_name}`} onClick={() => change({ remove: [m.id] }, `${m.full_name} removed.`)}><X className="size-4" /></button>
                </li>
              ))}
              {!members.data.length && <li className="p-4 text-center text-sm text-muted">No members yet.</li>}
            </ul>
          )}
        </div>
        <div>
          <p className="mb-2 text-[13px] font-semibold">Add clients</p>
          <Input placeholder="Search clients" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search clients to add" />
          <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto">
            {(search.data?.items || []).filter((c) => !memberIds.has(c.id)).map((c) => (
              <Checkbox key={c.id} checked={add.includes(c.id)} onChange={() => setAdd((a) => (a.includes(c.id) ? a.filter((x) => x !== c.id) : [...a, c.id]))}
                label={c.full_name} description={c.email} className="rounded px-2 py-1.5 hover:bg-surface" />
            ))}
          </ul>
          {add.length > 0 && <Button size="sm" className="mt-2" onClick={() => change({ add }, `${add.length} added.`)}>Add {add.length}</Button>}
        </div>
      </div>
    </Modal>
  );
}

function Inner() {
  const toast = useToast();
  const { data, error, loading, reload } = useApi("/api/broker/groups");
  const [edit, setEdit] = useState(null); // group | "new"
  const [members, setMembers] = useState(null);
  const [archive, setArchive] = useState(null);
  return (
    <>
      <PageHeader title="Groups" subtitle="Target signals and chats at groups of clients. A client can be in several groups."
        actions={<Button icon={Plus} onClick={() => setEdit("new")}>New group</Button>} />
      {loading ? <LoadingList rows={3} /> : error ? <ErrorState error={error} onRetry={reload} /> : !data.length ? (
        <Card><EmptyState icon={UsersRound} title="No groups yet" body="For example: NIFTY OPTIONS, BANKNIFTY, PREMIUM CLIENTS." action={<Button icon={Plus} onClick={() => setEdit("new")}>Create a group</Button>} /></Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {data.map((g) => (
            <Card key={g.id} className="flex flex-col">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-display font-semibold">{g.name}</h3>
                  {g.description && <p className="mt-0.5 text-[13px] text-muted">{g.description}</p>}
                </div>
                <Badge tone="brand">{g.member_count} client{g.member_count === 1 ? "" : "s"}</Badge>
              </div>
              <p className="mt-2 text-[12.5px] text-muted">{g.clients_can_post ? "Clients can reply in chat" : "One-way chat from your team"}</p>
              <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
                <Button size="sm" variant="secondary" icon={UsersRound} onClick={() => setMembers(g)}>Members</Button>
                {g.conversation_id && <Link href={`/chat/${g.conversation_id}`}><Button size="sm" variant="ghost" icon={MessageSquare}>Chat</Button></Link>}
                <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEdit(g)}>Edit</Button>
                <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setArchive(g)}>Archive</Button>
              </div>
            </Card>
          ))}
        </div>
      )}
      {edit && <GroupForm group={edit === "new" ? null : edit} onClose={() => setEdit(null)} onDone={() => reload(true)} />}
      {members && <Members group={members} onClose={() => setMembers(null)} onDone={() => reload(true)} />}
      <ConfirmDialog open={!!archive} onClose={() => setArchive(null)} tone="danger" title={`Archive ${archive?.name}?`} confirmLabel="Archive group"
        onConfirm={async () => { try { await del(`/api/broker/groups/${archive.id}`); toast("Group archived."); setArchive(null); reload(true); } catch (e) { toast(e.message, "error"); } }}>
        You can&apos;t target this group any more. Past signals and chat history are kept.
      </ConfirmDialog>
    </>
  );
}

export default function GroupsPage() {
  return <AppShell roles={["broker"]}><Inner /></AppShell>;
}
