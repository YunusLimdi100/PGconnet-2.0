"""Contractor-scoped listing and booking-request endpoints under /api/v1/contractor."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from backend.app.api.deps import get_app_settings, require_contractor
from backend.app.core.config import Settings
from backend.app.core.rate_limit import enforce_rate_limit
from backend.app.db.session import get_db
from backend.app.models.booking_request import BookingStatus
from backend.app.models.user import User
from backend.app.schemas.booking import (
    BookingApproveRequest,
    BookingRejectRequest,
    BookingRequestDetailResponse,
    BookingRequestListResponse,
    BookingRequestResponse,
)
from backend.app.schemas.contractor import (
    ContractorListingUpdate,
    PGListingContractor,
    PGListingContractorListResponse,
)
from backend.app.services import booking_service, contractor_service
from backend.app.services.booking_service import (
    BookingNotFoundError,
    InvalidBookingTransitionError,
)
from backend.app.services.contractor_service import (
    AssignmentListingNotFoundError,
    InvalidContractorUpdateError,
)

router = APIRouter(prefix="/contractor", tags=["Contractor"])


@router.get("/listings", response_model=PGListingContractorListResponse)
def list_my_assigned_listings(
    page: int = Query(default=1, ge=1, le=10_000),
    limit: int = Query(default=20, ge=1, le=50),
    contractor: User = Depends(require_contractor),
    db: Session = Depends(get_db),
) -> PGListingContractorListResponse:
    """Return only PG listings explicitly assigned to the authenticated contractor."""
    items, total, total_pages = contractor_service.list_contractor_listings(
        db,
        contractor_id=contractor.id,
        page=page,
        limit=limit,
    )
    return PGListingContractorListResponse(
        items=[PGListingContractor.model_validate(item) for item in items],
        total=total,
        page=page,
        limit=limit,
        total_pages=total_pages,
    )


@router.patch("/listings/{listing_id}", response_model=PGListingContractor)
def update_my_assigned_listing(
    listing_id: uuid.UUID,
    payload: ContractorListingUpdate,
    request: Request,
    contractor: User = Depends(require_contractor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> PGListingContractor:
    """Update permitted business fields on an assigned listing."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="contractor_listing_write",
        identifier=str(contractor.id),
        limit=settings.RATE_LIMIT_CONTRACTOR_WRITE_PER_MINUTE,
    )
    try:
        listing = contractor_service.update_contractor_listing(
            db,
            contractor_id=contractor.id,
            listing_id=listing_id,
            payload=payload,
        )
    except AssignmentListingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Listing not found.",
        ) from exc
    except InvalidContractorUpdateError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    return PGListingContractor.model_validate(listing)


@router.get("/booking-requests", response_model=BookingRequestListResponse)
def list_contractor_booking_requests(
    status_filter: BookingStatus | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1, le=10_000),
    limit: int = Query(default=20, ge=1, le=50),
    contractor: User = Depends(require_contractor),
    db: Session = Depends(get_db),
) -> BookingRequestListResponse:
    """List booking requests for listings assigned to the authenticated contractor."""
    items, total, total_pages = booking_service.list_contractor_bookings(
        db,
        contractor_id=contractor.id,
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


@router.get("/booking-requests/{booking_id}", response_model=BookingRequestDetailResponse)
def get_contractor_booking_request(
    booking_id: uuid.UUID,
    contractor: User = Depends(require_contractor),
    db: Session = Depends(get_db),
) -> BookingRequestDetailResponse:
    """Retrieve a booking request and history only if its listing is assigned."""
    try:
        booking = booking_service.get_contractor_booking(
            db,
            contractor_id=contractor.id,
            booking_id=booking_id,
        )
    except BookingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Booking request not found.",
        ) from exc

    return BookingRequestDetailResponse.model_validate(booking)


@router.post(
    "/booking-requests/{booking_id}/approve",
    response_model=BookingRequestDetailResponse,
)
def approve_contractor_booking_request(
    booking_id: uuid.UUID,
    request: Request,
    payload: BookingApproveRequest | None = None,
    contractor: User = Depends(require_contractor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> BookingRequestDetailResponse:
    """Approve a pending booking request on an assigned listing."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="booking_action",
        identifier=str(contractor.id),
        limit=settings.RATE_LIMIT_BOOKING_ACTION_PER_MINUTE,
    )
    try:
        booking = booking_service.review_booking_as_contractor(
            db,
            contractor_id=contractor.id,
            booking_id=booking_id,
            target_status=BookingStatus.APPROVED,
            decision_note=payload.decision_note if payload is not None else None,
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


@router.post(
    "/booking-requests/{booking_id}/reject",
    response_model=BookingRequestDetailResponse,
)
def reject_contractor_booking_request(
    booking_id: uuid.UUID,
    payload: BookingRejectRequest,
    request: Request,
    contractor: User = Depends(require_contractor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> BookingRequestDetailResponse:
    """Reject a pending booking request on an assigned listing (note required)."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="booking_action",
        identifier=str(contractor.id),
        limit=settings.RATE_LIMIT_BOOKING_ACTION_PER_MINUTE,
    )
    try:
        booking = booking_service.review_booking_as_contractor(
            db,
            contractor_id=contractor.id,
            booking_id=booking_id,
            target_status=BookingStatus.REJECTED,
            decision_note=payload.decision_note,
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

