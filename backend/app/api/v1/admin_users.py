"""Admin-only user and contractor lifecycle management endpoints."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from backend.app.api.deps import get_app_settings, require_admin
from backend.app.core.config import Settings
from backend.app.core.rate_limit import enforce_rate_limit
from backend.app.db.session import get_db
from backend.app.models.user import User, UserRole, UserStatus
from backend.app.schemas.admin_user import (
    AdminUserListResponse,
    AdminUserRoleUpdateRequest,
    AdminUserStatusUpdateRequest,
)
from backend.app.schemas.auth import UserPublic
from backend.app.services import admin_user_service
from backend.app.services.admin_user_service import (
    AdminRoleModificationForbiddenError,
    LastActiveAdminError,
    ManagedUserNotFoundError,
    SelfDeactivationError,
)

router = APIRouter(prefix="/admin", tags=["Admin Users & Contractors"])


@router.get("/users", response_model=AdminUserListResponse)
def list_users(
    search: str | None = Query(default=None, max_length=120),
    role: UserRole | None = Query(default=None),
    user_status: UserStatus | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1, le=10_000),
    limit: int = Query(default=20, ge=1, le=50),
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AdminUserListResponse:
    """Return a paginated list of safe user profiles."""
    items, total, total_pages = admin_user_service.list_users(
        db,
        search=search,
        role=role,
        status=user_status,
        page=page,
        limit=limit,
    )
    return AdminUserListResponse(
        items=[UserPublic.model_validate(u) for u in items],
        total=total,
        page=page,
        limit=limit,
        total_pages=total_pages,
    )


@router.get("/users/{user_id}", response_model=UserPublic)
def get_user(
    user_id: uuid.UUID,
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> UserPublic:
    """Return safe profile details for a specific user."""
    try:
        user = admin_user_service.get_user(db, user_id=user_id)
    except ManagedUserNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found.",
        ) from exc
    return UserPublic.model_validate(user)


@router.patch("/users/{user_id}/role", response_model=UserPublic)
def update_user_role(
    user_id: uuid.UUID,
    payload: AdminUserRoleUpdateRequest,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> UserPublic:
    """Promote/demote non-admin accounts between 'user' and 'contractor'."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="admin_write",
        identifier=str(admin_user.id),
        limit=settings.RATE_LIMIT_ADMIN_WRITE_PER_MINUTE,
    )
    try:
        updated = admin_user_service.update_user_role(
            db,
            user_id=user_id,
            new_role=UserRole(payload.role),
        )
    except ManagedUserNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found.",
        ) from exc
    except AdminRoleModificationForbiddenError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    return UserPublic.model_validate(updated)


@router.patch("/users/{user_id}/status", response_model=UserPublic)
def update_user_status(
    user_id: uuid.UUID,
    payload: AdminUserStatusUpdateRequest,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> UserPublic:
    """Activate or deactivate an account (revokes active sessions on disable)."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="admin_write",
        identifier=str(admin_user.id),
        limit=settings.RATE_LIMIT_ADMIN_WRITE_PER_MINUTE,
    )
    try:
        updated = admin_user_service.update_user_status(
            db,
            actor_admin_id=admin_user.id,
            user_id=user_id,
            new_status=UserStatus(payload.status),
        )
    except ManagedUserNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found.",
        ) from exc
    except SelfDeactivationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except LastActiveAdminError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    return UserPublic.model_validate(updated)


# ---------------------------------------------------------------------------
# Contractor Convenience Endpoints
# ---------------------------------------------------------------------------


@router.get("/contractors", response_model=AdminUserListResponse)
def list_contractors(
    search: str | None = Query(default=None, max_length=120),
    contractor_status: UserStatus | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1, le=10_000),
    limit: int = Query(default=20, ge=1, le=50),
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AdminUserListResponse:
    """List accounts holding the contractor role."""
    items, total, total_pages = admin_user_service.list_users(
        db,
        search=search,
        role=UserRole.CONTRACTOR,
        status=contractor_status,
        page=page,
        limit=limit,
    )
    return AdminUserListResponse(
        items=[UserPublic.model_validate(u) for u in items],
        total=total,
        page=page,
        limit=limit,
        total_pages=total_pages,
    )


@router.get("/contractors/{user_id}", response_model=UserPublic)
def get_contractor(
    user_id: uuid.UUID,
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> UserPublic:
    """Return safe profile details for a contractor account."""
    try:
        user = admin_user_service.get_contractor(db, user_id=user_id)
    except ManagedUserNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Contractor account not found.",
        ) from exc
    return UserPublic.model_validate(user)


@router.post("/contractors/{user_id}/promote", response_model=UserPublic)
def promote_to_contractor(
    user_id: uuid.UUID,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> UserPublic:
    """Promote an existing regular user account to contractor."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="admin_write",
        identifier=str(admin_user.id),
        limit=settings.RATE_LIMIT_ADMIN_WRITE_PER_MINUTE,
    )
    try:
        updated = admin_user_service.update_user_role(
            db,
            user_id=user_id,
            new_role=UserRole.CONTRACTOR,
        )
    except ManagedUserNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found.",
        ) from exc
    except AdminRoleModificationForbiddenError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    return UserPublic.model_validate(updated)


@router.post("/contractors/{user_id}/revoke", response_model=UserPublic)
def revoke_contractor_role(
    user_id: uuid.UUID,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> UserPublic:
    """Revoke contractor role back to 'user' without deleting history."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="admin_write",
        identifier=str(admin_user.id),
        limit=settings.RATE_LIMIT_ADMIN_WRITE_PER_MINUTE,
    )
    try:
        updated = admin_user_service.update_user_role(
            db,
            user_id=user_id,
            new_role=UserRole.USER,
        )
    except ManagedUserNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found.",
        ) from exc
    except AdminRoleModificationForbiddenError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    return UserPublic.model_validate(updated)

