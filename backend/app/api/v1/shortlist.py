"""Authenticated user shortlist endpoints under /api/v1/users/me/shortlist."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from backend.app.api.deps import get_app_settings, require_active_user
from backend.app.core.config import Settings
from backend.app.core.rate_limit import enforce_rate_limit
from backend.app.db.session import get_db
from backend.app.models.user import User
from backend.app.schemas.auth import MessageResponse
from backend.app.schemas.shortlist import ShortlistItemResponse, ShortlistListResponse
from backend.app.services import shortlist_service
from backend.app.services.shortlist_service import (
    AlreadyShortlistedError,
    ShortlistEntryNotFoundError,
    ShortlistListingNotFoundError,
)

router = APIRouter(prefix="/users/me/shortlist", tags=["Shortlist"])


@router.get("", response_model=ShortlistListResponse)
def get_my_shortlist(
    page: int = Query(default=1, ge=1, le=10_000),
    limit: int = Query(default=20, ge=1, le=50),
    current_user: User = Depends(require_active_user),
    db: Session = Depends(get_db),
) -> ShortlistListResponse:
    """Return the authenticated user's currently active shortlisted listings."""
    items, total, total_pages = shortlist_service.list_user_shortlist(
        db,
        user_id=current_user.id,
        page=page,
        limit=limit,
    )
    return ShortlistListResponse(
        items=[ShortlistItemResponse.model_validate(item) for item in items],
        total=total,
        page=page,
        limit=limit,
        total_pages=total_pages,
    )


@router.post(
    "/{listing_id}",
    response_model=ShortlistItemResponse,
    status_code=status.HTTP_201_CREATED,
)
def add_listing_to_my_shortlist(
    listing_id: uuid.UUID,
    request: Request,
    current_user: User = Depends(require_active_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> ShortlistItemResponse:
    """Add an active PG listing to the authenticated user's shortlist."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="shortlist_write",
        identifier=str(current_user.id),
        limit=settings.RATE_LIMIT_SHORTLIST_WRITE_PER_MINUTE,
    )
    try:
        entry = shortlist_service.add_to_shortlist(
            db,
            user_id=current_user.id,
            listing_id=listing_id,
        )
    except ShortlistListingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Listing not found.",
        ) from exc
    except AlreadyShortlistedError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    return ShortlistItemResponse.model_validate(entry)


@router.delete("/{listing_id}", response_model=MessageResponse)
def remove_listing_from_my_shortlist(
    listing_id: uuid.UUID,
    request: Request,
    current_user: User = Depends(require_active_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> MessageResponse:
    """Remove a listing strictly from the authenticated user's own shortlist."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="shortlist_write",
        identifier=str(current_user.id),
        limit=settings.RATE_LIMIT_SHORTLIST_WRITE_PER_MINUTE,
    )
    try:
        shortlist_service.remove_from_shortlist(
            db,
            user_id=current_user.id,
            listing_id=listing_id,
        )
    except ShortlistEntryNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc

    return MessageResponse(detail="Listing removed from shortlist.")

