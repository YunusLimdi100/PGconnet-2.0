"""Business logic for contractor listing assignments and assigned-listing edits."""

from __future__ import annotations

import math
import uuid
from typing import Any

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.models.contractor_assignment import ContractorListingAssignment
from backend.app.models.pg_listing import PGListing
from backend.app.models.user import UserRole, UserStatus
from backend.app.repositories import (
    contractor_repository,
    listing_repository,
    user_repository,
)
from backend.app.schemas.contractor import ContractorListingUpdate

_NON_NULLABLE_CONTRACTOR_FIELDS = frozenset(
    {
        "title",
        "city",
        "discount_percent",
        "room_type",
        "amenities",
        "gender_preference",
        "veg_only",
    }
)


class ContractorError(Exception):
    """Base domain error for contractor operations."""


class ContractorNotFoundError(ContractorError):
    """Raised when the target contractor user does not exist."""


class InvalidContractorRoleError(ContractorError):
    """Raised when attempting to assign a non-contractor or disabled account."""


class AssignmentListingNotFoundError(ContractorError):
    """Raised when the target listing does not exist or is not assigned."""


class DuplicateAssignmentError(ContractorError):
    """Raised when a contractor is already assigned to a listing."""


class AssignmentNotFoundError(ContractorError):
    """Raised when an assignment ID does not exist."""


class InvalidContractorUpdateError(ContractorError):
    """Raised when a contractor attempts to set a non-nullable field to null."""


def create_assignment(
    db: Session,
    *,
    contractor_id: uuid.UUID,
    listing_id: uuid.UUID,
    assigned_by_user_id: uuid.UUID,
) -> ContractorListingAssignment:
    """Assign an existing listing to an active account holding role=CONTRACTOR."""
    contractor = user_repository.get_by_id(db, contractor_id)
    if contractor is None:
        raise ContractorNotFoundError("Contractor account not found.")
    if contractor.role != UserRole.CONTRACTOR:
        raise InvalidContractorRoleError(
            "Only accounts with the 'contractor' role can be assigned to listings."
        )
    if contractor.status != UserStatus.ACTIVE:
        raise InvalidContractorRoleError(
            "Cannot assign a disabled contractor account."
        )

    listing = listing_repository.get_by_id(db, listing_id)
    if listing is None:
        raise AssignmentListingNotFoundError("Listing not found.")

    try:
        assignment = contractor_repository.create_assignment(
            db,
            contractor_id=contractor_id,
            listing_id=listing_id,
            assigned_by_user_id=assigned_by_user_id,
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise DuplicateAssignmentError(
            "Contractor is already assigned to this listing."
        ) from exc
    except Exception:
        db.rollback()
        raise

    db.refresh(assignment)
    return assignment


def remove_assignment(db: Session, *, assignment_id: uuid.UUID) -> None:
    """Remove an assignment without touching the listing or its booking history."""
    try:
        removed = contractor_repository.delete_assignment(db, assignment_id)
        if not removed:
            db.rollback()
            raise AssignmentNotFoundError("Contractor assignment not found.")
        db.commit()
    except AssignmentNotFoundError:
        raise
    except Exception:
        db.rollback()
        raise


def list_assignments(
    db: Session,
    *,
    contractor_id: uuid.UUID | None = None,
    listing_id: uuid.UUID | None = None,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[ContractorListingAssignment], int, int]:
    items, total = contractor_repository.list_assignments(
        db,
        contractor_id=contractor_id,
        listing_id=listing_id,
        page=page,
        limit=limit,
    )
    total_pages = math.ceil(total / limit) if total > 0 else 0
    return items, total, total_pages


def list_contractor_listings(
    db: Session,
    *,
    contractor_id: uuid.UUID,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[PGListing], int, int]:
    items, total = contractor_repository.list_assigned_listings(
        db,
        contractor_id=contractor_id,
        page=page,
        limit=limit,
    )
    total_pages = math.ceil(total / limit) if total > 0 else 0
    return items, total, total_pages


def update_contractor_listing(
    db: Session,
    *,
    contractor_id: uuid.UUID,
    listing_id: uuid.UUID,
    payload: ContractorListingUpdate,
) -> PGListing:
    """Update permitted business fields on a listing assigned to this contractor."""
    listing = contractor_repository.get_assigned_listing(
        db,
        contractor_id=contractor_id,
        listing_id=listing_id,
    )
    if listing is None:
        raise AssignmentListingNotFoundError("Listing not found.")

    updates: dict[str, Any] = payload.model_dump(exclude_unset=True)
    for field in _NON_NULLABLE_CONTRACTOR_FIELDS:
        if field in updates and updates[field] is None:
            raise InvalidContractorUpdateError(f"Field '{field}' cannot be null.")

    new_amenities = updates.pop("amenities", None)

    try:
        for key, value in updates.items():
            setattr(listing, key, value)
        if new_amenities is not None:
            listing_repository.replace_amenities(db, listing, new_amenities)
        db.commit()
    except Exception:
        db.rollback()
        raise

    return (
        contractor_repository.get_assigned_listing(
            db,
            contractor_id=contractor_id,
            listing_id=listing_id,
        )
        or listing
    )

