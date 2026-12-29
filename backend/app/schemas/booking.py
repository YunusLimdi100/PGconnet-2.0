"""Pydantic v2 schemas for non-financial booking requests and status history."""

from __future__ import annotations

import uuid
from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from backend.app.models.booking_request import BookingStatus
from backend.app.models.pg_listing import RoomType


class BookingRequestCreate(BaseModel):
    """User payload to submit a new pending booking request."""

    model_config = ConfigDict(extra="forbid")

    listing_id: uuid.UUID
    move_in_date: date


class BookingCancelRequest(BaseModel):
    """Optional note when a user cancels their own eligible booking request."""

    model_config = ConfigDict(extra="forbid")

    note: str | None = Field(default=None, max_length=1000)

    @field_validator("note", mode="before")
    @classmethod
    def _strip_note(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped if stripped else None
        return value


class BookingApproveRequest(BaseModel):
    """Optional decision note when approving a pending booking request."""

    model_config = ConfigDict(extra="forbid")

    decision_note: str | None = Field(default=None, max_length=1000)

    @field_validator("decision_note", mode="before")
    @classmethod
    def _strip_note(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped if stripped else None
        return value


class BookingRejectRequest(BaseModel):
    """Rejection payload requiring a non-blank decision note."""

    model_config = ConfigDict(extra="forbid")

    decision_note: str = Field(min_length=1, max_length=1000)

    @field_validator("decision_note", mode="before")
    @classmethod
    def _strip_note(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("decision_note", mode="after")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        if not value:
            raise ValueError("Rejection decision note must not be blank.")
        return value


class BookingListingSummary(BaseModel):
    """Safe summary of the requested PG listing."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    title: str
    city: str
    room_type: RoomType
    image_url: str | None = None


class BookingStatusHistoryResponse(BaseModel):
    """Append-only history entry (exposes no sensitive user data)."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    previous_status: BookingStatus | None = None
    new_status: BookingStatus
    changed_by_user_id: uuid.UUID | None = None
    note: str | None = None
    created_at: datetime


class BookingRequestResponse(BaseModel):
    """Booking request summary response."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    user_id: uuid.UUID
    listing_id: uuid.UUID
    move_in_date: date
    status: BookingStatus
    created_at: datetime
    updated_at: datetime
    reviewed_by_user_id: uuid.UUID | None = None
    reviewed_at: datetime | None = None
    decision_note: str | None = None
    listing: BookingListingSummary


class BookingRequestDetailResponse(BookingRequestResponse):
    """Booking request response including ordered status transition history."""

    model_config = ConfigDict(from_attributes=True, populate_by_name=True)

    history: list[BookingStatusHistoryResponse] = Field(
        default_factory=list,
        validation_alias="history_items",
    )


class BookingRequestListResponse(BaseModel):
    """Paginated booking request list."""

    items: list[BookingRequestResponse]
    total: int
    page: int
    limit: int
    total_pages: int
