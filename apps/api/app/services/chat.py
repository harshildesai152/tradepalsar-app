"""Trade Chat helpers: conversation creation and membership rules.

Kinds:
  direct  one broker-side user and one client of the same tenant
  group   mirrors a client group; all broker staff are members
  signal  discussion for one signal; publisher side + the signal's recipients
  admin   a platform admin with a broker owner (lives in the broker's tenant)
"""
from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app import models as m
from app.deps import Principal, api_error


async def add_members(s: AsyncSession, conv: m.Conversation, user_ids, role: str = "member") -> None:
    ids = list(set(user_ids))
    if not ids:
        return
    await s.execute(
        pg_insert(m.ConversationMember)
        .values([
            {"id": uuid.uuid4(), "tenant_id": conv.tenant_id, "conversation_id": conv.id, "user_id": u,
             "role": role, "created_at": m.utcnow()}
            for u in ids
        ])
        .on_conflict_do_update(constraint="uq_conv_member", set_={"removed_at": None})
    )


async def broker_side_ids(s: AsyncSession, tenant_id: uuid.UUID) -> list[uuid.UUID]:
    return list(
        (
            await s.execute(
                select(m.TenantMember.user_id).where(
                    m.TenantMember.tenant_id == tenant_id,
                    m.TenantMember.role.in_(("owner", "staff")),
                    m.TenantMember.status == "active",
                )
            )
        ).scalars()
    )


async def get_or_create_direct(s: AsyncSession, tenant_id: uuid.UUID, broker_user: uuid.UUID, client_user: uuid.UUID) -> m.Conversation:
    key = f"d:{tenant_id}:{client_user}"  # one thread per client with the broker team
    conv = (await s.execute(select(m.Conversation).where(m.Conversation.direct_key == key))).scalar_one_or_none()
    if conv is None:
        conv = m.Conversation(tenant_id=tenant_id, kind="direct", direct_key=key, clients_can_post=True)
        s.add(conv)
        await s.flush()
        await add_members(s, conv, [client_user])
        await add_members(s, conv, await broker_side_ids(s, tenant_id), role="moderator")
    await add_members(s, conv, [broker_user], role="moderator")
    return conv


async def ensure_group_conversation(s: AsyncSession, group: m.ClientGroup) -> m.Conversation:
    conv = (await s.execute(select(m.Conversation).where(m.Conversation.group_id == group.id))).scalar_one_or_none()
    if conv is None:
        conv = m.Conversation(tenant_id=group.tenant_id, kind="group", title=group.name, group_id=group.id,
                              clients_can_post=group.clients_can_post)
        s.add(conv)
        await s.flush()
        await add_members(s, conv, await broker_side_ids(s, group.tenant_id), role="moderator")
    else:
        conv.title = group.name
        conv.clients_can_post = group.clients_can_post
    return conv


async def sync_group_members(s: AsyncSession, group: m.ClientGroup) -> None:
    conv = await ensure_group_conversation(s, group)
    member_ids = set(
        (await s.execute(select(m.GroupMember.user_id).where(m.GroupMember.group_id == group.id))).scalars()
    )
    await add_members(s, conv, member_ids)
    current = (
        await s.execute(
            select(m.ConversationMember).where(
                m.ConversationMember.conversation_id == conv.id, m.ConversationMember.role == "member",
                m.ConversationMember.removed_at.is_(None),
            )
        )
    ).scalars().all()
    for cm in current:
        if cm.user_id not in member_ids:
            cm.removed_at = m.utcnow()


async def get_or_create_signal_conversation(s: AsyncSession, sig: m.Signal) -> m.Conversation:
    if sig.tenant_id == m.PLATFORM_TENANT_ID:
        raise api_error(422, "NO_DISCUSSION", "Platform signals do not have a discussion thread.")
    conv = (await s.execute(select(m.Conversation).where(m.Conversation.signal_id == sig.id))).scalar_one_or_none()
    if conv is None:
        conv = m.Conversation(tenant_id=sig.tenant_id, kind="signal", title=f"{sig.instrument} {sig.direction} · {sig.ref}",
                              signal_id=sig.id, clients_can_post=True)
        s.add(conv)
        await s.flush()
        await add_members(s, conv, await broker_side_ids(s, sig.tenant_id), role="moderator")
        recipients = (await s.execute(select(m.SignalRecipient.user_id).where(m.SignalRecipient.signal_id == sig.id))).scalars()
        await add_members(s, conv, recipients)
    return conv


async def require_membership(s: AsyncSession, p: Principal, conv_id: uuid.UUID) -> tuple[m.Conversation, m.ConversationMember | None]:
    """Every chat operation goes through here. Admins may read any conversation (audited by caller)."""
    conv = await s.get(m.Conversation, conv_id)
    if conv is None:
        raise api_error(404, "NOT_FOUND", "Conversation not found.")
    member = (
        await s.execute(
            select(m.ConversationMember).where(
                m.ConversationMember.conversation_id == conv_id,
                m.ConversationMember.user_id == p.user_id,
                m.ConversationMember.removed_at.is_(None),
            )
        )
    ).scalar_one_or_none()
    if member is None and not p.is_admin:
        # Same answer as "missing" so ids of other conversations are not confirmed.
        raise api_error(404, "NOT_FOUND", "Conversation not found.")
    return conv, member


async def member_ids(s: AsyncSession, conv_id: uuid.UUID) -> list[uuid.UUID]:
    return list(
        (
            await s.execute(
                select(m.ConversationMember.user_id).where(
                    m.ConversationMember.conversation_id == conv_id, m.ConversationMember.removed_at.is_(None)
                )
            )
        ).scalars()
    )
