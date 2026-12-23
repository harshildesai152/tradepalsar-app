"""Background processing: transactional outbox, push sender, signal expiry.

The worker claims due outbox rows with FOR UPDATE SKIP LOCKED, so several
workers (or API instances) can run without double-processing. A failed event
is retried with backoff and moved to 'dead' after MAX_ATTEMPTS; dead events
are visible in the admin console.
"""
from __future__ import annotations

import asyncio
from datetime import timedelta
import logging
import uuid

from sqlalchemy import select, update

from app import models as m
from app.config import get_settings
from app.db import RLSContext, session_for
from app.services import notify, signals as signal_svc
from app.services.chat import broker_side_ids, member_ids
from app.services.realtime import manager

logger = logging.getLogger(__name__)
MAX_ATTEMPTS = 8


def _signal_dto(sig: m.Signal, publisher_name: str | None = None) -> dict:
    return {
        "id": str(sig.id), "ref": sig.ref, "instrument": sig.instrument, "segment": sig.segment,
        "direction": sig.direction, "status": sig.status, "version": sig.current_version,
        "publisher_name": publisher_name,
    }


async def _signal_and_recipients(s, signal_id: str):
    sig = await s.get(m.Signal, uuid.UUID(signal_id))
    if sig is None:
        return None, [], None
    recips = list((await s.execute(select(m.SignalRecipient.user_id).where(m.SignalRecipient.signal_id == sig.id))).scalars())
    publisher = await s.get(m.User, sig.publisher_id)
    tenant = await s.get(m.Tenant, sig.tenant_id)
    name = "Trade Pulsar" if tenant and tenant.kind == "platform" else (tenant.name if tenant else None)
    return sig, recips, name or (publisher.full_name if publisher else None)


async def handle_signal_published(s, payload: dict) -> None:
    sig, recips, pub = await _signal_and_recipients(s, payload["signal_id"])
    if sig is None:
        return
    now = m.utcnow()
    await s.execute(
        update(m.SignalRecipient)
        .where(m.SignalRecipient.signal_id == sig.id, m.SignalRecipient.dispatched_at.is_(None))
        .values(dispatched_at=now)
    )
    if sig.status == "PUBLISHED":
        sig.status = "ACTIVE"
        s.add(m.SignalEvent(tenant_id=sig.tenant_id, signal_id=sig.id, event_type="DISPATCHED", version=1,
                            data={"recipients": len(recips)}))
    title = f"{sig.direction} {signal_svc.label_of(sig)}"
    entry = str(sig.entry_low) if sig.entry_low == sig.entry_high else f"{sig.entry_low}–{sig.entry_high}"
    await notify.create_notifications(s, recips, notify.NotificationSpec(
        category="signal", event_type="NEW_SIGNAL", title=f"New signal: {title}",
        body=f"Entry {entry}, stop loss {sig.stop_loss}, from {pub}",
        link=f"/app/signals/{sig.id}", dedupe_key=f"signal:{sig.id}:v1",
        push_title="New trade signal", push_body="Open Trade Pulsar to view it.", tenant_id=sig.tenant_id,
    ))
    team = await broker_side_ids(s, sig.tenant_id)
    await s.commit()
    await manager.publish_to_users(recips, "signal.new", _signal_dto(sig, pub))
    await manager.publish_to_users(team, "desk.refresh", {"parts": ["trades", "messages", "channels"]})


