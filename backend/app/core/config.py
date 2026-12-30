"""Centralized Pydantic Settings configuration for PGConnect 3.0.

All secrets are loaded strictly from environment variables (or an optional local
`.env` file excluded from Git). Secret values are marked `repr=False` and are
never echoed in validation errors or log output.
"""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

AppEnv = Literal["development", "staging", "production", "test"]
JwtAlgorithm = Literal["HS256", "HS384", "HS512"]
CookieSameSite = Literal["lax", "strict", "none"]

_KNOWN_WEAK_SECRETS = frozenset(
    {
        "secret",
        "supersecretkey",
        "changeme",
        "change-me",
        "change_me",
        "your-secret-key",
        "replace-with-a-strong-random-secret",
        "dev-secret",
        "test-secret",
        "jwt-secret",
        "password",
    }
)


def _normalize_database_url(raw: str) -> str:
    value = raw.strip()
    if not value:
        return ""
    if value.startswith("postgres://"):
        return "postgresql+psycopg://" + value[len("postgres://") :]
    if value.startswith("postgresql://") and "+psycopg" not in value:
        return "postgresql+psycopg://" + value[len("postgresql://") :]
    return value


def _parse_origins(raw: str | list[str]) -> list[str]:
    if isinstance(raw, list):
        items = [str(item).strip().rstrip("/") for item in raw]
    else:
        text = raw.strip()
        if not text:
            return []
        if text.startswith("["):
            try:
                decoded = json.loads(text)
            except json.JSONDecodeError as exc:
                raise ValueError("ALLOWED_ORIGINS JSON list is invalid.") from exc
            if not isinstance(decoded, list):
                raise ValueError("ALLOWED_ORIGINS JSON value must be a list.")
            items = [str(item).strip().rstrip("/") for item in decoded]
        else:
            items = [part.strip().rstrip("/") for part in text.split(",")]
    return [item for item in items if item]


# Resolve backend/.env explicitly so running uvicorn from the repo root loads it
# automatically without requiring `--env-file backend/.env` or changing CWD.
_BACKEND_ENV_FILE = str(Path(__file__).resolve().parents[2] / ".env")


