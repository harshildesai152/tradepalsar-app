"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Hash, Megaphone, MessageSquarePlus, Search, ShieldCheck, Signal, User, X } from "lucide-react";
import { Avatar, Button, EmptyState, ErrorState, Input, Modal, Skeleton, cx } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { get, post, qs } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { relTime } from "@/lib/format";
import { useApi, useDebounced } from "@/lib/hooks";
import { useRealtime } from "@/lib/realtime";

const KIND_ICON = { group: Hash, signal: Signal, admin: ShieldCheck, direct: User };

function NewChat({ open, onClose }) {
  const router = useRouter();
  const toast = useToast();
  const [q, setQ] = useState("");
  const dq = useDebounced(q);
  const { data } = useApi(open ? `/api/broker/clients${qs({ q: dq, status: "active", limit: 20 })}` : null, [dq]);
  async function start(clientId) {
    try {
      const r = await post("/api/chat/direct", { client_id: clientId });
      onClose();
      router.push(`/chat/${r.conversation_id}`);
    } catch (e) {
      toast(e.message, "error");
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="Message a client" size="sm">
      <Input placeholder="Search clients" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search clients" />
      <ul className="mt-3 max-h-80 divide-y divide-line overflow-y-auto">
        {(data?.items || []).map((c) => (
          <li key={c.id}>
            <button onClick={() => start(c.id)} className="flex w-full items-center gap-3 px-1 py-2.5 text-left hover:bg-surface">
              <Avatar name={c.full_name} size={32} /><span><span className="block text-sm font-medium">{c.full_name}</span><span className="text-[12px] text-muted">{c.email}</span></span>
            </button>
          </li>
        ))}
        {data && !data.items.length && <li className="py-6 text-center text-sm text-muted">No active clients found.</li>}
      </ul>
    </Modal>
  );
}

export default function ConversationList({ activeId }) {
  const { me } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const { data, error, loading, reload } = useApi("/api/chat/conversations");
  const [q, setQ] = useState("");
  const dq = useDebounced(q, 350);
  const search = useApi(dq.trim().length >= 2 ? `/api/chat/search${qs({ q: dq.trim() })}` : null, [dq]);
  const [newOpen, setNewOpen] = useState(false);
  useRealtime("message.new", () => reload(true));
  useRealtime("message.read", () => reload(true));
  useRealtime("connected", () => reload(true));

  async function messageBroker() {
    try {
      const r = await post("/api/chat/direct", {});
      router.push(`/chat/${r.conversation_id}`);
    } catch (e) {
      toast(e.message, "error");
    }
  }

  const hasDirect = data?.some((c) => c.kind === "direct");
  return (
    <div className="flex h-full flex-col">
      <div className="space-y-3 p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input className="pl-9 pr-8" placeholder="Search messages" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search messages" />
          {q && <button className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-faint" onClick={() => setQ("")} aria-label="Clear search"><X className="size-4" /></button>}
        </div>
        {me.kind === "broker" && <Button variant="secondary" size="sm" className="w-full" icon={MessageSquarePlus} onClick={() => setNewOpen(true)}>Message a client</Button>}
        {me.kind === "client" && data && !hasDirect && <Button size="sm" className="w-full" icon={MessageSquarePlus} onClick={messageBroker}>Message your sub-broker</Button>}
      </div>
      <div className="flex-1 overflow-y-auto scrollbar-thin">
        {dq.trim().length >= 2 ? (
          search.loading ? <div className="p-3"><Skeleton className="h-14" /></div> : (
            <ul className="divide-y divide-line">
              {(search.data || []).map((r) => (
                <li key={r.id}>
                  <Link href={`/chat/${r.conversation_id}`} className="block px-4 py-3 hover:bg-surface">
                    <div className="text-[12px] text-muted">{r.conversation_title || "Direct"} · {r.sender} · {relTime(r.created_at)}</div>
                    <div className="mt-0.5 text-sm text-ink line-clamp-2">{r.body}</div>
                  </Link>
                </li>
              ))}
              {search.data && !search.data.length && <li className="px-4 py-8 text-center text-sm text-muted">No messages match “{dq}”.</li>}
            </ul>
          )
        ) : loading ? (
          <div className="space-y-2 p-3">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-14" />)}</div>
        ) : error ? <ErrorState error={error} onRetry={reload} /> : !data.length ? (
          <EmptyState icon={Megaphone} title="No conversations yet" body={me.kind === "client" ? "Message your sub-broker, or wait for them to add you to a group." : "Start a conversation with a client, or create a group."} />
        ) : (
          <ul>
            {data.map((c) => {
              const Icon = KIND_ICON[c.kind] || User;
              return (
                <li key={c.id}>
                  <Link href={`/chat/${c.id}`} className={cx("flex items-center gap-3 px-4 py-3 hover:bg-surface", activeId === c.id && "bg-brand-50/60")}>
                    {c.kind === "direct" ? <Avatar name={c.title} size={40} /> : (
                      <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-surface-2 text-ink-2"><Icon className="size-[18px]" /></span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className={cx("truncate text-sm", c.unread ? "font-semibold text-ink" : "font-medium text-ink-2")}>{c.title}</span>
                        {c.last_message && <span className="shrink-0 text-[11.5px] text-faint">{relTime(c.last_message.at)}</span>}
                      </span>
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] text-muted">{c.last_message ? `${c.last_message.sender ? c.last_message.sender.split(" ")[0] + ": " : ""}${c.last_message.body}` : "No messages yet"}</span>
                        {c.unread > 0 && <span className="shrink-0 rounded-full bg-brand-600 px-1.5 text-[11px] font-semibold text-white">{c.unread}</span>}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {me.kind === "broker" && <NewChat open={newOpen} onClose={() => setNewOpen(false)} />}
    </div>
  );
}
