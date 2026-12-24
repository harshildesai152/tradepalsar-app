"""Password reset, confirmed email, recovery codes, settings that follow the person, email log, stored push keys.

Also removes `publisher_authorizations`: verification has its own checks and documents since 0003, and a
second way to the same rights was a risk. The app has not been live, so there is nothing to move.

Revision ID: 0006
Revises: 0005
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql as pg

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None

TS = sa.DateTime(timezone=True)
COLUMNS = {
    "users": [
        sa.Column("email_verified_at", TS),
        sa.Column("tokens_after", TS),
        sa.Column("mfa_last_step", sa.BigInteger),
        sa.Column("recovery_codes", pg.JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("ui", pg.JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")),
    ],
    "invitations": [sa.Column("emailed", sa.Boolean, nullable=False, server_default=sa.false())],
    "notification_preferences": [sa.Column("email_updates", sa.Boolean, nullable=False, server_default=sa.true())],
}
PRIVATE = ("one_time_links", "email_log", "app_secrets", "refresh_sessions")


def upgrade() -> None:
    for table, cols in COLUMNS.items():
        for col in cols:
            op.add_column(table, col)
    op.create_table(
        "one_time_links",
        sa.Column("id", sa.UUID, primary_key=True),
        sa.Column("user_id", sa.UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("expires_at", TS, nullable=False),
        sa.Column("created_at", TS, nullable=False, server_default=sa.text("now()")),
        sa.CheckConstraint("kind IN ('reset','verify')", name="ck_otl_kind"),
    )
    op.create_table(
        "email_log",
        sa.Column("id", sa.UUID, primary_key=True),
        sa.Column("user_id", sa.UUID),
        sa.Column("kind", sa.String(32), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("error", sa.String(300)),
        sa.Column("created_at", TS, nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_email_log_time", "email_log", ["created_at"])
    op.create_table(
        "app_secrets",
        sa.Column("name", sa.String(40), primary_key=True),
        sa.Column("value_enc", sa.Text, nullable=False),
        sa.Column("created_at", TS, nullable=False, server_default=sa.text("now()")),
    )
    # Only trusted system work touches these. A mistake elsewhere finds them empty.
    for table in PRIVATE:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(f"CREATE POLICY {table}_p_all ON {table} FOR ALL USING (app_bypass()) WITH CHECK (app_bypass())")
    op.drop_table("publisher_authorizations")


def downgrade() -> None:
    op.execute("DROP POLICY refresh_sessions_p_all ON refresh_sessions")
    op.execute("ALTER TABLE refresh_sessions NO FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE refresh_sessions DISABLE ROW LEVEL SECURITY")
    op.create_table(
        "publisher_authorizations",
        sa.Column("id", sa.UUID, primary_key=True),
        sa.Column("tenant_id", sa.UUID, sa.ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False),
        sa.Column("registration_type", sa.String(32), nullable=False),
        sa.Column("registration_number", sa.String(64)),
        sa.Column("holder_name", sa.String(120)),
        sa.Column("valid_until", sa.Date),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("review_notes", sa.Text),
        sa.Column("reviewed_by", sa.UUID),
        sa.Column("reviewed_at", TS),
        sa.Column("created_at", TS, nullable=False, server_default=sa.text("now()")),
    )
    op.create_index("ix_publisher_authorizations_tenant_id", "publisher_authorizations", ["tenant_id"])
    op.execute("ALTER TABLE publisher_authorizations ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE publisher_authorizations FORCE ROW LEVEL SECURITY")
    op.execute("CREATE POLICY publisher_authorizations_p_all ON publisher_authorizations FOR ALL "
               "USING (app_can_tenant(tenant_id)) WITH CHECK (app_can_tenant(tenant_id))")
    for table in ("app_secrets", "email_log", "one_time_links"):
        op.drop_table(table)
    for table, cols in COLUMNS.items():
        for col in cols:
            op.drop_column(table, col.name)
