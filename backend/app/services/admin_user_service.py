"""Business logic for admin user and contractor lifecycle management."""

from __future__ import annotations

import math
import uuid

from sqlalchemy import update
from sqlalchemy.orm import Session

from backend.app.db.base import utc_now
from backend.app.models.pg_listing import ListingStatus, PGListing
from backend.app.models.user import User, UserRole, UserStatus
from backend.app.repositories import auth_session_repository, user_repository


class AdminUserError(Exception):
    """Base domain error for admin user management."""


class ManagedUserNotFoundError(AdminUserError):
    """Raised when the target user account does not exist."""


class AdminRoleModificationForbiddenError(AdminUserError):
    """Raised when attempting to modify an administrator account's role here."""


class SelfDeactivationError(AdminUserError):
    """Raised when an administrator attempts to deactivate their own account."""


class LastActiveAdminError(AdminUserError):
    """Raised when disabling would leave zero active administrator accounts."""


def list_users(
    db: Session,
    *,
    search: str | None = None,
    role: UserRole | None = None,
    status: UserStatus | None = None,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[User], int, int]:
    cleaned_search = search.strip() if search and search.strip() else None
    items, total = user_repository.list_users(
        db,
        search=cleaned_search,
        role=role,
        status=status,
        page=page,
        limit=limit,
    )
    total_pages = math.ceil(total / limit) if total > 0 else 0
    return items, total, total_pages


def get_user(db: Session, *, user_id: uuid.UUID) -> User:
    user = user_repository.get_by_id(db, user_id)
    if user is None:
        raise ManagedUserNotFoundError("User not found.")
    return user


def get_contractor(db: Session, *, user_id: uuid.UUID) -> User:
    user = user_repository.get_by_id(db, user_id)
    if user is None or user.role != UserRole.CONTRACTOR:
        raise ManagedUserNotFoundError("Contractor account not found.")
    return user


def update_user_role(
    db: Session,
    *,
    user_id: uuid.UUID,
    new_role: UserRole,
) -> User:
    """Transition a non-admin account between `user` and `contractor`.

    Never modifies `admin` accounts and never silently deletes historical
    contractor assignments or booking history.
    """
    if new_role not in (UserRole.USER, UserRole.CONTRACTOR):
        raise AdminRoleModificationForbiddenError(
            "Only 'user' and 'contractor' roles may be assigned through this endpoint."
        )

    user = user_repository.get_by_id(db, user_id, for_update=True)
    if user is None:
        raise ManagedUserNotFoundError("User not found.")
    if user.role == UserRole.ADMIN:
        raise AdminRoleModificationForbiddenError(
            "Administrator roles cannot be modified through this endpoint."
        )

    try:
        user.role = new_role
        db.commit()
    except Exception:
        db.rollback()
        raise

    db.refresh(user)
    return user


def update_user_status(
    db: Session,
    *,
    actor_admin_id: uuid.UUID,
    user_id: uuid.UUID,
    new_status: UserStatus,
) -> User:
    """Activate or deactivate an account with safety guards and session revocation."""
    user = user_repository.get_by_id(db, user_id, for_update=True)
    if user is None:
        raise ManagedUserNotFoundError("User not found.")

    if new_status == UserStatus.DISABLED:
        if user.id == actor_admin_id:
            raise SelfDeactivationError("You cannot deactivate your own account.")

        if (
            user.role == UserRole.ADMIN
            and user.status == UserStatus.ACTIVE
            and user_repository.count_active_admins(db) <= 1
        ):
            raise LastActiveAdminError(
                "Cannot deactivate the last active administrator account."
            )

    now = utc_now()
    try:
        user.status = new_status
        if new_status == UserStatus.DISABLED:
            auth_session_repository.revoke_all_for_user(
                db,
                user_id=user.id,
                timestamp=now,
            )
            # Deactivate all active listings owned by the disabled account while
            # preserving owner_user_id and historical inquiries. Re-enabling the
            # account does NOT automatically reactivate old listings.
            db.execute(
                update(PGListing)
                .where(
                    PGListing.owner_user_id == user.id,
                    PGListing.status == ListingStatus.ACTIVE,
                )
                .values(
                    status=ListingStatus.INACTIVE,
                    deactivated_at=now,
                    updated_at=now,
                )
            )
        db.commit()
    except Exception:
        db.rollback()
        raise

    db.refresh(user)
    return user

