"""Repository for ListingImage metadata persistence."""

from __future__ import annotations

import uuid

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from backend.app.models.listing_image import ListingImage


def get_by_id(
    db: Session,
    *,
    listing_id: uuid.UUID,
    image_id: uuid.UUID,
) -> ListingImage | None:
    stmt = select(ListingImage).where(
        ListingImage.id == image_id,
        ListingImage.listing_id == listing_id,
    )
    return db.scalar(stmt)


def get_pending_deletion_by_id(
    db: Session,
    *,
    image_id: uuid.UUID,
) -> ListingImage | None:
    stmt = select(ListingImage).where(
        ListingImage.id == image_id,
        ListingImage.pending_deletion.is_(True),
    )
    return db.scalar(stmt)


def list_pending_deletions(
    db: Session,
    *,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[ListingImage], int]:
    count_stmt = (
        select(func.count())
        .select_from(ListingImage)
        .where(ListingImage.pending_deletion.is_(True))
    )
    total = int(db.scalar(count_stmt) or 0)
    offset = (page - 1) * limit
    items_stmt = (
        select(ListingImage)
        .where(ListingImage.pending_deletion.is_(True))
        .order_by(ListingImage.created_at.asc(), ListingImage.id.asc())
        .offset(offset)
        .limit(limit)
    )
    items = list(db.scalars(items_stmt).all())
    return items, total


def list_for_listing(
    db: Session,
    *,
    listing_id: uuid.UUID,
    include_pending_deletion: bool = False,
) -> list[ListingImage]:
    conditions = [ListingImage.listing_id == listing_id]
    if not include_pending_deletion:
        conditions.append(ListingImage.pending_deletion.is_(False))
    stmt = (
        select(ListingImage)
        .where(*conditions)
        .order_by(
            ListingImage.is_primary.desc(),
            ListingImage.display_order.asc(),
            ListingImage.created_at.asc(),
            ListingImage.id.asc(),
        )
    )
    return list(db.scalars(stmt).all())


def count_active_for_listing(db: Session, *, listing_id: uuid.UUID) -> int:
    stmt = (
        select(func.count())
        .select_from(ListingImage)
        .where(
            ListingImage.listing_id == listing_id,
            ListingImage.pending_deletion.is_(False),
        )
    )
    return int(db.scalar(stmt) or 0)


def next_display_order(db: Session, *, listing_id: uuid.UUID) -> int:
    stmt = select(func.max(ListingImage.display_order)).where(
        ListingImage.listing_id == listing_id,
        ListingImage.pending_deletion.is_(False),
    )
    current = db.scalar(stmt)
    return 0 if current is None else int(current) + 1


def create(
    db: Session,
    *,
    listing_id: uuid.UUID,
    storage_key: str,
    original_filename: str,
    content_type: str,
    file_size_bytes: int,
    display_order: int,
    is_primary: bool,
    created_by_user_id: uuid.UUID,
) -> ListingImage:
    image = ListingImage(
        listing_id=listing_id,
        storage_key=storage_key,
        original_filename=original_filename,
        content_type=content_type,
        file_size_bytes=file_size_bytes,
        display_order=display_order,
        is_primary=is_primary,
        pending_deletion=False,
        created_by_user_id=created_by_user_id,
    )
    db.add(image)
    db.flush()
    return image


def clear_primary(db: Session, *, listing_id: uuid.UUID) -> None:
    stmt = (
        update(ListingImage)
        .where(
            ListingImage.listing_id == listing_id,
            ListingImage.is_primary.is_(True),
        )
        .values(is_primary=False)
    )
    db.execute(stmt)
    db.flush()

