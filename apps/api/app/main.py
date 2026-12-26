"""Trade Pulsar API: FastAPI app factory."""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import logging
import time

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DataError
from starlette.datastructures import Headers, MutableHeaders

from app.config import get_settings
from app.db import UnsafeDatabase, check_database, database_is_away, reset_engine
from app.routers import admin, auth, broker, chat, desk, market, notifications, signals, verification, ws
from app.services import accounts, outbox, receipts, reference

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


async def _prepare(stop: asyncio.Event) -> None:
    """What a new installation needs once: push keys and the first admin. Tried again while the database is away."""
    while not stop.is_set():
        try:
            await accounts.prepare()
            return
        except Exception as exc:  # noqa: BLE001
            logger.error("preparation failed: %s", type(exc).__name__)
        try:
            await asyncio.wait_for(stop.wait(), timeout=30)
        except asyncio.TimeoutError:
            pass


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    settings.validate_for_production()
    try:
        await check_database()
    except UnsafeDatabase as exc:
        if settings.is_production:
            raise
        logger.warning("%s", exc)
    except Exception as exc:  # noqa: BLE001 - away for a moment: start anyway, requests answer 503 until it is back
        logger.error("the database does not answer: %s", type(exc).__name__)
    stop = asyncio.Event()
    tasks = []
    if settings.run_background_workers:
        tasks = [asyncio.create_task(job(stop)) for job in (_prepare, outbox.worker_loop, reference.keep_updated)]
    yield
    stop.set()
    outbox.wake()
    if tasks:
        await asyncio.wait(tasks, timeout=5)
    await receipts.flush()
    await reset_engine()


class TooBig(HTTPException):
    def __init__(self, file: bool) -> None:
        super().__init__(413, {"code": "TOO_LARGE", "message": "This file is too big." if file else "This is too much at once."})


class Guard:
    """Refuses requests that are too big before they are read, and adds the security headers."""

    def __init__(self, app, max_upload: int, https: bool) -> None:
        self.app = app
        self.max_form = max_upload + 100_000  # the file, and the form around it
        self.max_other = 500_000
        self.extra = {"X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "strict-origin-when-cross-origin"}
        if https:
            self.extra["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains"

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        asked = Headers(scope=scope)
        limit = self.max_form if asked.get("content-type", "").startswith("multipart/") else self.max_other
        file = limit == self.max_form
        seen = 0

        async def send_safely(message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                for name, value in self.extra.items():
                    headers.setdefault(name, value)
                if scope["path"].startswith("/api/"):
                    headers.setdefault("Cache-Control", "no-store")
            await send(message)

        async def counted():
            nonlocal seen
            message = await receive()
            seen += len(message.get("body", b""))
            if seen > limit:
                raise TooBig(file)  # the app answers this like its own errors
            return message

        size = asked.get("content-length", "0")
        if not size.isdigit() or int(size) > limit:
            exc = TooBig(file)
            return await JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})(scope, receive, send_safely)
        await self.app(scope, counted, send_safely)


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

    app.add_middleware(Guard, max_upload=settings.max_upload_bytes, https=settings.is_production)

    @app.exception_handler(RequestValidationError)
    async def validation_handler(request: Request, exc: RequestValidationError):
        first = exc.errors()[0] if exc.errors() else {}
        field = ".".join(str(x) for x in first.get("loc", [])[1:]) or "request"
        return JSONResponse(status_code=422, content={"detail": {"code": "VALIDATION", "message": plain_error(first),
                                                                  "field": field}})

    @app.exception_handler(DataError)
    async def unusable(request: Request, exc: DataError):
        """A character or number that the database can't hold, for example an invisible zero character in a pasted text."""
        logger.warning("unusable input on %s %s: %s", request.method, request.url.path, str(exc.orig)[:200])
        return JSONResponse(status_code=422, content={"detail": {
            "code": "VALIDATION", "message": "This has a character that can't be saved, or a number that is too large."}})

    @app.exception_handler(Exception)
    async def unhandled(request: Request, exc: Exception):
        if database_is_away(exc):
            logger.error("database away on %s %s: %s", request.method, request.url.path, type(exc).__name__)
            return JSONResponse(status_code=503, headers={"Retry-After": "30"}, content={"detail": {
                "code": "TRY_LATER", "message": "We can't reach the data right now. Please try again in a minute."}})
        logger.exception("unhandled error on %s %s", request.method, request.url.path)
        return JSONResponse(status_code=500, content={"detail": {"code": "SERVER_ERROR",
                                                                  "message": "Something went wrong on our side. Please try again."}})

    @app.get("/api/health")
    async def health():
        """Is the server alive? The host asks this every few seconds, so it must not wake the database."""
        return {"ok": True}

    ready_until = 0.0

    @app.get("/api/ready")
    async def ready():
        """Can it work: does the database answer, and does it keep workspaces apart?"""
        nonlocal ready_until
        try:
            if time.monotonic() > ready_until:
                await check_database()
                ready_until = time.monotonic() + 30
            return {"ok": True, "database": "up"}
        except Exception as exc:  # noqa: BLE001
            logger.error("not ready: %s", exc if isinstance(exc, UnsafeDatabase) else type(exc).__name__)
            return JSONResponse(status_code=503, content={"ok": False, "database": "unsafe" if isinstance(exc, UnsafeDatabase) else "down"})

    for r in (auth.router, broker.router, signals.router, chat.router, notifications.router, admin.router, verification.router, desk.router, market.router, ws.router):
        app.include_router(r)
    return app


app = create_app()
