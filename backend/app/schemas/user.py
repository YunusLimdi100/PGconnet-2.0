"""Pydantic v2 schemas for user self-service profile updates."""

from __future__ import annotations

import re

from pydantic import BaseModel, ConfigDict, Field, field_validator

_PHONE_ALLOWED_RE = re.compile(r"^[+]?[0-9][0-9\s\-()]{5,18}[0-9]$")


def normalize_phone(value: str) -> str:
    """Validate and normalize a contact phone number (7 to 15 digits, <= 20 chars)."""
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Phone number must not be blank.")
    if len(cleaned) > 20:
        raise ValueError("Phone number must not exceed 20 characters.")
    if not _PHONE_ALLOWED_RE.match(cleaned):
        raise ValueError(
            "Phone number may contain digits, spaces, hyphens, parentheses, and an optional leading '+'."
        )
    digits = [ch for ch in cleaned if ch.isdigit()]
    if not (7 <= len(digits) <= 15):
        raise ValueError("Phone number must contain between 7 and 15 digits.")
    return cleaned


class UserProfileUpdateRequest(BaseModel):
    """Safe self-service profile update payload.

    `extra="forbid"` explicitly blocks attempts to modify role, status,
    password, email, or email verification status through this endpoint.
    """

    model_config = ConfigDict(extra="forbid")

    full_name: str = Field(min_length=1, max_length=120)
    phone: str | None = Field(default=None, max_length=20)

    @field_validator("full_name", mode="before")
    @classmethod
    def _strip_full_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("full_name", mode="after")
    @classmethod
    def _reject_blank(cls, value: str) -> str:
        if not value:
            raise ValueError("Full name must not be blank.")
        return value

    @field_validator("phone", mode="before")
    @classmethod
    def _strip_phone(cls, value: object) -> object:
        if isinstance(value, str):
            stripped = value.strip()
            return stripped if stripped else None
        return value

    @field_validator("phone", mode="after")
    @classmethod
    def _validate_phone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return normalize_phone(value)

