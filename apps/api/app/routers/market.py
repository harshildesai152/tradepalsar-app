"""What can be traded, and when. Read by the apps at the start; changed by the daily update or an admin."""
from __future__ import annotations

from datetime import date, timedelta
import gzip

from fastapi import APIRouter, BackgroundTasks, Depends, Header, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import models as m
from app.deps import Principal, api_error, client_ip, current_principal, db_for, require_admin
from app.services import reference
from app.services.common import Typed, audit
from app.services.realtime import manager

router = APIRouter(tags=["market"])
any_db = db_for(current_principal)
admin_db = db_for(require_admin)


async def _days(s: AsyncSession) -> list[m.MarketDay]:
    since = m.utcnow().astimezone(reference.IST).date() - timedelta(days=60)
    return list((await s.execute(select(m.MarketDay).where(m.MarketDay.day >= since).order_by(m.MarketDay.day))).scalars())


@router.get("/api/market/calendar")
async def market_calendar(p: Principal = Depends(current_principal), s: AsyncSession = any_db):
    days = await _days(s)
    return {"closed": [d.day for d in days if not d.is_open], "open": [d.day for d in days if d.is_open]}


@router.get("/api/market/instruments")
async def instruments(request: Request, if_none_match: str | None = Header(default=None), p: Principal = Depends(current_principal)):
    """Everything that can be traded, in one compressed document. The browser keeps it and only asks whether it changed."""
    ref = reference.current()
    if ref is None:
        raise api_error(404, "NOT_LOADED", "The instrument list is not loaded yet.")
    head = {"ETag": f'"{ref.version}"', "Cache-Control": "private, no-cache", "Vary": "Accept-Encoding"}
    if if_none_match and ref.version in if_none_match:
        return Response(status_code=304, headers=head)
    if "gzip" in request.headers.get("accept-encoding", ""):
        return Response(ref.data, media_type="application/json", headers={**head, "Content-Encoding": "gzip"})
    return Response(gzip.decompress(ref.data), media_type="application/json", headers=head)


# --- platform admin ----------------------------------------------------------------------


@router.get("/api/admin/market")
async def status(p: Principal = Depends(require_admin), s: AsyncSession = admin_db):
    ref = reference.current()
    return {
        "list": {"source": ref.source, "loaded_at": ref.loaded_at, "fresh": ref.fresh, **ref.counts()} if ref else None,
        "last_error": reference.last_error, "next_update": reference.next_update(),
        "days": [{"day": d.day, "name": d.name, "is_open": d.is_open, "source": d.source} for d in await _days(s)],
    }


@router.post("/api/admin/market/refresh", status_code=202)
async def refresh(request: Request, later: BackgroundTasks, p: Principal = Depends(require_admin), s: AsyncSession = admin_db):
    """Starts reading the list again. It takes up to a minute; GET /api/admin/market shows the result."""
    await audit(s, "market.refresh", actor=p.user, ip=client_ip(request))
    await s.commit()
    later.add_task(reference.update)
    return {"ok": True}


class DayIn(BaseModel):
    name: Typed = Field(min_length=3, max_length=120)
    is_open: bool = False


@router.put("/api/admin/market/days/{day}")
async def set_day(day: date, body: DayIn, request: Request, p: Principal = Depends(require_admin), s: AsyncSession = admin_db):
    """A holiday, or a weekend day on which the market is open."""
    if body.is_open == (day.weekday() < 5):
        raise api_error(422, "NORMAL_DAY", "The market is open on weekdays and closed on weekends. Enter only days that differ.")
    await audit(s, "market.day_set", actor=p.user, data={"day": day.isoformat(), **body.model_dump()}, ip=client_ip(request))
    await reference.set_day(s, day, body.name.strip(), body.is_open)
    await manager.publish_to_all("market.changed", {})
    return {"ok": True}


@router.delete("/api/admin/market/days/{day}")
async def remove_day(day: date, request: Request, p: Principal = Depends(require_admin), s: AsyncSession = admin_db):
    await audit(s, "market.day_removed", actor=p.user, data={"day": day.isoformat()}, ip=client_ip(request))
    await reference.remove_day(s, day)
    await manager.publish_to_all("market.changed", {})
    return {"ok": True}
