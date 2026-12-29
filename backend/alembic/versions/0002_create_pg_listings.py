"""Create pg_listings and pg_listing_amenities tables.

Revision ID: 0002_create_pg_listings
Revises: 0001_users_auth_sessions
Create Date: 2026-12-28 20:15:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002_create_pg_listings"
down_revision: str | None = "0001_users_auth_sessions"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "pg_listings",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("title", sa.String(length=160), nullable=False),
        sa.Column("city", sa.String(length=80), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("price", sa.Numeric(precision=10, scale=2), nullable=True),
        sa.Column("rating", sa.Numeric(precision=3, scale=2), nullable=True),
        sa.Column(
            "discount_percent",
            sa.Numeric(precision=5, scale=2),
            server_default="0",
            nullable=False,
        ),
        sa.Column(
            "room_type",
            sa.Enum(
                "single",
                "double",
                "triple",
                name="room_type",
                native_enum=False,
                create_constraint=True,
            ),
            nullable=False,
        ),
        sa.Column(
            "gender_preference",
            sa.Enum(
                "any",
                "female",
                "male",
                name="gender_preference",
                native_enum=False,
                create_constraint=True,
            ),
            server_default="any",
            nullable=False,
        ),
        sa.Column(
            "veg_only",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
        sa.Column("food_available", sa.Boolean(), nullable=True),
        sa.Column("minimum_stay_months", sa.Integer(), nullable=True),
        sa.Column("available_from", sa.Date(), nullable=True),
        sa.Column("occupancy_limit", sa.Integer(), nullable=True),
        sa.Column("image_url", sa.String(length=500), nullable=True),
        sa.Column(
            "status",
            sa.Enum(
                "draft",
                "active",
                "inactive",
                name="listing_status",
                native_enum=False,
                create_constraint=True,
            ),
            server_default="draft",
            nullable=False,
        ),
        sa.Column("created_by_user_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("deactivated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "length(trim(title)) > 0",
            name=op.f("ck_pg_listings_title_not_blank"),
        ),
        sa.CheckConstraint(
            "length(trim(city)) > 0",
            name=op.f("ck_pg_listings_city_not_blank"),
        ),
        sa.CheckConstraint(
            "price IS NULL OR price >= 0",
            name=op.f("ck_pg_listings_price_non_negative"),
        ),
        sa.CheckConstraint(
            "rating IS NULL OR (rating >= 0 AND rating <= 5)",
            name=op.f("ck_pg_listings_rating_range"),
        ),
        sa.CheckConstraint(
            "discount_percent >= 0 AND discount_percent <= 100",
            name=op.f("ck_pg_listings_discount_range"),
        ),
        sa.CheckConstraint(
            "minimum_stay_months IS NULL OR minimum_stay_months >= 1",
            name=op.f("ck_pg_listings_minimum_stay_positive"),
        ),
        sa.CheckConstraint(
            "occupancy_limit IS NULL OR occupancy_limit >= 1",
            name=op.f("ck_pg_listings_occupancy_limit_positive"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by_user_id"],
            ["users.id"],
            name=op.f("fk_pg_listings_created_by_user_id_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_pg_listings")),
    )
    op.create_index(op.f("ix_pg_listings_city"), "pg_listings", ["city"], unique=False)
    op.create_index(
        "ix_pg_listings_status_city", "pg_listings", ["status", "city"], unique=False
    )
    op.create_index(
        "ix_pg_listings_status_price", "pg_listings", ["status", "price"], unique=False
    )
    op.create_index(
        "ix_pg_listings_status_rating", "pg_listings", ["status", "rating"], unique=False
    )
    op.create_index(
        "ix_pg_listings_room_gender",
        "pg_listings",
        ["room_type", "gender_preference"],
        unique=False,
    )

    op.create_table(
        "pg_listing_amenities",
        sa.Column("listing_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("amenity", sa.String(length=40), nullable=False),
        sa.CheckConstraint(
            "amenity = lower(amenity)",
            name=op.f("ck_pg_listing_amenities_amenity_lowercase"),
        ),
        sa.CheckConstraint(
            "length(trim(amenity)) > 0",
            name=op.f("ck_pg_listing_amenities_amenity_not_blank"),
        ),
        sa.ForeignKeyConstraint(
            ["listing_id"],
            ["pg_listings.id"],
            name=op.f("fk_pg_listing_amenities_listing_id_pg_listings"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint(
            "listing_id", "amenity", name=op.f("pk_pg_listing_amenities")
        ),
    )
    op.create_index(
        "ix_pg_listing_amenities_amenity",
        "pg_listing_amenities",
        ["amenity"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_pg_listing_amenities_amenity", table_name="pg_listing_amenities")
    op.drop_table("pg_listing_amenities")

    op.drop_index("ix_pg_listings_room_gender", table_name="pg_listings")
    op.drop_index("ix_pg_listings_status_rating", table_name="pg_listings")
    op.drop_index("ix_pg_listings_status_price", table_name="pg_listings")
    op.drop_index("ix_pg_listings_status_city", table_name="pg_listings")
    op.drop_index(op.f("ix_pg_listings_city"), table_name="pg_listings")
    op.drop_table("pg_listings")

