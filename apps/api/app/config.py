"""Application settings, read from the environment (12-factor).

Every secret has no usable default in production: `validate_for_production`
refuses to boot with a dev secret when APP_ENV=production.
"""
from __future__ import annotations

from functools import lru_cache
import re
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEV_JWT_SECRET = "dev-only-jwt-secret-change-me-0123456789abcdef"
DEV_ENCRYPTION_KEY = "ZGV2LW9ubHktZmVybmV0LWtleS1ub3QtZm9yLXByb2Q="  # dev only


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_env: str = "development"  # development | test | production
    app_name: str = "Trade Pulsar"
    public_app_url: str = "http://localhost:3000"  # used in invite links

    database_url: str = "postgresql+asyncpg://tp:tp@127.0.0.1:5432/tp_dev"
    # The app keeps every table in a schema of its own, so it can share a database with another
    # application (TradePulse keeps its tables in `public`, and some of the names are the same).
    db_schema: str = "tradepulsar_app"
    # Every transaction switches to this role: it cannot log in, cannot skip row-level security and has
    # rights only in the schema above. `alembic upgrade head` creates it. Empty = stay on the login role.
    db_role: str = "tradepulsar_app_rw"
    db_pool_size: int = 3
    db_max_overflow: int = 5
    db_statement_timeout_ms: int = 15000

    jwt_secret: str = DEV_JWT_SECRET
    jwt_algorithm: str = "HS256"
    access_token_minutes: int = 15
    refresh_token_days: int = 14
    mfa_token_minutes: int = 5
    # Fernet key used to encrypt MFA secrets at rest.
    encryption_key: str = DEV_ENCRYPTION_KEY
    require_mfa_for_privileged: bool = True

    cookie_secure: bool = False
    cookie_samesite: str = "lax"
    cookie_domain: str = ""

    cors_origins: str = "http://localhost:3000"

    # Web Push (VAPID). Empty = the server makes a pair at the first start and keeps it, encrypted, in the database.
    vapid_public_key: str = ""
    vapid_private_key: str = ""
    vapid_subject: str = "mailto:support@tradepulsar.app"

    # Transactional email (Brevo). Empty = invite links are shown to the inviter.
    brevo_api_key: str = ""
    email_from: str = ""
    email_from_name: str = "Trade Pulsar"
    # The email account may be shared with TradePulse, which sends its sign-in codes with it (Brevo's free plan
    # allows 300 a day). Notices stop at the first number, password and security emails at the second.
    email_daily_notices: int = 100
    email_daily_limit: int = 180

    # The first platform admin. While there is none, this address gets a link to choose a password at start-up.
    admin_email: str = ""

    # Public instrument files, tried in this order: name=address, comma-separated. Empty = never load.
    instrument_sources: str = (
        "upstox=https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz,"
        "angel=https://margincalculator.angelbroking.com/OpenAPI_File/files/OpenAPIScripMaster.json"
    )
    holiday_source: str = "https://api.upstox.com/v2/market/holidays"

    # Files live in the database, which is small and shared: keep each one small, and stop taking
    # files (never messages or trades) before the database is full.
    max_upload_bytes: int = 3 * 1024 * 1024
    workspace_storage_mb: int = 60
    database_size_limit_mb: int = 900
    run_background_workers: bool = True

    auth_rate_limit: int = 10
    auth_rate_window_seconds: int = 60
    message_rate_limit: int = 30
    message_rate_window_seconds: int = 10

    @field_validator("database_url")
    @classmethod
    def _asyncpg_url(cls, v: str) -> str:
        """Accept the address exactly as the host shows it (postgres://...?sslmode=require&channel_binding=require).

        The asyncpg driver takes `ssl` instead of `sslmode` and refuses parameters it does not know.
        """
        parts = urlsplit(v.strip().strip("'\""))
        if parts.scheme.split("+")[0] not in ("postgres", "postgresql"):
            raise ValueError("DATABASE_URL must be a PostgreSQL address")
        query = dict(parse_qsl(parts.query))
        ssl = query.get("ssl") or query.get("sslmode")
        return urlunsplit(("postgresql+asyncpg", parts.netloc, parts.path, urlencode({"ssl": ssl}) if ssl else "", ""))

    @field_validator("db_schema", "db_role")
    @classmethod
    def _plain_name(cls, v: str, info) -> str:
        """These names go into SQL, and the schema must never be the one TradePulse uses."""
        if info.field_name == "db_role" and not v:
            return v
        if not re.fullmatch(r"[a-z][a-z0-9_]{0,60}", v) or v.startswith("pg_") or v in ("public", "information_schema", "none"):
            raise ValueError(f"{info.field_name.upper()} must be a name of its own: small letters, digits and _")
        return v

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def instrument_source_list(self) -> list[tuple[str, str]]:
        return [(k.strip(), v.strip()) for k, _, v in (x.partition("=") for x in self.instrument_sources.split(",")) if v.strip()]

    @property
    def email_enabled(self) -> bool:
        return bool(self.brevo_api_key and self.email_from)

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def push_enabled(self) -> bool:
        return bool(self.vapid_public_key and self.vapid_private_key)

    def validate_for_production(self) -> None:
        if not self.is_production:
            return
        problems = []
        if self.jwt_secret == DEV_JWT_SECRET or len(self.jwt_secret) < 32:
            problems.append("JWT_SECRET must be set to a random value of 32+ chars")
        if self.encryption_key == DEV_ENCRYPTION_KEY or len(self.encryption_key) < 32:
            problems.append("ENCRYPTION_KEY must be set to a random value of 32+ chars")
        if not self.cookie_secure:
            problems.append("COOKIE_SECURE must be true")
        if "127.0.0.1" in self.database_url or "localhost" in self.database_url:
            problems.append("DATABASE_URL points at localhost")
        if problems:
            raise RuntimeError("Refusing to start in production: " + "; ".join(problems))


@lru_cache
def get_settings() -> Settings:
    return Settings()
