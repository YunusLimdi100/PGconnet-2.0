"""Business logic and transactional lifecycle for non-financial booking requests."""

from __future__ import annotations

import math
import uuid
from datetime import date, datetime, timedelta, timezone

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.db.base import utc_now
from backend.app.models.booking_request import BookingRequest, BookingStatus
from backend.app.repositories import booking_repository, listing_repository

MAX_MOVE_IN_DAYS_AHEAD = 365


class BookingError(Exception):
    """Base domain error for booking request operations."""


class BookingListingNotFoundError(BookingError):
    """Raised when the target listing does not exist or is not active."""


class InvalidMoveInDateError(BookingError):
    """Raised when move_in_date violates the allowed booking date window."""


class DuplicateBookingRequestError(BookingError):
    """Raised when an active (pending/approved) request already exists."""


class BookingNotFoundError(BookingError):
    """Raised when the booking request is missing or outside caller scope."""


class InvalidBookingTransitionError(BookingError):
    """Raised when a requested status transition is forbidden or lost a race."""


def _today_utc() -> date:
    return datetime.now(timezone.utc).date()


def validate_move_in_date(move_in_date: date, *, today: date | None = None) -> None:
    """Move-in date must be today or later and within 365 days (UTC calendar)."""
    ref = today or _today_utc()
    if move_in_date < ref:
        raise InvalidMoveInDateError("Move-in date cannot be in the past.")
    if move_in_date > ref + timedelta(days=MAX_MOVE_IN_DAYS_AHEAD):
        raise InvalidMoveInDateError(
            f"Move-in date cannot be more than {MAX_MOVE_IN_DAYS_AHEAD} days in the future."
        )


