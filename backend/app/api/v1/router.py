"""Versioned API v1 root router."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Response, status

from backend.app.api.deps import get_app_settings
from backend.app.api.v1.admin_bookings import router as admin_bookings_router
from backend.app.api.v1.admin_listings import router as admin_listings_router
from backend.app.api.v1.admin_users import router as admin_users_router
from backend.app.api.v1.auth import router as auth_router
from backend.app.api.v1.bookings import router as bookings_router
from backend.app.api.v1.contractor import router as contractor_router
from backend.app.api.v1.inquiries import router as inquiries_router
from backend.app.api.v1.listings import router as listings_router
from backend.app.api.v1.media import router as media_router
from backend.app.api.v1.provider import router as provider_router
from backend.app.api.v1.shortlist import router as shortlist_router
from backend.app.api.v1.users import router as users_router
from backend.app.core.config import Settings
from backend.app.db.session import check_database_readiness

api_router = APIRouter()
api_router.include_router(auth_router)
api_router.include_router(listings_router)
api_router.include_router(admin_users_router)
api_router.include_router(admin_listings_router)
api_router.include_router(admin_bookings_router)
api_router.include_router(contractor_router)
api_router.include_router(provider_router)
api_router.include_router(media_router)
api_router.include_router(shortlist_router)
api_router.include_router(bookings_router)
api_router.include_router(inquiries_router)
api_router.include_router(users_router)


@api_router.get("/health", tags=["Health"])
def health_check() -> dict[str, str]:
    """Liveness probe: confirms the process is running (independent of database)."""
    return {"status": "ok"}


@api_router.get("/ready", tags=["Health"])
def readiness_check(
    response: Response,
    settings: Settings = Depends(get_app_settings),
) -> dict[str, str]:
    """Readiness probe: confirms database connectivity via minimal `SELECT 1`."""
    if not check_database_readiness(settings):
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return {"status": "unavailable"}
    return {"status": "ready"}
