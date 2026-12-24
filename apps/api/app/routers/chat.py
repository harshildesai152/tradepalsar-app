"""Trade Chat REST API. Live delivery happens over /ws; this API is the source of truth."""
from __future__ import annotations

from datetime import datetime, timedelta
import hashlib
import re
import uuid

from fastapi import APIRouter, Depends, File, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import models as m
from app.config import get_settings
from app.db import RLSContext, elevated, session_for
from app.deps import Principal, api_error, db_for, require_member
from app.services.chat import broker_side_ids, get_or_create_direct, member_ids, require_membership
from app.services.common import RateLimiter, enqueue, page_limit
from app.services.realtime import manager, spread
from app.services.storage import make_room

router = APIRouter(prefix="/api/chat", tags=["chat"])
member_db = db_for(require_member)
_cfg = get_settings()
send_limiter = RateLimiter(_cfg.message_rate_limit, _cfg.message_rate_window_seconds)

ALLOWED_TYPES = {
    "image/png": b"\x89PNG",
    "image/jpeg": b"\xff\xd8\xff",
    "image/webp": b"RIFF",
    "application/pdf": b"%PDF",
}


def _can_post(p: Principal, conv: m.Conversation, member: m.ConversationMember | None) -> bool:
    if member is None:
        return False
    if p.is_client:
        return conv.clients_can_post
    return True


async def _names(s: AsyncSession, ids) -> dict[uuid.UUID, dict]:
    ids = set(ids)
    if not ids:
        return {}
    async with elevated(s):  # display names only
        rows = (await s.execute(select(m.User.id, m.User.full_name, m.User.platform_role).where(m.User.id.in_(ids)))).all()
        roles = dict((await s.execute(select(m.TenantMember.user_id, m.TenantMember.role).where(m.TenantMember.user_id.in_(ids)))).all())
    return {uid: {"name": n, "role": "admin" if pr == "admin" else roles.get(uid, "member")} for uid, n, pr in rows}


async def _message_dtos(s: AsyncSession, msgs: list[m.Message], conv_id: uuid.UUID, viewer: uuid.UUID) -> list[dict]:
    if not msgs:
        return []
    ids = [x.id for x in msgs]
    atts: dict[uuid.UUID, list] = {}
    for a in (await s.execute(select(m.MessageAttachment).where(m.MessageAttachment.message_id.in_(ids)))).scalars():
        atts.setdefault(a.message_id, []).append({"id": str(a.id), "filename": a.filename, "content_type": a.content_type,
                                                   "size_bytes": a.size_bytes})
    reply_ids = {x.reply_to_id for x in msgs if x.reply_to_id}
    replies = {}
    if reply_ids:
        for r in (await s.execute(select(m.Message).where(m.Message.id.in_(reply_ids), m.Message.conversation_id == conv_id))).scalars():
            replies[r.id] = r
    names = await _names(s, {x.sender_id for x in msgs} | {r.sender_id for r in replies.values()})
    # Receipt timestamps of the other members. Clients cannot see other members' rows;
    # only the timestamps are used, never identities.
    async with elevated(s):
        others = (await s.execute(select(m.ConversationMember.last_read_at, m.ConversationMember.last_delivered_at).where(
            m.ConversationMember.conversation_id == conv_id, m.ConversationMember.user_id != viewer,
            m.ConversationMember.removed_at.is_(None)))).all()

    def status(msg: m.Message) -> str | None:
        if msg.sender_id != viewer or not others:
            return None
        if all(r and r >= msg.created_at for r, _ in others):
            return "read"
        if any(r and r >= msg.created_at for r, _ in others) or any(d and d >= msg.created_at for _, d in others):
            return "delivered"
        return "sent"

    out = []
    for x in msgs:
        rep = replies.get(x.reply_to_id) if x.reply_to_id else None
        out.append({
            "id": str(x.id), "conversation_id": str(x.conversation_id), "sender_id": str(x.sender_id),
            "sender": names.get(x.sender_id, {"name": "Unknown", "role": "member"}), "body": x.body, "kind": x.kind,
            "client_msg_id": x.client_msg_id, "created_at": x.created_at, "pinned": x.pinned_at is not None,
            "attachments": atts.get(x.id, []), "status": status(x),
            "reply_to": {"id": str(rep.id), "body": rep.body[:160],
                         "sender": names.get(rep.sender_id, {}).get("name")} if rep else None,
        })
    return out


