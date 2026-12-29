"""Phase 6.4 tests: liveness/readiness, config hardening, DB lifecycle, proxy, and migrations."""

from __future__ import annotations

import asyncio
import os
import tempfile
from pathlib import Path
from typing import Any

import pytest
import httpx
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from pydantic import ValidationError
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool
from starlette.requests import Request

from backend.app.core.config import Settings, reset_settings_cache
from backend.app.core.rate_limit import get_client_ip
from backend.app.db import session as db_session
from backend.app.db.base import Base
from backend.app.main import create_app

VALID_PROD_SECRET = "z" * 48
VALID_PROD_DB_URL = "postgresql+psycopg://app_user:super_secret_pw@db.internal:5432/pgconnect"
VALID_PROD_ORIGIN = "https://pgconnect.pages.dev"


def _prod_settings(**overrides: Any) -> Settings:
    base: dict[str, Any] = dict(
        APP_ENV="production",
        DEBUG=False,
        DATABASE_URL=VALID_PROD_DB_URL,
        JWT_SECRET_KEY=VALID_PROD_SECRET,
        ALLOWED_ORIGINS=VALID_PROD_ORIGIN,
        REFRESH_TOKEN_COOKIE_SAMESITE="none",
        _env_file=None,
    )
    base.update(overrides)
    return Settings(**base)


def _req(app, method: str, path: str, *, headers: dict[str, str] | None = None) -> httpx.Response:
    async def _run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver"
        ) as client:
            return await client.request(method, path, headers=headers)

    return asyncio.run(_run())


def _fake_request(*, client_host: str = "10.0.0.5", xff: str | None = None) -> Request:
    headers: list[tuple[bytes, bytes]] = []
    if xff is not None:
        headers.append((b"x-forwarded-for", xff.encode("latin-1")))
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/",
        "headers": headers,
        "client": (client_host, 12345),
    }
    return Request(scope)


# ---------------------------------------------------------------------------
# 1. Liveness vs readiness separation & safe errors
# ---------------------------------------------------------------------------


def test_liveness_ok_and_readiness_503_when_db_unavailable(monkeypatch) -> None:
    app = create_app(Settings(APP_ENV="test", _env_file=None))

    def _fail_connect(*_args, **_kwargs):
        raise RuntimeError(
            "FATAL: password authentication failed for user secret_user at db.secret.internal"
        )

    monkeypatch.setattr(db_session, "get_engine", _fail_connect)

    live = _req(app, "GET", "/api/v1/health")
    assert live.status_code == 200
    assert live.json() == {"status": "ok"}

    ready = _req(app, "GET", "/api/v1/ready")
    assert ready.status_code == 503
    assert ready.json() == {"status": "unavailable"}
    assert "secret_user" not in ready.text
    assert "db.secret.internal" not in ready.text
    assert "password" not in ready.text.lower()
    assert ready.headers["cache-control"] == "no-store"


def test_readiness_200_when_database_responds(monkeypatch) -> None:
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    try:
        monkeypatch.setattr(db_session, "get_engine", lambda _settings=None: engine)
        app = create_app(Settings(APP_ENV="test", _env_file=None))

        ready = _req(app, "GET", "/api/v1/ready")
        assert ready.status_code == 200
        assert ready.json() == {"status": "ready"}
    finally:
        engine.dispose()


# ---------------------------------------------------------------------------
# 2. Production configuration validation
# ---------------------------------------------------------------------------


def test_production_config_validation_rules() -> None:
    # Valid baseline succeeds.
    cfg = _prod_settings()
    assert cfg.cookie_secure is True
    assert cfg.DB_POOL_SIZE == 5
    assert cfg.DB_MAX_OVERFLOW == 5
    assert cfg.DB_POOL_RECYCLE_SECONDS == 1800

    # Missing/weak secret rejected.
    with pytest.raises(ValidationError, match="JWT_SECRET_KEY"):
        _prod_settings(JWT_SECRET_KEY="")
    with pytest.raises(ValidationError, match="insecure placeholder"):
        _prod_settings(JWT_SECRET_KEY="supersecretkey")
    with pytest.raises(ValidationError, match="at least 32"):
        _prod_settings(JWT_SECRET_KEY="too-short")

    # Non-PostgreSQL or SQLite URL rejected in production.
    with pytest.raises(ValidationError, match="SQLite"):
        _prod_settings(DATABASE_URL="sqlite:///./prod.db")
    with pytest.raises(ValidationError, match="PostgreSQL"):
        _prod_settings(DATABASE_URL="mysql://user:pass@host:3306/db")

    # Plain HTTP or wildcard CORS rejected in production.
    with pytest.raises(ValidationError, match="https://"):
        _prod_settings(ALLOWED_ORIGINS="http://pgconnect.pages.dev")
    with pytest.raises(ValidationError, match="wildcard"):
        _prod_settings(ALLOWED_ORIGINS="*")

    # Insecure cookie combinations rejected.
    with pytest.raises(ValidationError, match="REFRESH_TOKEN_COOKIE_SECURE"):
        _prod_settings(REFRESH_TOKEN_COOKIE_SECURE=False)
    with pytest.raises(ValidationError, match="SameSite"):
        Settings(
            APP_ENV="development",
            REFRESH_TOKEN_COOKIE_SAMESITE="none",
            REFRESH_TOKEN_COOKIE_SECURE=False,
            _env_file=None,
        )
    with pytest.raises(ValidationError, match="distinct"):
        _prod_settings(
            REFRESH_TOKEN_COOKIE_NAME="same_cookie",
            CSRF_COOKIE_NAME="same_cookie",
        )
    with pytest.raises(ValidationError, match="start with '/'"):
        _prod_settings(REFRESH_TOKEN_COOKIE_PATH="api/v1/auth")


