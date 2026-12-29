"""Repository for BookingRequest and BookingStatusHistory persistence."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session, joinedload, selectinload

from backend.app.models.booking_request import (
    BookingRequest,
    BookingStatus,
    BookingStatusHistory,
)
from backend.app.models.contractor_assignment import ContractorListingAssignment


def create_booking(
    db: Session,
    *,
    user_id: uuid.UUID,
    listing_id: uuid.UUID,
    move_in_date: date,
) -> BookingRequest:
    booking = BookingRequest(
        user_id=user_id,
        listing_id=listing_id,
        move_in_date=move_in_date,
        status=BookingStatus.PENDING,
    )
    db.add(booking)
    db.flush()
    return booking


def append_history(
    db: Session,
    *,
    booking_request_id: uuid.UUID,
    previous_status: BookingStatus | None,
    new_status: BookingStatus,
    changed_by_user_id: uuid.UUID,
    note: str | None = None,
    timestamp: datetime,
) -> BookingStatusHistory:
    entry = BookingStatusHistory(
        booking_request_id=booking_request_id,
        previous_status=previous_status,
        new_status=new_status,
        changed_by_user_id=changed_by_user_id,
        note=note,
        created_at=timestamp,
    )
    db.add(entry)
    db.flush()
    return entry


def get_by_id(
    db: Session,
    booking_id: uuid.UUID,
    *,
    for_update: bool = False,
    include_history: bool = False,
) -> BookingRequest | None:
    opts = [joinedload(BookingRequest.listing)]
    if include_history:
        opts.append(selectinload(BookingRequest.history_items))
    stmt = select(BookingRequest).options(*opts).where(BookingRequest.id == booking_id)
    if for_update:
        stmt = stmt.with_for_update()
    return db.scalar(stmt)


def get_for_user(
    db: Session,
    *,
    booking_id: uuid.UUID,
    user_id: uuid.UUID,
    for_update: bool = False,
    include_history: bool = True,
) -> BookingRequest | None:
    opts = [joinedload(BookingRequest.listing)]
    if include_history:
        opts.append(selectinload(BookingRequest.history_items))
    stmt = (
        select(BookingRequest)
        .options(*opts)
        .where(
            BookingRequest.id == booking_id,
            BookingRequest.user_id == user_id,
        )
    )
    if for_update:
        stmt = stmt.with_for_update()
    return db.scalar(stmt)


def get_for_contractor(
    db: Session,
    *,
    booking_id: uuid.UUID,
    contractor_id: uuid.UUID,
    for_update: bool = False,
    include_history: bool = True,
) -> BookingRequest | None:
    opts = [joinedload(BookingRequest.listing)]
    if include_history:
        opts.append(selectinload(BookingRequest.history_items))
    stmt = (
        select(BookingRequest)
        .join(
            ContractorListingAssignment,
            ContractorListingAssignment.listing_id == BookingRequest.listing_id,
        )
        .options(*opts)
        .where(
            BookingRequest.id == booking_id,
            ContractorListingAssignment.contractor_id == contractor_id,
        )
    )
    if for_update:
        stmt = stmt.with_for_update()
    return db.scalar(stmt)


def _list_paginated(
    db: Session,
    *,
    base_conditions: list[Any],
    join_contractor: bool = False,
    status_filter: BookingStatus | None = None,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[BookingRequest], int]:
    conditions = list(base_conditions)
    if status_filter is not None:
        conditions.append(BookingRequest.status == status_filter)

    count_stmt = select(func.count()).select_from(BookingRequest)
    items_stmt = select(BookingRequest).options(joinedload(BookingRequest.listing))

    if join_contractor:
        count_stmt = count_stmt.join(
            ContractorListingAssignment,
            ContractorListingAssignment.listing_id == BookingRequest.listing_id,
        )
        items_stmt = items_stmt.join(
            ContractorListingAssignment,
            ContractorListingAssignment.listing_id == BookingRequest.listing_id,
        )

    total = int(db.scalar(count_stmt.where(*conditions)) or 0)
    offset = (page - 1) * limit
    items_stmt = (
        items_stmt.where(*conditions)
        .order_by(BookingRequest.created_at.desc(), BookingRequest.id.asc())
        .offset(offset)
        .limit(limit)
    )
    items = list(db.scalars(items_stmt).unique().all())
    return items, total


def list_for_user(
    db: Session,
    *,
    user_id: uuid.UUID,
    status_filter: BookingStatus | None = None,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[BookingRequest], int]:
    return _list_paginated(
        db,
        base_conditions=[BookingRequest.user_id == user_id],
        status_filter=status_filter,
        page=page,
        limit=limit,
    )


def list_for_contractor(
    db: Session,
    *,
    contractor_id: uuid.UUID,
    status_filter: BookingStatus | None = None,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[BookingRequest], int]:
    return _list_paginated(
        db,
        base_conditions=[ContractorListingAssignment.contractor_id == contractor_id],
        join_contractor=True,
        status_filter=status_filter,
        page=page,
        limit=limit,
    )


def list_all(
    db: Session,
    *,
    status_filter: BookingStatus | None = None,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[BookingRequest], int]:
    return _list_paginated(
        db,
        base_conditions=[],
        status_filter=status_filter,
        page=page,
        limit=limit,
    )


def atomic_transition_status(
    db: Session,
    *,
    booking_id: uuid.UUID,
    expected_statuses: tuple[BookingStatus, ...],
    new_status: BookingStatus,
    timestamp: datetime,
    reviewed_by_user_id: uuid.UUID | None = None,
    reviewed_at: datetime | None = None,
    decision_note: str | None = None,
    update_review_fields: bool = False,
) -> bool:
    """Atomically transition status only if the current DB row still matches.

    Prevents concurrent reviewers or racing cancellation/approval requests
    from both succeeding on the same booking request.
    """
    values: dict[str, Any] = {
        "status": new_status,
        "updated_at": timestamp,
    }
    if update_review_fields:
        values["reviewed_by_user_id"] = reviewed_by_user_id
        values["reviewed_at"] = reviewed_at
        values["decision_note"] = decision_note

    stmt = (
        update(BookingRequest)
        .where(
            BookingRequest.id == booking_id,
            BookingRequest.status.in_(expected_statuses),
        )
        .values(**values)
    )
    result = db.execute(stmt)
    return int(result.rowcount or 0) == 1