@router.get("/conversations")
async def list_conversations(p: Principal = Depends(require_member), s: AsyncSession = member_db):
    CM, C, Msg = m.ConversationMember, m.Conversation, m.Message
    rows = (await s.execute(select(C, CM).join(CM, and_(CM.conversation_id == C.id, CM.user_id == p.user_id))
                            .where(CM.removed_at.is_(None)).order_by(C.last_message_at.desc().nulls_last(), C.created_at.desc()))).all()
    if not rows:
        return []
    conv_ids = [c.id for c, _ in rows]
    unread = dict((await s.execute(
        select(Msg.conversation_id, func.count(Msg.id)).join(CM, and_(CM.conversation_id == Msg.conversation_id, CM.user_id == p.user_id))
        .where(Msg.conversation_id.in_(conv_ids), Msg.sender_id != p.user_id,
               or_(CM.last_read_at.is_(None), Msg.created_at > CM.last_read_at)).group_by(Msg.conversation_id))).all())
    # Latest message per conversation.
    latest_sub = select(Msg.conversation_id, func.max(Msg.created_at).label("mx")).where(
        Msg.conversation_id.in_(conv_ids)).group_by(Msg.conversation_id).subquery()
    latest = {x.conversation_id: x for x in (await s.execute(
        select(Msg).join(latest_sub, and_(Msg.conversation_id == latest_sub.c.conversation_id, Msg.created_at == latest_sub.c.mx)))).scalars()}
    # Title of direct threads = the other side.
    direct_ids = [c.id for c, _ in rows if c.kind == "direct"]
    counterpart: dict[uuid.UUID, str] = {}
    if direct_ids:
        if p.is_client:
            async with elevated(s):
                tenant_names = dict((await s.execute(select(C.id, m.Tenant.name).join(m.Tenant, m.Tenant.id == C.tenant_id)
                                                       .where(C.id.in_(direct_ids)))).all())
            counterpart = tenant_names
        else:
            client_rows = (await s.execute(select(CM.conversation_id, m.User.full_name).join(m.User, m.User.id == CM.user_id)
                                           .join(m.TenantMember, m.TenantMember.user_id == CM.user_id)
                                           .where(CM.conversation_id.in_(direct_ids), m.TenantMember.role == "client"))).all()
            counterpart = dict(client_rows)
    sender_names = await _names(s, {x.sender_id for x in latest.values()})
    out = []
    for c, cm in rows:
        last = latest.get(c.id)
        title = counterpart.get(c.id) if c.kind == "direct" else c.title
        if c.kind == "admin":
            title = c.title or "Trade Pulsar support"
        out.append({
            "id": str(c.id), "kind": c.kind, "title": title or "Conversation", "unread": unread.get(c.id, 0),
            "can_post": _can_post(p, c, cm), "muted": cm.muted, "signal_id": str(c.signal_id) if c.signal_id else None,
            "last_message": {"body": (last.body or "Attachment")[:120], "at": last.created_at,
                             "sender": sender_names.get(last.sender_id, {}).get("name")} if last else None,
        })
    return out


@router.get("/conversations/{conv_id}")
async def conversation_detail(conv_id: uuid.UUID, p: Principal = Depends(require_member), s: AsyncSession = member_db):
    conv, member = await require_membership(s, p, conv_id)
    out = {"id": str(conv.id), "kind": conv.kind, "title": conv.title, "can_post": _can_post(p, conv, member),
           "signal_id": str(conv.signal_id) if conv.signal_id else None,
           "group_id": str(conv.group_id) if conv.group_id else None}
    if not p.is_client:  # broker side / admin can see the member list
        rows = (await s.execute(select(m.ConversationMember.user_id).where(m.ConversationMember.conversation_id == conv.id,
                                                                            m.ConversationMember.removed_at.is_(None)))).scalars()
        names = await _names(s, list(rows))
        out["members"] = [{"id": str(k), **v, "online": manager.is_online(k)} for k, v in names.items()]
    return out


@router.get("/conversations/{conv_id}/messages")
async def list_messages(conv_id: uuid.UUID, before: datetime | None = None, after: datetime | None = None, limit: int = 40,
                        p: Principal = Depends(require_member), s: AsyncSession = member_db):
    conv, _ = await require_membership(s, p, conv_id)
    lim = page_limit(limit, 40, 100)
    q = select(m.Message).where(m.Message.conversation_id == conv.id)
    if after:  # reconnect recovery: everything newer than the last seen message
        rows = (await s.execute(q.where(m.Message.created_at > after).order_by(m.Message.created_at, m.Message.id).limit(lim))).scalars().all()
        has_more = len(rows) == lim
    else:
        if before:
            q = q.where(m.Message.created_at < before)
        rows = list(reversed((await s.execute(q.order_by(m.Message.created_at.desc(), m.Message.id.desc()).limit(lim + 1))).scalars().all()))
        has_more = len(rows) > lim
        rows = rows[-lim:] if has_more else rows
    return {"items": await _message_dtos(s, rows, conv.id, p.user_id), "has_more": has_more}


