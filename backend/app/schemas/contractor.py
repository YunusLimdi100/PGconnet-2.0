"""Pydantic v2 schemas for contractor assignments and contractor listing views."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from backend.app.models.pg_listing import GenderPreference, ListingStatus, RoomType
from backend.app.schemas.listing import (
    PGListingPublic,
    normalize_amenities,
    validate_image_url,
)


class ContractorAssignmentCreate(BaseModel):
    """Admin payload assigning an existing listing to an active contractor."""

    model_config = ConfigDict(extra="forbid")

    contractor_id: uuid.UUID
    listing_id: uuid.UUID


class ContractorAssignmentResponse(BaseModel):
    """Contractor-to-listing assignment representation."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    contractor_id: uuid.UUID
    listing_id: uuid.UUID
    assigned_at: datetime
    assigned_by_user_id: uuid.UUID | None = None


class ContractorAssignmentListResponse(BaseModel):
    """Paginated contractor assignments list."""

    items: list[ContractorAssignmentResponse]
    total: int
    page: int
    limit: int
    total_pages: int


class ContractorListingUpdate(BaseModel):
    """Permitted business-field edits for an assigned contractor.

    Excludes `status`, `rating`, ownership/assignment fields, `created_by_user_id`,
    and internal administrative metadata.
    """

    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, min_length=1, max_length=160)
    city: str | None = Field(default=None, min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=2000)
    price: Decimal | None = Field(default=None, ge=0, max_digits=10, decimal_places=2)
    discount_percent: Decimal | None = Field(
        default=None, ge=0, le=100, max_digits=5, decimal_places=2
    )
    room_type: RoomType | None = None
    amenities: list[str] | None = None
    gender_preference: GenderPreference | None = None
    veg_only: bool | None = None
    food_available: bool | None = None
    minimum_stay_months: int | None = Field(default=None, ge=1, le=60)
    available_from: date | None = None
    occupancy_limit: int | None = Field(default=None, ge=1, le=500)
    image_url: str | None = Field(default=None, max_length=500)

    @field_validator("title", "city", mode="before")
    @classmethod
    def _strip_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("description", mode="before")
    @classmethod
    def _strip_description(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped if stripped else None
        return value

    @field_validator("amenities", mode="after")
    @classmethod
    def _validate_amenities(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return normalize_amenities(value)

    @field_validator("image_url", mode="after")
    @classmethod
    def _validate_image(cls, value: str | None) -> str | None:
        return validate_image_url(value)


class PGListingContractor(PGListingPublic):
    """Assigned-listing view for contractors (excludes admin creator/audit fields)."""

    status: ListingStatus
    updated_at: datetime


class PGListingContractorListResponse(BaseModel):
    """Paginated list of listings assigned to the authenticated contractor."""

    items: list[PGListingContractor]
    total: int
    page: int
    limit: int
    total_pages: int

