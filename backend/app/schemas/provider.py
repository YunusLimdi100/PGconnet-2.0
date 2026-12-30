"""Pydantic v2 schemas for Property Provider self-managed PG listings."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from backend.app.models.listing_inquiry import InquiryStatus
from backend.app.models.pg_listing import GenderPreference, ListingStatus, RoomType
from backend.app.schemas.inquiry import InquiryListingSummary
from backend.app.schemas.listing import (
    PGListingPublic,
    normalize_amenities,
    validate_image_url,
)


class ProviderListingCreate(BaseModel):
    """Provider payload for creating and optionally publishing a PG listing.

    `extra="forbid"` rejects `owner_user_id`, `created_by_user_id`, `rating`,
    `deactivated_at`, and any unexpected internal fields.
    """

    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=160)
    city: str = Field(min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=2000)
    price: Decimal | None = Field(default=None, ge=0, max_digits=10, decimal_places=2)
    discount_percent: Decimal = Field(
        default=Decimal("0"), ge=0, le=100, max_digits=5, decimal_places=2
    )
    room_type: RoomType
    amenities: list[str] = Field(default_factory=list)
    gender_preference: GenderPreference = GenderPreference.ANY
    veg_only: bool = False
    food_available: bool | None = None
    minimum_stay_months: int | None = Field(default=None, ge=1, le=60)
    available_from: date | None = None
    occupancy_limit: int | None = Field(default=None, ge=1, le=500)
    image_url: str | None = Field(default=None, max_length=500)
    status: ListingStatus = ListingStatus.ACTIVE

    @field_validator("title", "city", mode="before")
    @classmethod
    def _strip_required_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("title", "city", mode="after")
    @classmethod
    def _reject_blank_required_text(cls, value: str) -> str:
        if not value:
            raise ValueError("Field must not be blank.")
        return value

    @field_validator("description", mode="before")
    @classmethod
    def _strip_description(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped if stripped else None
        return value

    @field_validator("amenities", mode="after")
    @classmethod
    def _validate_amenities(cls, value: list[str]) -> list[str]:
        return normalize_amenities(value)

    @field_validator("image_url", mode="after")
    @classmethod
    def _validate_image(cls, value: str | None) -> str | None:
        return validate_image_url(value)


class ProviderListingUpdate(BaseModel):
    """Permitted partial updates for a provider-owned PG listing.

    Excludes `owner_user_id`, `created_by_user_id`, `rating`, `deactivated_at`,
    and internal audit fields.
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
    status: ListingStatus | None = None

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


class ProviderListingResponse(PGListingPublic):
    """Owner-facing representation of a provider's own PG listing."""

    status: ListingStatus
    owner_user_id: uuid.UUID | None = None
    deactivated_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class ProviderListingListResponse(BaseModel):
    """Paginated list of PG listings owned by the authenticated provider."""

    items: list[ProviderListingResponse]
    total: int
    page: int
    limit: int
    total_pages: int


class ProviderListingCounts(BaseModel):
    """Aggregated listing counts scoped to the authenticated provider."""

    active: int = 0
    draft: int = 0
    inactive: int = 0
    total: int = 0


class ProviderInquiryCounts(BaseModel):
    """Aggregated inquiry counts across all statuses for provider-owned listings."""

    new: int = 0
    contacted: int = 0
    closed: int = 0
    withdrawn: int = 0
    total: int = 0


class ProviderRecentInquiryItem(BaseModel):
    """Minimal recent inquiry summary for the provider dashboard (no PII fields)."""

    id: uuid.UUID
    listing_id: uuid.UUID
    status: InquiryStatus
    contact_name: str
    created_at: datetime
    listing: InquiryListingSummary


class ProviderSummaryResponse(BaseModel):
    """Single-request overview payload for the Property Provider dashboard."""

    listings: ProviderListingCounts
    inquiries: ProviderInquiryCounts
    recent_inquiries: list[ProviderRecentInquiryItem] = Field(default_factory=list)

