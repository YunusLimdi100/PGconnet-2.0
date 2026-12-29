"""SQLAlchemy 2.0 ContractorListingAssignment model."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import DateTime, ForeignKey, Index, UniqueConstraint, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.db.base import Base, utc_now

if TYPE_CHECKING:
    from backend.app.models.pg_listing import PGListing
    from backend.app.models.user import User


class ContractorListingAssignment(Base):
    """Explicit admin-managed assignment granting a contractor access to a listing."""

    __tablename__ = "contractor_listing_assignments"
    __table_args__ = (
        UniqueConstraint(
            "contractor_id",
            "listing_id",
            name="uq_contractor_listing_assignments_contractor_listing",
        ),
        Index("ix_contractor_assignments_contractor_id", "contractor_id"),
        Index("ix_contractor_assignments_listing_id", "listing_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    contractor_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    listing_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("pg_listings.id", ondelete="CASCADE"),
        nullable=False,
    )
    assigned_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
        server_default=func.now(),
    )
    # Nullable so deleting an assigning admin later does not remove valid assignments.
    assigned_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )

    contractor: Mapped["User"] = relationship(foreign_keys=[contractor_id])
    assigned_by: Mapped["User | None"] = relationship(foreign_keys=[assigned_by_user_id])
    listing: Mapped["PGListing"] = relationship()

    def __repr__(self) -> str:
        return (
            f"<ContractorListingAssignment id={self.id!s} "
            f"contractor_id={self.contractor_id!s} listing_id={self.listing_id!s}>"
        )