# ---------------------------------------------------------------------------
# 3. Database session cleanup & engine disposal lifecycle
# ---------------------------------------------------------------------------


def test_get_db_rolls_back_and_closes_on_exception(monkeypatch) -> None:
    events: list[str] = []

    class _FakeSession:
        def rollback(self) -> None:
            events.append("rollback")

        def close(self) -> None:
            events.append("close")

    monkeypatch.setattr(db_session, "get_session_factory", lambda _s=None: _FakeSession)

    gen = db_session.get_db(_fake_request())
    session = next(gen)
    assert isinstance(session, _FakeSession)
    with pytest.raises(ValueError, match="boom"):
        gen.throw(ValueError("boom"))

    assert events == ["rollback", "close"]


def test_engine_created_lazily_and_disposed(tmp_path: Path) -> None:
    db_file = tmp_path / "lifecycle.db"
    db_session.dispose_engine()
    assert db_session._engine is None
    assert db_session._session_factory is None

    cfg = Settings(
        APP_ENV="test",
        DATABASE_URL=f"sqlite:///{db_file.as_posix()}",
        _env_file=None,
    )
    engine = db_session.get_engine(cfg)
    assert engine is not None
    assert db_session._engine is engine

    db_session.dispose_engine()
    assert db_session._engine is None
    assert db_session._session_factory is None


def test_postgresql_engine_receives_pool_and_connect_timeout() -> None:
    cfg = _prod_settings(
        DB_POOL_SIZE=3,
        DB_MAX_OVERFLOW=4,
        DB_POOL_TIMEOUT_SECONDS=15,
        DB_POOL_RECYCLE_SECONDS=900,
        DB_CONNECT_TIMEOUT_SECONDS=7,
    )
    # create_db_engine does not open a network connection.
    engine = db_session.create_db_engine(cfg.DATABASE_URL, settings=cfg)
    try:
        assert engine.pool.size() == 3
        assert engine.pool._max_overflow == 4
        assert engine.pool._timeout == 15
        assert engine.pool._recycle == 900
    finally:
        engine.dispose()


# ---------------------------------------------------------------------------
# 4. Proxy client IP extraction behavior
# ---------------------------------------------------------------------------


def test_proxy_client_ip_trust_rules() -> None:
    req = _fake_request(client_host="10.0.0.5", xff="198.51.100.9, 203.0.113.42")

    # TRUSTED_PROXY_COUNT=0 ignores X-Forwarded-For completely.
    assert get_client_ip(req, trusted_proxy_count=0) == "10.0.0.5"

    # TRUSTED_PROXY_COUNT=1 reads the right-most proxy-appended hop.
    assert get_client_ip(req, trusted_proxy_count=1) == "203.0.113.42"

    # If fewer hops than trusted_proxy_count are present, fall back to direct peer.
    assert get_client_ip(req, trusted_proxy_count=3) == "10.0.0.5"


# ---------------------------------------------------------------------------
# 5. Alembic migration chain integrity
# ---------------------------------------------------------------------------


def test_alembic_migration_chain_single_head_and_round_trip() -> None:
    cfg = Config("backend/alembic.ini")
    cfg.set_main_option("script_location", "backend/alembic")
    script = ScriptDirectory.from_config(cfg)

    heads = script.get_heads()
    assert heads == ["0006_provider_inquiries"]

    revisions = [rev.revision for rev in script.walk_revisions()]
    assert revisions == [
        "0006_provider_inquiries",
        "0005_create_listing_images",
        "0004_contractor_and_booking",
        "0003_create_user_shortlists",
        "0002_create_pg_listings",
        "0001_users_auth_sessions",
    ]

    prev_url = os.environ.get("DATABASE_URL")
    with tempfile.TemporaryDirectory() as td:
        url = f"sqlite:///{Path(td, 'chain_test.db').as_posix()}"
        os.environ["DATABASE_URL"] = url
        reset_settings_cache()
        try:
            command.upgrade(cfg, "head")
            command.downgrade(cfg, "base")
            command.upgrade(cfg, "head")
        finally:
            if prev_url is None:
                os.environ.pop("DATABASE_URL", None)
            else:
                os.environ["DATABASE_URL"] = prev_url
            reset_settings_cache()

