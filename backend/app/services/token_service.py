"""PyJWT access-token, opaque refresh-token, and CSRF token utilities."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from jwt import PyJWTError

from backend.app.core.config import Settings

ALLOWED_JWT_ALGORITHMS: frozenset[str] = frozenset({"HS256", "HS384", "HS512"})
ACCESS_TOKEN_TYPE = "access"
_REQUIRED_CLAIMS = ("sub", "jti", "type", "iat", "exp", "iss", "aud")


class TokenError(Exception):
    """Raised when a JWT access token fails creation or validation."""


class TokenConfigError(RuntimeError):
    """Raised when server JWT configuration is missing or unsafe."""


@dataclass(frozen=True, slots=True)
class AccessTokenClaims:
    """Validated claims extracted from a verified access token.

    Intentionally excludes authorization claims such as `role`; the database
    remains the sole authoritative source for user role and account status.
    """

    sub: uuid.UUID
    jti: uuid.UUID
    token_type: str
    iat: int
    exp: int
    iss: str
    aud: str


def _require_signing_config(settings: Settings) -> tuple[str, str]:
    secret = settings.JWT_SECRET_KEY.strip()
    if not secret:
        raise TokenConfigError("JWT_SECRET_KEY must be configured before using tokens.")
    algorithm = settings.JWT_ALGORITHM
    if algorithm not in ALLOWED_JWT_ALGORITHMS:
        raise TokenConfigError(f"Unsupported JWT algorithm: {algorithm}")
    return secret, algorithm


def create_access_token(
    *,
    user_id: uuid.UUID,
    settings: Settings,
    now: datetime | None = None,
) -> tuple[str, dict[str, Any]]:
    """Create a short-lived signed JWT access token without role claims."""
    secret, algorithm = _require_signing_config(settings)
    issued_at = now or datetime.now(timezone.utc)
    expires_at = issued_at + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)

    payload: dict[str, Any] = {
        "sub": str(user_id),
        "jti": str(uuid.uuid4()),
        "type": ACCESS_TOKEN_TYPE,
        "iat": int(issued_at.timestamp()),
        "exp": int(expires_at.timestamp()),
        "iss": settings.JWT_ISSUER,
        "aud": settings.JWT_AUDIENCE,
    }
    encoded = jwt.encode(payload, secret, algorithm=algorithm)
    return encoded, payload


def decode_access_token(token: str, *, settings: Settings) -> AccessTokenClaims:
    """Verify and decode a JWT access token using explicit allowlisting."""
    if not token or not token.strip():
        raise TokenError("Missing access token.")

    secret, algorithm = _require_signing_config(settings)
    try:
        payload = jwt.decode(
            token,
            secret,
            algorithms=[algorithm],
            issuer=settings.JWT_ISSUER,
            audience=settings.JWT_AUDIENCE,
            options={
                "require": list(_REQUIRED_CLAIMS),
                "verify_signature": True,
                "verify_exp": True,
                "verify_iat": True,
                "verify_iss": True,
                "verify_aud": True,
            },
        )
    except PyJWTError as exc:
        raise TokenError("Invalid or expired access token.") from exc

    token_type = payload.get("type")
    if token_type != ACCESS_TOKEN_TYPE:
        raise TokenError("Invalid token type.")

    try:
        subject_id = uuid.UUID(str(payload["sub"]))
        token_id = uuid.UUID(str(payload["jti"]))
    except (ValueError, TypeError) as exc:
        raise TokenError("Invalid token subject or identifier.") from exc

    return AccessTokenClaims(
        sub=subject_id,
        jti=token_id,
        token_type=token_type,
        iat=int(payload["iat"]),
        exp=int(payload["exp"]),
        iss=str(payload["iss"]),
        aud=str(payload["aud"]),
    )


def generate_refresh_token() -> str:
    """Generate a cryptographically secure opaque refresh token (384 bits)."""
    return secrets.token_urlsafe(48)


def hash_refresh_token(raw_token: str) -> str:
    """Hash a raw refresh token using SHA-256 for storage and indexed lookup."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def verify_refresh_token_hash(raw_token: str, expected_hash: str) -> bool:
    """Constant-time verification of a raw refresh token against its SHA-256 digest."""
    if not raw_token or not expected_hash:
        return False
    return hmac.compare_digest(hash_refresh_token(raw_token), expected_hash)


def generate_csrf_token() -> str:
    """Generate a cryptographically secure CSRF double-submit token."""
    return secrets.token_urlsafe(32)

