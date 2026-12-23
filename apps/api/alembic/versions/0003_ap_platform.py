"""AP verification, channel types, trade lifecycle detail, join codes, inbox flags.

Only adds columns and tables: existing rows keep working and nothing is rewritten.

Revision ID: 0003
Revises: 0002
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql as pg

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None

TS = sa.DateTime(timezone=True)
COLUMNS = {
    "tenants": [
        sa.Column("stockbroker", sa.String(160)),
        sa.Column("ap_reg_no", sa.String(64)),
        sa.Column("kinds", pg.JSONB, nullable=False, server_default=sa.text("'[\"AP\"]'::jsonb")),
        sa.Column("segments", pg.JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("join_code", sa.String(16)),
    ],
    "client_groups": [sa.Column("category", sa.String(16), nullable=False, server_default="BROKER")],
    "conversations": [
        sa.Column("important", sa.Boolean, nullable=False, server_default=sa.false()),
        sa.Column("resolved_at", TS),
    ],
    "signals": [
        sa.Column("category", sa.String(16)),
        sa.Column("exchange", sa.String(8)),
        sa.Column("strike", sa.Numeric(14, 2)),
        sa.Column("option_type", sa.String(2)),
        sa.Column("lots", sa.Integer),
        sa.Column("lot_size", sa.Integer),
        sa.Column("initial_stop_loss", sa.Numeric(14, 2)),
        sa.Column("entry_active_at", TS),
        sa.Column("audience_draft", pg.JSONB),
    ],
    "signal_outcomes": [sa.Column("part", sa.Numeric(7, 6))],
}
POLICIES = {
    "verification_checks": ("app_can_tenant(tenant_id)", "app_can_tenant(tenant_id)"),
    "ticket_replies": (
        "app_can_tenant(tenant_id) OR ticket_id IN (SELECT id FROM support_tickets WHERE user_id = app_user_id())",
        "app_can_tenant(tenant_id)",
    ),
}


def upgrade() -> None:
    for table, cols in COLUMNS.items():
        for col in cols:
            op.add_column(table, col)
    op.create_unique_constraint("uq_tenants_join_code", "tenants", ["join_code"])
    op.create_table(
        "verification_checks",
        sa.Column("id", sa.UUID, primary_key=True),
        sa.Column("tenant_id", sa.UUID, sa.ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("step", sa.String(16), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("value_enc", sa.Text, nullable=False),
        sa.Column("value_shown", sa.String(80), nullable=False),
        sa.Column("doc_name", sa.String(200), nullable=False),
        sa.Column("doc_type", sa.String(64), nullable=False),
        sa.Column("doc_enc", sa.LargeBinary, nullable=False),
        sa.Column("note", sa.Text),
        sa.Column("submitted_by", sa.UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("reviewed_by", sa.UUID),
        sa.Column("reviewed_at", TS),
        sa.Column("valid_until", TS),
        sa.Column("created_at", TS, nullable=False, server_default=sa.text("now()")),
        sa.CheckConstraint("status IN ('review','approved','rejected')", name="ck_vc_status"),
    )
    op.create_index("ix_vc_tenant_step", "verification_checks", ["tenant_id", "step", "created_at"])
    op.create_table(
        "ticket_replies",
        sa.Column("id", sa.UUID, primary_key=True),
        sa.Column("tenant_id", sa.UUID, sa.ForeignKey("tenants.id"), nullable=False, index=True),
        sa.Column("ticket_id", sa.UUID, sa.ForeignKey("support_tickets.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("author_id", sa.UUID, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("body", sa.Text, nullable=False),
        sa.Column("created_at", TS, nullable=False, server_default=sa.text("now()")),
    )
    for table, (using, check) in POLICIES.items():
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(f"CREATE POLICY {table}_p_all ON {table} FOR ALL USING ({using}) WITH CHECK ({check})")
    op.execute("CREATE TRIGGER verification_checks_keep BEFORE DELETE ON verification_checks FOR EACH ROW "
               "WHEN (NOT app_bypass()) EXECUTE FUNCTION app_block_change()")
    op.execute("CREATE TRIGGER ticket_replies_immutable BEFORE UPDATE OR DELETE ON ticket_replies FOR EACH ROW "
               "EXECUTE FUNCTION app_block_change()")


def downgrade() -> None:
    op.drop_table("ticket_replies")
    op.drop_table("verification_checks")
    op.drop_constraint("uq_tenants_join_code", "tenants")
    for table, cols in COLUMNS.items():
        for col in cols:
            op.drop_column(table, col.name)