async def _archived(s: AsyncSession, group_id: uuid.UUID) -> bool:
    async with elevated(s):
        return (await s.execute(select(m.ClientGroup.archived_at).where(m.ClientGroup.id == group_id))).scalar_one_or_none() is not None


class SendIn(BaseModel):
    body: str = Field(default="", max_length=4000)
    client_msg_id: str | None = Field(default=None, max_length=64)
    reply_to_id: uuid.UUID | None = None
    attachment_ids: list[uuid.UUID] = Field(default=[], max_length=5)
    signal_id: uuid.UUID | None = None  # the trade this message is about
    announcement: bool = False


@router.post("/conversations/{conv_id}/messages", status_code=201)
async def send_message(conv_id: uuid.UUID, body: SendIn, p: Principal = Depends(require_member), s: AsyncSession = member_db):
    if not send_limiter.allow(str(p.user_id)):
        raise api_error(429, "RATE_LIMITED", "You're sending messages too quickly. Wait a few seconds.")
    conv, member = await require_membership(s, p, conv_id)
    if not _can_post(p, conv, member):
        raise api_error(403, "READ_ONLY", "Only your AP can post here.")
    if conv.group_id and await _archived(s, conv.group_id):
        raise api_error(403, "ARCHIVED", "This channel is archived.")
    if body.announcement and (p.is_client or conv.kind != "group"):
        raise api_error(403, "FORBIDDEN", "Announcements can only be sent by your AP, in a channel.")
    if body.signal_id and await s.get(m.Signal, body.signal_id) is None:  # row-level security hides other people's trades
        raise api_error(422, "INVALID_TRADE", "This trade is not available to you.")
    text = body.body.strip()
    if not text and not body.attachment_ids:
        raise api_error(422, "EMPTY", "Write a message or attach a file.")
    if body.client_msg_id:  # retry of a message already saved: return it, don't duplicate
        dup = (await s.execute(select(m.Message).where(m.Message.conversation_id == conv.id, m.Message.sender_id == p.user_id,
                                                       m.Message.client_msg_id == body.client_msg_id))).scalar_one_or_none()
        if dup:
            return (await _message_dtos(s, [dup], conv.id, p.user_id))[0]
    if body.reply_to_id:
        rep = await s.get(m.Message, body.reply_to_id)
        if rep is None or rep.conversation_id != conv.id:
            raise api_error(422, "INVALID_REPLY", "You can only reply to a message in this conversation.")
    atts = []
    if body.attachment_ids:
        atts = (await s.execute(select(m.MessageAttachment).where(
            m.MessageAttachment.id.in_(body.attachment_ids), m.MessageAttachment.conversation_id == conv.id,
            m.MessageAttachment.uploader_id == p.user_id, m.MessageAttachment.message_id.is_(None)))).scalars().all()
        if len(atts) != len(set(body.attachment_ids)):
            raise api_error(422, "INVALID_ATTACHMENT", "One or more attachments are not available.")
    msg = m.Message(tenant_id=conv.tenant_id, conversation_id=conv.id, sender_id=p.user_id, body=text,
                    client_msg_id=body.client_msg_id, reply_to_id=body.reply_to_id, signal_id=body.signal_id,
                    kind="announcement" if body.announcement else "text")
    s.add(msg)
    await s.flush()
    for a in atts:
        a.message_id = msg.id
    conv.last_message_at = msg.created_at
    if p.is_client:
        conv.resolved_at = None  # a new question reopens the conversation in the AP's inbox
    member.last_read_at = msg.created_at
    await enqueue(s, "MESSAGE_CREATED", {"message_id": str(msg.id)}, f"message:{msg.id}", conv.tenant_id)
    await s.commit()
    return (await _message_dtos(s, [msg], conv.id, p.user_id))[0]


class ReadIn(BaseModel):
    up_to: datetime | None = None


