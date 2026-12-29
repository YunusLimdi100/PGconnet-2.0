"""Business logic service for user shortlist operations."""

from __future__ import annotations

import math
import uuid

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.models.user_shortlist import UserShortlist
from backend.app.repositories import listing_repository, shortlist_repository


class ShortlistError(Exception):
    """Base domain error for shortlist operations."""


class ShortlistListingNotFoundError(ShortlistError):
    """Raised when the target listing does not exist or is not active."""


class AlreadyShortlistedError(ShortlistError):
    """Raised when the listing is already present in the user's shortlist."""


class ShortlistEntryNotFoundError(ShortlistError):
    """Raised when attempting to remove a listing not in the user's shortlist."""


def list_user_shortlist(
    db: Session,
    *,
    user_id: uuid.UUID,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[UserShortlist], int, int]:
    """Return `(entries, total, total_pages)` of active shortlisted listings."""
    items, total = shortlist_repository.list_active_for_user(
        db,
        user_id=user_id,
        page=page,
        limit=limit,
    )
    total_pages = math.ceil(total / limit) if total > 0 else 0
    return items, total, total_pages


def add_to_shortlist(
    db: Session,
    *,
    user_id: uuid.UUID,
    listing_id: uuid.UUID,
) -> UserShortlist:
    """Add an active listing to the authenticated user's shortlist.

    Relies on the database unique constraint `(user_id, listing_id)` to stay
    safe under concurrent duplicate requests.
    """
    listing = listing_repository.get_active_by_id(db, listing_id)
    if listing is None:
        raise ShortlistListingNotFoundError("Listing not found.")

    try:
        entry = shortlist_repository.create_entry(
            db,
            user_id=user_id,
            listing_id=listing_id,
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise AlreadyShortlistedError(
            "Listing is already in your shortlist."
        ) from exc
    except Exception:
        db.rollback()
        raise

    loaded = shortlist_repository.get_entry(
        db,
        user_id=user_id,
        listing_id=listing_id,
    )
    return loaded if loaded is not None else entry


def remove_from_shortlist(
    db: Session,
    *,
    user_id: uuid.UUID,
    listing_id: uuid.UUID,
) -> None:
    """Remove a listing strictly from the authenticated user's own shortlist."""
    try:
        removed = shortlist_repository.delete_entry(
            db,
            user_id=user_id,
            listing_id=listing_id,
        )
        if not removed:
            db.rollback()
            raise ShortlistEntryNotFoundError("Listing is not in your shortlist.")
        db.commit()
    except ShortlistEntryNotFoundError:
        raise
    except Exception:
        db.rollback()
        raise

