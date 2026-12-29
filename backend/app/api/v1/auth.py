"""Versioned authentication endpoints under /api/v1/auth."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from backend.app.api.deps import get_app_settings, require_active_user
from backend.app.core.config import Settings
from backend.app.core.rate_limit import enforce_rate_limit, get_client_ip
from backend.app.core.security import (
    clear_auth_cookies,
    set_auth_cookies,
    verify_csrf_request,
)
from backend.app.db.session import get_db
from backend.app.models.user import User
from backend.app.schemas.auth import (
    LoginRequest,
    MessageResponse,
    RegisterRequest,
    TokenResponse,
    UserPublic,
)
from backend.app.services import auth_service
from backend.app.services.auth_service import (
    AccountDisabledError,
    EmailAlreadyRegisteredError,
    InvalidCredentialsError,
    InvalidRefreshTokenError,
    RefreshTokenReuseError,
    WeakPasswordError,
)
from backend.app.services.token_service import TokenConfigError

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _error_response_clearing_cookies(
    *,
    status_code: int,
    detail: str,
    settings: Settings,
) -> JSONResponse:
    headers = (
        {"WWW-Authenticate": "Bearer"}
        if status_code == status.HTTP_401_UNAUTHORIZED
        else None
    )
    response = JSONResponse(
        status_code=status_code,
        content={"detail": detail},
        headers=headers,
    )
    clear_auth_cookies(response, settings=settings)
    return response


@router.post(
    "/register",
    response_model=UserPublic,
    status_code=status.HTTP_201_CREATED,
)
def register(
    payload: RegisterRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> UserPublic:
    """Register a standard user account (role is always forced to 'user')."""
    client_ip = get_client_ip(request, trusted_proxy_count=settings.TRUSTED_PROXY_COUNT)
    enforce_rate_limit(
        request,
        settings=settings,
        scope="auth_register_ip",
        identifier=client_ip,
        limit=settings.RATE_LIMIT_REGISTER_PER_MINUTE,
    )
    try:
        user = auth_service.register_user(
            db,
            email=payload.email,
            password=payload.password,
            full_name=payload.full_name,
        )
    except WeakPasswordError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    except EmailAlreadyRegisteredError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    return UserPublic.model_validate(user)


@router.post(
    "/register-provider",
    response_model=UserPublic,
    status_code=status.HTTP_201_CREATED,
)
def register_provider(
    payload: RegisterRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> UserPublic:
    """Register a Property Provider account (role is always forced to 'contractor').

    No manual approval or verification is required before publishing listings.
    """
    client_ip = get_client_ip(request, trusted_proxy_count=settings.TRUSTED_PROXY_COUNT)
    enforce_rate_limit(
        request,
        settings=settings,
        scope="auth_register_ip",
        identifier=client_ip,
        limit=settings.RATE_LIMIT_REGISTER_PER_MINUTE,
    )
    try:
        user = auth_service.register_provider(
            db,
            email=payload.email,
            password=payload.password,
            full_name=payload.full_name,
        )
    except WeakPasswordError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    except EmailAlreadyRegisteredError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    return UserPublic.model_validate(user)


@router.post("/login", response_model=TokenResponse)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> TokenResponse:
    """Authenticate user credentials and issue access token + HttpOnly refresh cookie."""
    client_ip = get_client_ip(request, trusted_proxy_count=settings.TRUSTED_PROXY_COUNT)
    enforce_rate_limit(
        request,
        settings=settings,
        scope="auth_login_ip",
        identifier=client_ip,
        limit=settings.RATE_LIMIT_LOGIN_IP_PER_MINUTE,
    )
    enforce_rate_limit(
        request,
        settings=settings,
        scope="auth_login_account",
        identifier=f"{client_ip}:{payload.email}",
        limit=settings.RATE_LIMIT_LOGIN_ACCOUNT_PER_MINUTE,
    )
    try:
        result = auth_service.login_user(
            db,
            email=payload.email,
            password=payload.password,
            settings=settings,
        )
    except TokenConfigError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Authentication service is misconfigured.",
        ) from exc
    except InvalidCredentialsError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
    except AccountDisabledError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is disabled.",
        ) from exc

    set_auth_cookies(
        response,
        refresh_token=result.refresh_token,
        csrf_token=result.csrf_token,
        settings=settings,
    )
    return TokenResponse(
        access_token=result.access_token,
        token_type="bearer",
        expires_in=result.expires_in,
        csrf_token=result.csrf_token,
        user=UserPublic.model_validate(result.user),
    )


@router.post("/refresh", response_model=TokenResponse)
def refresh(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> TokenResponse | JSONResponse:
    """Rotate the HttpOnly refresh-token cookie and issue a fresh access token."""
    client_ip = get_client_ip(request, trusted_proxy_count=settings.TRUSTED_PROXY_COUNT)
    enforce_rate_limit(
        request,
        settings=settings,
        scope="auth_refresh_ip",
        identifier=client_ip,
        limit=settings.RATE_LIMIT_REFRESH_PER_MINUTE,
    )
    verify_csrf_request(request, settings=settings)
    raw_refresh = request.cookies.get(settings.REFRESH_TOKEN_COOKIE_NAME, "")

    try:
        result = auth_service.rotate_refresh_session(
            db,
            raw_refresh_token=raw_refresh,
            settings=settings,
        )
    except TokenConfigError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Authentication service is misconfigured.",
        ) from exc
    except RefreshTokenReuseError:
        return _error_response_clearing_cookies(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token reuse detected. Please log in again.",
            settings=settings,
        )
    except InvalidRefreshTokenError:
        return _error_response_clearing_cookies(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired refresh token.",
            settings=settings,
        )
    except AccountDisabledError:
        return _error_response_clearing_cookies(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is disabled.",
            settings=settings,
        )

    set_auth_cookies(
        response,
        refresh_token=result.refresh_token,
        csrf_token=result.csrf_token,
        settings=settings,
    )
    return TokenResponse(
        access_token=result.access_token,
        token_type="bearer",
        expires_in=result.expires_in,
        csrf_token=result.csrf_token,
        user=UserPublic.model_validate(result.user),
    )


@router.post("/logout", response_model=MessageResponse)
def logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> MessageResponse:
    """Revoke the current refresh session and clear authentication cookies."""
    verify_csrf_request(request, settings=settings)
    raw_refresh = request.cookies.get(settings.REFRESH_TOKEN_COOKIE_NAME)
    auth_service.logout_session(db, raw_refresh_token=raw_refresh)
    clear_auth_cookies(response, settings=settings)
    return MessageResponse(detail="Successfully logged out.")


@router.get("/me", response_model=UserPublic)
def get_me(
    current_user: User = Depends(require_active_user),
) -> UserPublic:
    """Return the authenticated user's safe profile from the database."""
    return UserPublic.model_validate(current_user)

