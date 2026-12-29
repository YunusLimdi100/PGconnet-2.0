"""Repository for user-scoped persistent shortlist operations."""

from __future__ import annotations

import uuid

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session, joinedload, selectinload

from backend.app.models.pg_listing import ListingStatus, PGListing
from backend.app.models.user_shortlist import UserShortlist


def get_entry(
    db: Session,
    *,
    user_id: uuid.UUID,
    listing_id: uuid.UUID,
) -> UserShortlist | None:
    """Return a user's shortlist entry with eagerly loaded listing and amenities."""
    stmt = (
        select(UserShortlist)
        .options(
            joinedload(UserShortlist.listing).selectinload(PGListing.amenity_items)
        )
        .where(
            UserShortlist.user_id == user_id,
            UserShortlist.listing_id == listing_id,
        )
    )
    return db.scalar(stmt)


def list_active_for_user(
    db: Session,
    *,
    user_id: uuid.UUID,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[UserShortlist], int]:
    """Return paginated shortlist entries whose linked listing is currently ACTIVE."""
    count_stmt = (
        select(func.count())
        .select_from(UserShortlist)
        .join(PGListing, PGListing.id == UserShortlist.listing_id)
        .where(
            UserShortlist.user_id == user_id,
            PGListing.status == ListingStatus.ACTIVE,
        )
    )
    total = int(db.scalar(count_stmt) or 0)

    offset = (page - 1) * limit
    items_stmt = (
        select(UserShortlist)
        .join(PGListing, PGListing.id == UserShortlist.listing_id)
        .options(
            joinedload(UserShortlist.listing).selectinload(PGListing.amenity_items)
        )
        .where(
            UserShortlist.user_id == user_id,
            PGListing.status == ListingStatus.ACTIVE,
        )
        .order_by(UserShortlist.created_at.desc(), UserShortlist.id.asc())
        .offset(offset)
        .limit(limit)
    )
    items = list(db.scalars(items_stmt).unique().all())
    return items, total


def create_entry(
    db: Session,
    *,
    user_id: uuid.UUID,
    listing_id: uuid.UUID,
) -> UserShortlist:
    """Stage a new UserShortlist row (caller handles IntegrityError and commit)."""
    entry = UserShortlist(user_id=user_id, listing_id=listing_id)
    db.add(entry)
    db.flush()
    return entry


def delete_entry(
    db: Session,
    *,
    user_id: uuid.UUID,
    listing_id: uuid.UUID,
) -> bool:
    """Delete a user-scoped shortlist entry; return True if a row was removed."""
    stmt = delete(UserShortlist).where(
        UserShortlist.user_id == user_id,
        UserShortlist.listing_id == listing_id,
    )
    result = db.execute(stmt)
    return int(result.rowcount or 0) > 0

