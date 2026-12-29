"""Pydantic v2 schemas for administrative user and contractor management."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict

from backend.app.schemas.auth import UserPublic


class AdminUserRoleUpdateRequest(BaseModel):
    """Allow admins to toggle non-admin accounts between 'user' and 'contractor'.

    Promoting accounts to 'admin' is intentionally forbidden on this endpoint.
    """

    model_config = ConfigDict(extra="forbid")

    role: Literal["user", "contractor"]


class AdminUserStatusUpdateRequest(BaseModel):
    """Activate or deactivate a user account."""

    model_config = ConfigDict(extra="forbid")

    status: Literal["active", "disabled"]


class AdminUserListResponse(BaseModel):
    """Paginated list of safe user profiles (no secrets/hashes)."""

    items: list[UserPublic]
    total: int
    page: int
    limit: int
    total_pages: int

