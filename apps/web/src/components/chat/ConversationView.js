"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Check, CheckCheck, CornerUpLeft, FileText, Loader2, Paperclip, Pin, RotateCw, Send, Users, X } from "lucide-react";
import { Avatar, Button, ErrorState, Modal, Skeleton, cx } from "@/components/ui";
import { useToast } from "@/components/ui/toast";
import { api, get, post, qs } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtDate, fmtTime, uid } from "@/lib/format";
import { useConnectionState, useRealtime, send as wsSend } from "@/lib/realtime";
import { useCounts } from "@/components/shell/AppShell";

/** Attachments require the bearer token, so they're fetched as blobs. */
function useBlobUrl(id) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let u;
    let off = false;
    api(`/api/chat/attachments/${id}`, { raw: true }).then((r) => r.blob()).then((b) => { if (!off) { u = URL.createObjectURL(b); setUrl(u); } }).catch(() => {});
    return () => { off = true; if (u) URL.revokeObjectURL(u); };
  }, [id]);
  return url;
}

function Attachment({ a }) {
  const url = useBlobUrl(a.id);
  if (a.content_type.startsWith("image/")) {
    return url ? (
      <a href={url} target="_blank" rel="noreferrer">{/* eslint-disable-next-line @next/next/no-img-element -- blob URL from an authorised fetch */}<img src={url} alt={a.filename} className="max-h-64 max-w-full rounded-md border border-line object-contain" /></a>
    ) : <Skeleton className="h-40 w-56" />;
  }
  return (
    <a href={url || undefined} download={a.filename} className="flex items-center gap-2 rounded-md border border-line bg-canvas px-3 py-2 text-sm">
      <FileText className="size-4 text-sell" /><span className="truncate">{a.filename}</span>
      <span className="text-[11px] text-muted">{Math.max(1, Math.round(a.size_bytes / 1024))} KB</span>
    </a>
  );
}

function Ticks({ status }) {
  if (status === "pending") return <Loader2 className="size-3.5 animate-spin opacity-70" aria-label="Sending" />;
  if (status === "read") return <CheckCheck className="size-3.5 text-brand-200" aria-label="Read" />;
  if (status === "delivered") return <CheckCheck className="size-3.5 opacity-70" aria-label="Delivered" />;
  if (status === "sent") return <Check className="size-3.5 opacity-70" aria-label="Sent" />;
  return null;
}

