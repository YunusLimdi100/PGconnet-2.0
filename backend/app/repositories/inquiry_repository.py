"""Repository for ListingInquiry and InquiryStatusHistory persistence."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session, joinedload, selectinload

from backend.app.models.listing_inquiry import (
    InquiryStatus,
    InquiryStatusHistory,
    ListingInquiry,
)
from backend.app.models.pg_listing import PGListing


def create_inquiry(
    db: Session,
    *,
    user_id: uuid.UUID,
    listing_id: uuid.UUID,
    contact_name: str,
    contact_phone: str,
    contact_email: str,
    message: str | None,
    timestamp: datetime,
) -> ListingInquiry:
    inquiry = ListingInquiry(
        user_id=user_id,
        listing_id=listing_id,
        status=InquiryStatus.NEW,
        contact_name=contact_name,
        contact_phone=contact_phone,
        contact_email=contact_email,
        message=message,
        contact_shared_at=timestamp,
        created_at=timestamp,
        updated_at=timestamp,
    )
    db.add(inquiry)
    db.flush()
    return inquiry


def append_history(
    db: Session,
    *,
    inquiry_id: uuid.UUID,
    previous_status: InquiryStatus | None,
    new_status: InquiryStatus,
    changed_by_user_id: uuid.UUID,
    note: str | None = None,
    timestamp: datetime,
) -> InquiryStatusHistory:
    entry = InquiryStatusHistory(
        inquiry_id=inquiry_id,
        previous_status=previous_status,
        new_status=new_status,
        changed_by_user_id=changed_by_user_id,
        note=note,
        created_at=timestamp,
    )
    db.add(entry)
    db.flush()
    return entry


def get_for_user(
    db: Session,
    *,
    inquiry_id: uuid.UUID,
    user_id: uuid.UUID,
    for_update: bool = False,
    include_history: bool = True,
) -> ListingInquiry | None:
    opts = [joinedload(ListingInquiry.listing)]
    if include_history:
        opts.append(selectinload(ListingInquiry.history_items))
    stmt = (
        select(ListingInquiry)
        .options(*opts)
        .where(
            ListingInquiry.id == inquiry_id,
            ListingInquiry.user_id == user_id,
        )
    )
    if for_update:
        # Restrict row locking to listing_inquiries so PostgreSQL does not reject
        # FOR UPDATE against the LEFT OUTER JOIN emitted by joinedload(listing).
        stmt = stmt.with_for_update(of=ListingInquiry)
    return db.scalar(stmt)


def get_for_provider(
    db: Session,
    *,
    inquiry_id: uuid.UUID,
    owner_user_id: uuid.UUID,
    for_update: bool = False,
    include_history: bool = True,
) -> ListingInquiry | None:
    opts = [joinedload(ListingInquiry.listing)]
    if include_history:
        opts.append(selectinload(ListingInquiry.history_items))
    stmt = (
        select(ListingInquiry)
        .join(PGListing, PGListing.id == ListingInquiry.listing_id)
        .options(*opts)
        .where(
            ListingInquiry.id == inquiry_id,
            PGListing.owner_user_id == owner_user_id,
        )
    )
    if for_update:
        # Restrict row locking to listing_inquiries so PostgreSQL does not reject
        # FOR UPDATE against the LEFT OUTER JOIN emitted by joinedload(listing).
        stmt = stmt.with_for_update(of=ListingInquiry)
    return db.scalar(stmt)


def _list_paginated(
    db: Session,
    *,
    base_conditions: list[Any],
    join_listing: bool = False,
    listing_id: uuid.UUID | None = None,
    status_filter: InquiryStatus | None = None,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[ListingInquiry], int]:
    conditions = list(base_conditions)
    if listing_id is not None:
        conditions.append(ListingInquiry.listing_id == listing_id)
    if status_filter is not None:
        conditions.append(ListingInquiry.status == status_filter)

    count_stmt = select(func.count()).select_from(ListingInquiry)
    items_stmt = select(ListingInquiry).options(joinedload(ListingInquiry.listing))

    if join_listing:
        count_stmt = count_stmt.join(
            PGListing, PGListing.id == ListingInquiry.listing_id
        )
        items_stmt = items_stmt.join(
            PGListing, PGListing.id == ListingInquiry.listing_id
        )

    total = int(db.scalar(count_stmt.where(*conditions)) or 0)
    offset = (page - 1) * limit
    items_stmt = (
        items_stmt.where(*conditions)
        .order_by(ListingInquiry.created_at.desc(), ListingInquiry.id.asc())
        .offset(offset)
        .limit(limit)
    )
    items = list(db.scalars(items_stmt).unique().all())
    return items, total


def list_for_user(
    db: Session,
    *,
    user_id: uuid.UUID,
    status_filter: InquiryStatus | None = None,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[ListingInquiry], int]:
    return _list_paginated(
        db,
        base_conditions=[ListingInquiry.user_id == user_id],
        status_filter=status_filter,
        page=page,
        limit=limit,
    )


def list_for_provider(
    db: Session,
    *,
    owner_user_id: uuid.UUID,
    listing_id: uuid.UUID | None = None,
    status_filter: InquiryStatus | None = None,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[ListingInquiry], int]:
    return _list_paginated(
        db,
        base_conditions=[PGListing.owner_user_id == owner_user_id],
        join_listing=True,
        listing_id=listing_id,
        status_filter=status_filter,
        page=page,
        limit=limit,
    )


def atomic_transition_status(
    db: Session,
    *,
    inquiry_id: uuid.UUID,
    expected_statuses: tuple[InquiryStatus, ...],
    new_status: InquiryStatus,
    timestamp: datetime,
) -> bool:
    """Atomically transition inquiry status only if current DB status matches."""
    stmt = (
        update(ListingInquiry)
        .where(
            ListingInquiry.id == inquiry_id,
            ListingInquiry.status.in_(expected_statuses),
        )
        .values(
            status=new_status,
            updated_at=timestamp,
        )
    )
    result = db.execute(stmt)
    return int(result.rowcount or 0) == 1

