"""Business logic for Property Provider self-managed PG listings."""

from __future__ import annotations

import math
import uuid
from typing import Any

from sqlalchemy.orm import Session

from backend.app.db.base import utc_now
from backend.app.models.pg_listing import ListingStatus, PGListing
from backend.app.repositories import listing_repository, provider_repository
from backend.app.schemas.provider import ProviderListingCreate, ProviderListingUpdate

_NON_NULLABLE_PROVIDER_FIELDS = frozenset(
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


class ProviderListingError(Exception):
    """Base domain error for provider listing management."""


class ProviderListingNotFoundError(ProviderListingError):
    """Raised when the listing does not exist or is not owned by the caller."""


class InvalidProviderUpdateError(ProviderListingError):
    """Raised when a provider attempts to set a non-nullable field to null."""


def create_provider_listing(
    db: Session,
    *,
    owner_user_id: uuid.UUID,
    payload: ProviderListingCreate,
) -> PGListing:
    """Create a PG listing owned directly by the authenticated provider."""
    data: dict[str, Any] = payload.model_dump()
    amenities = data.pop("amenities")
    now = utc_now()
    data["owner_user_id"] = owner_user_id
    data["created_by_user_id"] = owner_user_id
    data["rating"] = None
    if data["status"] == ListingStatus.INACTIVE:
        data["deactivated_at"] = now

    try:
        listing = listing_repository.create(db, fields=data, amenities=amenities)
        db.commit()
    except Exception:
        db.rollback()
        raise

    return (
        provider_repository.get_owned_listing(
            db,
            owner_user_id=owner_user_id,
            listing_id=listing.id,
        )
        or listing
    )


def list_provider_listings(
    db: Session,
    *,
    owner_user_id: uuid.UUID,
    status_filter: ListingStatus | None = None,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[PGListing], int, int]:
    items, total = provider_repository.list_owned_listings(
        db,
        owner_user_id=owner_user_id,
        status_filter=status_filter,
        page=page,
        limit=limit,
    )
    total_pages = math.ceil(total / limit) if total > 0 else 0
    return items, total, total_pages


def get_provider_listing(
    db: Session,
    *,
    owner_user_id: uuid.UUID,
    listing_id: uuid.UUID,
) -> PGListing:
    listing = provider_repository.get_owned_listing(
        db,
        owner_user_id=owner_user_id,
        listing_id=listing_id,
    )
    if listing is None:
        raise ProviderListingNotFoundError("Listing not found.")
    return listing


def update_provider_listing(
    db: Session,
    *,
    owner_user_id: uuid.UUID,
    listing_id: uuid.UUID,
    payload: ProviderListingUpdate,
) -> PGListing:
    """Update permitted business/lifecycle fields on a provider-owned listing."""
    listing = provider_repository.get_owned_listing(
        db,
        owner_user_id=owner_user_id,
        listing_id=listing_id,
        for_update=True,
    )
    if listing is None:
        raise ProviderListingNotFoundError("Listing not found.")

    updates: dict[str, Any] = payload.model_dump(exclude_unset=True)
    for field in _NON_NULLABLE_PROVIDER_FIELDS:
        if field in updates and updates[field] is None:
            raise InvalidProviderUpdateError(f"Field '{field}' cannot be null.")

    if "title" in updates and not str(updates["title"]).strip():
        raise InvalidProviderUpdateError("Field 'title' must not be blank.")
    if "city" in updates and not str(updates["city"]).strip():
        raise InvalidProviderUpdateError("Field 'city' must not be blank.")

    new_amenities = updates.pop("amenities", None)
    new_status = updates.get("status")
    now = utc_now()

    try:
        for key, value in updates.items():
            setattr(listing, key, value)
        if new_status == ListingStatus.INACTIVE and listing.deactivated_at is None:
            listing.deactivated_at = now
        elif new_status in (ListingStatus.ACTIVE, ListingStatus.DRAFT):
            listing.deactivated_at = None
        if new_amenities is not None:
            listing_repository.replace_amenities(db, listing, new_amenities)
        listing.updated_at = now
        db.commit()
    except Exception:
        db.rollback()
        raise

    return (
        provider_repository.get_owned_listing(
            db,
            owner_user_id=owner_user_id,
            listing_id=listing_id,
        )
        or listing
    )


def deactivate_provider_listing(
    db: Session,
    *,
    owner_user_id: uuid.UUID,
    listing_id: uuid.UUID,
) -> PGListing:
    """Soft-deactivate a provider-owned listing (preserves inquiries & history)."""
    listing = provider_repository.get_owned_listing(
        db,
        owner_user_id=owner_user_id,
        listing_id=listing_id,
        for_update=True,
    )
    if listing is None:
        raise ProviderListingNotFoundError("Listing not found.")

    now = utc_now()
    try:
        if listing.status != ListingStatus.INACTIVE:
            listing.status = ListingStatus.INACTIVE
            listing.deactivated_at = now
            listing.updated_at = now
            db.commit()
    except Exception:
        db.rollback()
        raise

    return (
        provider_repository.get_owned_listing(
            db,
            owner_user_id=owner_user_id,
            listing_id=listing_id,
        )
        or listing
    )

