"""Reusable FastAPI authentication and authorization dependencies."""

from __future__ import annotations

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from backend.app.core.config import Settings, get_settings
from backend.app.db.session import get_db
from backend.app.models.user import User, UserRole, UserStatus
from backend.app.repositories import user_repository
from backend.app.services.token_service import (
    TokenConfigError,
    TokenError,
    decode_access_token,
)

_bearer_scheme = HTTPBearer(auto_error=False)
_WWW_AUTH_HEADER = {"WWW-Authenticate": "Bearer"}


def get_app_settings(request: Request) -> Settings:
    """Return the Settings bound to the running FastAPI application."""
    state_settings = getattr(request.app.state, "settings", None)
    if isinstance(state_settings, Settings):
        return state_settings
    return get_settings()


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> User:
    """Authenticate a Bearer access token and load the authoritative DB user.

    Rejects missing, malformed, expired, wrong-algorithm, wrong-issuer,
    wrong-audience, and wrong-type tokens, as well as deleted or disabled users.
    Never trusts role claims inside the JWT payload.
    """
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
            headers=_WWW_AUTH_HEADER,
        )

    try:
        claims = decode_access_token(credentials.credentials, settings=settings)
    except TokenConfigError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Authentication service is misconfigured.",
        ) from exc
    except TokenError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token.",
            headers=_WWW_AUTH_HEADER,
        ) from exc

    user = user_repository.get_by_id(db, claims.sub)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
            headers=_WWW_AUTH_HEADER,
        )

    if user.status != UserStatus.ACTIVE:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is disabled.",
        )

    return user


def require_active_user(
    current_user: User = Depends(get_current_user),
) -> User:
    """Require an authenticated user whose current DB status is ACTIVE."""
    if current_user.status != UserStatus.ACTIVE:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is disabled.",
        )
    return current_user


def require_contractor(
    current_user: User = Depends(require_active_user),
) -> User:
    """Require an active user whose authoritative DB role is CONTRACTOR."""
    if current_user.role != UserRole.CONTRACTOR:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Property Provider privileges required.",
        )
    return current_user


def require_admin(
    current_user: User = Depends(require_active_user),
) -> User:
    """Require an active user whose authoritative DB role is ADMIN."""
    if current_user.role != UserRole.ADMIN:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator privileges required.",
        )
    return current_user

