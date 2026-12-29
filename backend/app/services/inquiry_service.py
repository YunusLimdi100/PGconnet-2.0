"""Business logic and transactional lifecycle for consent-bound PG inquiries."""

from __future__ import annotations

import math
import uuid

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.db.base import utc_now
from backend.app.models.listing_inquiry import InquiryStatus, ListingInquiry
from backend.app.repositories import inquiry_repository, listing_repository

# Allowed transition matrices:
# - Provider: new -> contacted, new -> closed, contacted -> closed
# - Student:  new -> withdrawn, contacted -> withdrawn
# - Terminal: closed, withdrawn
_PROVIDER_ALLOWED_FROM: dict[InquiryStatus, tuple[InquiryStatus, ...]] = {
    InquiryStatus.CONTACTED: (InquiryStatus.NEW,),
    InquiryStatus.CLOSED: (InquiryStatus.NEW, InquiryStatus.CONTACTED),
}
_STUDENT_WITHDRAW_FROM: tuple[InquiryStatus, ...] = (
    InquiryStatus.NEW,
    InquiryStatus.CONTACTED,
)


class InquiryError(Exception):
    """Base domain error for listing inquiry operations."""


class InquiryListingNotFoundError(InquiryError):
    """Raised when the target listing does not exist or is not active."""


class InquiryNotFoundError(InquiryError):
    """Raised when an inquiry is missing or outside the caller's scope."""


class DuplicateInquiryError(InquiryError):
    """Raised when the student already has an active inquiry for this listing."""


class InvalidInquiryTransitionError(InquiryError):
    """Raised when a requested status transition is disallowed or lost a race."""


class SelfInquiryForbiddenError(InquiryError):
    """Raised when a user tries to submit an inquiry on their own listing."""


class InquiryProviderUnavailableError(InquiryError):
    """Raised when an active listing has no owning provider to receive inquiries."""


