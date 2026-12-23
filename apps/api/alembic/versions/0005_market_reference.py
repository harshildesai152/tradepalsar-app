"""What can be traded, and on which days.

`market_files` holds the daily list of instruments (one compressed document). `market_days` holds the days
that differ from the normal week. Only adds tables.

Revision ID: 0005
Revises: 0004
"""
from datetime import date

from alembic import op
import sqlalchemy as sa

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None

TS = sa.DateTime(timezone=True)
# Weekdays on which NSE and BSE are closed. 2027: NSE circular NSE/CMTR/78111 of 22 December 2026.
CLOSED = {
    "2026-12-25": "Christmas",
    "2027-01-26": "Republic Day", "2027-03-10": "Id-Ul-Fitr", "2027-03-22": "Holi", "2027-03-26": "Good Friday",
    "2027-04-14": "Dr. Baba Saheb Ambedkar Jayanti", "2027-04-15": "Shri Ram Navami", "2027-04-19": "Shri Mahavir Jayanti",
    "2027-05-17": "Bakri Id", "2027-06-16": "Muharram", "2027-10-29": "Diwali Laxmi Pujan",
}


def upgrade() -> None:
    op.create_table(
        "market_files",
        sa.Column("kind", sa.String(16), primary_key=True),
        sa.Column("version", sa.String(16), nullable=False),
        sa.Column("source", sa.String(16), nullable=False),
        sa.Column("loaded_at", TS, nullable=False),
        sa.Column("data", sa.LargeBinary, nullable=False),
    )
    days = op.create_table(
        "market_days",
        sa.Column("day", sa.Date, primary_key=True),
        sa.Column("is_open", sa.Boolean, nullable=False, server_default=sa.false()),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("source", sa.String(16), nullable=False),
        sa.Column("updated_at", TS, nullable=False, server_default=sa.text("now()")),
    )
    op.bulk_insert(days, [{"day": date.fromisoformat(d), "is_open": False, "name": n, "source": "circular"} for d, n in CLOSED.items()])


def downgrade() -> None:
    op.drop_table("market_days")
    op.drop_table("market_files")
