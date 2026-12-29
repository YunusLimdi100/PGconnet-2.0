"""SQLAlchemy 2.0 ListingInquiry and InquiryStatusHistory models."""

from __future__ import annotations

import uuid
from datetime import datetime
from enum import Enum
from typing import TYPE_CHECKING

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    Enum as SAEnum,
    ForeignKey,
    Index,
    String,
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


class InquiryStatus(str, Enum):
    """Non-reservation inquiry lifecycle states."""

    NEW = "new"
    CONTACTED = "contacted"
    CLOSED = "closed"
    WITHDRAWN = "withdrawn"


_ACTIVE_INQUIRY_PREDICATE = text("status IN ('new', 'contacted')")


class ListingInquiry(Base):
    """Consent-bound student inquiry snapshot for a specific PG listing.

    Stores contact details as a snapshot captured at explicit consent time so
    providers never require direct access to unrelated user records.
    """

    __tablename__ = "listing_inquiries"
    __table_args__ = (
        CheckConstraint(
            "length(trim(contact_name)) > 0", name="contact_name_not_blank"
        ),
        CheckConstraint(
            "length(trim(contact_phone)) > 0", name="contact_phone_not_blank"
        ),
        CheckConstraint(
            "length(trim(contact_email)) > 0", name="contact_email_not_blank"
        ),
        Index("ix_listing_inquiries_listing_status", "listing_id", "status"),
        Index("ix_listing_inquiries_user_created", "user_id", "created_at"),
        Index(
            "uq_listing_inquiries_active_user_listing",
            "user_id",
            "listing_id",
            unique=True,
            postgresql_where=_ACTIVE_INQUIRY_PREDICATE,
            sqlite_where=_ACTIVE_INQUIRY_PREDICATE,
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    listing_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("pg_listings.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    status: Mapped[InquiryStatus] = mapped_column(
        SAEnum(
            InquiryStatus,
            name="inquiry_status",
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=lambda enum_cls: [m.value for m in enum_cls],
        ),
        nullable=False,
        default=InquiryStatus.NEW,
        server_default=InquiryStatus.NEW.value,
    )
    contact_name: Mapped[str] = mapped_column(String(120), nullable=False)
    contact_phone: Mapped[str] = mapped_column(String(20), nullable=False)
    contact_email: Mapped[str] = mapped_column(String(254), nullable=False)
    message: Mapped[str | None] = mapped_column(Text, nullable=True)
    contact_shared_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
        server_default=func.now(),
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

    user: Mapped["User"] = relationship(foreign_keys=[user_id])
    listing: Mapped["PGListing"] = relationship()
    history_items: Mapped[list["InquiryStatusHistory"]] = relationship(
        back_populates="inquiry",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="InquiryStatusHistory.created_at.asc(), InquiryStatusHistory.id.asc()",
    )

    def __repr__(self) -> str:
        # Omit student contact fields from repr/logs.
        return (
            f"<ListingInquiry id={self.id!s} listing_id={self.listing_id!s} "
            f"status={self.status.value!r}>"
        )


class InquiryStatusHistory(Base):
    """Append-only audit trail recording every inquiry status transition."""

    __tablename__ = "inquiry_status_history"
    __table_args__ = (
        Index(
            "ix_inquiry_status_history_inquiry_created",
            "inquiry_id",
            "created_at",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    inquiry_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("listing_inquiries.id", ondelete="CASCADE"),
        nullable=False,
    )
    previous_status: Mapped[InquiryStatus | None] = mapped_column(
        SAEnum(
            InquiryStatus,
            name="inquiry_history_prev_status",
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=lambda enum_cls: [m.value for m in enum_cls],
        ),
        nullable=True,
    )
    new_status: Mapped[InquiryStatus] = mapped_column(
        SAEnum(
            InquiryStatus,
            name="inquiry_history_new_status",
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

    inquiry: Mapped["ListingInquiry"] = relationship(back_populates="history_items")
    changed_by: Mapped["User | None"] = relationship(foreign_keys=[changed_by_user_id])

    def __repr__(self) -> str:
        prev = self.previous_status.value if self.previous_status else None
        return (
            f"<InquiryStatusHistory inquiry_id={self.inquiry_id!s} "
            f"{prev!r}->{self.new_status.value!r}>"
        )

