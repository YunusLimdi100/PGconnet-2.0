"""Create user_shortlists table.

Revision ID: 0003_create_user_shortlists
Revises: 0002_create_pg_listings
Create Date: 2026-12-28 21:20:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003_create_user_shortlists"
down_revision: str | None = "0002_create_pg_listings"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "user_shortlists",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("listing_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["listing_id"],
            ["pg_listings.id"],
            name=op.f("fk_user_shortlists_listing_id_pg_listings"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_user_shortlists_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_user_shortlists")),
        sa.UniqueConstraint(
            "user_id",
            "listing_id",
            name="uq_user_shortlists_user_listing",
        ),
    )
    op.create_index(
        "ix_user_shortlists_user_id_created_at",
        "user_shortlists",
        ["user_id", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_user_shortlists_listing_id",
        "user_shortlists",
        ["listing_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_user_shortlists_listing_id", table_name="user_shortlists")
    op.drop_index(
        "ix_user_shortlists_user_id_created_at", table_name="user_shortlists"
    )
    op.drop_table("user_shortlists")

