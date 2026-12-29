"""Repository for ContractorListingAssignment and contractor-scoped listings."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session, selectinload

from backend.app.models.contractor_assignment import ContractorListingAssignment
from backend.app.models.pg_listing import PGListing


def get_assignment_by_id(
    db: Session, assignment_id: uuid.UUID
) -> ContractorListingAssignment | None:
    return db.get(ContractorListingAssignment, assignment_id)


def is_contractor_assigned(
    db: Session,
    *,
    contractor_id: uuid.UUID,
    listing_id: uuid.UUID,
) -> bool:
    stmt = select(ContractorListingAssignment.id).where(
        ContractorListingAssignment.contractor_id == contractor_id,
        ContractorListingAssignment.listing_id == listing_id,
    )
    return db.scalar(stmt) is not None


def list_assignments(
    db: Session,
    *,
    contractor_id: uuid.UUID | None = None,
    listing_id: uuid.UUID | None = None,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[ContractorListingAssignment], int]:
    conditions: list[Any] = []
    if contractor_id is not None:
        conditions.append(ContractorListingAssignment.contractor_id == contractor_id)
    if listing_id is not None:
        conditions.append(ContractorListingAssignment.listing_id == listing_id)

    count_stmt = (
        select(func.count()).select_from(ContractorListingAssignment).where(*conditions)
    )
    total = int(db.scalar(count_stmt) or 0)

    offset = (page - 1) * limit
    items_stmt = (
        select(ContractorListingAssignment)
        .where(*conditions)
        .order_by(
            ContractorListingAssignment.assigned_at.desc(),
            ContractorListingAssignment.id.asc(),
        )
        .offset(offset)
        .limit(limit)
    )
    items = list(db.scalars(items_stmt).all())
    return items, total


def create_assignment(
    db: Session,
    *,
    contractor_id: uuid.UUID,
    listing_id: uuid.UUID,
    assigned_by_user_id: uuid.UUID,
) -> ContractorListingAssignment:
    assignment = ContractorListingAssignment(
        contractor_id=contractor_id,
        listing_id=listing_id,
        assigned_by_user_id=assigned_by_user_id,
    )
    db.add(assignment)
    db.flush()
    return assignment


def delete_assignment(db: Session, assignment_id: uuid.UUID) -> bool:
    stmt = delete(ContractorListingAssignment).where(
        ContractorListingAssignment.id == assignment_id
    )
    result = db.execute(stmt)
    return int(result.rowcount or 0) > 0


def list_assigned_listings(
    db: Session,
    *,
    contractor_id: uuid.UUID,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[PGListing], int]:
    count_stmt = (
        select(func.count())
        .select_from(PGListing)
        .join(
            ContractorListingAssignment,
            ContractorListingAssignment.listing_id == PGListing.id,
        )
        .where(ContractorListingAssignment.contractor_id == contractor_id)
    )
    total = int(db.scalar(count_stmt) or 0)

    offset = (page - 1) * limit
    items_stmt = (
        select(PGListing)
        .join(
            ContractorListingAssignment,
            ContractorListingAssignment.listing_id == PGListing.id,
        )
        .options(selectinload(PGListing.amenity_items))
        .where(ContractorListingAssignment.contractor_id == contractor_id)
        .order_by(PGListing.updated_at.desc(), PGListing.id.asc())
        .offset(offset)
        .limit(limit)
    )
    items = list(db.scalars(items_stmt).unique().all())
    return items, total


def get_assigned_listing(
    db: Session,
    *,
    contractor_id: uuid.UUID,
    listing_id: uuid.UUID,
) -> PGListing | None:
    stmt = (
        select(PGListing)
        .join(
            ContractorListingAssignment,
            ContractorListingAssignment.listing_id == PGListing.id,
        )
        .options(selectinload(PGListing.amenity_items))
        .where(
            ContractorListingAssignment.contractor_id == contractor_id,
            PGListing.id == listing_id,
        )
    )
    return db.scalar(stmt)

