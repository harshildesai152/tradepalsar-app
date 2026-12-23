"""Channels an AP wants selected on every new trade.

Only adds one column: existing channels start as not selected.

Revision ID: 0004
Revises: 0003
"""
from alembic import op
import sqlalchemy as sa

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("client_groups", sa.Column("is_default", sa.Boolean, nullable=False, server_default=sa.false()))


def downgrade() -> None:
    op.drop_column("client_groups", "is_default")