def create_inquiry(
    db: Session,
    *,
    user_id: uuid.UUID,
    listing_id: uuid.UUID,
    contact_name: str,
    contact_phone: str,
    contact_email: str,
    message: str | None,
) -> ListingInquiry:
    """Create a consent-bound inquiry snapshot for an active listing."""
    listing = listing_repository.get_active_by_id(db, listing_id)
    if listing is None:
        raise InquiryListingNotFoundError("Listing not found.")

    if listing.owner_user_id is None:
        raise InquiryProviderUnavailableError(
            "Inquiries are temporarily unavailable for this listing because no property provider is linked yet."
        )

    if listing.owner_user_id == user_id:
        raise SelfInquiryForbiddenError(
            "You cannot submit an inquiry for your own listing."
        )

    now = utc_now()
    try:
        inquiry = inquiry_repository.create_inquiry(
            db,
            user_id=user_id,
            listing_id=listing_id,
            contact_name=contact_name,
            contact_phone=contact_phone,
            contact_email=contact_email,
            message=message,
            timestamp=now,
        )
        inquiry_repository.append_history(
            db,
            inquiry_id=inquiry.id,
            previous_status=None,
            new_status=InquiryStatus.NEW,
            changed_by_user_id=user_id,
            note=None,
            timestamp=now,
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise DuplicateInquiryError(
            "You already have an active inquiry for this listing."
        ) from exc
    except Exception:
        db.rollback()
        raise

    return (
        inquiry_repository.get_for_user(
            db,
            inquiry_id=inquiry.id,
            user_id=user_id,
            include_history=True,
        )
        or inquiry
    )


def list_user_inquiries(
    db: Session,
    *,
    user_id: uuid.UUID,
    status_filter: InquiryStatus | None = None,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[ListingInquiry], int, int]:
    items, total = inquiry_repository.list_for_user(
        db,
        user_id=user_id,
        status_filter=status_filter,
        page=page,
        limit=limit,
    )
    return items, total, (math.ceil(total / limit) if total > 0 else 0)


def get_user_inquiry(
    db: Session,
    *,
    user_id: uuid.UUID,
    inquiry_id: uuid.UUID,
) -> ListingInquiry:
    inquiry = inquiry_repository.get_for_user(
        db,
        inquiry_id=inquiry_id,
        user_id=user_id,
        include_history=True,
    )
    if inquiry is None:
        raise InquiryNotFoundError("Inquiry not found.")
    return inquiry


def withdraw_user_inquiry(
    db: Session,
    *,
    user_id: uuid.UUID,
    inquiry_id: uuid.UUID,
    note: str | None = None,
) -> ListingInquiry:
    """Withdraw a student's own active ('new' or 'contacted') inquiry."""
    inquiry = inquiry_repository.get_for_user(
        db,
        inquiry_id=inquiry_id,
        user_id=user_id,
        for_update=True,
        include_history=False,
    )
    if inquiry is None:
        raise InquiryNotFoundError("Inquiry not found.")

    previous_status = inquiry.status
    if previous_status not in _STUDENT_WITHDRAW_FROM:
        raise InvalidInquiryTransitionError(
            f"Cannot withdraw an inquiry with status '{previous_status.value}'."
        )

    now = utc_now()
    try:
        updated = inquiry_repository.atomic_transition_status(
            db,
            inquiry_id=inquiry.id,
            expected_statuses=(previous_status,),
            new_status=InquiryStatus.WITHDRAWN,
            timestamp=now,
        )
        if not updated:
            db.rollback()
            raise InvalidInquiryTransitionError("Inquiry status has already changed.")

        inquiry_repository.append_history(
            db,
            inquiry_id=inquiry.id,
            previous_status=previous_status,
            new_status=InquiryStatus.WITHDRAWN,
            changed_by_user_id=user_id,
            note=note,
            timestamp=now,
        )
        db.commit()
    except InvalidInquiryTransitionError:
        raise
    except Exception:
        db.rollback()
        raise

    return (
        inquiry_repository.get_for_user(
            db,
            inquiry_id=inquiry.id,
            user_id=user_id,
            include_history=True,
        )
        or inquiry
    )


def list_provider_inquiries(
    db: Session,
    *,
    owner_user_id: uuid.UUID,
    listing_id: uuid.UUID | None = None,
    status_filter: InquiryStatus | None = None,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[ListingInquiry], int, int]:
    items, total = inquiry_repository.list_for_provider(
        db,
        owner_user_id=owner_user_id,
        listing_id=listing_id,
        status_filter=status_filter,
        page=page,
        limit=limit,
    )
    return items, total, (math.ceil(total / limit) if total > 0 else 0)


def get_provider_inquiry(
    db: Session,
    *,
    owner_user_id: uuid.UUID,
    inquiry_id: uuid.UUID,
) -> ListingInquiry:
    inquiry = inquiry_repository.get_for_provider(
        db,
        inquiry_id=inquiry_id,
        owner_user_id=owner_user_id,
        include_history=True,
    )
    if inquiry is None:
        raise InquiryNotFoundError("Inquiry not found.")
    return inquiry


def update_provider_inquiry_status(
    db: Session,
    *,
    owner_user_id: uuid.UUID,
    inquiry_id: uuid.UUID,
    target_status: InquiryStatus,
    note: str | None = None,
) -> ListingInquiry:
    """Transition an inquiry on a provider-owned listing atomically."""
    allowed_from = _PROVIDER_ALLOWED_FROM.get(target_status)
    if allowed_from is None:
        raise InvalidInquiryTransitionError(
            f"Providers cannot transition inquiries to '{target_status.value}'."
        )

    inquiry = inquiry_repository.get_for_provider(
        db,
        inquiry_id=inquiry_id,
        owner_user_id=owner_user_id,
        for_update=True,
        include_history=False,
    )
    if inquiry is None:
        raise InquiryNotFoundError("Inquiry not found.")

    previous_status = inquiry.status
    if previous_status not in allowed_from:
        raise InvalidInquiryTransitionError(
            f"Cannot transition inquiry from '{previous_status.value}' to '{target_status.value}'."
        )

    now = utc_now()
    try:
        updated = inquiry_repository.atomic_transition_status(
            db,
            inquiry_id=inquiry.id,
            expected_statuses=(previous_status,),
            new_status=target_status,
            timestamp=now,
        )
        if not updated:
            db.rollback()
            raise InvalidInquiryTransitionError("Inquiry status has already changed.")

        inquiry_repository.append_history(
            db,
            inquiry_id=inquiry.id,
            previous_status=previous_status,
            new_status=target_status,
            changed_by_user_id=owner_user_id,
            note=note,
            timestamp=now,
        )
        db.commit()
    except InvalidInquiryTransitionError:
        raise
    except Exception:
        db.rollback()
        raise

    return (
        inquiry_repository.get_for_provider(
            db,
            inquiry_id=inquiry.id,
            owner_user_id=owner_user_id,
            include_history=True,
        )
        or inquiry
    )

