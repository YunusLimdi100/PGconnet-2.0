"""Pydantic v2 schemas for public and administrative PG listing APIs."""

from __future__ import annotations

import re
import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from urllib.parse import urlparse

from pydantic import BaseModel, ConfigDict, Field, field_validator

from backend.app.models.pg_listing import GenderPreference, ListingStatus, RoomType

ListingSort = Literal["rating_desc", "price_asc", "price_desc", "newest"]

_AMENITY_PATTERN = re.compile(r"^[a-z0-9][a-z0-9_-]*$")
_ALLOWED_IMAGE_SCHEMES = frozenset({"http", "https"})
_MAX_AMENITIES = 20


def normalize_amenities(values: list[str]) -> list[str]:
    """Validate, lowercase, deduplicate, and sort amenity identifiers."""
    if len(values) > _MAX_AMENITIES:
        raise ValueError(f"At most {_MAX_AMENITIES} amenities are allowed.")
    normalized: set[str] = set()
    for raw in values:
        item = raw.strip().lower()
        if not item or len(item) > 40 or not _AMENITY_PATTERN.match(item):
            raise ValueError(
                "Amenities must be 1-40 lowercase alphanumeric characters (hyphens/underscores allowed)."
            )
        normalized.add(item)
    return sorted(normalized)


def validate_image_url(value: str | None) -> str | None:
    """Allow only absolute http:// or https:// image URLs with a valid host."""
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Image URL must not be blank.")
    if len(cleaned) > 500:
        raise ValueError("Image URL must not exceed 500 characters.")
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in _ALLOWED_IMAGE_SCHEMES or not parsed.netloc:
        raise ValueError("Image URL must use an http:// or https:// scheme with a valid host.")
    return cleaned


def _decimal_to_float(value: object) -> object:
    if isinstance(value, Decimal):
        return float(value)
    return value


class PGListingCreate(BaseModel):
    """Admin payload for creating a new PG listing."""

    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=160)
    city: str = Field(min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=2000)
    price: Decimal | None = Field(default=None, ge=0, max_digits=10, decimal_places=2)
    rating: Decimal | None = Field(
        default=None, ge=0, le=5, max_digits=3, decimal_places=2
    )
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
    status: ListingStatus = ListingStatus.DRAFT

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


class PGListingUpdate(BaseModel):
    """Admin partial-update payload for an existing PG listing."""

    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, min_length=1, max_length=160)
    city: str | None = Field(default=None, min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=2000)
    price: Decimal | None = Field(default=None, ge=0, max_digits=10, decimal_places=2)
    rating: Decimal | None = Field(
        default=None, ge=0, le=5, max_digits=3, decimal_places=2
    )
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


class PGListingPublic(BaseModel):
    """Public listing representation — excludes admin/lifecycle metadata."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    title: str
    city: str
    description: str | None = None
    price: float | None = None
    rating: float | None = None
    discount_percent: float = 0.0
    room_type: RoomType
    amenities: list[str] = Field(default_factory=list)
    gender_preference: GenderPreference
    veg_only: bool
    food_available: bool | None = None
    minimum_stay_months: int | None = None
    available_from: date | None = None
    occupancy_limit: int | None = None
    image_url: str | None = None

    @field_validator("price", "rating", "discount_percent", mode="before")
    @classmethod
    def _coerce_decimal(cls, value: object) -> object:
        return _decimal_to_float(value)


class PGListingAdmin(PGListingPublic):
    """Administrative listing view including lifecycle and audit metadata."""

    status: ListingStatus
    created_by_user_id: uuid.UUID | None = None
    deactivated_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class PGListingListResponse(BaseModel):
    """Paginated public listing collection response."""

    items: list[PGListingPublic]
    total: int
    page: int
    limit: int
    total_pages: int

