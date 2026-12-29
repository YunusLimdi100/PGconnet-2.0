"""Pydantic v2 schemas for listing media metadata and ordering."""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class ListingImagePublic(BaseModel):
    """Public-safe metadata for an active listing image."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    listing_id: uuid.UUID
    url: str | None = None
    content_type: str
    file_size_bytes: int
    display_order: int
    is_primary: bool
    created_at: datetime


class ListingImageManageResponse(ListingImagePublic):
    """Authorized contractor/admin view including sanitized filename & lifecycle flag."""

    original_filename: str
    pending_deletion: bool
    created_by_user_id: uuid.UUID | None = None


class ListingImageListPublicResponse(BaseModel):
    """Public image list for an active PG listing."""

    items: list[ListingImagePublic]
    total: int


class ListingImageListManageResponse(BaseModel):
    """Contractor/admin image list for a listing."""

    items: list[ListingImageManageResponse]
    total: int


class PendingDeletionListResponse(BaseModel):
    """Paginated admin list of images awaiting storage deletion retry."""

    items: list[ListingImageManageResponse]
    total: int
    page: int
    limit: int
    total_pages: int


class ListingImageUpdateRequest(BaseModel):
    """Update display order and/or primary flag for an existing listing image."""

    model_config = ConfigDict(extra="forbid")

    display_order: int | None = Field(default=None, ge=0, le=1000)
    is_primary: bool | None = None

