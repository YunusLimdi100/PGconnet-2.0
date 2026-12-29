"""Add listing owner_user_id and listing_inquiries domain tables.

Revision ID: 0006_provider_inquiries
Revises: 0005_create_listing_images
Create Date: 2026-12-28 22:55:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0006_provider_inquiries"
down_revision: str | None = "0005_create_listing_images"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_ACTIVE_INQUIRY_WHERE = sa.text("status IN ('new', 'contacted')")


def _add_owner_column() -> None:
    bind = op.get_bind()
    fk_name = op.f("fk_pg_listings_owner_user_id_users")
    if bind.dialect.name == "sqlite":
        with op.batch_alter_table("pg_listings", recreate="always") as batch_op:
            batch_op.add_column(
                sa.Column("owner_user_id", sa.Uuid(as_uuid=True), nullable=True)
            )
            batch_op.create_foreign_key(
                fk_name,
                "users",
                ["owner_user_id"],
                ["id"],
                ondelete="RESTRICT",
            )
    else:
        op.add_column(
            "pg_listings",
            sa.Column("owner_user_id", sa.Uuid(as_uuid=True), nullable=True),
        )
        op.create_foreign_key(
            fk_name,
            "pg_listings",
            "users",
            ["owner_user_id"],
            ["id"],
            ondelete="RESTRICT",
        )
    op.create_index(
        "ix_pg_listings_owner_status",
        "pg_listings",
        ["owner_user_id", "status"],
        unique=False,
    )


def _drop_owner_column() -> None:
    bind = op.get_bind()
    fk_name = op.f("fk_pg_listings_owner_user_id_users")
    op.drop_index("ix_pg_listings_owner_status", table_name="pg_listings")
    if bind.dialect.name == "sqlite":
        with op.batch_alter_table("pg_listings", recreate="always") as batch_op:
            batch_op.drop_constraint(fk_name, type_="foreignkey")
            batch_op.drop_column("owner_user_id")
    else:
        op.drop_constraint(fk_name, "pg_listings", type_="foreignkey")
        op.drop_column("pg_listings", "owner_user_id")


def _add_user_phone_column() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "sqlite":
        with op.batch_alter_table("users", recreate="always") as batch_op:
            batch_op.add_column(
                sa.Column("phone", sa.String(length=20), nullable=True)
            )
    else:
        op.add_column(
            "users",
            sa.Column("phone", sa.String(length=20), nullable=True),
        )


def _drop_user_phone_column() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "sqlite":
        with op.batch_alter_table("users", recreate="always") as batch_op:
            batch_op.drop_column("phone")
    else:
        op.drop_column("users", "phone")


def upgrade() -> None:
    _add_user_phone_column()
    _add_owner_column()

    op.create_table(
        "listing_inquiries",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("listing_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column(
            "status",
            sa.Enum(
                "new",
                "contacted",
                "closed",
                "withdrawn",
                name="inquiry_status",
                native_enum=False,
                create_constraint=True,
            ),
            server_default="new",
            nullable=False,
        ),
        sa.Column("contact_name", sa.String(length=120), nullable=False),
        sa.Column("contact_phone", sa.String(length=20), nullable=False),
        sa.Column("contact_email", sa.String(length=254), nullable=False),
        sa.Column("message", sa.Text(), nullable=True),
        sa.Column(
            "contact_shared_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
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
            "length(trim(contact_name)) > 0",
            name=op.f("ck_listing_inquiries_contact_name_not_blank"),
        ),
        sa.CheckConstraint(
            "length(trim(contact_phone)) > 0",
            name=op.f("ck_listing_inquiries_contact_phone_not_blank"),
        ),
        sa.CheckConstraint(
            "length(trim(contact_email)) > 0",
            name=op.f("ck_listing_inquiries_contact_email_not_blank"),
        ),
        sa.ForeignKeyConstraint(
            ["listing_id"],
            ["pg_listings.id"],
            name=op.f("fk_listing_inquiries_listing_id_pg_listings"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_listing_inquiries_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_listing_inquiries")),
    )
    op.create_index(
        "ix_listing_inquiries_listing_status",
        "listing_inquiries",
        ["listing_id", "status"],
        unique=False,
    )
    op.create_index(
        "ix_listing_inquiries_user_created",
        "listing_inquiries",
        ["user_id", "created_at"],
        unique=False,
    )
    op.create_index(
        "uq_listing_inquiries_active_user_listing",
        "listing_inquiries",
        ["user_id", "listing_id"],
        unique=True,
        postgresql_where=_ACTIVE_INQUIRY_WHERE,
        sqlite_where=_ACTIVE_INQUIRY_WHERE,
    )

    op.create_table(
        "inquiry_status_history",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("inquiry_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column(
            "previous_status",
            sa.Enum(
                "new",
                "contacted",
                "closed",
                "withdrawn",
                name="inquiry_history_prev_status",
                native_enum=False,
                create_constraint=True,
            ),
            nullable=True,
        ),
        sa.Column(
            "new_status",
            sa.Enum(
                "new",
                "contacted",
                "closed",
                "withdrawn",
                name="inquiry_history_new_status",
                native_enum=False,
                create_constraint=True,
            ),
            nullable=False,
        ),
        sa.Column("changed_by_user_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["changed_by_user_id"],
            ["users.id"],
            name=op.f("fk_inquiry_status_history_changed_by_user_id_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["inquiry_id"],
            ["listing_inquiries.id"],
            name=op.f("fk_inquiry_status_history_inquiry_id_listing_inquiries"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_inquiry_status_history")),
    )
    op.create_index(
        "ix_inquiry_status_history_inquiry_created",
        "inquiry_status_history",
        ["inquiry_id", "created_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(
        "ix_inquiry_status_history_inquiry_created",
        table_name="inquiry_status_history",
    )
    op.drop_table("inquiry_status_history")

    op.drop_index(
        "uq_listing_inquiries_active_user_listing", table_name="listing_inquiries"
    )
    op.drop_index("ix_listing_inquiries_user_created", table_name="listing_inquiries")
    op.drop_index(
        "ix_listing_inquiries_listing_status", table_name="listing_inquiries"
    )
    op.drop_table("listing_inquiries")

    _drop_owner_column()
    _drop_user_phone_column()
