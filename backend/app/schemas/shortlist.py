"""Pydantic v2 schemas for the authenticated user shortlist API."""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict

from backend.app.schemas.listing import PGListingPublic


class ShortlistItemResponse(BaseModel):
    """Single shortlisted entry pairing metadata with a public-safe listing."""

    model_config = ConfigDict(from_attributes=True)

    listing_id: uuid.UUID
    created_at: datetime
    listing: PGListingPublic


class ShortlistListResponse(BaseModel):
    """Paginated list of currently active shortlisted listings."""

    items: list[ShortlistItemResponse]
    total: int
    page: int
    limit: int
    total_pages: int

