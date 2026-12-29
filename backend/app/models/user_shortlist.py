"""SQLAlchemy 2.0 UserShortlist model for persistent user-saved PG listings."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import (
    DateTime,
    ForeignKey,
    Index,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.db.base import Base, utc_now

if TYPE_CHECKING:
    from backend.app.models.pg_listing import PGListing
    from backend.app.models.user import User


class UserShortlist(Base):
    """Association row linking a user to a shortlisted PG listing.

    Stores no redundant listing attributes. Soft-deactivated listings remain
    stored here (without being returned by public shortlist endpoints) so
    reactivating a listing restores visibility without duplicates.
    """

    __tablename__ = "user_shortlists"
    __table_args__ = (
        UniqueConstraint(
            "user_id",
            "listing_id",
            name="uq_user_shortlists_user_listing",
        ),
        Index("ix_user_shortlists_user_id_created_at", "user_id", "created_at"),
        Index("ix_user_shortlists_listing_id", "listing_id"),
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
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
        server_default=func.now(),
    )

    user: Mapped["User"] = relationship()
    listing: Mapped["PGListing"] = relationship()

    def __repr__(self) -> str:
        return (
            f"<UserShortlist id={self.id!s} user_id={self.user_id!s} "
            f"listing_id={self.listing_id!s}>"
        )

