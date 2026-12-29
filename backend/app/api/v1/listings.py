"""Public PG listing discovery endpoints under /api/v1/listings."""

from __future__ import annotations

import uuid
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from backend.app.db.session import get_db
from backend.app.models.pg_listing import GenderPreference, RoomType
from backend.app.schemas.listing import (
    ListingSort,
    PGListingListResponse,
    PGListingPublic,
)
from backend.app.services import listing_service
from backend.app.services.listing_service import (
    InvalidListingFilterError,
    ListingNotFoundError,
)

router = APIRouter(prefix="/listings", tags=["Listings"])


@router.get("", response_model=PGListingListResponse)
def list_public_listings(
    search: str | None = Query(default=None, max_length=120),
    city: str | None = Query(default=None, max_length=80),
    room_type: RoomType | None = Query(default=None),
    min_rent: Decimal | None = Query(default=None, ge=0),
    max_rent: Decimal | None = Query(default=None, ge=0),
    amenities: list[str] | None = Query(default=None),
    gender_preference: GenderPreference | None = Query(default=None),
    veg_only: bool | None = Query(default=None),
    sort: ListingSort = Query(default="rating_desc"),
    page: int = Query(default=1, ge=1, le=10_000),
    limit: int = Query(default=20, ge=1, le=50),
    db: Session = Depends(get_db),
) -> PGListingListResponse:
    """Return active, publicly visible PG listings matching the requested filters."""
    try:
        items, total, total_pages = listing_service.list_public_listings(
            db,
            search=search,
            city=city,
            room_type=room_type,
            min_rent=min_rent,
            max_rent=max_rent,
            raw_amenities=amenities,
            gender_preference=gender_preference,
            veg_only=veg_only,
            sort=sort,
            page=page,
            limit=limit,
        )
    except InvalidListingFilterError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    return PGListingListResponse(
        items=[PGListingPublic.model_validate(item) for item in items],
        total=total,
        page=page,
        limit=limit,
        total_pages=total_pages,
    )


@router.get("/{listing_id}", response_model=PGListingPublic)
def get_public_listing(
    listing_id: uuid.UUID,
    db: Session = Depends(get_db),
) -> PGListingPublic:
    """Return a single active PG listing by UUID (draft/inactive return 404)."""
    try:
        listing = listing_service.get_public_listing(db, listing_id=listing_id)
    except ListingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Listing not found.",
        ) from exc

    return PGListingPublic.model_validate(listing)

