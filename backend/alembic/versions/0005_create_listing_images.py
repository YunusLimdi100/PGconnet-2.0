"""Create listing_images table.

Revision ID: 0005_create_listing_images
Revises: 0004_contractor_and_booking
Create Date: 2026-12-28 21:45:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0005_create_listing_images"
down_revision: str | None = "0004_contractor_and_booking"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "listing_images",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("listing_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("storage_key", sa.String(length=255), nullable=False),
        sa.Column("original_filename", sa.String(length=255), nullable=False),
        sa.Column("content_type", sa.String(length=32), nullable=False),
        sa.Column("file_size_bytes", sa.Integer(), nullable=False),
        sa.Column(
            "display_order",
            sa.Integer(),
            server_default="0",
            nullable=False,
        ),
        sa.Column(
            "is_primary",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
        sa.Column(
            "pending_deletion",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
        sa.Column("created_by_user_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "content_type IN ('image/jpeg', 'image/png', 'image/webp')",
            name=op.f("ck_listing_images_content_type_allowed"),
        ),
        sa.CheckConstraint(
            "file_size_bytes > 0",
            name=op.f("ck_listing_images_file_size_positive"),
        ),
        sa.CheckConstraint(
            "display_order >= 0",
            name=op.f("ck_listing_images_display_order_non_negative"),
        ),
        sa.CheckConstraint(
            "length(trim(storage_key)) > 0",
            name=op.f("ck_listing_images_storage_key_not_blank"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by_user_id"],
            ["users.id"],
            name=op.f("fk_listing_images_created_by_user_id_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["listing_id"],
            ["pg_listings.id"],
            name=op.f("fk_listing_images_listing_id_pg_listings"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_listing_images")),
        sa.UniqueConstraint(
            "storage_key", name=op.f("uq_listing_images_storage_key")
        ),
    )
    op.create_index(
        "ix_listing_images_listing_order",
        "listing_images",
        ["listing_id", "display_order"],
        unique=False,
    )
    op.create_index(
        "ix_listing_images_pending_deletion",
        "listing_images",
        ["pending_deletion"],
        unique=False,
    )
    op.create_index(
        "uq_listing_images_one_primary",
        "listing_images",
        ["listing_id"],
        unique=True,
        postgresql_where=sa.text("is_primary = true AND pending_deletion = false"),
        sqlite_where=sa.text("is_primary = 1 AND pending_deletion = 0"),
    )


def downgrade() -> None:
    op.drop_index("uq_listing_images_one_primary", table_name="listing_images")
    op.drop_index("ix_listing_images_pending_deletion", table_name="listing_images")
    op.drop_index("ix_listing_images_listing_order", table_name="listing_images")
    op.drop_table("listing_images")

