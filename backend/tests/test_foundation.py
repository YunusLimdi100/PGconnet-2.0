"""Phase 6.1 foundation tests for PGConnect 3.0.

Runs completely isolated without connecting to PostgreSQL or touching SQLite.
"""

from __future__ import annotations

import asyncio

import httpx
import pytest
from pydantic import ValidationError

from backend.app.core.config import Settings
from backend.app.db import session as db_session
from backend.app.main import create_app


VALID_PROD_SECRET = "p" * 48


def _request(app, method: str, path: str, headers: dict[str, str] | None = None):
    async def _run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver"
        ) as client:
            return await client.request(method, path, headers=headers)

    return asyncio.run(_run())


def test_no_database_engine_created_on_import() -> None:
    """Importing the app must never eagerly create a DB engine or run migrations."""
    assert db_session._engine is None
    assert db_session._session_factory is None


def test_health_endpoint_under_api_v1_prefix() -> None:
    settings = Settings(
        APP_ENV="test",
        _env_file=None,
    )
    app = create_app(settings)
    response = _request(app, "GET", "/api/v1/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    # Root legacy path must not be exposed on the new app.
    legacy = _request(app, "GET", "/health")
    assert legacy.status_code == 404


def test_security_headers_present_on_responses() -> None:
    settings = Settings(
        APP_ENV="test",
        _env_file=None,
    )
    app = create_app(settings)
    response = _request(app, "GET", "/api/v1/health")

    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["referrer-policy"] == "strict-origin-when-cross-origin"
    assert "camera=()" in response.headers["permissions-policy"]
    assert response.headers["cache-control"] == "no-store"
    # HSTS only attached in production.
    assert "strict-transport-security" not in response.headers


def test_production_headers_and_docs_disabled() -> None:
    settings = Settings(
        APP_ENV="production",
        DEBUG=False,
        DATABASE_URL="postgresql+psycopg://app:pass@db.internal:5432/pgconnect",
        JWT_SECRET_KEY=VALID_PROD_SECRET,
        ALLOWED_ORIGINS="https://pgconnect.example.com",
        _env_file=None,
    )
    app = create_app(settings)

    health = _request(app, "GET", "/api/v1/health")
    assert health.status_code == 200
    assert "strict-transport-security" in health.headers

    assert _request(app, "GET", "/docs").status_code == 404
    assert _request(app, "GET", "/redoc").status_code == 404
    assert _request(app, "GET", "/openapi.json").status_code == 404


def test_cors_allows_configured_origin_and_blocks_unknown() -> None:
    settings = Settings(
        APP_ENV="production",
        DEBUG=False,
        DATABASE_URL="postgresql+psycopg://app:pass@db.internal:5432/pgconnect",
        JWT_SECRET_KEY=VALID_PROD_SECRET,
        ALLOWED_ORIGINS="https://pgconnect.example.com,https://admin.example.com",
        _env_file=None,
    )
    app = create_app(settings)

    allowed = _request(
        app,
        "GET",
        "/api/v1/health",
        headers={"Origin": "https://pgconnect.example.com"},
    )
    assert allowed.headers.get("access-control-allow-origin") == "https://pgconnect.example.com"
    assert allowed.headers.get("access-control-allow-credentials") == "true"

    blocked = _request(
        app,
        "GET",
        "/api/v1/health",
        headers={"Origin": "https://evil.example.com"},
    )
    assert "access-control-allow-origin" not in blocked.headers


def test_production_rejects_missing_or_weak_jwt_secret() -> None:
    base = dict(
        APP_ENV="production",
        DEBUG=False,
        DATABASE_URL="postgresql+psycopg://app:pass@db.internal:5432/pgconnect",
        ALLOWED_ORIGINS="https://pgconnect.example.com",
        _env_file=None,
    )

    with pytest.raises(ValidationError, match="JWT_SECRET_KEY"):
        Settings(JWT_SECRET_KEY="", **base)

    with pytest.raises(ValidationError, match="insecure placeholder"):
        Settings(JWT_SECRET_KEY="supersecretkey", **base)

    with pytest.raises(ValidationError, match="at least 32"):
        Settings(JWT_SECRET_KEY="short-random-secret", **base)


def test_production_rejects_wildcard_cors_debug_and_sqlite() -> None:
    base = dict(
        APP_ENV="production",
        DEBUG=False,
        DATABASE_URL="postgresql+psycopg://app:pass@db.internal:5432/pgconnect",
        JWT_SECRET_KEY=VALID_PROD_SECRET,
        ALLOWED_ORIGINS="https://pgconnect.example.com",
        _env_file=None,
    )

    with pytest.raises(ValidationError, match="wildcard"):
        Settings(**{**base, "ALLOWED_ORIGINS": "*"})

    with pytest.raises(ValidationError, match="DEBUG"):
        Settings(**{**base, "DEBUG": True})

    with pytest.raises(ValidationError, match="SQLite"):
        Settings(**{**base, "DATABASE_URL": "sqlite:///./local.db"})


def test_invalid_origin_and_postgres_url_normalization() -> None:
    with pytest.raises(ValidationError, match="http://"):
        Settings(
            APP_ENV="development",
            ALLOWED_ORIGINS="pgconnect.example.com",
            _env_file=None,
        )

    normalized = Settings(
        APP_ENV="development",
        DATABASE_URL="postgres://user:pass@host:5432/db",
        _env_file=None,
    )
    assert normalized.DATABASE_URL == "postgresql+psycopg://user:pass@host:5432/db"


def test_secrets_hidden_from_settings_repr() -> None:
    settings = Settings(
        APP_ENV="production",
        DEBUG=False,
        DATABASE_URL="postgresql+psycopg://secret_user:secret_pass@db.internal:5432/pgconnect",
        JWT_SECRET_KEY=VALID_PROD_SECRET,
        ALLOWED_ORIGINS="https://pgconnect.example.com",
        _env_file=None,
    )
    rendered = repr(settings)
    assert VALID_PROD_SECRET not in rendered
    assert "secret_pass" not in rendered

