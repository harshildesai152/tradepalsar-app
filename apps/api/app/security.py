"""Password hashing, JWTs, opaque tokens, TOTP and field encryption."""
from __future__ import annotations

import asyncio
import base64
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from functools import lru_cache
import hashlib
import hmac
import secrets
import time
import uuid

import bcrypt
from cryptography.fernet import Fernet, InvalidToken
import jwt
import pyotp

from app.config import get_settings

# --- passwords ---------------------------------------------------------------

_DUMMY_HASH = bcrypt.hashpw(b"timing-equaliser", bcrypt.gensalt()).decode()


# Checking a password takes a good part of a second on a small server, on purpose. It runs beside the
# event loop, so everyone else's messages and trades do not wait for someone who signs in.
_passwords = ThreadPoolExecutor(max_workers=2, thread_name_prefix="password")


async def make_password_hash(plain: str) -> str:
    return await asyncio.get_running_loop().run_in_executor(_passwords, hash_password, plain)


async def password_matches(plain: str, hashed: str | None) -> bool:
    return await asyncio.get_running_loop().run_in_executor(_passwords, verify_password, plain, hashed)


def hash_password(plain: str) -> str:
    return bcrypt.hashpw(plain.encode()[:72], bcrypt.gensalt(rounds=12)).decode()


def verify_password(plain: str, hashed: str | None) -> bool:
    """Constant-ish time: always runs one bcrypt check, even for unknown users."""
    try:
        return bcrypt.checkpw(plain.encode()[:72], (hashed or _DUMMY_HASH).encode()) and hashed is not None
    except (ValueError, TypeError):
        return False


def password_problems(plain: str) -> str | None:
    if len(plain) < 10:
        return "Password must be at least 10 characters."
    if plain.lower() == plain or plain.upper() == plain or not any(c.isdigit() for c in plain):
        return "Use upper and lower case letters and at least one number."
    return None


# --- opaque tokens (refresh, invitations) ----------------------------------------


def new_token() -> str:
    return secrets.token_urlsafe(32)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# --- JWT -----------------------------------------------------------------------


def _now() -> datetime:
    return datetime.now(timezone.utc)


def create_access_token(user_id: uuid.UUID, amr: list[str]) -> str:
    s = get_settings()
    payload = {
        "sub": str(user_id),
        "typ": "access",
        "amr": amr,
        "iat": _now().timestamp(),  # with fractions: "every token before this moment" must be exact
        "exp": _now() + timedelta(minutes=s.access_token_minutes),
        "jti": secrets.token_hex(8),
    }
    return jwt.encode(payload, s.jwt_secret, algorithm=s.jwt_algorithm)


def create_mfa_token(user_id: uuid.UUID) -> str:
    s = get_settings()
    payload = {
        "sub": str(user_id),
        "typ": "mfa",
        "iat": _now(),
        "exp": _now() + timedelta(minutes=s.mfa_token_minutes),
    }
    return jwt.encode(payload, s.jwt_secret, algorithm=s.jwt_algorithm)


def decode_token(token: str, expected_type: str) -> dict:
    s = get_settings()
    payload = jwt.decode(token, s.jwt_secret, algorithms=[s.jwt_algorithm], options={"require": ["exp", "sub"]})
    if payload.get("typ") != expected_type:
        raise jwt.InvalidTokenError("wrong token type")
    return payload


# --- encryption at rest ----------------------------------------------------------


@lru_cache(maxsize=4)
def _cipher(key: str) -> Fernet:
    """A Fernet key is used as it is. Any other long secret (such as one that the host generates) is turned into one."""
    try:
        return Fernet(key.encode())
    except ValueError:
        return Fernet(base64.urlsafe_b64encode(hashlib.sha256(key.encode()).digest()))


def _fernet() -> Fernet:
    return _cipher(get_settings().encryption_key)


def encrypt(value: str) -> str:
    return _fernet().encrypt(value.encode()).decode()


def decrypt(value: str) -> str | None:
    try:
        return _fernet().decrypt(value.encode()).decode()
    except InvalidToken:
        return None


def encrypt_bytes(data: bytes) -> bytes:
    return _fernet().encrypt(data)


def decrypt_bytes(data: bytes) -> bytes:
    """Raises InvalidToken if the key changed."""
    return _fernet().decrypt(data)


# --- TOTP ------------------------------------------------------------------------


def new_totp_secret() -> str:
    return pyotp.random_base32()


def totp_uri(secret: str, email: str) -> str:
    return pyotp.TOTP(secret).provisioning_uri(name=email, issuer_name=get_settings().app_name)


def totp_step(secret: str, code: str, after: int | None = None) -> int | None:
    """The time step this code belongs to (now, or one step to either side), or None if it is wrong or was used before."""
    code = (code or "").strip().replace(" ", "")
    if not code.isdigit() or len(code) != 6:
        return None
    totp, now = pyotp.TOTP(secret), int(time.time()) // 30
    for step in (now, now - 1, now + 1):
        if (after is None or step > after) and hmac.compare_digest(totp.at(step * 30), code):
            return step
    return None


# --- recovery codes: for a lost phone, each works once ------------------------------------------

_RECOVERY_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"


def new_recovery_codes(n: int = 8) -> list[str]:
    part = lambda: "".join(secrets.choice(_RECOVERY_ALPHABET) for _ in range(5))  # noqa: E731
    return [f"{part()}-{part()}" for _ in range(n)]


def recovery_hash(code: str) -> str:
    """Keyed, so a copy of the database alone is not enough to guess the codes."""
    clean = "".join(c for c in code.upper() if c in _RECOVERY_ALPHABET)
    return hmac.new(get_settings().encryption_key.encode(), clean.encode(), hashlib.sha256).hexdigest()
