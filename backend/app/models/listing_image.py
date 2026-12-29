"""SQLAlchemy 2.0 ListingImage model for Cloudflare R2-backed listing media."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Uuid,
    false,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.db.base import Base, utc_now

if TYPE_CHECKING:
    from backend.app.models.pg_listing import PGListing
    from backend.app.models.user import User

_PRIMARY_ACTIVE_PREDICATE = text("is_primary = true AND pending_deletion = false")
# SQLite stores booleans as 0/1 in partial-index WHERE expressions.
_PRIMARY_ACTIVE_SQLITE_PREDICATE = text("is_primary = 1 AND pending_deletion = 0")


class ListingImage(Base):
    """Metadata record for an image object stored in Cloudflare R2.

    Never stores binary image payloads or storage credentials in PostgreSQL.
    """

    __tablename__ = "listing_images"
    __table_args__ = (
        CheckConstraint(
            "content_type IN ('image/jpeg', 'image/png', 'image/webp')",
            name="content_type_allowed",
        ),
        CheckConstraint("file_size_bytes > 0", name="file_size_positive"),
        CheckConstraint("display_order >= 0", name="display_order_non_negative"),
        CheckConstraint("length(trim(storage_key)) > 0", name="storage_key_not_blank"),
        Index("ix_listing_images_listing_order", "listing_id", "display_order"),
        Index("ix_listing_images_pending_deletion", "pending_deletion"),
        Index(
            "uq_listing_images_one_primary",
            "listing_id",
            unique=True,
            postgresql_where=_PRIMARY_ACTIVE_PREDICATE,
            sqlite_where=_PRIMARY_ACTIVE_SQLITE_PREDICATE,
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
    storage_key: Mapped[str] = mapped_column(
        String(255),
        nullable=False,
        unique=True,
    )
    original_filename: Mapped[str] = mapped_column(
        String(255),
        nullable=False,
    )
    content_type: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
    )
    file_size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    display_order: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
    )
    is_primary: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    pending_deletion: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=utc_now,
        server_default=func.now(),
    )

    listing: Mapped["PGListing"] = relationship()
    created_by: Mapped["User | None"] = relationship()

    def __repr__(self) -> str:
        return (
            f"<ListingImage id={self.id!s} listing_id={self.listing_id!s} "
            f"content_type={self.content_type!r} primary={self.is_primary}>"
        )

