"""Repository for PGListing and PGListingAmenity persistence operations."""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session, selectinload

from backend.app.models.pg_listing import (
    GenderPreference,
    ListingStatus,
    PGListing,
    PGListingAmenity,
    RoomType,
)


def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def get_by_id(db: Session, listing_id: uuid.UUID) -> PGListing | None:
    """Return a listing (any status) with eagerly loaded amenities."""
    stmt = (
        select(PGListing)
        .options(selectinload(PGListing.amenity_items))
        .where(PGListing.id == listing_id)
    )
    return db.scalar(stmt)


def get_active_by_id(db: Session, listing_id: uuid.UUID) -> PGListing | None:
    """Return a listing only if its status is ACTIVE."""
    stmt = (
        select(PGListing)
        .options(selectinload(PGListing.amenity_items))
        .where(
            PGListing.id == listing_id,
            PGListing.status == ListingStatus.ACTIVE,
        )
    )
    return db.scalar(stmt)


def list_public(
    db: Session,
    *,
    search: str | None = None,
    city: str | None = None,
    room_type: RoomType | None = None,
    min_rent: Decimal | None = None,
    max_rent: Decimal | None = None,
    amenities: list[str] | None = None,
    gender_preference: GenderPreference | None = None,
    veg_only: bool | None = None,
    sort: str = "rating_desc",
    page: int = 1,
    limit: int = 20,
) -> tuple[list[PGListing], int]:
    """Query strictly ACTIVE public listings with parameterized filtering and pagination."""
    conditions: list[Any] = [PGListing.status == ListingStatus.ACTIVE]

    if search:
        pattern = f"%{_escape_like(search.lower())}%"
        conditions.append(
            or_(
                func.lower(PGListing.title).like(pattern, escape="\\"),
                func.lower(PGListing.city).like(pattern, escape="\\"),
            )
        )

    if city:
        conditions.append(func.lower(PGListing.city) == city.strip().lower())

    if room_type is not None:
        conditions.append(PGListing.room_type == room_type)

    if min_rent is not None:
        conditions.append(PGListing.price.is_not(None))
        conditions.append(PGListing.price >= min_rent)

    if max_rent is not None:
        conditions.append(PGListing.price.is_not(None))
        conditions.append(PGListing.price <= max_rent)

    if gender_preference is not None:
        conditions.append(PGListing.gender_preference == gender_preference)

    if veg_only is True:
        conditions.append(PGListing.veg_only.is_(True))

    if amenities:
        amenity_match = (
            select(PGListingAmenity.listing_id)
            .where(PGListingAmenity.amenity.in_(amenities))
            .group_by(PGListingAmenity.listing_id)
            .having(func.count(func.distinct(PGListingAmenity.amenity)) == len(amenities))
        )
        conditions.append(PGListing.id.in_(amenity_match))

    count_stmt = select(func.count()).select_from(PGListing).where(*conditions)
    total = int(db.scalar(count_stmt) or 0)

    # Portable NULLS LAST ordering works identically on PostgreSQL and SQLite.
    if sort == "price_asc":
        order_clauses = (
            case((PGListing.price.is_(None), 1), else_=0).asc(),
            PGListing.price.asc(),
            PGListing.created_at.desc(),
            PGListing.id.asc(),
        )
    elif sort == "price_desc":
        order_clauses = (
            case((PGListing.price.is_(None), 1), else_=0).asc(),
            PGListing.price.desc(),
            PGListing.created_at.desc(),
            PGListing.id.asc(),
        )
    elif sort == "newest":
        order_clauses = (
            PGListing.created_at.desc(),
            PGListing.id.asc(),
        )
    else:  # rating_desc
        order_clauses = (
            case((PGListing.rating.is_(None), 1), else_=0).asc(),
            PGListing.rating.desc(),
            PGListing.created_at.desc(),
            PGListing.id.asc(),
        )

    offset = (page - 1) * limit
    items_stmt = (
        select(PGListing)
        .options(selectinload(PGListing.amenity_items))
        .where(*conditions)
        .order_by(*order_clauses)
        .offset(offset)
        .limit(limit)
    )
    items = list(db.scalars(items_stmt).all())
    return items, total


def create(
    db: Session,
    *,
    fields: dict[str, Any],
    amenities: list[str],
) -> PGListing:
    """Stage a new PGListing and its normalized amenities."""
    listing = PGListing(**fields)
    listing.amenity_items = [PGListingAmenity(amenity=name) for name in amenities]
    db.add(listing)
    db.flush()
    return listing


def replace_amenities(
    db: Session,
    listing: PGListing,
    amenities: list[str],
) -> None:
    """Replace a listing's normalized amenity rows in place."""
    listing.amenity_items.clear()
    db.flush()
    listing.amenity_items.extend(PGListingAmenity(amenity=name) for name in amenities)
    db.flush()

