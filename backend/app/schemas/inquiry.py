"""Pydantic v2 schemas for consent-bound student PG inquiries."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from backend.app.models.listing_inquiry import InquiryStatus
from backend.app.models.pg_listing import ListingStatus, RoomType
from backend.app.models.user import normalize_email
from backend.app.schemas.user import normalize_phone


class InquiryCreate(BaseModel):
    """Student inquiry payload requiring explicit contact-sharing consent."""

    model_config = ConfigDict(extra="forbid")

    listing_id: uuid.UUID
    confirm_contact_share: Literal[True]
    contact_name: str = Field(min_length=1, max_length=120)
    contact_phone: str = Field(min_length=7, max_length=20)
    contact_email: EmailStr
    message: str | None = Field(default=None, max_length=1000)

    @field_validator("contact_name", mode="before")
    @classmethod
    def _strip_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("contact_name", mode="after")
    @classmethod
    def _reject_blank_name(cls, value: str) -> str:
        if not value:
            raise ValueError("Contact name must not be blank.")
        return value

    @field_validator("contact_phone", mode="after")
    @classmethod
    def _validate_phone(cls, value: str) -> str:
        return normalize_phone(value)

    @field_validator("contact_email", mode="after")
    @classmethod
    def _normalize_email(cls, value: EmailStr) -> str:
        return normalize_email(str(value))

    @field_validator("message", mode="before")
    @classmethod
    def _strip_message(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped if stripped else None
        return value


class InquiryWithdrawRequest(BaseModel):
    """Optional note when a student withdraws their own active inquiry."""

    model_config = ConfigDict(extra="forbid")

    note: str | None = Field(default=None, max_length=1000)

    @field_validator("note", mode="before")
    @classmethod
    def _strip_note(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped if stripped else None
        return value


class InquiryStatusUpdateRequest(BaseModel):
    """Provider status transition payload (only 'contacted' or 'closed')."""

    model_config = ConfigDict(extra="forbid")

    status: Literal[InquiryStatus.CONTACTED, InquiryStatus.CLOSED]
    note: str | None = Field(default=None, max_length=1000)

    @field_validator("note", mode="before")
    @classmethod
    def _strip_note(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped if stripped else None
        return value


class InquiryListingSummary(BaseModel):
    """Safe listing summary attached to student/provider inquiry views."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    title: str
    city: str
    room_type: RoomType
    status: ListingStatus
    image_url: str | None = None


class InquiryStatusHistoryResponse(BaseModel):
    """Append-only inquiry transition entry."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    previous_status: InquiryStatus | None = None
    new_status: InquiryStatus
    changed_by_user_id: uuid.UUID | None = None
    note: str | None = None
    created_at: datetime


class InquiryResponse(BaseModel):
    """Inquiry summary including the consented contact snapshot."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    listing_id: uuid.UUID
    user_id: uuid.UUID
    status: InquiryStatus
    contact_name: str
    contact_phone: str
    contact_email: str
    message: str | None = None
    contact_shared_at: datetime
    created_at: datetime
    updated_at: datetime
    listing: InquiryListingSummary


class InquiryDetailResponse(InquiryResponse):
    """Inquiry detail response including chronological status history."""

    model_config = ConfigDict(from_attributes=True, populate_by_name=True)

    history: list[InquiryStatusHistoryResponse] = Field(
        default_factory=list,
        validation_alias="history_items",
    )


class InquiryListResponse(BaseModel):
    """Paginated inquiry list response."""

    items: list[InquiryResponse]
    total: int
    page: int
    limit: int
    total_pages: int

