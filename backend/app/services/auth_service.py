"""Authentication and refresh-session orchestration service."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import timedelta

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.core.config import Settings
from backend.app.db.base import ensure_utc, utc_now
from backend.app.models.user import User, UserRole, UserStatus, normalize_email
from backend.app.repositories import auth_session_repository, user_repository
from backend.app.services.password_service import (
    get_dummy_password_hash,
    hash_password,
    needs_rehash,
    validate_password_strength,
    verify_password,
)
from backend.app.services.token_service import (
    create_access_token,
    generate_csrf_token,
    generate_refresh_token,
    hash_refresh_token,
    verify_refresh_token_hash,
)


class AuthError(Exception):
    """Base domain error for authentication operations."""


class EmailAlreadyRegisteredError(AuthError):
    """Raised when registering an email that already exists."""


class WeakPasswordError(AuthError):
    """Raised when a supplied password fails strength validation."""


class InvalidCredentialsError(AuthError):
    """Raised on wrong email/password (generic to avoid user enumeration)."""


class AccountDisabledError(AuthError):
    """Raised when a disabled user attempts to authenticate or refresh."""


class InvalidRefreshTokenError(AuthError):
    """Raised when a refresh token is missing, unknown, expired, or revoked."""


class RefreshTokenReuseError(InvalidRefreshTokenError):
    """Raised when a previously rotated/revoked refresh token is reused."""


@dataclass(frozen=True, slots=True)
class AuthSessionResult:
    """Tokens and user profile issued after login or refresh rotation."""

    user: User
    access_token: str
    refresh_token: str
    csrf_token: str
    expires_in: int


def _register_account(
    db: Session,
    *,
    email: str,
    password: str,
    full_name: str,
    role: UserRole,
) -> User:
    normalized_email = normalize_email(email)
    try:
        validate_password_strength(password, email=normalized_email)
    except ValueError as exc:
        raise WeakPasswordError(str(exc)) from exc

    if user_repository.get_by_email(db, normalized_email) is not None:
        raise EmailAlreadyRegisteredError("An account with this email already exists.")

    hashed = hash_password(password)
    try:
        user = user_repository.create(
            db,
            email=normalized_email,
            hashed_password=hashed,
            full_name=full_name,
            role=role,
            status=UserStatus.ACTIVE,
            is_email_verified=False,
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise EmailAlreadyRegisteredError(
            "An account with this email already exists."
        ) from exc

    db.refresh(user)
    return user


def register_user(
    db: Session,
    *,
    email: str,
    password: str,
    full_name: str,
) -> User:
    """Register a standard active user with role strictly forced to USER."""
    return _register_account(
        db,
        email=email,
        password=password,
        full_name=full_name,
        role=UserRole.USER,
    )


def register_provider(
    db: Session,
    *,
    email: str,
    password: str,
    full_name: str,
) -> User:
    """Register a property provider account with role strictly forced to CONTRACTOR."""
    return _register_account(
        db,
        email=email,
        password=password,
        full_name=full_name,
        role=UserRole.CONTRACTOR,
    )


def _issue_session_tokens(
    db: Session,
    *,
    user: User,
    settings: Settings,
    family_id: uuid.UUID | None = None,
) -> AuthSessionResult:
    now = utc_now()
    raw_refresh = generate_refresh_token()
    refresh_hash = hash_refresh_token(raw_refresh)
    expires_at = now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
    session_family = family_id or uuid.uuid4()

    auth_session_repository.create(
        db,
        user_id=user.id,
        family_id=session_family,
        refresh_token_hash=refresh_hash,
        expires_at=expires_at,
    )

    access_token, _payload = create_access_token(
        user_id=user.id,
        settings=settings,
        now=now,
    )
    csrf_token = generate_csrf_token()
    return AuthSessionResult(
        user=user,
        access_token=access_token,
        refresh_token=raw_refresh,
        csrf_token=csrf_token,
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
    )


def login_user(
    db: Session,
    *,
    email: str,
    password: str,
    settings: Settings,
) -> AuthSessionResult:
    """Authenticate credentials, create a refresh session, and issue tokens."""
    normalized_email = normalize_email(email)
    user = user_repository.get_by_email(db, normalized_email)

    if user is None:
        # Equalize timing so unknown emails behave similarly to wrong passwords.
        verify_password(password, get_dummy_password_hash())
        raise InvalidCredentialsError("Invalid email or password.")

    if not verify_password(password, user.hashed_password):
        raise InvalidCredentialsError("Invalid email or password.")

    if user.status != UserStatus.ACTIVE:
        raise AccountDisabledError("Account is disabled.")

    now = utc_now()
    if needs_rehash(user.hashed_password):
        user.hashed_password = hash_password(password)

    user_repository.update_last_login(db, user, timestamp=now)
    result = _issue_session_tokens(db, user=user, settings=settings)
    db.commit()
    db.refresh(user)
    return result


def rotate_refresh_session(
    db: Session,
    *,
    raw_refresh_token: str,
    settings: Settings,
) -> AuthSessionResult:
    """Validate and atomically rotate a refresh-token session.

    Detects reuse of revoked/rotated tokens and revokes the entire token family
    so compromised chains are invalidated immediately.
    """
    if not raw_refresh_token or not raw_refresh_token.strip():
        raise InvalidRefreshTokenError("Missing refresh token.")

    now = utc_now()
    token_hash = hash_refresh_token(raw_refresh_token)
    existing = auth_session_repository.get_by_token_hash(
        db,
        token_hash,
        for_update=True,
    )

    if existing is None or not verify_refresh_token_hash(
        raw_refresh_token, existing.refresh_token_hash
    ):
        raise InvalidRefreshTokenError("Invalid refresh token.")

    if existing.revoked_at is not None:
        # Reuse detected: revoke the entire family and persist before raising.
        auth_session_repository.revoke_family(
            db,
            family_id=existing.family_id,
            timestamp=now,
        )
        db.commit()
        raise RefreshTokenReuseError("Refresh token reuse detected. Please log in again.")

    if ensure_utc(existing.expires_at) <= now:
        auth_session_repository.revoke_session(
            db,
            session_id=existing.id,
            timestamp=now,
        )
        db.commit()
        raise InvalidRefreshTokenError("Refresh token has expired.")

    user = user_repository.get_by_id(db, existing.user_id)
    if user is None:
        auth_session_repository.revoke_family(
            db,
            family_id=existing.family_id,
            timestamp=now,
        )
        db.commit()
        raise InvalidRefreshTokenError("Invalid refresh token.")

    if user.status != UserStatus.ACTIVE:
        auth_session_repository.revoke_all_for_user(
            db,
            user_id=user.id,
            timestamp=now,
        )
        db.commit()
        raise AccountDisabledError("Account is disabled.")

    new_raw_refresh = generate_refresh_token()
    new_refresh_hash = hash_refresh_token(new_raw_refresh)
    new_expires_at = now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)

    new_session = auth_session_repository.create(
        db,
        user_id=user.id,
        family_id=existing.family_id,
        refresh_token_hash=new_refresh_hash,
        expires_at=new_expires_at,
    )

    rotated = auth_session_repository.atomic_rotate(
        db,
        old_session_id=existing.id,
        new_session_id=new_session.id,
        timestamp=now,
    )
    if not rotated:
        # Another concurrent request already rotated or revoked this session.
        family_id = existing.family_id
        db.rollback()
        auth_session_repository.revoke_family(
            db,
            family_id=family_id,
            timestamp=utc_now(),
        )
        db.commit()
        raise RefreshTokenReuseError("Refresh token reuse detected. Please log in again.")

    access_token, _payload = create_access_token(
        user_id=user.id,
        settings=settings,
        now=now,
    )
    csrf_token = generate_csrf_token()
    db.commit()
    db.refresh(user)

    return AuthSessionResult(
        user=user,
        access_token=access_token,
        refresh_token=new_raw_refresh,
        csrf_token=csrf_token,
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
    )


def logout_session(db: Session, *, raw_refresh_token: str | None) -> None:
    """Revoke the session associated with the presented refresh token, if any."""
    if not raw_refresh_token or not raw_refresh_token.strip():
        return

    token_hash = hash_refresh_token(raw_refresh_token)
    existing = auth_session_repository.get_by_token_hash(
        db,
        token_hash,
        for_update=True,
    )
    if existing is None or not verify_refresh_token_hash(
        raw_refresh_token, existing.refresh_token_hash
    ):
        return

    auth_session_repository.revoke_session(
        db,
        session_id=existing.id,
        timestamp=utc_now(),
    )
    db.commit()


def revoke_all_user_sessions(db: Session, *, user_id: uuid.UUID) -> int:
    """Revoke all active refresh sessions for the specified user."""
    count = auth_session_repository.revoke_all_for_user(
        db,
        user_id=user_id,
        timestamp=utc_now(),
    )
    db.commit()
    return count