@router.post("/conversations/{conv_id}/read")
async def mark_read(conv_id: uuid.UUID, body: ReadIn, p: Principal = Depends(require_member), s: AsyncSession = member_db):
    conv, member = await require_membership(s, p, conv_id)
    if member is None:
        return {"ok": True}
    ts = min(body.up_to or m.utcnow(), m.utcnow())
    if member.last_read_at is None or ts > member.last_read_at:
        member.last_read_at = ts
    if member.last_delivered_at is None or ts > member.last_delivered_at:
        member.last_delivered_at = ts
    await s.commit()
    async with elevated(s):  # a client cannot see the other members; this list only decides which sockets to tell
        if p.is_client:  # only the AP sees who has read. Telling 1,000 clients about each other would be a million events.
            others = await broker_side_ids(s, conv.tenant_id)
        else:  # in a channel, only those who asked something there lately want to know that the AP has seen it
            writers = select(m.Message.sender_id).where(m.Message.conversation_id == conv.id, m.Message.created_at > ts - timedelta(days=2))
            wrote = set((await s.execute(writers.distinct())).scalars()) if conv.kind == "group" else None
            others = [u for u in await member_ids(s, conv.id) if u != p.user_id and (wrote is None or u in wrote)]
    await manager.publish_to_users(others, "message.read", {"conversation_id": str(conv.id), "user_id": str(p.user_id),
                                                            "up_to": member.last_read_at})
    return {"ok": True}


@router.post("/conversations/{conv_id}/delivered")
async def mark_delivered(conv_id: uuid.UUID, p: Principal = Depends(require_member), s: AsyncSession = member_db):
    conv, member = await require_membership(s, p, conv_id)
    if member:
        member.last_delivered_at = m.utcnow()
        await s.commit()
    return {"ok": True}


@router.post("/conversations/{conv_id}/messages/{msg_id}/pin")
async def pin(conv_id: uuid.UUID, msg_id: uuid.UUID, pinned: bool = True, p: Principal = Depends(require_member),
              s: AsyncSession = member_db):
    conv, member = await require_membership(s, p, conv_id)
    if p.is_client:
        raise api_error(403, "FORBIDDEN", "Only your AP can pin messages.")
    msg = await s.get(m.Message, msg_id)
    if msg is None or msg.conversation_id != conv.id:
        raise api_error(404, "NOT_FOUND", "Message not found.")
    msg.pinned_at, msg.pinned_by = (m.utcnow(), p.user_id) if pinned else (None, None)
    await s.commit()
    members = await member_ids(s, conv.id)
    await manager.publish_to_users(members, "message.pinned", {"conversation_id": str(conv.id), "message_id": str(msg.id), "pinned": pinned,
                                                               "spread": spread(len(members))})
    return {"ok": True}


class FlagsIn(BaseModel):
    important: bool | None = None
    resolved: bool | None = None


@router.patch("/conversations/{conv_id}/flags")
async def set_flags(conv_id: uuid.UUID, body: FlagsIn, p: Principal = Depends(require_member), s: AsyncSession = member_db):
    conv, _ = await require_membership(s, p, conv_id)
    if p.is_client:
        raise api_error(403, "FORBIDDEN", "Only your AP can organise the inbox.")
    if body.important is not None:
        conv.important = body.important
    if body.resolved is not None:
        conv.resolved_at = m.utcnow() if body.resolved else None
    await s.commit()
    return {"ok": True}


@router.get("/conversations/{conv_id}/pinned")
async def pinned(conv_id: uuid.UUID, p: Principal = Depends(require_member), s: AsyncSession = member_db):
    conv, _ = await require_membership(s, p, conv_id)
    rows = (await s.execute(select(m.Message).where(m.Message.conversation_id == conv.id, m.Message.pinned_at.is_not(None))
                            .order_by(m.Message.pinned_at.desc()).limit(20))).scalars().all()
    return await _message_dtos(s, rows, conv.id, p.user_id)


@router.get("/search")
async def search(q: str, limit: int = 30, p: Principal = Depends(require_member), s: AsyncSession = member_db):
    term = q.strip()
    if len(term) < 2:
        raise api_error(422, "QUERY_TOO_SHORT", "Type at least two characters.")
    CM = m.ConversationMember
    rows = (await s.execute(
        select(m.Message, m.Conversation.title, m.Conversation.kind)
        .join(m.Conversation, m.Conversation.id == m.Message.conversation_id)
        .join(CM, and_(CM.conversation_id == m.Message.conversation_id, CM.user_id == p.user_id, CM.removed_at.is_(None)))
        .where(m.Message.body.ilike(f"%{term}%")).order_by(m.Message.created_at.desc()).limit(page_limit(limit, 30, 50)))).all()
    names = await _names(s, {x.sender_id for x, _, _ in rows})
    return [{"id": str(x.id), "conversation_id": str(x.conversation_id), "conversation_title": t, "conversation_kind": k,
             "body": x.body[:240], "created_at": x.created_at, "sender": names.get(x.sender_id, {}).get("name")} for x, t, k in rows]


