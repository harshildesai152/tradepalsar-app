"""In-app notifications, Web Push deliveries, and the push sender.

Order of guarantees for important events (signals):
  1. The signal is in the authenticated feed the moment it is committed.
  2. An in-app notification row is written per recipient (deduplicated).
  3. A live WebSocket event is sent to online recipients.
  4. A Web Push delivery is queued per registered device (retried, tracked).
Push is never the only channel. Lock-screen text hides signal content unless
the user opted in to details.
"""
from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timedelta
import json
import logging
import threading
import time
from urllib.parse import urlsplit
import uuid

from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app import models as m
from app.config import get_settings
from app.services.common import batches, insert_each

logger = logging.getLogger(__name__)

PREF_FIELD = {
    "signal": "push_signals",
    "signal_update": "push_signal_updates",
    "signal_cancel": "push_signal_updates",
    "message": "push_messages",
    "announcement": "push_announcements",
    "account": None,  # always pushed
}


@dataclass
class NotificationSpec:
    category: str
    event_type: str
    title: str
    body: str
    link: str | None
    dedupe_key: str
    push_title: str  # safe lock-screen title
    push_body: str  # safe lock-screen body
    tenant_id: uuid.UUID | None = None
    at: datetime = field(default_factory=m.utcnow)


async def create_notifications(
    s: AsyncSession, user_ids: list[uuid.UUID], spec: NotificationSpec, push: bool = True
) -> dict[uuid.UUID, uuid.UUID]:
    """Insert notifications (skip duplicates) and queue push deliveries.

    Returns everyone who got a NEW notification, with its id (for live fan-out).
    """
    if spec.tenant_id and spec.tenant_id != m.PLATFORM_TENANT_ID and spec.category != "account":
        # Whoever the AP removed, or has not approved yet, hears nothing from the workspace.
        TM = m.TenantMember
        user_ids = list((await s.execute(select(TM.user_id).where(
            TM.tenant_id == spec.tenant_id, TM.status == "active", TM.user_id.in_(user_ids)))).scalars()) if user_ids else []
    if not user_ids:
        return {}
    now, N = m.utcnow(), m.Notification
    same = {"tenant_id": spec.tenant_id, "category": spec.category, "event_type": spec.event_type, "title": spec.title, "body": spec.body,
            "link": spec.link, "dedupe_key": spec.dedupe_key, "created_at": spec.at}
    new = await insert_each(s, N, "user_id", set(user_ids), same, "uq_notification_dedupe")
    if not new or not push or not get_settings().push_enabled:
        return new

    new_user_ids = list(new)
    pref_field = PREF_FIELD.get(spec.category)
    prefs = {
        p.user_id: p
        for p in (
            await s.execute(select(m.NotificationPreference).where(m.NotificationPreference.user_id.in_(new_user_ids)))
        ).scalars()
    }
    devices = (
        await s.execute(
            select(m.PushDevice).where(m.PushDevice.user_id.in_(new_user_ids), m.PushDevice.disabled_at.is_(None))
        )
    ).scalars().all()
    deliveries = []
    for d in devices:
        pref = prefs.get(d.user_id)
        if pref_field and pref is not None and not getattr(pref, pref_field):
            continue
        deliveries.append(
            {
                "id": uuid.uuid4(),
                "notification_id": new[d.user_id],
                "device_id": d.id,
                "user_id": d.user_id,
                "channel": "webpush",
                "status": "pending",
                "attempts": 0,
                "next_attempt_at": now,
                "created_at": now,
            }
        )
    if deliveries:
        s.info["queued"] = True  # wakes the push worker when this transaction ends (services/outbox.py)
    for part in batches(deliveries):
        await s.execute(pg_insert(m.NotificationDelivery).values(part).on_conflict_do_nothing())
    return new


MAX_PUSH_ATTEMPTS = 5


def _backoff(attempts: int) -> timedelta:
    return timedelta(seconds=min(15 * (2 ** (attempts - 1)), 1800))


PUSH_TOGETHER = 20
_senders = ThreadPoolExecutor(max_workers=PUSH_TOGETHER, thread_name_prefix="push")
_mine = threading.local()  # each thread keeps its connections to Google, Apple and Mozilla open
_signed: dict[tuple[str, str], tuple[float, dict]] = {}  # (push service, public key) -> (made at, headers)


def _vapid_headers(endpoint: str) -> dict:
    """Proof of who sends. Signing costs more than the rest, and is valid for hours for one push service."""
    from py_vapid import Vapid

    st, url = get_settings(), urlsplit(endpoint)
    key = (f"{url.scheme}://{url.netloc}", st.vapid_public_key)
    made, headers = _signed.get(key, (0.0, {}))
    if time.time() - made > 3600:
        headers = Vapid.from_string(private_key=st.vapid_private_key).sign(
            {"aud": key[0], "sub": st.vapid_subject, "exp": int(time.time()) + 6 * 3600})
        _signed[key] = (time.time(), headers)
    return dict(headers)


