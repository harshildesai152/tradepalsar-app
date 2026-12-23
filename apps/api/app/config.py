"""Application settings, read from the environment (12-factor).

Every secret has no usable default in production: `validate_for_production`
refuses to boot with a dev secret when APP_ENV=production.
"""
from __future__ import annotations

from functools import lru_cache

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
    db_pool_size: int = 5
    db_max_overflow: int = 10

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

    # Web Push (VAPID). Empty = push disabled; in-app feed still works.
    vapid_public_key: str = ""
    vapid_private_key: str = ""
    vapid_subject: str = "mailto:support@tradepulsar.app"

    # Transactional email (Brevo). Empty = invite links are shown to the inviter.
    brevo_api_key: str = ""
    email_from: str = ""
    email_from_name: str = "Trade Pulsar"

    # Weekday exchange holidays, comma-separated YYYY-MM-DD. Update every December from the exchange circular.
    market_holidays: str = "2026-12-25,2027-01-26"

    max_upload_bytes: int = 10 * 1024 * 1024
    outbox_poll_seconds: float = 1.0
    run_background_workers: bool = True

    auth_rate_limit: int = 10
    auth_rate_window_seconds: int = 60
    message_rate_limit: int = 30
    message_rate_window_seconds: int = 10

    @field_validator("database_url")
    @classmethod
    def _asyncpg_url(cls, v: str) -> str:
        """Accept the plain postgres:// URLs that hosts hand out and use the asyncpg driver."""
        for prefix in ("postgres://", "postgresql://"):
            if v.startswith(prefix):
                v = "postgresql+asyncpg://" + v[len(prefix):]
        return v.replace("sslmode=require", "ssl=require")

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def market_holiday_set(self) -> set[str]:
        return {d.strip() for d in self.market_holidays.split(",") if d.strip()}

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
        if self.encryption_key == DEV_ENCRYPTION_KEY:
            problems.append("ENCRYPTION_KEY must be set (Fernet key)")
        if not self.cookie_secure:
            problems.append("COOKIE_SECURE must be true")
        if "127.0.0.1" in self.database_url or "localhost" in self.database_url:
            problems.append("DATABASE_URL points at localhost")
        if problems:
            raise RuntimeError("Refusing to start in production: " + "; ".join(problems))


@lru_cache
def get_settings() -> Settings:
    return Settings()
