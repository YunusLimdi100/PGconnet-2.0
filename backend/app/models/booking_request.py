"""SQLAlchemy 2.0 BookingRequest and BookingStatusHistory models."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from enum import Enum
from typing import TYPE_CHECKING

from sqlalchemy import (
    Date,
    DateTime,
    Enum as SAEnum,
    ForeignKey,
    Index,
    Text,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.db.base import Base, utc_now

if TYPE_CHECKING:
    from backend.app.models.pg_listing import PGListing
    from backend.app.models.user import User


class BookingStatus(str, Enum):
    """Lifecycle states for a non-financial booking request."""

    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"
    CANCELLED = "cancelled"


_ACTIVE_STATUS_PREDICATE = text("status IN ('pending', 'approved')")


class BookingRequest(Base):
    """Persistent user booking request (excludes payments or room allocation)."""

    __tablename__ = "booking_requests"
    __table_args__ = (
        Index("ix_booking_requests_user_id_created_at", "user_id", "created_at"),
        Index("ix_booking_requests_listing_id_status", "listing_id", "status"),
        Index("ix_booking_requests_status_created_at", "status", "created_at"),
        Index(
            "uq_booking_requests_active_user_listing",
            "user_id",
            "listing_id",
            unique=True,
            postgresql_where=_ACTIVE_STATUS_PREDICATE,
            sqlite_where=_ACTIVE_STATUS_PREDICATE,
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    listing_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("pg_listings.id", ondelete="CASCADE"),
        nullable=False,
    )
    move_in_date: Mapped[date] = mapped_column(Date, nullable=False)
    status: Mapped[BookingStatus] = mapped_column(
        SAEnum(
            BookingStatus,
            name="booking_status",
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=lambda enum_cls: [m.value for m in enum_cls],
        ),
        nullable=False,
        default=BookingStatus.PENDING,
        server_default=BookingStatus.PENDING.value,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
        server_default=func.now(),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
        onupdate=utc_now,
        server_default=func.now(),
    )
    reviewed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    decision_note: Mapped[str | None] = mapped_column(Text, nullable=True)

    user: Mapped["User"] = relationship(foreign_keys=[user_id])
    reviewed_by: Mapped["User | None"] = relationship(foreign_keys=[reviewed_by_user_id])
    listing: Mapped["PGListing"] = relationship()
    history_items: Mapped[list["BookingStatusHistory"]] = relationship(
        back_populates="booking_request",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="BookingStatusHistory.created_at.asc(), BookingStatusHistory.id.asc()",
    )

    def __repr__(self) -> str:
        return (
            f"<BookingRequest id={self.id!s} user_id={self.user_id!s} "
            f"listing_id={self.listing_id!s} status={self.status.value!r}>"
        )


class BookingStatusHistory(Base):
    """Append-only audit trail recording every booking status transition."""

    __tablename__ = "booking_status_history"
    __table_args__ = (
        Index(
            "ix_booking_status_history_booking_created",
            "booking_request_id",
            "created_at",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    booking_request_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("booking_requests.id", ondelete="CASCADE"),
        nullable=False,
    )
    previous_status: Mapped[BookingStatus | None] = mapped_column(
        SAEnum(
            BookingStatus,
            name="booking_history_prev_status",
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=lambda enum_cls: [m.value for m in enum_cls],
        ),
        nullable=True,
    )
    new_status: Mapped[BookingStatus] = mapped_column(
        SAEnum(
            BookingStatus,
            name="booking_history_new_status",
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=lambda enum_cls: [m.value for m in enum_cls],
        ),
        nullable=False,
    )
    changed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
        server_default=func.now(),
    )

    booking_request: Mapped["BookingRequest"] = relationship(back_populates="history_items")
    changed_by: Mapped["User | None"] = relationship(foreign_keys=[changed_by_user_id])

    def __repr__(self) -> str:
        prev = self.previous_status.value if self.previous_status else None
        return (
            f"<BookingStatusHistory booking_id={self.booking_request_id!s} "
            f"{prev!r}->{self.new_status.value!r}>"
        )