def create_booking_request(
    db: Session,
    *,
    user_id: uuid.UUID,
    listing_id: uuid.UUID,
    move_in_date: date,
) -> BookingRequest:
    """Create a pending booking request and record its initial status history."""
    validate_move_in_date(move_in_date)

    listing = listing_repository.get_active_by_id(db, listing_id)
    if listing is None:
        raise BookingListingNotFoundError("Listing not found.")

    now = utc_now()
    try:
        booking = booking_repository.create_booking(
            db,
            user_id=user_id,
            listing_id=listing_id,
            move_in_date=move_in_date,
        )
        booking_repository.append_history(
            db,
            booking_request_id=booking.id,
            previous_status=None,
            new_status=BookingStatus.PENDING,
            changed_by_user_id=user_id,
            note=None,
            timestamp=now,
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise DuplicateBookingRequestError(
            "You already have an active booking request for this listing."
        ) from exc
    except Exception:
        db.rollback()
        raise

    return (
        booking_repository.get_for_user(
            db,
            booking_id=booking.id,
            user_id=user_id,
            include_history=True,
        )
        or booking
    )


def list_user_bookings(
    db: Session,
    *,
    user_id: uuid.UUID,
    status_filter: BookingStatus | None = None,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[BookingRequest], int, int]:
    items, total = booking_repository.list_for_user(
        db,
        user_id=user_id,
        status_filter=status_filter,
        page=page,
        limit=limit,
    )
    return items, total, (math.ceil(total / limit) if total > 0 else 0)


def get_user_booking(
    db: Session,
    *,
    user_id: uuid.UUID,
    booking_id: uuid.UUID,
) -> BookingRequest:
    booking = booking_repository.get_for_user(
        db,
        booking_id=booking_id,
        user_id=user_id,
        include_history=True,
    )
    if booking is None:
        raise BookingNotFoundError("Booking request not found.")
    return booking


def cancel_user_booking(
    db: Session,
    *,
    user_id: uuid.UUID,
    booking_id: uuid.UUID,
    note: str | None = None,
) -> BookingRequest:
    """Cancel an eligible booking request owned by the authenticated user.

    Policy:
    - `pending` requests may always be cancelled by their owner.
    - `approved` requests may be cancelled by their owner strictly BEFORE
      `move_in_date` (UTC). No financial or refund logic applies.
    - `rejected` and `cancelled` are terminal states.
    """
    booking = booking_repository.get_for_user(
        db,
        booking_id=booking_id,
        user_id=user_id,
        for_update=True,
        include_history=False,
    )
    if booking is None:
        raise BookingNotFoundError("Booking request not found.")

    previous_status = booking.status
    if previous_status not in (BookingStatus.PENDING, BookingStatus.APPROVED):
        raise InvalidBookingTransitionError(
            f"Cannot cancel a booking request with status '{previous_status.value}'."
        )

    if previous_status == BookingStatus.APPROVED and _today_utc() >= booking.move_in_date:
        raise InvalidBookingTransitionError(
            "Approved booking requests can only be cancelled before the move-in date."
        )

    now = utc_now()
    try:
        updated = booking_repository.atomic_transition_status(
            db,
            booking_id=booking.id,
            expected_statuses=(previous_status,),
            new_status=BookingStatus.CANCELLED,
            timestamp=now,
        )
        if not updated:
            db.rollback()
            raise InvalidBookingTransitionError(
                "Booking request status has already changed."
            )

        booking_repository.append_history(
            db,
            booking_request_id=booking.id,
            previous_status=previous_status,
            new_status=BookingStatus.CANCELLED,
            changed_by_user_id=user_id,
            note=note,
            timestamp=now,
        )
        db.commit()
    except InvalidBookingTransitionError:
        raise
    except Exception:
        db.rollback()
        raise

    return (
        booking_repository.get_for_user(
            db,
            booking_id=booking.id,
            user_id=user_id,
            include_history=True,
        )
        or booking
    )


def list_contractor_bookings(
    db: Session,
    *,
    contractor_id: uuid.UUID,
    status_filter: BookingStatus | None = None,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[BookingRequest], int, int]:
    items, total = booking_repository.list_for_contractor(
        db,
        contractor_id=contractor_id,
        status_filter=status_filter,
        page=page,
        limit=limit,
    )
    return items, total, (math.ceil(total / limit) if total > 0 else 0)


def get_contractor_booking(
    db: Session,
    *,
    contractor_id: uuid.UUID,
    booking_id: uuid.UUID,
) -> BookingRequest:
    booking = booking_repository.get_for_contractor(
        db,
        booking_id=booking_id,
        contractor_id=contractor_id,
        include_history=True,
    )
    if booking is None:
        raise BookingNotFoundError("Booking request not found.")
    return booking


def list_admin_bookings(
    db: Session,
    *,
    status_filter: BookingStatus | None = None,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[BookingRequest], int, int]:
    items, total = booking_repository.list_all(
        db,
        status_filter=status_filter,
        page=page,
        limit=limit,
    )
    return items, total, (math.ceil(total / limit) if total > 0 else 0)


def get_admin_booking(db: Session, *, booking_id: uuid.UUID) -> BookingRequest:
    booking = booking_repository.get_by_id(
        db,
        booking_id,
        include_history=True,
    )
    if booking is None:
        raise BookingNotFoundError("Booking request not found.")
    return booking


def _review_booking(
    db: Session,
    *,
    booking_id: uuid.UUID,
    reviewer_id: uuid.UUID,
    target_status: BookingStatus,
    decision_note: str | None,
    contractor_scope_id: uuid.UUID | None,
) -> BookingRequest:
    if contractor_scope_id is not None:
        booking = booking_repository.get_for_contractor(
            db,
            booking_id=booking_id,
            contractor_id=contractor_scope_id,
            for_update=True,
            include_history=False,
        )
    else:
        booking = booking_repository.get_by_id(
            db,
            booking_id,
            for_update=True,
            include_history=False,
        )

    if booking is None:
        raise BookingNotFoundError("Booking request not found.")

    if booking.status != BookingStatus.PENDING:
        raise InvalidBookingTransitionError(
            f"Cannot change status from '{booking.status.value}' to '{target_status.value}'."
        )

    now = utc_now()
    try:
        updated = booking_repository.atomic_transition_status(
            db,
            booking_id=booking.id,
            expected_statuses=(BookingStatus.PENDING,),
            new_status=target_status,
            timestamp=now,
            reviewed_by_user_id=reviewer_id,
            reviewed_at=now,
            decision_note=decision_note,
            update_review_fields=True,
        )
        if not updated:
            db.rollback()
            raise InvalidBookingTransitionError(
                "Booking request has already been reviewed or cancelled."
            )

        booking_repository.append_history(
            db,
            booking_request_id=booking.id,
            previous_status=BookingStatus.PENDING,
            new_status=target_status,
            changed_by_user_id=reviewer_id,
            note=decision_note,
            timestamp=now,
        )
        db.commit()
    except InvalidBookingTransitionError:
        raise
    except Exception:
        db.rollback()
        raise

    if contractor_scope_id is not None:
        return (
            booking_repository.get_for_contractor(
                db,
                booking_id=booking.id,
                contractor_id=contractor_scope_id,
                include_history=True,
            )
            or booking
        )
    return (
        booking_repository.get_by_id(db, booking.id, include_history=True) or booking
    )


def review_booking_as_contractor(
    db: Session,
    *,
    contractor_id: uuid.UUID,
    booking_id: uuid.UUID,
    target_status: BookingStatus,
    decision_note: str | None = None,
) -> BookingRequest:
    return _review_booking(
        db,
        booking_id=booking_id,
        reviewer_id=contractor_id,
        target_status=target_status,
        decision_note=decision_note,
        contractor_scope_id=contractor_id,
    )


def review_booking_as_admin(
    db: Session,
    *,
    admin_id: uuid.UUID,
    booking_id: uuid.UUID,
    target_status: BookingStatus,
    decision_note: str | None = None,
) -> BookingRequest:
    return _review_booking(
        db,
        booking_id=booking_id,
        reviewer_id=admin_id,
        target_status=target_status,
        decision_note=decision_note,
        contractor_scope_id=None,
    )

