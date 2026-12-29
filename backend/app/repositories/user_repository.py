"""Repository for User persistence and admin user-management queries."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from backend.app.models.user import User, UserRole, UserStatus, normalize_email


def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def get_by_id(
    db: Session,
    user_id: uuid.UUID,
    *,
    for_update: bool = False,
) -> User | None:
    """Return a user by UUID primary key, or None if not found."""
    stmt = select(User).where(User.id == user_id)
    if for_update:
        stmt = stmt.with_for_update()
    return db.scalar(stmt)


def get_by_email(db: Session, email: str) -> User | None:
    """Return a user by normalized case-insensitive email lookup."""
    normalized = normalize_email(email)
    stmt = select(User).where(func.lower(User.email) == normalized)
    return db.scalar(stmt)


def count_admins(db: Session) -> int:
    """Return the total number of accounts holding the admin role."""
    stmt = select(func.count()).select_from(User).where(User.role == UserRole.ADMIN)
    return int(db.scalar(stmt) or 0)


def count_active_admins(db: Session) -> int:
    """Return the count of active administrator accounts."""
    stmt = (
        select(func.count())
        .select_from(User)
        .where(
            User.role == UserRole.ADMIN,
            User.status == UserStatus.ACTIVE,
        )
    )
    return int(db.scalar(stmt) or 0)


def list_users(
    db: Session,
    *,
    search: str | None = None,
    role: UserRole | None = None,
    status: UserStatus | None = None,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[User], int]:
    """Return paginated users matching optional search, role, and status filters."""
    conditions: list[Any] = []
    if search:
        pattern = f"%{_escape_like(search.lower())}%"
        conditions.append(
            or_(
                func.lower(User.full_name).like(pattern, escape="\\"),
                func.lower(User.email).like(pattern, escape="\\"),
            )
        )
    if role is not None:
        conditions.append(User.role == role)
    if status is not None:
        conditions.append(User.status == status)

    count_stmt = select(func.count()).select_from(User).where(*conditions)
    total = int(db.scalar(count_stmt) or 0)

    offset = (page - 1) * limit
    items_stmt = (
        select(User)
        .where(*conditions)
        .order_by(User.created_at.desc(), User.id.asc())
        .offset(offset)
        .limit(limit)
    )
    items = list(db.scalars(items_stmt).all())
    return items, total


def create(
    db: Session,
    *,
    email: str,
    hashed_password: str,
    full_name: str,
    role: UserRole = UserRole.USER,
    status: UserStatus = UserStatus.ACTIVE,
    is_email_verified: bool = False,
) -> User:
    """Stage a new User row (caller controls transaction commit)."""
    user = User(
        email=normalize_email(email),
        hashed_password=hashed_password,
        full_name=full_name.strip(),
        role=role,
        status=status,
        is_email_verified=is_email_verified,
    )
    db.add(user)
    db.flush()
    return user


def update_last_login(db: Session, user: User, *, timestamp: datetime) -> None:
    """Update the user's last_login_at timestamp within the active transaction."""
    user.last_login_at = timestamp
    db.flush()
