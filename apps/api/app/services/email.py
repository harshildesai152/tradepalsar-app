"""Transactional email via Brevo. Optional: without a key, nothing is sent and
the caller shows the invite link to the inviter instead (never logged)."""
from __future__ import annotations

import html
import logging

import httpx

from app.config import get_settings

logger = logging.getLogger(__name__)


async def send_invite_email(to_email: str, to_name: str, broker_name: str, link: str) -> bool:
    s = get_settings()
    if not (s.brevo_api_key and s.email_from):
        return False
    name, broker = html.escape(to_name), html.escape(broker_name)
    payload = {
        "sender": {"email": s.email_from, "name": s.email_from_name},
        "to": [{"email": to_email, "name": to_name}],
        "subject": f"{broker_name} invited you to Trade Pulsar",
        "htmlContent": (
            "<div style='font-family:Arial,sans-serif;color:#0f172a'>"
            f"<p>Hi {name},</p><p>{broker} invited you to receive trade signals and chat on Trade Pulsar.</p>"
            f"<p><a href='{html.escape(link)}' style='background:#2563eb;color:#fff;padding:10px 16px;"
            "border-radius:8px;text-decoration:none'>Accept invitation</a></p>"
            "<p style='color:#64748b;font-size:13px'>This link expires in 7 days.</p></div>"
        ),
    }
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            r = await client.post("https://api.brevo.com/v3/smtp/email", json=payload,
                                  headers={"api-key": s.brevo_api_key})
            r.raise_for_status()
        return True
    except Exception:
        logger.warning("invite email to %s failed", to_email.split("@")[-1])
        return False
