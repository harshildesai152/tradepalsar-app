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

from dataclasses import dataclass
from datetime import timedelta
import json
import logging
import uuid

from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app import models as m
from app.config import get_settings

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


async def create_notifications(
    s: AsyncSession, user_ids: list[uuid.UUID], spec: NotificationSpec, push: bool = True
) -> list[uuid.UUID]:
    """Insert notifications (skip duplicates) and queue push deliveries.

    Returns ids of users who got a NEW notification (for live fan-out).
    """
    if spec.tenant_id and spec.tenant_id != m.PLATFORM_TENANT_ID and spec.category != "account":
        # Whoever the AP removed, or has not approved yet, hears nothing from the workspace.
        TM = m.TenantMember
        user_ids = list((await s.execute(select(TM.user_id).where(
            TM.tenant_id == spec.tenant_id, TM.status == "active", TM.user_id.in_(user_ids)))).scalars()) if user_ids else []
    if not user_ids:
        return []
    now = m.utcnow()
    rows = [
        {
            "id": uuid.uuid4(),
            "user_id": uid,
            "tenant_id": spec.tenant_id,
            "category": spec.category,
            "event_type": spec.event_type,
            "title": spec.title,
            "body": spec.body,
            "link": spec.link,
            "dedupe_key": spec.dedupe_key,
            "created_at": now,
        }
        for uid in set(user_ids)
    ]
    inserted = (
        await s.execute(
            pg_insert(m.Notification)
            .values(rows)
            .on_conflict_do_nothing(constraint="uq_notification_dedupe")
            .returning(m.Notification.id, m.Notification.user_id)
        )
    ).all()
    if not inserted or not push or not get_settings().push_enabled:
        return [u for _, u in inserted]

    new_user_ids = [u for _, u in inserted]
    notif_by_user = {u: n for n, u in inserted}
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
                "notification_id": notif_by_user[d.user_id],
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
        await s.execute(pg_insert(m.NotificationDelivery).values(deliveries).on_conflict_do_nothing())
    return new_user_ids


MAX_PUSH_ATTEMPTS = 5


def _backoff(attempts: int) -> timedelta:
    return timedelta(seconds=min(15 * (2 ** (attempts - 1)), 1800))


def _send_webpush(device: m.PushDevice, payload: dict) -> None:
    """Blocking send (run in a thread). Raises on failure."""
    from pywebpush import webpush  # imported lazily: optional at runtime

    s = get_settings()
    webpush(
        subscription_info={"endpoint": device.endpoint, "keys": {"p256dh": device.p256dh, "auth": device.auth}},
        data=json.dumps(payload),
        vapid_private_key=s.vapid_private_key,
        vapid_claims={"sub": s.vapid_subject},
        ttl=3600,
        timeout=10,
    )


async def process_push_deliveries(s: AsyncSession, sender=None, batch: int = 50) -> int:
    """Send due push deliveries once. Returns how many were attempted."""
    import asyncio

    sender = sender or _send_webpush
    now = m.utcnow()
    due = (
        await s.execute(
            select(m.NotificationDelivery)
            .where(m.NotificationDelivery.status.in_(("pending", "failed")), m.NotificationDelivery.next_attempt_at <= now)
            .order_by(m.NotificationDelivery.next_attempt_at)
            .limit(batch)
            .with_for_update(skip_locked=True)
        )
    ).scalars().all()
    for d in due:
        notif = await s.get(m.Notification, d.notification_id)
        device = await s.get(m.PushDevice, d.device_id)
        if notif is None or device is None or device.disabled_at is not None:
            d.status = "dead"
            d.last_error = "device or notification gone"
            continue
        pref = await s.get(m.NotificationPreference, d.user_id)
        details = bool(pref and pref.show_details_in_push)
        payload = {
            "title": notif.title if details else _safe_title(notif),
            "body": notif.body if details else _safe_body(notif),
            "url": notif.link or "/",
            "tag": notif.category,
            "id": str(notif.id),
        }
        d.attempts += 1
        try:
            await asyncio.to_thread(sender, device, payload)
            d.status = "sent"
            d.sent_at = m.utcnow()
            d.last_error = None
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
                d.status = "failed"
                d.next_attempt_at = m.utcnow() + _backoff(d.attempts)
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
