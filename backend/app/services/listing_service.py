"""Business logic service for PG listings."""

from __future__ import annotations

import math
import uuid
from decimal import Decimal
from typing import Any

from sqlalchemy.orm import Session

from backend.app.db.base import utc_now
from backend.app.models.pg_listing import (
    GenderPreference,
    ListingStatus,
    PGListing,
    RoomType,
)
from backend.app.repositories import listing_repository
from backend.app.schemas.listing import PGListingCreate, PGListingUpdate, normalize_amenities

_NON_NULLABLE_UPDATE_FIELDS = frozenset(
    {
        "title",
        "city",
        "discount_percent",
        "room_type",
        "amenities",
        "gender_preference",
        "veg_only",
        "status",
    }
)


class ListingError(Exception):
    """Base domain error for listing operations."""


class ListingNotFoundError(ListingError):
    """Raised when a requested listing does not exist (or is not publicly visible)."""


class InvalidListingFilterError(ListingError):
    """Raised when listing filter parameters are logically invalid."""


class InvalidListingUpdateError(ListingError):
    """Raised when an update attempts to violate field nullability or invariants."""


def parse_amenity_filters(raw_values: list[str] | None) -> list[str]:
    """Support both repeatable (?amenities=wifi&amenities=ac) and comma-separated values."""
    if not raw_values:
        return []
    parts: list[str] = []
    for entry in raw_values:
        for token in entry.split(","):
            stripped = token.strip()
            if stripped:
                parts.append(stripped)
    if not parts:
        return []
    try:
        return normalize_amenities(parts)
    except ValueError as exc:
        raise InvalidListingFilterError(str(exc)) from exc


def list_public_listings(
    db: Session,
    *,
    search: str | None = None,
    city: str | None = None,
    room_type: RoomType | None = None,
    min_rent: Decimal | None = None,
    max_rent: Decimal | None = None,
    raw_amenities: list[str] | None = None,
    gender_preference: GenderPreference | None = None,
    veg_only: bool | None = None,
    sort: str = "rating_desc",
    page: int = 1,
    limit: int = 20,
) -> tuple[list[PGListing], int, int]:
    """Validate public filters and return `(items, total, total_pages)`."""
    if min_rent is not None and max_rent is not None and min_rent > max_rent:
        raise InvalidListingFilterError("min_rent cannot exceed max_rent.")

    cleaned_search = search.strip() if search and search.strip() else None
    cleaned_city = city.strip() if city and city.strip() else None
    amenities = parse_amenity_filters(raw_amenities)

    items, total = listing_repository.list_public(
        db,
        search=cleaned_search,
        city=cleaned_city,
        room_type=room_type,
        min_rent=min_rent,
        max_rent=max_rent,
        amenities=amenities or None,
        gender_preference=gender_preference,
        veg_only=veg_only,
        sort=sort,
        page=page,
        limit=limit,
    )
    total_pages = math.ceil(total / limit) if total > 0 else 0
    return items, total, total_pages


def get_public_listing(db: Session, *, listing_id: uuid.UUID) -> PGListing:
    """Return a single ACTIVE listing or raise ListingNotFoundError."""
    listing = listing_repository.get_active_by_id(db, listing_id)
    if listing is None:
        raise ListingNotFoundError("Listing not found.")
    return listing


def create_listing(
    db: Session,
    *,
    payload: PGListingCreate,
    admin_user_id: uuid.UUID,
) -> PGListing:
    """Create a new PG listing owned by the provisioning admin account."""
    data = payload.model_dump()
    amenities: list[str] = data.pop("amenities")
    data["created_by_user_id"] = admin_user_id
    if data["status"] == ListingStatus.INACTIVE:
        data["deactivated_at"] = utc_now()

    try:
        listing = listing_repository.create(db, fields=data, amenities=amenities)
        db.commit()
    except Exception:
        db.rollback()
        raise

    return listing_repository.get_by_id(db, listing.id) or listing


def update_listing(
    db: Session,
    *,
    listing_id: uuid.UUID,
    payload: PGListingUpdate,
) -> PGListing:
    """Partially update an existing listing inside a single transaction."""
    listing = listing_repository.get_by_id(db, listing_id)
    if listing is None:
        raise ListingNotFoundError("Listing not found.")

    updates: dict[str, Any] = payload.model_dump(exclude_unset=True)
    for field in _NON_NULLABLE_UPDATE_FIELDS:
        if field in updates and updates[field] is None:
            raise InvalidListingUpdateError(f"Field '{field}' cannot be null.")

    new_amenities = updates.pop("amenities", None)

    try:
        for key, value in updates.items():
            setattr(listing, key, value)

        if "status" in updates:
            new_status = updates["status"]
            if new_status == ListingStatus.INACTIVE:
                if listing.deactivated_at is None:
                    listing.deactivated_at = utc_now()
            else:
                listing.deactivated_at = None

        if new_amenities is not None:
            listing_repository.replace_amenities(db, listing, new_amenities)

        db.commit()
    except Exception:
        db.rollback()
        raise

    return listing_repository.get_by_id(db, listing.id) or listing


def deactivate_listing(
    db: Session,
    *,
    listing_id: uuid.UUID,
) -> PGListing:
    """Soft-delete a listing by marking it INACTIVE and stamping deactivated_at."""
    listing = listing_repository.get_by_id(db, listing_id)
    if listing is None:
        raise ListingNotFoundError("Listing not found.")

    try:
        listing.status = ListingStatus.INACTIVE
        if listing.deactivated_at is None:
            listing.deactivated_at = utc_now()
        db.commit()
    except Exception:
        db.rollback()
        raise

    return listing_repository.get_by_id(db, listing.id) or listing

