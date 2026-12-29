"""Self-service user profile endpoints under /api/v1/users."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from backend.app.api.deps import get_app_settings, require_active_user
from backend.app.core.config import Settings
from backend.app.core.rate_limit import enforce_rate_limit
from backend.app.db.session import get_db
from backend.app.models.user import User
from backend.app.schemas.auth import UserPublic
from backend.app.schemas.user import UserProfileUpdateRequest
from backend.app.services import user_service

router = APIRouter(prefix="/users", tags=["Users"])


@router.patch("/me", response_model=UserPublic)
def update_me(
    payload: UserProfileUpdateRequest,
    request: Request,
    current_user: User = Depends(require_active_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> UserPublic:
    """Update safe profile fields (full_name and optional phone) for the authenticated user."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="user_profile_update",
        identifier=str(current_user.id),
        limit=settings.RATE_LIMIT_PROFILE_UPDATE_PER_MINUTE,
    )
    updated = user_service.update_own_profile(
        db,
        user=current_user,
        full_name=payload.full_name,
        phone=payload.phone,
        update_phone="phone" in payload.model_fields_set,
    )
    return UserPublic.model_validate(updated)

