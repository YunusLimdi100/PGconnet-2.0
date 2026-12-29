"""Self-service user profile business logic."""

from __future__ import annotations

from sqlalchemy.orm import Session

from backend.app.models.user import User


def update_own_profile(
    db: Session,
    *,
    user: User,
    full_name: str,
    phone: str | None = None,
    update_phone: bool = False,
) -> User:
    """Update only safe self-service fields on the authenticated user record."""
    try:
        user.full_name = full_name.strip()
        if update_phone:
            user.phone = phone
        db.commit()
    except Exception:
        db.rollback()
        raise

    db.refresh(user)
    return user

