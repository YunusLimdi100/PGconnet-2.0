"""Admin contractor-assignment and platform-wide booking endpoints."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from backend.app.api.deps import get_app_settings, require_admin
from backend.app.core.config import Settings
from backend.app.core.rate_limit import enforce_rate_limit
from backend.app.db.session import get_db
from backend.app.models.booking_request import BookingStatus
from backend.app.models.user import User
from backend.app.schemas.auth import MessageResponse
from backend.app.schemas.booking import (
    BookingApproveRequest,
    BookingRejectRequest,
    BookingRequestDetailResponse,
    BookingRequestListResponse,
    BookingRequestResponse,
)
from backend.app.schemas.contractor import (
    ContractorAssignmentCreate,
    ContractorAssignmentListResponse,
    ContractorAssignmentResponse,
)
from backend.app.services import booking_service, contractor_service
from backend.app.services.booking_service import (
    BookingNotFoundError,
    InvalidBookingTransitionError,
)
from backend.app.services.contractor_service import (
    AssignmentListingNotFoundError,
    AssignmentNotFoundError,
    ContractorNotFoundError,
    DuplicateAssignmentError,
    InvalidContractorRoleError,
)

router = APIRouter(prefix="/admin", tags=["Admin Assignments & Bookings"])


# ---------------------------------------------------------------------------
# Contractor Assignments
# ---------------------------------------------------------------------------


@router.post(
    "/contractor-assignments",
    response_model=ContractorAssignmentResponse,
    status_code=status.HTTP_201_CREATED,
)
def assign_contractor_to_listing(
    payload: ContractorAssignmentCreate,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> ContractorAssignmentResponse:
    """Assign an existing listing to an active account with role='contractor'."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="admin_write",
        identifier=str(admin_user.id),
        limit=settings.RATE_LIMIT_ADMIN_WRITE_PER_MINUTE,
    )
    try:
        assignment = contractor_service.create_assignment(
            db,
            contractor_id=payload.contractor_id,
            listing_id=payload.listing_id,
            assigned_by_user_id=admin_user.id,
        )
    except (ContractorNotFoundError, AssignmentListingNotFoundError) as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except InvalidContractorRoleError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except DuplicateAssignmentError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    return ContractorAssignmentResponse.model_validate(assignment)


@router.delete(
    "/contractor-assignments/{assignment_id}",
    response_model=MessageResponse,
)
def remove_contractor_assignment(
    assignment_id: uuid.UUID,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> MessageResponse:
    """Remove a contractor assignment without deleting the listing or booking history."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="admin_write",
        identifier=str(admin_user.id),
        limit=settings.RATE_LIMIT_ADMIN_WRITE_PER_MINUTE,
    )
    try:
        contractor_service.remove_assignment(db, assignment_id=assignment_id)
    except AssignmentNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc

    return MessageResponse(detail="Contractor assignment removed.")


@router.get(
    "/contractor-assignments",
    response_model=ContractorAssignmentListResponse,
)
def list_contractor_assignments(
    contractor_id: uuid.UUID | None = Query(default=None),
    listing_id: uuid.UUID | None = Query(default=None),
    page: int = Query(default=1, ge=1, le=10_000),
    limit: int = Query(default=20, ge=1, le=50),
    _admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> ContractorAssignmentListResponse:
    """List contractor-to-listing assignments with bounded pagination and filters."""
    items, total, total_pages = contractor_service.list_assignments(
        db,
        contractor_id=contractor_id,
        listing_id=listing_id,
        page=page,
        limit=limit,
    )
    return ContractorAssignmentListResponse(
        items=[ContractorAssignmentResponse.model_validate(item) for item in items],
        total=total,
        page=page,
        limit=limit,
        total_pages=total_pages,
    )


# ---------------------------------------------------------------------------
# Platform-Wide Booking Oversight
# ---------------------------------------------------------------------------


@router.get("/booking-requests", response_model=BookingRequestListResponse)
def list_all_booking_requests(
    status_filter: BookingStatus | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1, le=10_000),
    limit: int = Query(default=20, ge=1, le=50),
    _admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> BookingRequestListResponse:
    """List all booking requests platform-wide."""
    items, total, total_pages = booking_service.list_admin_bookings(
        db,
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


@router.get(
    "/booking-requests/{booking_id}",
    response_model=BookingRequestDetailResponse,
)
def get_any_booking_request(
    booking_id: uuid.UUID,
    _admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> BookingRequestDetailResponse:
    """Retrieve any booking request and its status history platform-wide."""
    try:
        booking = booking_service.get_admin_booking(db, booking_id=booking_id)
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
def approve_booking_as_admin(
    booking_id: uuid.UUID,
    request: Request,
    payload: BookingApproveRequest | None = None,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> BookingRequestDetailResponse:
    """Approve any pending booking request regardless of contractor assignment."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="booking_action",
        identifier=str(admin_user.id),
        limit=settings.RATE_LIMIT_BOOKING_ACTION_PER_MINUTE,
    )
    try:
        booking = booking_service.review_booking_as_admin(
            db,
            admin_id=admin_user.id,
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
def reject_booking_as_admin(
    booking_id: uuid.UUID,
    payload: BookingRejectRequest,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> BookingRequestDetailResponse:
    """Reject any pending booking request regardless of contractor assignment."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="booking_action",
        identifier=str(admin_user.id),
        limit=settings.RATE_LIMIT_BOOKING_ACTION_PER_MINUTE,
    )
    try:
        booking = booking_service.review_booking_as_admin(
            db,
            admin_id=admin_user.id,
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