async def handle_signal_changed(s, event_type: str, payload: dict) -> None:
    sig, recips, pub = await _signal_and_recipients(s, payload["signal_id"])
    if sig is None:
        return
    labels = {
        "SIGNAL_MODIFIED": ("signal_update", "Signal modified"),
        "SIGNAL_TARGET_UPDATE": ("signal_update", "Targets updated"),
        "SIGNAL_STOP_LOSS_UPDATE": ("signal_update", "Stop loss updated"),
        "SIGNAL_CANCELLED": ("signal_cancel", "Signal cancelled"),
        "SIGNAL_OUTCOME": ("signal_update", "Signal update"),
        "SIGNAL_EXPIRED": ("signal_update", "Signal expired"),
    }
    category, label = labels[event_type]
    if event_type == "SIGNAL_OUTCOME":
        st = payload.get("status")
        if payload.get("kind") == "TARGET" and st not in ("TARGET_HIT",):
            label = f"Target {payload.get('target_index')} achieved"
        else:
            label = {"ENTRY": "Entry active", "BOOK": "Part of the position booked"}.get(payload.get("kind")) or {"TARGET_HIT": "Target hit, signal closed", "SL_HIT": "Stop loss hit", "CLOSED": "Signal closed"}.get(st, label)
    body = f"{sig.direction} {signal_svc.label_of(sig)} ({sig.ref})"
    if event_type == "SIGNAL_CANCELLED" and payload.get("reason"):
        body += f": {payload['reason'][:140]}"
    key_suffix = {
        "SIGNAL_CANCELLED": "cancel", "SIGNAL_EXPIRED": "expired",
    }.get(event_type, f"v{payload.get('version')}" if "version" in payload else f"outcome:{payload.get('seq')}")
    # Expiry is informational: in-app only, no push.
    await notify.create_notifications(s, recips, notify.NotificationSpec(
        category=category, event_type=event_type, title=label, body=body, link=f"/app/signals/{sig.id}",
        dedupe_key=f"signal:{sig.id}:{key_suffix}", push_title=label, push_body="Open Trade Pulsar to view the change.",
        tenant_id=sig.tenant_id,
    ), push=event_type != "SIGNAL_EXPIRED")
    team = await broker_side_ids(s, sig.tenant_id)
    await s.commit()
    await manager.publish_to_users(team, "desk.refresh", {"parts": ["trades", "messages"]})
    await manager.publish_to_users(recips, "signal.updated", {**_signal_dto(sig, pub), "change": event_type, "label": label})


async def handle_message_created(s, payload: dict) -> None:
    msg = await s.get(m.Message, uuid.UUID(payload["message_id"]))
    if msg is None:
        return
    conv = await s.get(m.Conversation, msg.conversation_id)
    sender = await s.get(m.User, msg.sender_id)
    members = [u for u in await member_ids(s, conv.id) if u != msg.sender_id]
    data = {"conversation_id": str(conv.id), "message_id": str(msg.id)}
    online = [u for u in members if manager.is_online(u)]
    offline = [u for u in members if u not in online]
    important = msg.kind == "announcement"  # everyone is notified, online or not
    # Offline members get an in-app notification + push; online ones get the live event.
    event_type = "CHANNEL_ANNOUNCEMENT" if important else "GROUP_MESSAGE" if conv.kind == "group" else "NEW_MESSAGE"
    title = f"{sender.full_name if sender else 'Someone'}" + (f" in {conv.title}" if conv.kind != "direct" and conv.title else "")
    await notify.create_notifications(s, members if important else offline, notify.NotificationSpec(
        category="announcement" if important else "message", event_type=event_type, title=title, body=(msg.body or "Sent an attachment")[:140],
        link=f"/chat/{conv.id}", dedupe_key=f"message:{msg.id}" if important else f"conv:{conv.id}:unread:{msg.created_at.strftime('%Y%m%d%H')}",
        push_title="New announcement" if important else "New message", push_body="Open Trade Pulsar to read it.", tenant_id=conv.tenant_id,
    ))
    await s.commit()
    await manager.publish_to_users(members, "message.new", data)


async def handle_announcement(s, payload: dict) -> None:
    ann = await s.get(m.Announcement, uuid.UUID(payload["announcement_id"]))
    if ann is None:
        return
    users = list((await s.execute(select(m.AnnouncementRecipient.user_id).where(m.AnnouncementRecipient.announcement_id == ann.id))).scalars())
    await notify.create_notifications(s, users, notify.NotificationSpec(
        category="announcement", event_type="NEW_ANNOUNCEMENT", title=ann.title, body=ann.body[:200],
        link="/notifications", dedupe_key=f"announcement:{ann.id}", push_title="New announcement",
        push_body="Open Trade Pulsar to read it.", tenant_id=ann.tenant_id,
    ))
    await s.commit()
    await manager.publish_to_users(users, "announcement.new", {"id": str(ann.id), "title": ann.title})


