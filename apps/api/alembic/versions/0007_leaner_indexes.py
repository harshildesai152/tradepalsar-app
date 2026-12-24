"""Leaner indexes, after measuring with 800,000 notifications and 160,000 messages.

Every trade writes one row per client, so an index nobody reads costs time and room on each publish. The ones
removed are the first column of another index. New: messages by time (tiny, for the admin overview) and an
AP's audit log by time.

Revision ID: 0007
Revises: 0006
"""
from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None

# index -> (table, column)
COVERED = {
    "ix_signal_recipients_signal_id": ("signal_recipients", "signal_id"),
    "ix_signal_recipients_user_id": ("signal_recipients", "user_id"),
    "ix_signal_recipients_tenant_id": ("signal_recipients", "tenant_id"),
    "ix_signal_versions_signal_id": ("signal_versions", "signal_id"),
    "ix_messages_tenant_id": ("messages", "tenant_id"),
    "ix_tenant_members_tenant_id": ("tenant_members", "tenant_id"),
    "ix_tenant_members_user_id": ("tenant_members", "user_id"),
    "ix_group_members_group_id": ("group_members", "group_id"),
    "ix_audit_logs_tenant_id": ("audit_logs", "tenant_id"),
}


def upgrade() -> None:
    for name, (table, _) in COVERED.items():
        op.drop_index(name, table_name=table)
    op.create_index("ix_audit_tenant_time", "audit_logs", ["tenant_id", "created_at"])
    op.create_index("ix_messages_time", "messages", ["created_at"], postgresql_using="brin")


def downgrade() -> None:
    op.drop_index("ix_messages_time", table_name="messages")
    op.drop_index("ix_audit_tenant_time", table_name="audit_logs")
    for name, (table, column) in COVERED.items():
        op.create_index(name, table, [column])
