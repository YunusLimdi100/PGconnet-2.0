"""Admin-only PG listing management endpoints under /api/v1/admin/listings."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from backend.app.api.deps import get_app_settings, require_admin
from backend.app.core.config import Settings
from backend.app.core.rate_limit import enforce_rate_limit
from backend.app.db.session import get_db
from backend.app.models.user import User
from backend.app.schemas.listing import (
    PGListingAdmin,
    PGListingCreate,
    PGListingUpdate,
)
from backend.app.services import listing_service
from backend.app.services.listing_service import (
    InvalidListingUpdateError,
    ListingNotFoundError,
)

router = APIRouter(prefix="/admin/listings", tags=["Admin Listings"])


@router.post(
    "",
    response_model=PGListingAdmin,
    status_code=status.HTTP_201_CREATED,
)
def create_listing(
    payload: PGListingCreate,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> PGListingAdmin:
    """Create a new PG listing (administrator privileges required)."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="admin_listing_write",
        identifier=str(admin_user.id),
        limit=settings.RATE_LIMIT_ADMIN_WRITE_PER_MINUTE,
    )
    listing = listing_service.create_listing(
        db,
        payload=payload,
        admin_user_id=admin_user.id,
    )
    return PGListingAdmin.model_validate(listing)


@router.patch("/{listing_id}", response_model=PGListingAdmin)
def update_listing(
    listing_id: uuid.UUID,
    payload: PGListingUpdate,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> PGListingAdmin:
    """Partially update an existing PG listing (administrator privileges required)."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="admin_listing_write",
        identifier=str(admin_user.id),
        limit=settings.RATE_LIMIT_ADMIN_WRITE_PER_MINUTE,
    )
    try:
        listing = listing_service.update_listing(
            db,
            listing_id=listing_id,
            payload=payload,
        )
    except ListingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Listing not found.",
        ) from exc
    except InvalidListingUpdateError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    return PGListingAdmin.model_validate(listing)


@router.delete("/{listing_id}", response_model=PGListingAdmin)
def deactivate_listing(
    listing_id: uuid.UUID,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> PGListingAdmin:
    """Soft-delete (deactivate) a PG listing without removing historical data."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="admin_listing_write",
        identifier=str(admin_user.id),
        limit=settings.RATE_LIMIT_ADMIN_WRITE_PER_MINUTE,
    )
    try:
        listing = listing_service.deactivate_listing(db, listing_id=listing_id)
    except ListingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Listing not found.",
        ) from exc

    return PGListingAdmin.model_validate(listing)