async def handle_account_update(s, payload: dict) -> None:
    uid = uuid.UUID(payload["user_id"])
    await notify.create_notifications(s, [uid], notify.NotificationSpec(
        category="account", event_type=payload.get("event_type", "ACCOUNT_UPDATE"), title=payload["title"],
        body=payload.get("body", ""), link=payload.get("link"), dedupe_key=payload["dedupe_key"],
        push_title=payload["title"], push_body=payload.get("body", "")[:120],
    ))
    await s.commit()
    await manager.publish_to_users([uid], "notification.new", {"title": payload["title"]})


async def dispatch(s, ev: m.OutboxEvent) -> None:
    t, p = ev.event_type, ev.payload
    if t == "SIGNAL_PUBLISHED":
        await handle_signal_published(s, p)
    elif t in ("SIGNAL_MODIFIED", "SIGNAL_TARGET_UPDATE", "SIGNAL_STOP_LOSS_UPDATE", "SIGNAL_CANCELLED",
               "SIGNAL_OUTCOME", "SIGNAL_EXPIRED"):
        await handle_signal_changed(s, t, p)
    elif t == "MESSAGE_CREATED":
        await handle_message_created(s, p)
    elif t == "ANNOUNCEMENT_PUBLISHED":
        await handle_announcement(s, p)
    elif t in ("ACCOUNT_UPDATE", "ADMIN_ALERT"):
        await handle_account_update(s, p)
    else:
        logger.warning("unknown outbox event %s", t)


async def process_outbox_once(batch: int = 20) -> int:
    """Claim and process due events. Each event runs in its own transaction."""
    processed = 0
    async with session_for(RLSContext.system()) as s:
        ids = list(
            (
                await s.execute(
                    select(m.OutboxEvent.id)
                    .where(m.OutboxEvent.status == "pending", m.OutboxEvent.available_at <= m.utcnow())
                    .order_by(m.OutboxEvent.created_at)
                    .limit(batch)
                )
            ).scalars()
        )
    for ev_id in ids:
        async with session_for(RLSContext.system()) as s:
            ev = (
                await s.execute(
                    select(m.OutboxEvent).where(m.OutboxEvent.id == ev_id, m.OutboxEvent.status == "pending")
                    .with_for_update(skip_locked=True)
                )
            ).scalar_one_or_none()
            if ev is None:
                continue
            ev.attempts += 1
            try:
                await dispatch(s, ev)
                ev = await s.get(m.OutboxEvent, ev_id)
                ev.status = "done"
                ev.processed_at = m.utcnow()
                ev.last_error = None
                await s.commit()
                processed += 1
            except Exception as exc:  # noqa: BLE001
                logger.exception("outbox event %s failed", ev_id)
                await s.rollback()
                async with session_for(RLSContext.system()) as s2:
                    ev2 = await s2.get(m.OutboxEvent, ev_id)
                    ev2.attempts += 1
                    ev2.last_error = f"{type(exc).__name__}: {str(exc)[:500]}"
                    if ev2.attempts >= MAX_ATTEMPTS:
                        ev2.status = "dead"
                    else:
                        ev2.available_at = m.utcnow() + timedelta(seconds=min(2 ** ev2.attempts, 600))
                    await s2.commit()
    return processed


async def process_push_once() -> int:
    if not get_settings().push_enabled:
        return 0
    async with session_for(RLSContext.system()) as s:
        return await notify.process_push_deliveries(s)


async def expire_once() -> int:
    async with session_for(RLSContext.system()) as s:
        return await signal_svc.expire_due(s)


async def worker_loop(stop: asyncio.Event) -> None:
    interval = get_settings().outbox_poll_seconds
    tick = 0
    while not stop.is_set():
        try:
            await process_outbox_once()
            await process_push_once()
            if tick % 30 == 0:
                await expire_once()
        except Exception:  # keep the loop alive; errors are logged per event
            logger.exception("worker loop iteration failed")
        tick += 1
        try:
            await asyncio.wait_for(stop.wait(), timeout=interval)
        except asyncio.TimeoutError:
            pass
