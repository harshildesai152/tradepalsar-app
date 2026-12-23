"""Password hashing, JWTs, opaque tokens, TOTP and field encryption."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import secrets
import uuid

import bcrypt
from cryptography.fernet import Fernet, InvalidToken
import jwt
import pyotp

from app.config import get_settings

# --- passwords ---------------------------------------------------------------

_DUMMY_HASH = bcrypt.hashpw(b"timing-equaliser", bcrypt.gensalt()).decode()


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
        "iat": _now(),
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


def _fernet() -> Fernet:
    return Fernet(get_settings().encryption_key.encode())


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


def verify_totp(secret: str, code: str) -> bool:
    code = (code or "").strip().replace(" ", "")
    if not code.isdigit() or len(code) != 6:
        return False
    return pyotp.TOTP(secret).verify(code, valid_window=1)
