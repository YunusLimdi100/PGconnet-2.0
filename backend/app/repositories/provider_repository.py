"""Repository for provider-owned PGListing persistence operations."""

from __future__ import annotations

import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from backend.app.models.listing_inquiry import InquiryStatus, ListingInquiry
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


def count_listings_by_status(
    db: Session,
    *,
    owner_user_id: uuid.UUID,
) -> dict[ListingStatus, int]:
    """Aggregate owned listing counts grouped by lifecycle status."""
    stmt = (
        select(PGListing.status, func.count())
        .where(PGListing.owner_user_id == owner_user_id)
        .group_by(PGListing.status)
    )
    rows = db.execute(stmt).all()
    return {status_val: int(cnt) for status_val, cnt in rows}


def count_inquiries_by_status(
    db: Session,
    *,
    owner_user_id: uuid.UUID,
) -> dict[InquiryStatus, int]:
    """Aggregate inquiry counts grouped by status for listings owned by `owner_user_id`."""
    stmt = (
        select(ListingInquiry.status, func.count())
        .join(PGListing, PGListing.id == ListingInquiry.listing_id)
        .where(PGListing.owner_user_id == owner_user_id)
        .group_by(ListingInquiry.status)
    )
    rows = db.execute(stmt).all()
    return {status_val: int(cnt) for status_val, cnt in rows}


def list_recent_inquiries(
    db: Session,
    *,
    owner_user_id: uuid.UUID,
    limit: int = 5,
) -> list[dict[str, object]]:
    """Return latest inquiry summaries for owned listings without fetching phone/email/message."""
    stmt = (
        select(
            ListingInquiry.id.label("id"),
            ListingInquiry.listing_id.label("listing_id"),
            ListingInquiry.status.label("status"),
            ListingInquiry.contact_name.label("contact_name"),
            ListingInquiry.created_at.label("created_at"),
            PGListing.id.label("listing_pk"),
            PGListing.title.label("listing_title"),
            PGListing.city.label("listing_city"),
            PGListing.room_type.label("listing_room_type"),
            PGListing.status.label("listing_status"),
            PGListing.image_url.label("listing_image_url"),
        )
        .join(PGListing, PGListing.id == ListingInquiry.listing_id)
        .where(PGListing.owner_user_id == owner_user_id)
        .order_by(ListingInquiry.created_at.desc(), ListingInquiry.id.asc())
        .limit(limit)
    )
    rows = db.execute(stmt).mappings().all()
    return [
        {
            "id": row["id"],
            "listing_id": row["listing_id"],
            "status": row["status"],
            "contact_name": row["contact_name"],
            "created_at": row["created_at"],
            "listing": {
                "id": row["listing_pk"],
                "title": row["listing_title"],
                "city": row["listing_city"],
                "room_type": row["listing_room_type"],
                "status": row["listing_status"],
                "image_url": row["listing_image_url"],
            },
        }
        for row in rows
    ]

