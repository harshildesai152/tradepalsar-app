"""Email through Brevo. Optional: without a key nothing is sent, and invitation links are shown to the inviter.

Links in emails are secrets, so neither they nor the text are ever stored or logged.
"""
from __future__ import annotations

from datetime import timedelta
import html
import logging
import uuid

import httpx
from sqlalchemy import func, select

from app import models as m
from app.config import get_settings
from app.db import RLSContext, session_for

logger = logging.getLogger(__name__)


class EmailFailed(RuntimeError):
    pass


def page(heading: str, lines: list[str], button: tuple[str, str] | None, note: str = "") -> tuple[str, str]:
    """(html, plain text) of one email."""
    e = html.escape
    body = "".join(f"<p style='margin:0 0 14px'>{e(x)}</p>" for x in lines)
    if button:
        body += (f"<p style='margin:22px 0'><a href='{e(button[1])}' style='display:inline-block;background:#0a6cff;color:#fff;padding:12px 20px;"
                 f"border-radius:10px;text-decoration:none;font-weight:600'>{e(button[0])}</a></p>")
    if note:
        body += f"<p style='margin:0;color:#64748b;font-size:13px'>{e(note)}</p>"
    doc = (f"<div style='background:#f4f6fb;padding:28px 12px'><div style='max-width:520px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;"
           f"border-radius:14px;padding:28px;font:15px/1.55 Arial,Helvetica,sans-serif;color:#0f172a'>"
           f"<p style='margin:0 0 18px;font-weight:700;color:#0a6cff'>{e(get_settings().app_name)}</p>"
           f"<h1 style='margin:0 0 14px;font-size:20px;line-height:1.3'>{e(heading)}</h1>{body}</div>"
           f"<p style='max-width:520px;margin:14px auto 0;color:#64748b;font:12px/1.5 Arial,sans-serif'>"
           f"{e(get_settings().app_name)} never asks for your trading password, OTP or money.</p></div>")
    text = "\n\n".join([heading, *lines, *([f"{button[0]}: {button[1]}"] if button else []), *([note] if note else [])])
    return doc, text


async def _post(payload: dict) -> None:
    async with httpx.AsyncClient(timeout=15) as client:
        r = await client.post("https://api.brevo.com/v3/smtp/email", json=payload, headers={"api-key": get_settings().brevo_api_key})
    if r.status_code >= 300:
        raise EmailFailed(f"HTTP {r.status_code}")


async def send(to: str, name: str, subject: str, heading: str, lines: list[str], button: tuple[str, str] | None = None, *,
               note: str = "", kind: str, user_id: uuid.UUID | None = None, notice: bool = False) -> str:
    """Returns sent, failed, skipped or off. `notice` = can be left out when the day's share is used up."""
    s = get_settings()
    if not s.email_enabled:
        return "off"
    status, error = "sent", None
    async with session_for(RLSContext.system()) as db:
        today = (await db.execute(select(func.count()).select_from(m.EmailLog).where(
            m.EmailLog.status == "sent", m.EmailLog.created_at > m.utcnow() - timedelta(days=1)))).scalar_one()
    if today >= (s.email_daily_notices if notice else s.email_daily_limit):
        status, error = "skipped", "daily limit"
        logger.error("email of kind %s not sent: %d today", kind, today)
    else:
        doc, text = page(heading, lines, button, note)
        try:
            await _post({"sender": {"email": s.email_from, "name": s.email_from_name}, "to": [{"email": to, "name": name}],
                         "subject": subject, "htmlContent": doc, "textContent": text})
        except Exception as exc:  # noqa: BLE001 - recorded, and the caller decides
            status, error = "failed", f"{type(exc).__name__}: {str(exc)[:200]}"
            logger.warning("email of kind %s failed: %s", kind, type(exc).__name__)
    async with session_for(RLSContext.system()) as db:
        db.add(m.EmailLog(user_id=user_id, kind=kind, status=status, error=error))
        await db.commit()
    return status


def url(path: str) -> str:
    return f"{get_settings().public_app_url.rstrip('/')}{path}"


async def send_invite(to: str, name: str, workspace: str, link: str, role: str) -> bool:
    what = "join their team on Trade Pulsar" if role == "staff" else "get their trades and chat with them on Trade Pulsar"
    return await send(to, name, f"{workspace} invited you to Trade Pulsar", f"Hello {name}", [f"{workspace} invited you to {what}."],
                      ("Accept the invitation", link), note="The link works once and ends in 7 days.", kind="invite") == "sent"


async def send_reset(user: m.User, link: str, minutes: int) -> bool:
    return await send(user.email, user.full_name, "Choose a new password", "Choose a new password",
                      ["Someone asked for a new password for your account. If that was you, use this button."], ("Choose a new password", link),
                      note=f"The link works once and ends in {minutes // 60 if minutes >= 120 else minutes} {'hours' if minutes >= 120 else 'minutes'}. "
                           "If you did not ask for it, do nothing: your password stays as it is.", kind="reset", user_id=user.id) == "sent"


async def send_verify(user: m.User, link: str) -> bool:
    return await send(user.email, user.full_name, "Confirm your email address", f"Welcome, {user.full_name}",
                      ["Confirm that this address is yours. You need it to get back in if you forget your password."], ("Confirm my email", link),
                      note="If you did not create this account, ignore this email.", kind="verify", user_id=user.id) == "sent"
