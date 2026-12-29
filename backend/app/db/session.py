"""Lazy SQLAlchemy 2.0 engine, pooling, readiness check, and session lifecycle.

The engine and session factory are created strictly on first demand rather than
at module import time so importing the application never connects to a database
or initializes schema state.
"""

from __future__ import annotations

import logging
from collections.abc import Generator
from typing import Any

from fastapi import Request
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session, sessionmaker

from backend.app.core.config import Settings, get_settings

logger = logging.getLogger("pgconnect.db")

_engine: Engine | None = None
_session_factory: sessionmaker[Session] | None = None


def create_db_engine(
    database_url: str,
    *,
    echo: bool = False,
    settings: Settings | None = None,
) -> Engine:
    """Create a configured SQLAlchemy 2.0 engine without opening connections.

    Applies bounded connection pooling and timeouts for PostgreSQL while
    avoiding PostgreSQL-only pool arguments when running against SQLite in tests.
    """
    kwargs: dict[str, Any] = {
        "echo": echo,
        "future": True,
        "pool_pre_ping": True,
    }

    is_sqlite = database_url.lower().startswith("sqlite")
    if not is_sqlite:
        cfg = settings or get_settings()
        kwargs["pool_size"] = cfg.DB_POOL_SIZE
        kwargs["max_overflow"] = cfg.DB_MAX_OVERFLOW
        kwargs["pool_timeout"] = cfg.DB_POOL_TIMEOUT_SECONDS
        kwargs["pool_recycle"] = cfg.DB_POOL_RECYCLE_SECONDS
        if database_url.lower().startswith("postgresql"):
            kwargs["connect_args"] = {
                "connect_timeout": cfg.DB_CONNECT_TIMEOUT_SECONDS
            }

    return create_engine(database_url, **kwargs)


def get_engine(settings: Settings | None = None) -> Engine:
    """Return the lazily initialized singleton SQLAlchemy engine."""
    global _engine
    if _engine is None:
        cfg = settings or get_settings()
        _engine = create_db_engine(
            cfg.DATABASE_URL,
            echo=cfg.DEBUG,
            settings=cfg,
        )
    return _engine


def get_session_factory(settings: Settings | None = None) -> sessionmaker[Session]:
    """Return the lazily initialized singleton session factory."""
    global _session_factory
    if _session_factory is None:
        _session_factory = sessionmaker(
            bind=get_engine(settings),
            autoflush=False,
            autocommit=False,
            expire_on_commit=False,
            class_=Session,
        )
    return _session_factory


def get_db(request: Request) -> Generator[Session, None, None]:
    """FastAPI dependency yielding a scoped SQLAlchemy session with rollback safety."""
    settings: Settings | None = None
    app = request.scope.get("app")
    if app is not None:
        state_settings = getattr(app.state, "settings", None)
        if isinstance(state_settings, Settings):
            settings = state_settings

    session = get_session_factory(settings)()
    try:
        yield session
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def check_database_readiness(settings: Settings | None = None) -> bool:
    """Execute a minimal `SELECT 1` probe without leaking credentials or errors."""
    try:
        engine = get_engine(settings)
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
        return True
    except Exception:
        # Never log full connection URLs or credentials; record error class only.
        logger.warning("Database readiness check failed", exc_info=False)
        return False


def dispose_engine() -> None:
    """Dispose the engine connection pool if it was initialized."""
    global _engine, _session_factory
    if _engine is not None:
        _engine.dispose()
        _engine = None
    _session_factory = None
