"""User booking-request endpoints under /api/v1/users/me/booking-requests."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from backend.app.api.deps import get_app_settings, require_active_user
from backend.app.core.config import Settings
from backend.app.core.rate_limit import enforce_rate_limit
from backend.app.db.session import get_db
from backend.app.models.booking_request import BookingStatus
from backend.app.models.user import User
from backend.app.schemas.booking import (
    BookingCancelRequest,
    BookingRequestCreate,
    BookingRequestDetailResponse,
    BookingRequestListResponse,
    BookingRequestResponse,
)
from backend.app.services import booking_service
from backend.app.services.booking_service import (
    BookingListingNotFoundError,
    BookingNotFoundError,
    DuplicateBookingRequestError,
    InvalidBookingTransitionError,
    InvalidMoveInDateError,
)

router = APIRouter(prefix="/users/me/booking-requests", tags=["Booking Requests"])


@router.post(
    "",
    response_model=BookingRequestDetailResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_my_booking_request(
    payload: BookingRequestCreate,
    request: Request,
    current_user: User = Depends(require_active_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> BookingRequestDetailResponse:
    """Submit a new pending booking request for an active PG listing."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="booking_create",
        identifier=str(current_user.id),
        limit=settings.RATE_LIMIT_BOOKING_CREATE_PER_MINUTE,
    )
    try:
        booking = booking_service.create_booking_request(
            db,
            user_id=current_user.id,
            listing_id=payload.listing_id,
            move_in_date=payload.move_in_date,
        )
    except InvalidMoveInDateError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    except BookingListingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Listing not found.",
        ) from exc
    except DuplicateBookingRequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    return BookingRequestDetailResponse.model_validate(booking)


@router.get("", response_model=BookingRequestListResponse)
def list_my_booking_requests(
    status_filter: BookingStatus | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1, le=10_000),
    limit: int = Query(default=20, ge=1, le=50),
    current_user: User = Depends(require_active_user),
    db: Session = Depends(get_db),
) -> BookingRequestListResponse:
    """List the authenticated user's booking requests."""
    items, total, total_pages = booking_service.list_user_bookings(
        db,
        user_id=current_user.id,
        status_filter=status_filter,
        page=page,
        limit=limit,
    )
    return BookingRequestListResponse(
        items=[BookingRequestResponse.model_validate(item) for item in items],
        total=total,
        page=page,
        limit=limit,
        total_pages=total_pages,
    )


@router.get("/{booking_id}", response_model=BookingRequestDetailResponse)
def get_my_booking_request(
    booking_id: uuid.UUID,
    current_user: User = Depends(require_active_user),
    db: Session = Depends(get_db),
) -> BookingRequestDetailResponse:
    """Retrieve a single booking request owned by the authenticated user with history."""
    try:
        booking = booking_service.get_user_booking(
            db,
            user_id=current_user.id,
            booking_id=booking_id,
        )
    except BookingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Booking request not found.",
        ) from exc

    return BookingRequestDetailResponse.model_validate(booking)


@router.post("/{booking_id}/cancel", response_model=BookingRequestDetailResponse)
def cancel_my_booking_request(
    booking_id: uuid.UUID,
    request: Request,
    payload: BookingCancelRequest | None = None,
    current_user: User = Depends(require_active_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> BookingRequestDetailResponse:
    """Cancel an eligible pending or pre-move-in approved request."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="booking_action",
        identifier=str(current_user.id),
        limit=settings.RATE_LIMIT_BOOKING_ACTION_PER_MINUTE,
    )
    try:
        booking = booking_service.cancel_user_booking(
            db,
            user_id=current_user.id,
            booking_id=booking_id,
            note=payload.note if payload is not None else None,
        )
    except BookingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Booking request not found.",
        ) from exc
    except InvalidBookingTransitionError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    return BookingRequestDetailResponse.model_validate(booking)