class Settings(BaseSettings):
    """Application settings validated via Pydantic Settings."""

    model_config = SettingsConfigDict(
        env_file=(_BACKEND_ENV_FILE, ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=True,
    )

    APP_ENV: AppEnv = "development"
    APP_NAME: str = "PGConnect API"
    DEBUG: bool = False

    DATABASE_URL: str = Field(
        default="postgresql+psycopg://postgres:postgres@localhost:5432/pgconnect",
        repr=False,
    )
    DB_POOL_SIZE: int = Field(default=5, ge=1, le=50)
    DB_MAX_OVERFLOW: int = Field(default=5, ge=0, le=50)
    DB_POOL_TIMEOUT_SECONDS: int = Field(default=30, ge=1, le=120)
    DB_POOL_RECYCLE_SECONDS: int = Field(default=1800, ge=60, le=86400)
    DB_CONNECT_TIMEOUT_SECONDS: int = Field(default=10, ge=1, le=60)

    JWT_SECRET_KEY: str = Field(default="", repr=False)
    JWT_ALGORITHM: JwtAlgorithm = "HS256"
    JWT_ISSUER: str = Field(default="pgconnect-api", min_length=1)
    JWT_AUDIENCE: str = Field(default="pgconnect-web", min_length=1)
    ACCESS_TOKEN_EXPIRE_MINUTES: int = Field(default=15, ge=1, le=120)
    REFRESH_TOKEN_EXPIRE_DAYS: int = Field(default=7, ge=1, le=90)

    REFRESH_TOKEN_COOKIE_NAME: str = Field(
        default="pgconnect_refresh_token", min_length=1
    )
    REFRESH_TOKEN_COOKIE_PATH: str = Field(default="/api/v1/auth", min_length=1)
    REFRESH_TOKEN_COOKIE_SAMESITE: CookieSameSite = "lax"
    REFRESH_TOKEN_COOKIE_SECURE: bool | None = None

    CSRF_COOKIE_NAME: str = Field(default="pgconnect_csrf_token", min_length=1)
    CSRF_HEADER_NAME: str = Field(default="X-CSRF-Token", min_length=1)

    MAX_REQUEST_BODY_BYTES: int = Field(default=1_048_576, ge=1024, le=10_485_760)
    TRUSTED_PROXY_COUNT: int = Field(default=0, ge=0, le=5)

    RATE_LIMIT_ENABLED: bool = True
    RATE_LIMIT_REGISTER_PER_MINUTE: int = Field(default=5, ge=1, le=1000)
    RATE_LIMIT_LOGIN_IP_PER_MINUTE: int = Field(default=20, ge=1, le=1000)
    RATE_LIMIT_LOGIN_ACCOUNT_PER_MINUTE: int = Field(default=8, ge=1, le=1000)
    RATE_LIMIT_REFRESH_PER_MINUTE: int = Field(default=30, ge=1, le=1000)
    RATE_LIMIT_PROFILE_UPDATE_PER_MINUTE: int = Field(default=20, ge=1, le=1000)
    RATE_LIMIT_SHORTLIST_WRITE_PER_MINUTE: int = Field(default=60, ge=1, le=1000)
    RATE_LIMIT_BOOKING_CREATE_PER_MINUTE: int = Field(default=10, ge=1, le=1000)
    RATE_LIMIT_BOOKING_ACTION_PER_MINUTE: int = Field(default=30, ge=1, le=1000)
    RATE_LIMIT_CONTRACTOR_WRITE_PER_MINUTE: int = Field(default=60, ge=1, le=1000)
    RATE_LIMIT_PROVIDER_WRITE_PER_MINUTE: int = Field(default=60, ge=1, le=1000)
    RATE_LIMIT_INQUIRY_CREATE_PER_MINUTE: int = Field(default=10, ge=1, le=1000)
    RATE_LIMIT_INQUIRY_ACTION_PER_MINUTE: int = Field(default=30, ge=1, le=1000)
    RATE_LIMIT_ADMIN_WRITE_PER_MINUTE: int = Field(default=60, ge=1, le=1000)
    RATE_LIMIT_MEDIA_UPLOAD_PER_MINUTE: int = Field(default=20, ge=1, le=500)
    RATE_LIMIT_MEDIA_DELETE_PER_MINUTE: int = Field(default=30, ge=1, le=500)

    # Optional ImageKit media storage configuration (preferred when configured).
    # Keep IMAGEKIT_PRIVATE_KEY strictly server-side; never expose to frontend.
    # If any ImageKit field is set, all three required fields must be set together.
    IMAGEKIT_PUBLIC_KEY: str = Field(default="")
    IMAGEKIT_PRIVATE_KEY: str = Field(default="", repr=False)
    IMAGEKIT_URL_ENDPOINT: str = Field(default="")

    # Optional Cloudflare R2 (S3-compatible) configuration (retained for compatibility).
    # Application starts normally when media storage fields are blank; media writes
    # return HTTP 503 until either ImageKit or R2 is configured.
    R2_ENDPOINT_URL: str = Field(default="", repr=False)
    R2_BUCKET_NAME: str = Field(default="")
    R2_ACCESS_KEY_ID: str = Field(default="", repr=False)
    R2_SECRET_ACCESS_KEY: str = Field(default="", repr=False)
    R2_REGION: str = Field(default="auto")
    R2_PUBLIC_BASE_URL: str = Field(default="")
    R2_MAX_UPLOAD_BYTES: int = Field(default=5_242_880, ge=65_536, le=10_485_760)

    ALLOWED_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"

    @field_validator("DATABASE_URL", mode="before")
    @classmethod
    def _clean_database_url(cls, value: object) -> str:
        if value is None:
            return ""
        return _normalize_database_url(str(value))

    @field_validator("ALLOWED_ORIGINS", mode="before")
    @classmethod
    def _clean_allowed_origins(cls, value: object) -> str:
        if value is None:
            return ""
        if isinstance(value, list):
            return ",".join(_parse_origins(value))
        return str(value)

    @property
    def is_production(self) -> bool:
        return self.APP_ENV == "production"

    @property
    def is_strict_env(self) -> bool:
        return self.APP_ENV in ("production", "staging")

    @property
    def cookie_secure(self) -> bool:
        if self.REFRESH_TOKEN_COOKIE_SECURE is not None:
            return self.REFRESH_TOKEN_COOKIE_SECURE
        return self.is_strict_env

    @property
    def is_imagekit_configured(self) -> bool:
        return all(
            (
                self.IMAGEKIT_PUBLIC_KEY.strip(),
                self.IMAGEKIT_PRIVATE_KEY.strip(),
                self.IMAGEKIT_URL_ENDPOINT.strip(),
            )
        )

    @property
    def is_r2_configured(self) -> bool:
        return all(
            (
                self.R2_ENDPOINT_URL.strip(),
                self.R2_BUCKET_NAME.strip(),
                self.R2_ACCESS_KEY_ID.strip(),
                self.R2_SECRET_ACCESS_KEY.strip(),
                self.R2_PUBLIC_BASE_URL.strip(),
            )
        )

    @property
    def allowed_origins_list(self) -> list[str]:
        return _parse_origins(self.ALLOWED_ORIGINS)

    @model_validator(mode="after")
    def _validate_environment_constraints(self) -> "Settings":
        origins = self.allowed_origins_list

        # Validate origin syntax in all environments.
        for origin in origins:
            if origin == "*":
                if self.is_strict_env:
                    raise ValueError(
                        "ALLOWED_ORIGINS must not contain wildcard '*' in staging or production."
                    )
                continue
            if not (origin.startswith("http://") or origin.startswith("https://")):
                raise ValueError(
                    "Each entry in ALLOWED_ORIGINS must start with 'http://' or 'https://'."
                )

        if not self.REFRESH_TOKEN_COOKIE_PATH.startswith("/"):
            raise ValueError("REFRESH_TOKEN_COOKIE_PATH must start with '/'.")

        if self.REFRESH_TOKEN_COOKIE_NAME == self.CSRF_COOKIE_NAME:
            raise ValueError(
                "REFRESH_TOKEN_COOKIE_NAME and CSRF_COOKIE_NAME must be distinct."
            )

        if self.REFRESH_TOKEN_COOKIE_SAMESITE == "none" and not self.cookie_secure:
            raise ValueError(
                "REFRESH_TOKEN_COOKIE_SECURE must be True when SameSite is 'none'."
            )

        imagekit_fields = (
            self.IMAGEKIT_PUBLIC_KEY.strip(),
            self.IMAGEKIT_PRIVATE_KEY.strip(),
            self.IMAGEKIT_URL_ENDPOINT.strip(),
        )
        if any(imagekit_fields) and not all(imagekit_fields):
            raise ValueError(
                "Incomplete ImageKit configuration: public key, private key, and URL endpoint must all be set together."
            )
        if all(imagekit_fields):
            endpoint = self.IMAGEKIT_URL_ENDPOINT.strip()
            if self.is_strict_env and not endpoint.startswith("https://"):
                raise ValueError(
                    "IMAGEKIT_URL_ENDPOINT must use 'https://' in staging and production."
                )
            if not (endpoint.startswith("http://") or endpoint.startswith("https://")):
                raise ValueError(
                    "IMAGEKIT_URL_ENDPOINT must start with 'http://' or 'https://'."
                )

        r2_fields = (
            self.R2_ENDPOINT_URL.strip(),
            self.R2_BUCKET_NAME.strip(),
            self.R2_ACCESS_KEY_ID.strip(),
            self.R2_SECRET_ACCESS_KEY.strip(),
            self.R2_PUBLIC_BASE_URL.strip(),
        )
        if any(r2_fields) and not all(r2_fields):
            raise ValueError(
                "Incomplete R2 configuration: endpoint, bucket, access key, secret key, and public base URL must all be set together."
            )
        if all(r2_fields):
            for label, url in (
                ("R2_ENDPOINT_URL", self.R2_ENDPOINT_URL.strip()),
                ("R2_PUBLIC_BASE_URL", self.R2_PUBLIC_BASE_URL.strip()),
            ):
                if self.is_strict_env and not url.startswith("https://"):
                    raise ValueError(
                        f"{label} must use 'https://' in staging and production."
                    )
                if not (url.startswith("http://") or url.startswith("https://")):
                    raise ValueError(
                        f"{label} must start with 'http://' or 'https://'."
                    )

        if self.is_strict_env:
            if self.REFRESH_TOKEN_COOKIE_SECURE is False:
                raise ValueError(
                    "REFRESH_TOKEN_COOKIE_SECURE must be True in staging and production."
                )

            if self.DEBUG:
                raise ValueError("DEBUG must be False in staging and production.")

            if not self.DATABASE_URL:
                raise ValueError("DATABASE_URL is required in staging and production.")

            db_url_lower = self.DATABASE_URL.lower()
            if db_url_lower.startswith("sqlite"):
                raise ValueError(
                    "SQLite DATABASE_URL is not allowed in staging or production."
                )
            if not db_url_lower.startswith("postgresql+psycopg://"):
                raise ValueError(
                    "DATABASE_URL must be a PostgreSQL connection URL in staging and production."
                )

            if not origins:
                raise ValueError(
                    "ALLOWED_ORIGINS must specify at least one explicit origin in staging and production."
                )

            for origin in origins:
                if not origin.startswith("https://"):
                    raise ValueError(
                        "ALLOWED_ORIGINS entries must use 'https://' in staging and production."
                    )

            secret = self.JWT_SECRET_KEY.strip()
            if not secret:
                raise ValueError(
                    "JWT_SECRET_KEY is required in staging and production."
                )
            if secret.lower() in _KNOWN_WEAK_SECRETS:
                raise ValueError(
                    "JWT_SECRET_KEY uses a known insecure placeholder value."
                )
            if len(secret) < 32:
                raise ValueError(
                    "JWT_SECRET_KEY must be at least 32 characters long in staging and production."
                )

        return self


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings loaded from environment."""
    return Settings()


def reset_settings_cache() -> None:
    """Clear the cached settings instance (used by tests)."""
    get_settings.cache_clear()

