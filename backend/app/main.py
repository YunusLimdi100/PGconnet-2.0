"""FastAPI application entry point for PGConnect 3.0.

Start locally from the project root with:
    uvicorn backend.app.main:app --reload --port 8001
"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError

from backend.app.api.v1.router import api_router
from backend.app.core.config import Settings, get_settings
from backend.app.core.rate_limit import InMemorySlidingWindowRateLimiter
from backend.app.core.security import (
    API_V1_PREFIX,
    CORS_ALLOWED_HEADERS,
    CORS_ALLOWED_METHODS,
    MaxRequestBodySizeMiddleware,
    SecurityHeadersMiddleware,
    get_docs_config,
)
from backend.app.db.session import dispose_engine

logger = logging.getLogger("pgconnect.app")


def _register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(HTTPException)
    async def http_exception_handler(
        _request: Request, exc: HTTPException
    ) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": exc.detail},
            headers=exc.headers,
        )

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content={"detail": jsonable_encoder(exc.errors())},
        )

    @app.exception_handler(SQLAlchemyError)
    async def database_exception_handler(
        _request: Request, _exc: SQLAlchemyError
    ) -> JSONResponse:
        # Log full DB exception server-side; never leak SQL or schema details to clients.
        logger.exception("Database operation failed")
        return JSONResponse(
            status_code=500,
            content={"detail": "Internal server error"},
        )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(
        _request: Request, _exc: Exception
    ) -> JSONResponse:
        logger.exception("Unhandled server error")
        return JSONResponse(
            status_code=500,
            content={"detail": "Internal server error"},
        )


def create_app(settings: Settings | None = None) -> FastAPI:
    """Create and configure a PGConnect 3.0 FastAPI application instance."""
    cfg = settings or get_settings()
    docs_cfg = get_docs_config(cfg)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        # Never initialize tables or seed accounts automatically at startup.
        try:
            yield
        finally:
            dispose_engine()

    application = FastAPI(
        title=cfg.APP_NAME,
        version="3.0.0",
        debug=cfg.DEBUG,
        lifespan=lifespan,
        **docs_cfg,
    )
    application.state.settings = cfg
    application.state.rate_limiter = InMemorySlidingWindowRateLimiter()

    # Enforce body-size cap before routing and parsing JSON (with dedicated upload cap).
    application.add_middleware(
        MaxRequestBodySizeMiddleware,
        max_bytes=cfg.MAX_REQUEST_BODY_BYTES,
        upload_max_bytes=cfg.R2_MAX_UPLOAD_BYTES + 262_144,
    )

    # Strict CORS configuration sourced strictly from ALLOWED_ORIGINS.
    origins = cfg.allowed_origins_list
    has_wildcard = "*" in origins
    application.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=not has_wildcard and bool(origins),
        allow_methods=list(CORS_ALLOWED_METHODS),
        allow_headers=list(CORS_ALLOWED_HEADERS),
    )

    application.add_middleware(
        SecurityHeadersMiddleware,
        is_production=cfg.is_production,
    )

    _register_exception_handlers(application)
    application.include_router(api_router, prefix=API_V1_PREFIX)

    return application


app = create_app()

