"""SQLAlchemy 2.0 PGListing and PGListingAmenity models for PGConnect 3.0."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from enum import Enum

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Enum as SAEnum,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    Uuid,
    false,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.db.base import Base, utc_now


class RoomType(str, Enum):
    """Supported PG room occupancy types."""

    SINGLE = "single"
    DOUBLE = "double"
    TRIPLE = "triple"


class GenderPreference(str, Enum):
    """Supported PG resident gender preference policies."""

    ANY = "any"
    FEMALE = "female"
    MALE = "male"


class ListingStatus(str, Enum):
    """Listing visibility lifecycle (independent from room availability)."""

    DRAFT = "draft"
    ACTIVE = "active"
    INACTIVE = "inactive"


class PGListingAmenity(Base):
    """Normalized amenity tag attached to a PG listing."""

    __tablename__ = "pg_listing_amenities"
    __table_args__ = (
        CheckConstraint("amenity = lower(amenity)", name="amenity_lowercase"),
        CheckConstraint("length(trim(amenity)) > 0", name="amenity_not_blank"),
        Index("ix_pg_listing_amenities_amenity", "amenity"),
    )

    listing_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("pg_listings.id", ondelete="CASCADE"),
        primary_key=True,
    )
    amenity: Mapped[str] = mapped_column(
        String(40),
        primary_key=True,
    )

    listing: Mapped["PGListing"] = relationship(back_populates="amenity_items")

    def __repr__(self) -> str:
        return f"<PGListingAmenity listing_id={self.listing_id!s} amenity={self.amenity!r}>"


class PGListing(Base):
    """PG accommodation listing stored in PostgreSQL.

    Visibility (`status`) is intentionally decoupled from room availability
    (`available_from`, `occupancy_limit`).
    """

    __tablename__ = "pg_listings"
    __table_args__ = (
        CheckConstraint("length(trim(title)) > 0", name="title_not_blank"),
        CheckConstraint("length(trim(city)) > 0", name="city_not_blank"),
        CheckConstraint("price IS NULL OR price >= 0", name="price_non_negative"),
        CheckConstraint(
            "rating IS NULL OR (rating >= 0 AND rating <= 5)",
            name="rating_range",
        ),
        CheckConstraint(
            "discount_percent >= 0 AND discount_percent <= 100",
            name="discount_range",
        ),
        CheckConstraint(
            "minimum_stay_months IS NULL OR minimum_stay_months >= 1",
            name="minimum_stay_positive",
        ),
        CheckConstraint(
            "occupancy_limit IS NULL OR occupancy_limit >= 1",
            name="occupancy_limit_positive",
        ),
        Index("ix_pg_listings_status_city", "status", "city"),
        Index("ix_pg_listings_status_price", "status", "price"),
        Index("ix_pg_listings_status_rating", "status", "rating"),
        Index("ix_pg_listings_room_gender", "room_type", "gender_preference"),
        Index("ix_pg_listings_owner_status", "owner_user_id", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    city: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)

    # Numeric avoids floating-point rounding drift for monetary and rating fields.
    price: Mapped[Decimal | None] = mapped_column(Numeric(10, 2), nullable=True)
    rating: Mapped[Decimal | None] = mapped_column(Numeric(3, 2), nullable=True)
    discount_percent: Mapped[Decimal] = mapped_column(
        Numeric(5, 2),
        nullable=False,
        default=Decimal("0"),
        server_default="0",
    )

    room_type: Mapped[RoomType] = mapped_column(
        SAEnum(
            RoomType,
            name="room_type",
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=lambda enum_cls: [m.value for m in enum_cls],
        ),
        nullable=False,
    )
    gender_preference: Mapped[GenderPreference] = mapped_column(
        SAEnum(
            GenderPreference,
            name="gender_preference",
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=lambda enum_cls: [m.value for m in enum_cls],
        ),
        nullable=False,
        default=GenderPreference.ANY,
        server_default=GenderPreference.ANY.value,
    )
    veg_only: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )
    food_available: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    minimum_stay_months: Mapped[int | None] = mapped_column(Integer, nullable=True)
    available_from: Mapped[date | None] = mapped_column(Date, nullable=True)
    occupancy_limit: Mapped[int | None] = mapped_column(Integer, nullable=True)
    image_url: Mapped[str | None] = mapped_column(String(500), nullable=True)

    status: Mapped[ListingStatus] = mapped_column(
        SAEnum(
            ListingStatus,
            name="listing_status",
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=lambda enum_cls: [m.value for m in enum_cls],
        ),
        nullable=False,
        default=ListingStatus.DRAFT,
        server_default=ListingStatus.DRAFT.value,
    )

    # Explicit provider ownership (ON DELETE RESTRICT prevents orphaned listings).
    # Nullable only for pre-existing admin-created listings migrated before Phase 8.1.
    owner_user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=True,
    )

    # Admin audit metadata — never returned by public endpoints or treated as ownership.
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    deactivated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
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

    amenity_items: Mapped[list[PGListingAmenity]] = relationship(
        back_populates="listing",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="PGListingAmenity.amenity",
    )

    @property
    def amenities(self) -> list[str]:
        """Return sorted normalized amenity keys."""
        return [item.amenity for item in self.amenity_items]

    def __repr__(self) -> str:
        return (
            f"<PGListing id={self.id!s} title={self.title!r} "
            f"city={self.city!r} status={self.status.value!r}>"
        )