function Bubble({ m, mine, canPin, onReply, onPin, onRetry }) {
  const roleLabel = m.sender.role === "client" ? null : m.sender.role === "admin" ? "Trade Pulsar" : "Sub-broker";
  return (
    <div className={cx("group flex gap-2", mine ? "justify-end" : "justify-start")}>
      {!mine && <Avatar name={m.sender.name} size={28} tone={m.sender.role === "client" ? "neutral" : "brand"} />}
      <div className={cx("max-w-[82%] sm:max-w-[70%]")}>
        {!mine && (
          <div className="mb-0.5 flex items-center gap-1.5 text-[11.5px] text-muted">
            <span className="font-medium text-ink-2">{m.sender.name}</span>{roleLabel && <span className="text-brand-600">· {roleLabel}</span>}
          </div>
        )}
        <div className={cx("rounded-2xl px-3.5 py-2 text-[14px] leading-relaxed shadow-[var(--shadow-card)]",
          mine ? "rounded-br-md bg-brand-600 text-white" : "rounded-bl-md border border-line bg-canvas text-ink",
          m.failed && "bg-sell/90")}>
          {m.reply_to && (
            <div className={cx("mb-1.5 rounded-md border-l-2 px-2 py-1 text-[12.5px]", mine ? "border-white/60 bg-white/10" : "border-brand-500 bg-surface")}>
              <div className="font-semibold">{m.reply_to.sender}</div><div className="line-clamp-2 opacity-90">{m.reply_to.body || "Attachment"}</div>
            </div>
          )}
          {m.attachments?.length > 0 && <div className="mb-1 space-y-1.5">{m.attachments.map((a) => <Attachment key={a.id} a={a} />)}</div>}
          {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
          <div className={cx("mt-0.5 flex items-center justify-end gap-1 text-[10.5px]", mine ? "text-white/80" : "text-faint")}>
            {m.pinned && <Pin className="size-3" aria-label="Pinned" />}
            <span>{fmtTime(m.created_at)}</span>{mine && <Ticks status={m.failed ? null : m.status} />}
          </div>
        </div>
        {m.failed ? (
          <button onClick={onRetry} className="mt-1 flex items-center gap-1 text-[12px] font-medium text-sell"><RotateCw className="size-3" />Not sent. Tap to retry</button>
        ) : (
          <div className={cx("mt-0.5 flex gap-3 text-[12px] text-muted opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100", mine && "justify-end")}>
            <button onClick={onReply} className="inline-flex items-center gap-1 hover:text-ink"><CornerUpLeft className="size-3" />Reply</button>
            {canPin && <button onClick={onPin} className="inline-flex items-center gap-1 hover:text-ink"><Pin className="size-3" />{m.pinned ? "Unpin" : "Pin"}</button>}
          </div>
        )}
      </div>
    </div>
  );
}

export default function ConversationView({ id }) {
  const { me } = useAuth();
  const toast = useToast();
  const counts = useCounts();
  const conn = useConnectionState();
  const [conv, setConv] = useState(null);
  const [msgs, setMsgs] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [state, setState] = useState({ loading: true, error: null, older: false });
  const [text, setText] = useState("");
  const [replyTo, setReplyTo] = useState(null);
  const [files, setFiles] = useState([]); // {id, filename, uploading}
  const [pinned, setPinned] = useState([]);
  const [showMembers, setShowMembers] = useState(false);
  const scroller = useRef(null);
  const atBottom = useRef(true);
  const fileInput = useRef(null);
  const lastAt = useRef(null);

  const markRead = useCallback(() => {
    post(`/api/chat/conversations/${id}/read`, {}).then(counts.refresh).catch(() => {});
  }, [id, counts.refresh]);

  const load = useCallback(async () => {
    setState({ loading: true, error: null, older: false });
    try {
      const [c, m, p] = await Promise.all([
        get(`/api/chat/conversations/${id}`), get(`/api/chat/conversations/${id}/messages?limit=40`), get(`/api/chat/conversations/${id}/pinned`),
      ]);
      setConv(c);
      setMsgs(m.items);
      setHasMore(m.has_more);
      setPinned(p);
      lastAt.current = m.items.at(-1)?.created_at || null;
      setState({ loading: false, error: null, older: false });
      atBottom.current = true;
      markRead();
    } catch (error) {
      setState({ loading: false, error, older: false });
    }
  }, [id, markRead]);
  useEffect(() => { load(); }, [load]);

  // Fetch anything newer than the last message we have (live event or reconnect).
  const catchUp = useCallback(async () => {
    try {
      const d = await get(`/api/chat/conversations/${id}/messages${qs({ after: lastAt.current, limit: 100 })}`);
      if (!lastAt.current) {
        const full = await get(`/api/chat/conversations/${id}/messages?limit=40`);
        setMsgs(full.items);
        lastAt.current = full.items.at(-1)?.created_at || null;
      } else if (d.items.length) {
        setMsgs((xs) => [...xs.filter((x) => !d.items.some((n) => n.id === x.id || (n.client_msg_id && n.client_msg_id === x.client_msg_id))), ...d.items]);
        lastAt.current = d.items.at(-1).created_at;
      }
      wsSend({ type: "chat.delivered", conversation_id: id });
      if (document.visibilityState === "visible") markRead();
    } catch {
      /* next event or reconnect retries */
    }
  }, [id, markRead]);

  const refreshStatuses = useCallback(async () => {
    try {
      const d = await get(`/api/chat/conversations/${id}/messages?limit=40`);
      setMsgs((xs) => {
        const byId = new Map(d.items.map((m) => [m.id, m]));
        return xs.map((x) => (byId.has(x.id) ? { ...x, status: byId.get(x.id).status, pinned: byId.get(x.id).pinned } : x));
      });
    } catch {
      /* best effort */
    }
  }, [id]);

  useRealtime("message.new", (d) => d.conversation_id === id && catchUp());
  useRealtime("message.read", (d) => d.conversation_id === id && refreshStatuses());
  useRealtime("message.pinned", (d) => d.conversation_id === id && (get(`/api/chat/conversations/${id}/pinned`).then(setPinned), refreshStatuses()));
  useRealtime("connected", (d) => d.reconnect && catchUp());

  useLayoutEffect(() => {
    if (atBottom.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [msgs]);

  function onScroll() {
    const el = scroller.current;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }

  async function older() {
    if (!msgs.length) return;
    const el = scroller.current;
    const prevH = el.scrollHeight;
    setState((s) => ({ ...s, older: true }));
    try {
      const d = await get(`/api/chat/conversations/${id}/messages${qs({ before: msgs[0].created_at, limit: 40 })}`);
      atBottom.current = false;
      setMsgs((xs) => [...d.items, ...xs]);
      setHasMore(d.has_more);
      requestAnimationFrame(() => { el.scrollTop = el.scrollHeight - prevH; });
    } finally {
      setState((s) => ({ ...s, older: false }));
    }
  }

  async function deliver(local) {
    try {
      const saved = await post(`/api/chat/conversations/${id}/messages`, {
        body: local.body, client_msg_id: local.client_msg_id, reply_to_id: local.reply_to?.id || null, attachment_ids: local.attachment_ids,
      });
      setMsgs((xs) => xs.map((x) => (x.client_msg_id === local.client_msg_id ? saved : x)));
      if (!lastAt.current || saved.created_at > lastAt.current) lastAt.current = saved.created_at;
    } catch (e) {
      setMsgs((xs) => xs.map((x) => (x.client_msg_id === local.client_msg_id ? { ...x, failed: true } : x)));
      toast(e.message, "error");
    }
  }

  function submit(e) {
    e?.preventDefault();
    const body = text.trim();
    const ready = files.filter((f) => !f.uploading);
    if ((!body && !ready.length) || files.some((f) => f.uploading)) return;
    const local = {
      id: `local-${uid()}`, client_msg_id: uid(), body, created_at: new Date().toISOString(), status: "pending",
      sender: { name: me.user.full_name, role: me.member_role || me.kind }, sender_id: me.user.id, reply_to: replyTo,
      attachments: ready.map((f) => ({ id: f.id, filename: f.filename, content_type: f.content_type, size_bytes: f.size_bytes })),
      attachment_ids: ready.map((f) => f.id),
    };
    atBottom.current = true;
    setMsgs((xs) => [...xs, local]);
    setText("");
    setReplyTo(null);
    setFiles([]);
    deliver(local);
  }

  async function retry(m) {
    setMsgs((xs) => xs.map((x) => (x.client_msg_id === m.client_msg_id ? { ...x, failed: false, status: "pending" } : x)));
    deliver(m); // same client_msg_id: the server returns the saved copy instead of duplicating
  }

  async function onFiles(e) {
    const list = Array.from(e.target.files || []).slice(0, 5 - files.length);
    e.target.value = "";
    for (const file of list) {
      const tmp = { tmp: uid(), filename: file.name, uploading: true };
      setFiles((xs) => [...xs, tmp]);
      try {
        const fd = new FormData();
        fd.append("file", file);
        const r = await api(`/api/chat/conversations/${id}/attachments`, { method: "POST", form: fd });
        setFiles((xs) => xs.map((x) => (x.tmp === tmp.tmp ? { ...r, uploading: false } : x)));
      } catch (err) {
        setFiles((xs) => xs.filter((x) => x.tmp !== tmp.tmp));
        toast(err.message, "error");
      }
    }
  }

  async function pin(m) {
    try {
      await post(`/api/chat/conversations/${id}/messages/${m.id}/pin${qs({ pinned: !m.pinned })}`);
      setMsgs((xs) => xs.map((x) => (x.id === m.id ? { ...x, pinned: !m.pinned } : x)));
      setPinned(await get(`/api/chat/conversations/${id}/pinned`));
    } catch (e) {
      toast(e.message, "error");
    }
  }

  if (state.loading) return <div className="space-y-3 p-4"><Skeleton className="h-10 w-1/2" /><Skeleton className="h-16 w-2/3" /><Skeleton className="ml-auto h-16 w-1/2" /></div>;
  if (state.error) return <ErrorState error={state.error} onRetry={load} />;

  const canPin = me.kind !== "client";
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b border-line px-3 py-2.5 sm:px-4">
        <Link href="/chat" className="rounded-md p-1.5 text-muted hover:bg-surface-2 lg:hidden" aria-label="Back to conversations"><ArrowLeft className="size-5" /></Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-display text-[15px] font-semibold">{conv.title || (me.kind === "client" ? me.tenant?.name : "Conversation")}</h1>
          <p className="text-[12px] text-muted">
            {conn === "online" ? ({ direct: "Direct message", group: "Group", signal: "Signal discussion", admin: "Trade Pulsar support" }[conv.kind]) : "Reconnecting… messages will sync"}
          </p>
        </div>
        {conv.signal_id && me.kind === "client" && <Link href={`/app/signals/${conv.signal_id}`} className="text-[13px] font-semibold text-brand-600">View signal</Link>}
        {conv.members && <Button variant="ghost" size="sm" icon={Users} onClick={() => setShowMembers(true)} aria-label="Members">{conv.members.length}</Button>}
      </div>

      {pinned.length > 0 && (
        <div className="flex items-start gap-2 border-b border-line bg-surface px-4 py-2 text-[13px]">
          <Pin className="mt-0.5 size-3.5 shrink-0 text-brand-600" />
          <p className="line-clamp-2 flex-1 text-ink-2"><span className="font-semibold">{pinned[0].sender.name}: </span>{pinned[0].body || "Attachment"}</p>
          {pinned.length > 1 && <span className="text-[12px] text-muted">+{pinned.length - 1}</span>}
        </div>
      )}

      <div ref={scroller} onScroll={onScroll} className="flex-1 space-y-2.5 overflow-y-auto bg-surface/40 px-3 py-4 sm:px-5 scrollbar-thin" aria-live="polite">
        {hasMore && <div className="flex justify-center"><Button variant="secondary" size="sm" loading={state.older} onClick={older}>Load earlier messages</Button></div>}
        {!msgs.length && <p className="py-10 text-center text-sm text-muted">No messages yet. Say hello.</p>}
        {msgs.map((m, i) => {
          const day = fmtDate(m.created_at);
          const sep = i === 0 || day !== fmtDate(msgs[i - 1].created_at);
          return (
            <div key={m.id}>
              {sep && <div className="my-3 flex justify-center"><span className="rounded-full bg-surface-2 px-3 py-0.5 text-[11.5px] text-muted">{day}</span></div>}
              <Bubble m={m} mine={m.sender_id === me.user.id} canPin={canPin && !m.id.startsWith("local-")}
                onReply={() => setReplyTo({ id: m.id, body: m.body, sender: m.sender.name })} onPin={() => pin(m)} onRetry={() => retry(m)} />
            </div>
          );
        })}
      </div>

      {conv.can_post ? (
        <form onSubmit={submit} className="border-t border-line bg-canvas px-3 pb-3 pt-2 safe-bottom">
          {replyTo && (
            <div className="mb-2 flex items-start gap-2 rounded-md border-l-2 border-brand-500 bg-surface px-3 py-1.5 text-[12.5px]">
              <div className="flex-1"><div className="font-semibold">Replying to {replyTo.sender}</div><div className="line-clamp-1 text-muted">{replyTo.body || "Attachment"}</div></div>
              <button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply"><X className="size-4 text-faint" /></button>
            </div>
          )}
          {files.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {files.map((f) => (
                <span key={f.id || f.tmp} className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[12px]">
                  {f.uploading ? <Loader2 className="size-3 animate-spin" /> : <FileText className="size-3" />}{f.filename}
                  {!f.uploading && <button type="button" onClick={() => setFiles((xs) => xs.filter((x) => x.id !== f.id))} aria-label={`Remove ${f.filename}`}><X className="size-3" /></button>}
                </span>
              ))}
            </div>
          )}
          <div className="flex items-end gap-2">
            <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,application/pdf" multiple hidden onChange={onFiles} />
            <Button type="button" variant="ghost" size="md" aria-label="Attach an image or PDF" onClick={() => fileInput.current?.click()} disabled={files.length >= 5}><Paperclip className="size-5" /></Button>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={1} maxLength={4000} placeholder="Write a message"
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(min-width: 1024px)").matches) { e.preventDefault(); submit(); } }}
              className="max-h-36 min-h-10 flex-1 resize-none rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-sm focus:border-brand-500 focus:outline-none focus:shadow-[var(--shadow-focus)]"
              aria-label="Message" />
            <Button type="submit" aria-label="Send" disabled={(!text.trim() && !files.some((f) => !f.uploading)) || files.some((f) => f.uploading)}><Send className="size-4" /></Button>
          </div>
        </form>
      ) : (
        <div className="border-t border-line bg-surface px-4 py-3 text-center text-[13px] text-muted safe-bottom">Only your sub-broker can post in this group. You&apos;ll be notified of new messages.</div>
      )}

      <Modal open={showMembers} onClose={() => setShowMembers(false)} title="Members" size="sm">
        <ul className="divide-y divide-line">
          {(conv.members || []).map((u) => (
            <li key={u.id} className="flex items-center gap-3 py-2.5">
              <Avatar name={u.name} size={32} /><span className="flex-1 text-sm">{u.name}<span className="ml-2 text-[12px] capitalize text-muted">{u.role}</span></span>
              {u.online && <span className="text-[12px] text-buy">Online</span>}
            </li>
          ))}
        </ul>
      </Modal>
    </div>
  );
}
