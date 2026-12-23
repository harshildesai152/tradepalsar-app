"""Trade Pulsar API: FastAPI app factory."""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.config import get_settings
from app.db import get_engine, reset_engine
from app.routers import admin, auth, broker, chat, desk, notifications, signals, verification, ws
from app.services.outbox import worker_loop

logger = logging.getLogger("tradepulsar")


def plain_error(e: dict) -> str:
    """A form error in words a person can act on. `field` in the answer still carries the exact name."""
    names = [str(x) for x in e.get("loc", [])[1:] if not str(x).isdigit()]
    label = (names[-1] if names else "request").replace("_", " ").removesuffix(" ids").removesuffix(" id").capitalize()
    kind, ctx = e.get("type", ""), e.get("ctx") or {}
    if kind == "value_error":
        text = str(e.get("msg", "Invalid input")).removeprefix("Value error, ")
        return f"{text[:1].upper()}{text[1:]}." if not names else f"{label}: {text}."
    text = {
        "missing": "is required", "string_too_short": f"needs at least {ctx.get('min_length')} characters",
        "string_too_long": f"can have at most {ctx.get('max_length')} characters", "greater_than": f"must be more than {ctx.get('gt')}",
        "greater_than_equal": f"must be at least {ctx.get('ge')}", "less_than_equal": f"can be at most {ctx.get('le')}",
        "too_short": "must have at least one entry", "too_long": f"can have at most {ctx.get('max_length')} entries",
        "decimal_max_places": f"can have at most {ctx.get('decimal_places')} decimals",
    }.get(kind, "is not valid")
    return f"{label} {text}."


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    settings.validate_for_production()
    stop = asyncio.Event()
    task = None
    if settings.run_background_workers:
        task = asyncio.create_task(worker_loop(stop))
    yield
    stop.set()
    if task:
        await asyncio.wait([task], timeout=5)
    await reset_engine()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Trade Pulsar API", version="1.0.0", lifespan=lifespan,
        docs_url=None if settings.is_production else "/docs", redoc_url=None,
        openapi_url=None if settings.is_production else "/openapi.json",
    )
    app.add_middleware(
        CORSMiddleware, allow_origins=settings.cors_origin_list, allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "X-Requested-With"],
    )

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        if request.url.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
        if settings.is_production:
            response.headers.setdefault("Strict-Transport-Security", "max-age=63072000; includeSubDomains")
        return response

    @app.exception_handler(RequestValidationError)
    async def validation_handler(request: Request, exc: RequestValidationError):
        first = exc.errors()[0] if exc.errors() else {}
        field = ".".join(str(x) for x in first.get("loc", [])[1:]) or "request"
        return JSONResponse(status_code=422, content={"detail": {"code": "VALIDATION", "message": plain_error(first),
                                                                  "field": field}})

    @app.exception_handler(Exception)
    async def unhandled(request: Request, exc: Exception):
        logger.exception("unhandled error on %s %s", request.method, request.url.path)
        return JSONResponse(status_code=500, content={"detail": {"code": "SERVER_ERROR",
                                                                  "message": "Something went wrong on our side. Please try again."}})

    @app.get("/api/health")
    async def health():
        try:
            async with get_engine().connect() as c:
                await c.execute(text("SELECT 1"))
            return {"ok": True, "database": "up"}
        except Exception:
            return JSONResponse(status_code=503, content={"ok": False, "database": "down"})

    for r in (auth.router, broker.router, signals.router, chat.router, notifications.router, admin.router, verification.router, desk.router, ws.router):
        app.include_router(r)
    return app


app = create_app()
