"""Background processing: transactional outbox, push sender, signal expiry.

Nothing here polls. The worker sleeps until a transaction that queued an event commits, or until
the next thing with a time is due (a retry, a trade that expires). A hosted database goes to sleep
when it is left alone; a query every second would keep it awake, and paid for, day and night.

The worker claims due outbox rows with FOR UPDATE SKIP LOCKED, so several
workers (or API instances) can run without double-processing. A failed event
is retried with backoff and moved to 'dead' after MAX_ATTEMPTS; dead events
are visible in the admin console.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta
import logging
import time
import uuid

from sqlalchemy import event, func, select, update
from sqlalchemy.orm import Session

from app import models as m
from app.config import get_settings
from app.db import RLSContext, session_for
from app.services import email, live, notify, signals as signal_svc, storage
from app.services.chat import broker_side_ids, link_to, member_ids
from app.services.common import enqueue
from app.services.realtime import manager, spread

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
    return sig, recips, (await s.get(m.Tenant, sig.tenant_id)).name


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
    spec = notify.NotificationSpec(
        category="signal", event_type="NEW_SIGNAL", title=f"New trade: {title}",
        body=f"Entry {entry}, stop loss {sig.stop_loss}, from {pub}",
        link=f"/open?trade={sig.id}", dedupe_key=f"signal:{sig.id}:v1",
        push_title="New trade", push_body="Open Trade Pulsar to view it.", tenant_id=sig.tenant_id,
    )
    told = await notify.create_notifications(s, recips, spec)
    await _show_trade(s, sig, recips, payload.get("cards"), spec, told, "signal.new", _signal_dto(sig, pub))


async def _show_trade(s, sig: m.Signal, recips: list, cards: str | None, spec, told: dict, event_type: str, data: dict) -> None:
    patches, team = await live.trade_patches(s, sig, recips, cards, spec, told)
    await s.commit()
    await manager.publish_each(event_type, {u: {**data, "patch": p} for u, p in patches.items() if u not in team})
    await manager.publish_each("desk.patch", {u: {"patch": patches[u]} for u in team})


async def handle_signal_changed(s, event_type: str, payload: dict) -> None:
    sig, recips, pub = await _signal_and_recipients(s, payload["signal_id"])
    if sig is None:
        return
    labels = {
        "SIGNAL_MODIFIED": ("signal_update", "Trade changed"),
        "SIGNAL_TARGET_UPDATE": ("signal_update", "Targets updated"),
        "SIGNAL_STOP_LOSS_UPDATE": ("signal_update", "Stop loss updated"),
        "SIGNAL_CANCELLED": ("signal_cancel", "Trade cancelled"),
        "SIGNAL_OUTCOME": ("signal_update", "Trade update"),
        "SIGNAL_EXPIRED": ("signal_update", "Trade expired"),
    }
    category, label = labels[event_type]
    if event_type == "SIGNAL_OUTCOME":
        st = payload.get("status")
        if payload.get("kind") == "TARGET" and st not in ("TARGET_HIT",):
            label = f"Target {payload.get('target_index')} achieved"
        else:
            label = {"ENTRY": "Entry active", "BOOK": "Part of the position booked"}.get(payload.get("kind")) or {"TARGET_HIT": "Last target hit, trade closed", "SL_HIT": "Stop loss hit", "CLOSED": "Trade closed"}.get(st, label)
    body = f"{sig.direction} {signal_svc.label_of(sig)} ({sig.ref})"
    if event_type == "SIGNAL_CANCELLED" and payload.get("reason"):
        body += f": {payload['reason'][:140]}"
    key_suffix = {
        "SIGNAL_CANCELLED": "cancel", "SIGNAL_EXPIRED": "expired",
    }.get(event_type, f"v{payload.get('version')}" if "version" in payload else f"outcome:{payload.get('seq')}")
    # Expiry is informational: in-app only, no push.
    spec = notify.NotificationSpec(
        category=category, event_type=event_type, title=label, body=body, link=f"/open?trade={sig.id}",
        dedupe_key=f"signal:{sig.id}:{key_suffix}", push_title=label, push_body="Open Trade Pulsar to view the change.",
        tenant_id=sig.tenant_id,
    )
    told = await notify.create_notifications(s, recips, spec, push=event_type != "SIGNAL_EXPIRED")
    await _show_trade(s, sig, recips, payload.get("cards"), spec, told, "signal.updated", {**_signal_dto(sig, pub), "change": event_type, "label": label})


async def _not_told_yet(s, conv_id: uuid.UUID, key: str, at: datetime, people: list[uuid.UUID]) -> list[uuid.UUID]:
    """Whoever has not looked since the last notification about this chat needs no second one, for an hour."""
    N, CM = m.Notification, m.ConversationMember
    told = set((await s.execute(select(N.user_id).join(CM, (CM.user_id == N.user_id) & (CM.conversation_id == conv_id)).where(
        N.user_id.in_(people), N.created_at > at - timedelta(hours=1), N.dedupe_key.startswith(key, autoescape=True),
        CM.last_read_at.is_(None) | (CM.last_read_at < N.created_at)))).scalars()) if people else set()
    return [u for u in people if u not in told]


async def handle_message_created(s, payload: dict) -> None:
    msg = await s.get(m.Message, uuid.UUID(payload["message_id"]))
    if msg is None:
        return
    conv = await s.get(m.Conversation, msg.conversation_id)
    sender = await s.get(m.User, msg.sender_id)
    everyone = await member_ids(s, conv.id)
    members = [u for u in everyone if u != msg.sender_id]
    data = {"conversation_id": str(conv.id), "message_id": str(msg.id)}
    online = [u for u in members if manager.is_online(u)]
    offline = [u for u in members if u not in online]
    unread_key = f"conv:{conv.id}:"
    important = msg.kind == "announcement"  # everyone is notified, online or not
    # Offline members get an in-app notification + push; online ones get the live event.
    event_type = "CHANNEL_ANNOUNCEMENT" if important else "GROUP_MESSAGE" if conv.kind == "group" else "NEW_MESSAGE"
    team = set(await broker_side_ids(s, conv.tenant_id))
    # Clients see the AP's name, and never each other's: "A member in Index options".
    for_team = sender.full_name if sender else "Someone"
    for_clients = (await s.get(m.Tenant, conv.tenant_id)).name if msg.sender_id in team else "A member"
    where = f" in {conv.title}" if conv.kind != "direct" and conv.title else ""
    tell = members if important else await _not_told_yet(s, conv.id, unread_key, msg.created_at, offline)
    told = []
    for people, who in (([u for u in tell if u in team], for_team), ([u for u in tell if u not in team], for_clients)):
        spec = notify.NotificationSpec(
            category="announcement" if important else "message", event_type=event_type, title=f"{who}{where}"[:160], body=(msg.body or "Sent an attachment")[:140],
            link=link_to(conv), dedupe_key=f"message:{msg.id}" if important else f"{unread_key}{msg.id}", at=msg.created_at,
            push_title="New announcement" if important else "New message", push_body="Open Trade Pulsar to read it.", tenant_id=conv.tenant_id,
        )
        told.append((spec, await notify.create_notifications(s, people, spec)))
    patches = await live.message_patches(s, msg, conv, everyone, told) if conv.kind in ("direct", "group") else {u: None for u in members}
    await s.commit()
    await manager.publish_each("message.new", {u: {**data, "patch": p} for u, p in patches.items()})


async def handle_announcement(s, payload: dict) -> None:
    ann = await s.get(m.Announcement, uuid.UUID(payload["announcement_id"]))
    if ann is None:
        return
    users = list((await s.execute(select(m.AnnouncementRecipient.user_id).where(m.AnnouncementRecipient.announcement_id == ann.id))).scalars())
    await notify.create_notifications(s, users, notify.NotificationSpec(
        category="announcement", event_type="NEW_ANNOUNCEMENT", title=ann.title, body=ann.body[:1500],
        link="/open?page=alerts", dedupe_key=f"announcement:{ann.id}", push_title="New announcement",
        push_body="Open Trade Pulsar to read it.", tenant_id=ann.tenant_id,
    ))
    await s.commit()
    await manager.publish_to_users(users, "announcement.new", {"id": str(ann.id), "title": ann.title, "spread": spread(len(users))})


async def handle_email(s, payload: dict) -> None:
    user = await s.get(m.User, uuid.UUID(payload["user_id"]))
    if user is None:
        return
    text, path = payload["button"]
    status = await email.send(user.email, user.full_name, payload["title"], payload["title"], payload["lines"], (text, email.url(path)),
                              note=payload.get("note", ""), kind=payload["kind"], user_id=user.id, notice=payload.get("notice", False))
    if status == "failed":
        raise email.EmailFailed("try again")


async def handle_account_update(s, payload: dict) -> None:
    uid = uuid.UUID(payload["user_id"])
    await notify.create_notifications(s, [uid], notify.NotificationSpec(
        category="account", event_type=payload.get("event_type", "ACCOUNT_UPDATE"), title=payload["title"],
        body=payload.get("body", ""), link=payload.get("link"), dedupe_key=payload["dedupe_key"],
        push_title=payload["title"], push_body=payload.get("body", "")[:120],
    ))
    if payload.get("email") and get_settings().email_enabled:
        pref = await s.get(m.NotificationPreference, uid)
        if pref is None or pref.email_updates:
            await enqueue(s, "EMAIL", {"user_id": str(uid), "kind": "notice", "notice": True, "title": payload["title"],
                                       "lines": [payload["body"]] if payload.get("body") else [], "button": ["Open Trade Pulsar", payload.get("link") or "/"],
                                       "note": "You can turn these emails off in the app, under Notifications."}, f"mail:{payload['dedupe_key']}")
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
    elif t == "EMAIL":
        await handle_email(s, p)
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


JOBS = {"events": process_outbox_once, "push": process_push_once, "expiry": expire_once}


async def next_due(kinds=("events", "push", "expiry")) -> dict[str, datetime | None]:
    """When the next event, push message and expiry are due (None = nothing waiting)."""
    first = lambda col, *where: select(func.min(col)).where(*where).scalar_subquery()  # noqa: E731
    asked = {
        "events": first(m.OutboxEvent.available_at, m.OutboxEvent.status == "pending"),
        "push": first(m.NotificationDelivery.next_attempt_at, m.NotificationDelivery.status.in_(("pending", "failed"))),
        "expiry": first(m.Signal.valid_until, m.Signal.status.in_(m.LIVE_SIGNAL_STATUSES)),
    }
    kinds = [k for k in kinds if k != "push" or get_settings().push_enabled]
    if not kinds:
        return {}
    async with session_for(RLSContext.system()) as s:
        return dict(zip(kinds, (await s.execute(select(*(asked[k] for k in kinds)))).one()))


async def work(kinds=("events", "push", "expiry")) -> float | None:
    """Do everything that is due. Returns the seconds until the next thing is, or None if nothing is planned."""
    while True:
        due, now = await next_due(kinds), m.utcnow()
        ready = [k for k, at in due.items() if at and at <= now]
        if not ready:
            times = [at for at in due.values() if at]
            return (min(times) - now).total_seconds() + 0.05 if times else None
        done = 0
        for k in ready:
            done += await JOBS[k]()
        if not done:  # held by another worker, or it failed and was put back for later
            return 2.0


_bells: set[asyncio.Event] = set()


def wake() -> None:
    """Tell the workers to look now."""
    for bell in _bells:
        bell.set()


@event.listens_for(Session, "after_transaction_end")
def _wake_after_commit(session: Session, transaction) -> None:
    if transaction.parent is None and session.info.pop("queued", False):  # see common.enqueue
        wake()


async def worker_loop(stop: asyncio.Event) -> None:
    """Runs for the life of the process. To end it: set `stop`, then call wake().

    Push messages have a worker of their own: Google and Apple may take their time, and the next trade must not wait for them.
    """
    await asyncio.gather(_loop(stop, ("events", "expiry"), tidy=True), _loop(stop, ("push",)))


async def _loop(stop: asyncio.Event, kinds: tuple[str, ...], tidy: bool = False) -> None:
    bell = asyncio.Event()
    _bells.add(bell)
    # The server that this one replaces may leave work behind while it shuts down: look twice more.
    look_again = [180.0, 60.0]
    failures, cleaned = 0, None
    try:
        while not stop.is_set():
            bell.clear()
            try:
                pause = await work(kinds)
                if tidy and (cleaned is None or time.monotonic() - cleaned > 86400):  # only when awake anyway
                    await storage.clean_up()
                    cleaned = time.monotonic()
                failures = 0
                if look_again:
                    pause = min(pause or 3600.0, look_again.pop())
            except Exception as exc:  # noqa: BLE001 - keep going; errors of single events are recorded with them
                failures += 1
                pause = min(5.0 * 2 ** (failures - 1), 300.0)
                logger.error("background work failed (%s), next try in %.0f s", type(exc).__name__, pause, exc_info=failures == 1)
            try:
                await asyncio.wait_for(bell.wait(), timeout=pause)
            except asyncio.TimeoutError:
                pass
    finally:
        _bells.discard(bell)
