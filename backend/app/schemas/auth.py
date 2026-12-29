"""Pydantic v2 schemas for authentication and user profiles."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from backend.app.models.user import UserRole, UserStatus, normalize_email


class RegisterRequest(BaseModel):
    """Public registration payload.

    `extra="forbid"` rejects unexpected fields such as `role`, `status`, or
    `is_email_verified` to prevent mass-assignment and privilege escalation.
    """

    model_config = ConfigDict(extra="forbid")

    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=1, max_length=120)

    @field_validator("email", mode="after")
    @classmethod
    def _normalize_email(cls, value: EmailStr) -> str:
        return normalize_email(str(value))

    @field_validator("full_name", mode="before")
    @classmethod
    def _strip_full_name(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value

    @field_validator("full_name", mode="after")
    @classmethod
    def _validate_full_name(cls, value: str) -> str:
        if not value:
            raise ValueError("Full name must not be blank.")
        return value


class LoginRequest(BaseModel):
    """Credential login payload."""

    model_config = ConfigDict(extra="forbid")

    email: EmailStr
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email", mode="after")
    @classmethod
    def _normalize_email(cls, value: EmailStr) -> str:
        return normalize_email(str(value))


class UserPublic(BaseModel):
    """Safe user profile schema — never exposes hashed_password."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    full_name: str
    phone: str | None = None
    role: UserRole
    status: UserStatus
    is_email_verified: bool
    created_at: datetime
    updated_at: datetime
    last_login_at: datetime | None = None


class TokenResponse(BaseModel):
    """Access token + CSRF double-submit token returned in memory to the client.

    The long-lived refresh token is delivered exclusively via an HttpOnly cookie.
    """

    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int
    csrf_token: str
    user: UserPublic


class MessageResponse(BaseModel):
    """Generic status message response."""

    detail: str