def _send_webpush(device: m.PushDevice, payload: dict) -> None:
    """Blocking send (run in a thread). Raises on failure."""
    from pywebpush import webpush  # imported lazily: optional at runtime
    import requests

    if not hasattr(_mine, "session"):
        _mine.session = requests.Session()
    trade = payload["kind"].startswith("signal")
    webpush(
        subscription_info={"endpoint": device.endpoint, "keys": {"p256dh": device.p256dh, "auth": device.auth}},
        data=json.dumps(payload),
        headers={**_vapid_headers(device.endpoint), "Urgency": "high" if trade else "normal"},  # high also wakes a sleeping phone
        ttl=3600 if trade else 86400,
        timeout=10,
        requests_session=_mine.session,
    )


async def process_push_deliveries(s: AsyncSession, sender=None, batch: int = 200) -> int:
    """Send due push deliveries, many side by side. Returns how many were attempted.

    They are marked as taken first, and nothing is locked while the push services answer. If the server stops
    in between, they are due again after a few minutes; the phone shows a repeated one only once (same tag).
    """
    sender = sender or _send_webpush
    now, D = m.utcnow(), m.NotificationDelivery
    due = (await s.execute(select(D).where(D.status.in_(("pending", "failed")), D.next_attempt_at <= now)
                           .order_by(D.next_attempt_at).limit(batch).with_for_update(skip_locked=True))).scalars().all()
    if not due:
        return 0

    async def by_id(model, column, ids) -> dict:
        return {getattr(x, column.key): x for x in (await s.execute(select(model).where(column.in_(set(ids))))).scalars()}
    notices = await by_id(m.Notification, m.Notification.id, [d.notification_id for d in due])
    devices = await by_id(m.PushDevice, m.PushDevice.id, [d.device_id for d in due])
    prefs = await by_id(m.NotificationPreference, m.NotificationPreference.user_id, [d.user_id for d in due])
    for d in due:
        d.attempts += 1
        d.next_attempt_at = now + timedelta(minutes=3)
    await s.commit()

    loop, gate = asyncio.get_running_loop(), asyncio.Semaphore(PUSH_TOGETHER)

    async def one(d: m.NotificationDelivery) -> None:
        notif, device, pref = notices.get(d.notification_id), devices.get(d.device_id), prefs.get(d.user_id)
        if notif is None or device is None or device.disabled_at is not None:
            d.status, d.last_error = "dead", "device or notification gone"
            return
        details = bool(pref and pref.show_details_in_push)
        payload = {
            "title": notif.title if details else _safe_title(notif),
            "body": notif.body if details else _safe_body(notif),
            "url": notif.link or "/",
            "kind": notif.category,
            # On the phone, news about a trade or a chat replaces the older line about the same one, never another trade's.
            "tag": notif.link if notif.link and notif.category.startswith(("signal", "message")) else str(notif.id),
            "id": str(notif.id),
        }
        try:
            async with gate:
                await loop.run_in_executor(_senders, sender, device, payload)
            d.status, d.sent_at, d.last_error = "sent", m.utcnow(), None
            device.last_success_at = d.sent_at
        except Exception as exc:  # noqa: BLE001 - every failure is recorded
            status_code = getattr(getattr(exc, "response", None), "status_code", None)
            d.last_error = f"{type(exc).__name__}: {str(exc)[:300]}"
            if status_code in (404, 410):  # subscription expired: stop using device
                device.disabled_at = m.utcnow()
                d.status = "dead"
            elif d.attempts >= MAX_PUSH_ATTEMPTS:
                d.status = "dead"
            else:
                d.status, d.next_attempt_at = "failed", m.utcnow() + _backoff(d.attempts)
    await asyncio.gather(*(one(d) for d in due))
    await s.commit()
    return len(due)


def _safe_title(n: m.Notification) -> str:
    return {
        "signal": "New trade",
        "signal_update": "Trade update",
        "signal_cancel": "Trade cancelled",
        "message": "New message",
        "announcement": "New announcement",
    }.get(n.category, "Trade Pulsar")


def _safe_body(n: m.Notification) -> str:
    return "Open Trade Pulsar to view the details."


async def mark_all_read(s: AsyncSession, user_id: uuid.UUID) -> None:
    await s.execute(
        update(m.Notification)
        .where(m.Notification.user_id == user_id, m.Notification.read_at.is_(None))
        .values(read_at=m.utcnow())
    )
