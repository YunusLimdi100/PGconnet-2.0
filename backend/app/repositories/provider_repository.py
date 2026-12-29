"""Repository for provider-owned PGListing persistence operations."""

from __future__ import annotations

import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from backend.app.models.pg_listing import ListingStatus, PGListing


def get_owned_listing(
    db: Session,
    *,
    owner_user_id: uuid.UUID,
    listing_id: uuid.UUID,
    for_update: bool = False,
) -> PGListing | None:
    """Return a listing only if it is explicitly owned by `owner_user_id`."""
    stmt = (
        select(PGListing)
        .options(selectinload(PGListing.amenity_items))
        .where(
            PGListing.id == listing_id,
            PGListing.owner_user_id == owner_user_id,
        )
    )
    if for_update:
        stmt = stmt.with_for_update()
    return db.scalar(stmt)


def list_owned_listings(
    db: Session,
    *,
    owner_user_id: uuid.UUID,
    status_filter: ListingStatus | None = None,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[PGListing], int]:
    """Return paginated listings strictly owned by `owner_user_id`."""
    conditions = [PGListing.owner_user_id == owner_user_id]
    if status_filter is not None:
        conditions.append(PGListing.status == status_filter)

    count_stmt = select(func.count()).select_from(PGListing).where(*conditions)
    total = int(db.scalar(count_stmt) or 0)

    offset = (page - 1) * limit
    items_stmt = (
        select(PGListing)
        .options(selectinload(PGListing.amenity_items))
        .where(*conditions)
        .order_by(PGListing.updated_at.desc(), PGListing.id.asc())
        .offset(offset)
        .limit(limit)
    )
    items = list(db.scalars(items_stmt).all())
    return items, total