class DirectIn(BaseModel):
    client_id: uuid.UUID | None = None  # broker side picks a client; clients omit it


@router.post("/direct")
async def open_direct(body: DirectIn, p: Principal = Depends(require_member)):
    if p.is_admin:
        raise api_error(403, "FORBIDDEN", "Chats are between an AP and their clients. Send an announcement instead.")
    async with session_for(p.rls()) as s:
        if p.is_client:
            client_id = p.user_id
        else:
            if not body.client_id:
                raise api_error(422, "CLIENT_REQUIRED", "Choose a client.")
            tm = (await s.execute(select(m.TenantMember).where(m.TenantMember.user_id == body.client_id,
                                                               m.TenantMember.tenant_id == p.tenant_id,
                                                               m.TenantMember.role == "client"))).scalar_one_or_none()
            if tm is None:
                raise api_error(404, "NOT_FOUND", "Client not found.")
            client_id = body.client_id
    async with session_for(RLSContext.system()) as sys:
        broker_user = p.user_id if not p.is_client else None
        if broker_user is None:
            ids = await broker_side_ids(sys, p.tenant_id)
            if not ids:
                raise api_error(409, "NO_BROKER", "Your AP has no active team member yet.")
            broker_user = ids[0]
        conv = await get_or_create_direct(sys, p.tenant_id, broker_user, client_id)
        await sys.commit()
        return {"conversation_id": str(conv.id)}


@router.post("/conversations/{conv_id}/attachments", status_code=201)
async def upload(conv_id: uuid.UUID, file: UploadFile = File(...), p: Principal = Depends(require_member),
                 s: AsyncSession = member_db):
    conv, member = await require_membership(s, p, conv_id)
    if not _can_post(p, conv, member):
        raise api_error(403, "READ_ONLY", "You cannot post in this conversation.")
    ctype = (file.content_type or "").lower()
    if ctype not in ALLOWED_TYPES:
        raise api_error(415, "UNSUPPORTED_TYPE", "Attach a PNG, JPEG or WebP image, or a PDF.")
    limit = get_settings().max_upload_bytes
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise api_error(413, "TOO_LARGE", f"Files can be up to {limit // (1024 * 1024)} MB.")
    if not data.startswith(ALLOWED_TYPES[ctype]) or (ctype == "image/webp" and data[8:12] != b"WEBP"):
        raise api_error(415, "TYPE_MISMATCH", "The file's contents don't match its type.")
    await make_room(s, conv.tenant_id, len(data))
    name = re.sub(r"[\\/\x00-\x1f\x7f]", "_", file.filename or "file")[:200]
    att = m.MessageAttachment(tenant_id=conv.tenant_id, conversation_id=conv.id, uploader_id=p.user_id, filename=name,
                              content_type=ctype, size_bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
    s.add(att)
    await s.flush()
    s.add(m.AttachmentBlob(attachment_id=att.id, tenant_id=conv.tenant_id, data=data))
    await s.commit()
    return {"id": str(att.id), "filename": att.filename, "content_type": ctype, "size_bytes": att.size_bytes}


@router.get("/attachments/{att_id}")
async def download(att_id: uuid.UUID, p: Principal = Depends(require_member), s: AsyncSession = member_db):
    att = await s.get(m.MessageAttachment, att_id)
    if att is None:
        raise api_error(404, "NOT_FOUND", "File not found.")
    await require_membership(s, p, att.conversation_id)
    if att.message_id is None and att.uploader_id != p.user_id:
        raise api_error(404, "NOT_FOUND", "File not found.")
    blob = await s.get(m.AttachmentBlob, att.id)
    disposition = "inline" if att.content_type.startswith("image/") else "attachment"
    safe = att.filename.encode("ascii", "ignore").decode().replace('"', "") or "file"
    return Response(blob.data, media_type=att.content_type, headers={
        "Content-Disposition": f'{disposition}; filename="{safe}"', "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox"})


@router.post("/conversations/{conv_id}/mute")
async def mute(conv_id: uuid.UUID, muted: bool = True, p: Principal = Depends(require_member), s: AsyncSession = member_db):
    conv, member = await require_membership(s, p, conv_id)
    if member:
        member.muted = muted
        await s.commit()
    return {"ok": True}
