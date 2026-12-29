"""Repository for persistent refresh-token AuthSession operations."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from backend.app.models.auth_session import AuthSession


def get_by_token_hash(
    db: Session,
    token_hash: str,
    *,
    for_update: bool = False,
) -> AuthSession | None:
    """Fetch a refresh session by its SHA-256 token hash."""
    stmt = select(AuthSession).where(AuthSession.refresh_token_hash == token_hash)
    if for_update:
        stmt = stmt.with_for_update()
    return db.scalar(stmt)


def create(
    db: Session,
    *,
    user_id: uuid.UUID,
    family_id: uuid.UUID,
    refresh_token_hash: str,
    expires_at: datetime,
) -> AuthSession:
    """Stage a new AuthSession row (caller controls transaction commit)."""
    session = AuthSession(
        user_id=user_id,
        family_id=family_id,
        refresh_token_hash=refresh_token_hash,
        expires_at=expires_at,
    )
    db.add(session)
    db.flush()
    return session


def atomic_rotate(
    db: Session,
    *,
    old_session_id: uuid.UUID,
    new_session_id: uuid.UUID,
    timestamp: datetime,
) -> bool:
    """Atomically mark an active session as rotated.

    Returns True only if the row was still unrevoked (`revoked_at IS NULL`),
    preventing two concurrent refresh requests from both succeeding.
    """
    stmt = (
        update(AuthSession)
        .where(
            AuthSession.id == old_session_id,
            AuthSession.revoked_at.is_(None),
        )
        .values(
            revoked_at=timestamp,
            replaced_by_session_id=new_session_id,
            last_used_at=timestamp,
        )
    )
    result = db.execute(stmt)
    return result.rowcount == 1


def revoke_session(
    db: Session,
    *,
    session_id: uuid.UUID,
    timestamp: datetime,
) -> int:
    """Revoke a single active session if not already revoked."""
    stmt = (
        update(AuthSession)
        .where(
            AuthSession.id == session_id,
            AuthSession.revoked_at.is_(None),
        )
        .values(revoked_at=timestamp, last_used_at=timestamp)
    )
    result = db.execute(stmt)
    return int(result.rowcount or 0)


def revoke_family(
    db: Session,
    *,
    family_id: uuid.UUID,
    timestamp: datetime,
) -> int:
    """Revoke all active sessions belonging to a refresh-token family."""
    stmt = (
        update(AuthSession)
        .where(
            AuthSession.family_id == family_id,
            AuthSession.revoked_at.is_(None),
        )
        .values(revoked_at=timestamp)
    )
    result = db.execute(stmt)
    return int(result.rowcount or 0)


def revoke_all_for_user(
    db: Session,
    *,
    user_id: uuid.UUID,
    timestamp: datetime,
) -> int:
    """Revoke every active refresh session belonging to a user."""
    stmt = (
        update(AuthSession)
        .where(
            AuthSession.user_id == user_id,
            AuthSession.revoked_at.is_(None),
        )
        .values(revoked_at=timestamp)
    )
    result = db.execute(stmt)
    return int(result.rowcount or 0)

