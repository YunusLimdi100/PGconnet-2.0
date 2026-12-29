"""Add contractor role, assignments, booking requests, and status history.

Revision ID: 0004_contractor_and_booking
Revises: 0003_create_user_shortlists
Create Date: 2026-12-28 21:30:00+00:00
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0004_contractor_and_booking"
down_revision: str | None = "0003_create_user_shortlists"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_NEW_ROLE_CHECK = "role IN ('user', 'contractor', 'admin')"
_OLD_ROLE_CHECK = "role IN ('user', 'admin')"
_ACTIVE_BOOKING_WHERE = sa.text("status IN ('pending', 'approved')")


def _update_users_role_constraint(*, expanding: bool) -> None:
    bind = op.get_bind()
    new_len = 10 if expanding else 5
    old_len = 5 if expanding else 10
    new_check = _NEW_ROLE_CHECK if expanding else _OLD_ROLE_CHECK
    constraint_name = op.f("ck_users_user_role")

    if bind.dialect.name == "sqlite":
        with op.batch_alter_table("users", recreate="always") as batch_op:
            batch_op.alter_column(
                "role",
                existing_type=sa.String(length=old_len),
                type_=sa.String(length=new_len),
                existing_nullable=False,
                existing_server_default="user",
            )
            batch_op.drop_constraint(constraint_name, type_="check")
            batch_op.create_check_constraint(constraint_name, new_check)
        # Ensure expression unique index remains present after SQLite table rebuild.
        op.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_lower ON users (lower(email))"
        )
    else:
        op.alter_column(
            "users",
            "role",
            existing_type=sa.String(length=old_len),
            type_=sa.String(length=new_len),
            existing_nullable=False,
            existing_server_default="user",
        )
        op.drop_constraint(constraint_name, "users", type_="check")
        op.create_check_constraint(constraint_name, "users", new_check)


def upgrade() -> None:
    _update_users_role_constraint(expanding=True)

    op.create_table(
        "contractor_listing_assignments",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("contractor_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("listing_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column(
            "assigned_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column("assigned_by_user_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["assigned_by_user_id"],
            ["users.id"],
            name=op.f("fk_contractor_listing_assignments_assigned_by_user_id_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["contractor_id"],
            ["users.id"],
            name=op.f("fk_contractor_listing_assignments_contractor_id_users"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["listing_id"],
            ["pg_listings.id"],
            name=op.f("fk_contractor_listing_assignments_listing_id_pg_listings"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_contractor_listing_assignments")),
        sa.UniqueConstraint(
            "contractor_id",
            "listing_id",
            name="uq_contractor_listing_assignments_contractor_listing",
        ),
    )
    op.create_index(
        "ix_contractor_assignments_contractor_id",
        "contractor_listing_assignments",
        ["contractor_id"],
        unique=False,
    )
    op.create_index(
        "ix_contractor_assignments_listing_id",
        "contractor_listing_assignments",
        ["listing_id"],
        unique=False,
    )

    op.create_table(
        "booking_requests",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("listing_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("move_in_date", sa.Date(), nullable=False),
        sa.Column(
            "status",
            sa.Enum(
                "pending",
                "approved",
                "rejected",
                "cancelled",
                name="booking_status",
                native_enum=False,
                create_constraint=True,
            ),
            server_default="pending",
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
        sa.Column("reviewed_by_user_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("decision_note", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(
            ["listing_id"],
            ["pg_listings.id"],
            name=op.f("fk_booking_requests_listing_id_pg_listings"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["reviewed_by_user_id"],
            ["users.id"],
            name=op.f("fk_booking_requests_reviewed_by_user_id_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_booking_requests_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_booking_requests")),
    )
    op.create_index(
        "ix_booking_requests_user_id_created_at",
        "booking_requests",
        ["user_id", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_booking_requests_listing_id_status",
        "booking_requests",
        ["listing_id", "status"],
        unique=False,
    )
    op.create_index(
        "ix_booking_requests_status_created_at",
        "booking_requests",
        ["status", "created_at"],
        unique=False,
    )
    op.create_index(
        "uq_booking_requests_active_user_listing",
        "booking_requests",
        ["user_id", "listing_id"],
        unique=True,
        postgresql_where=_ACTIVE_BOOKING_WHERE,
        sqlite_where=_ACTIVE_BOOKING_WHERE,
    )

    op.create_table(
        "booking_status_history",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("booking_request_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column(
            "previous_status",
            sa.Enum(
                "pending",
                "approved",
                "rejected",
                "cancelled",
                name="booking_history_prev_status",
                native_enum=False,
                create_constraint=True,
            ),
            nullable=True,
        ),
        sa.Column(
            "new_status",
            sa.Enum(
                "pending",
                "approved",
                "rejected",
                "cancelled",
                name="booking_history_new_status",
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
            ["booking_request_id"],
            ["booking_requests.id"],
            name=op.f("fk_booking_status_history_booking_request_id_booking_requests"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["changed_by_user_id"],
            ["users.id"],
            name=op.f("fk_booking_status_history_changed_by_user_id_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_booking_status_history")),
    )
    op.create_index(
        "ix_booking_status_history_booking_created",
        "booking_status_history",
        ["booking_request_id", "created_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(
        "ix_booking_status_history_booking_created",
        table_name="booking_status_history",
    )
    op.drop_table("booking_status_history")

    op.drop_index(
        "uq_booking_requests_active_user_listing", table_name="booking_requests"
    )
    op.drop_index(
        "ix_booking_requests_status_created_at", table_name="booking_requests"
    )
    op.drop_index(
        "ix_booking_requests_listing_id_status", table_name="booking_requests"
    )
    op.drop_index(
        "ix_booking_requests_user_id_created_at", table_name="booking_requests"
    )
    op.drop_table("booking_requests")

    op.drop_index(
        "ix_contractor_assignments_listing_id",
        table_name="contractor_listing_assignments",
    )
    op.drop_index(
        "ix_contractor_assignments_contractor_id",
        table_name="contractor_listing_assignments",
    )
    op.drop_table("contractor_listing_assignments")

    _update_users_role_constraint(expanding=False)

