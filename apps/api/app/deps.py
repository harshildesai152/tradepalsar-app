"""Request dependencies: who is calling, what they may do, and a scoped DB session.

The tenant a request acts in is ALWAYS resolved from the authenticated user's
membership row. Routes never accept a tenant id from the browser.
"""
from __future__ import annotations

from collections.abc import AsyncIterator
from dataclasses import dataclass
import uuid

from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import models as m
from app.config import get_settings
from app.db import RLSContext, session_for
from app.security import decode_token

_bearer = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class Principal:
    user: m.User
    kind: str  # admin | broker | client
    amr: tuple[str, ...]
    tenant_id: uuid.UUID | None = None
    tenant_name: str = ""
    member_role: str | None = None  # owner | staff | client
    member_status: str | None = None
    can_publish: bool = False

    @property
    def user_id(self) -> uuid.UUID:
        return self.user.id

    @property
    def is_admin(self) -> bool:
        return self.kind == "admin"

    @property
    def is_broker(self) -> bool:
        return self.kind == "broker"

    @property
    def is_client(self) -> bool:
        return self.kind == "client"

    @property
    def mfa_satisfied(self) -> bool:
        return "mfa" in self.amr

    @property
    def requires_mfa(self) -> bool:
        """Everyone who can publish or read clients' messages: the platform's admins and an AP's whole team."""
        return self.is_admin or self.is_broker

    def rls(self) -> RLSContext:
        if self.is_admin:
            return RLSContext(user_id=self.user_id, bypass=True)
        if self.is_broker and self.tenant_id:
            return RLSContext(user_id=self.user_id, tenant_ids=(self.tenant_id,))
        if self.is_client and self.tenant_id:
            return RLSContext(user_id=self.user_id, client_tenant=self.tenant_id)
        return RLSContext(user_id=self.user_id)


def api_error(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


async def load_principal(token: dict) -> Principal:
    """Resolve user + membership of a decoded access token with a trusted system session."""
    user_id, amr = uuid.UUID(token["sub"]), list(token.get("amr", []))
    async with session_for(RLSContext.system()) as s:
        user = await s.get(m.User, user_id)
        if user is None or user.status != "active":
            raise api_error(401, "INVALID_USER", "Your account is not active.")
        if user.tokens_after and token.get("iat", 0) < user.tokens_after.timestamp():
            raise api_error(401, "TOKEN_INVALID", "Please sign in again.")
        if user.platform_role == "admin":
            return Principal(user=user, kind="admin", amr=tuple(amr))
        row = (
            await s.execute(
                select(m.TenantMember, m.Tenant)
                .join(m.Tenant, m.Tenant.id == m.TenantMember.tenant_id)
                .where(m.TenantMember.user_id == user.id)
            )
        ).first()
    if row is None:
        return Principal(user=user, kind="none", amr=tuple(amr))
    member, tenant = row
    kind = "client" if member.role == "client" else "broker"
    return Principal(
        user=user,
        kind=kind,
        amr=tuple(amr),
        tenant_id=tenant.id,
        tenant_name=tenant.name,
        member_role=member.role,
        member_status=member.status if tenant.status == "active" or kind == "broker" else "suspended",
        can_publish=member.can_publish or member.role == "owner",
    )


async def current_principal_any(
    creds: HTTPAuthorizationCredentials | None = Depends(_bearer),
) -> Principal:
    """Any authenticated user, even one who still has to finish MFA setup."""
    if creds is None:
        raise api_error(401, "NOT_AUTHENTICATED", "Please sign in.")
    try:
        payload = decode_token(creds.credentials, "access")
        uuid.UUID(payload["sub"])
    except (jwt.PyJWTError, ValueError, KeyError):
        raise api_error(401, "TOKEN_INVALID", "Your session has expired. Please sign in again.")
    return await load_principal(payload)


async def current_principal(p: Principal = Depends(current_principal_any)) -> Principal:
    """Authenticated, with MFA satisfied for privileged roles."""
    if p.requires_mfa and get_settings().require_mfa_for_privileged and not p.mfa_satisfied:
        code = "MFA_SETUP_REQUIRED" if not p.user.mfa_enabled else "MFA_REQUIRED"
        raise api_error(403, code, "Two-factor authentication is required for this account.")
    return p


async def require_admin(p: Principal = Depends(current_principal)) -> Principal:
    if not p.is_admin:
        raise api_error(403, "FORBIDDEN", "Platform administrator access required.")
    return p


async def require_broker(p: Principal = Depends(current_principal)) -> Principal:
    if not p.is_broker:
        raise api_error(403, "FORBIDDEN", "Only for an AP and their team.")
    if p.member_status != "active":
        raise api_error(403, "TENANT_INACTIVE", "Your workspace is not active yet.")
    async with session_for(RLSContext.system()) as s:
        tenant = await s.get(m.Tenant, p.tenant_id)
    if tenant is None or tenant.status != "active":
        raise api_error(403, "TENANT_INACTIVE", "Your workspace is awaiting approval or suspended.")
    return p


async def require_broker_owner(p: Principal = Depends(require_broker)) -> Principal:
    if p.member_role != "owner":
        raise api_error(403, "FORBIDDEN", "Only the workspace owner can do this.")
    return p


async def require_client(p: Principal = Depends(current_principal)) -> Principal:
    if not p.is_client:
        raise api_error(403, "FORBIDDEN", "Client access required.")
    if p.member_status != "active":
        raise api_error(403, "CLIENT_INACTIVE", "Your AP has not approved your account yet.")
    return p


async def require_member(p: Principal = Depends(current_principal)) -> Principal:
    """Broker staff or client of an active tenant (chat, notifications)."""
    if p.is_admin:
        return p
    if p.kind not in ("broker", "client") or p.member_status != "active":
        raise api_error(403, "FORBIDDEN", "Your account is not active in a workspace.")
    return p


def db_for(dep):
    """A dependency that gives a session scoped to the principal from `dep`: `s: AsyncSession = db_for(require_broker)`.

    The connection goes back to the pool when the route function returns, not when the last byte has
    reached the phone: a slow download must not keep one of the few connections busy.
    """

    async def _dep(p: Principal = Depends(dep)) -> AsyncIterator[AsyncSession]:
        async with session_for(p.rls()) as s:
            yield s

    return Depends(_dep, scope="function")


def client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


__all__ = [
    "Principal",
    "api_error",
    "client_ip",
    "current_principal",
    "current_principal_any",
    "db_for",
    "load_principal",
    "require_admin",
    "require_broker",
    "require_broker_owner",
    "require_client",
    "require_member",
]
