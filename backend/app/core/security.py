"""Centralized HTTP and authentication security configuration."""

from __future__ import annotations

import hmac

from fastapi import HTTPException, Request, Response, status
from starlette.middleware.base import BaseHTTPMiddleware

from backend.app.core.config import Settings

API_V1_PREFIX = "/api/v1"

CORS_ALLOWED_METHODS: tuple[str, ...] = ("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
CORS_ALLOWED_HEADERS: tuple[str, ...] = (
    "Authorization",
    "Content-Type",
    "Accept",
    "X-CSRF-Token",
)


def get_docs_config(settings: Settings) -> dict[str, str | None]:
    """Disable interactive OpenAPI documentation in production."""
    if settings.is_production:
        return {"docs_url": None, "redoc_url": None, "openapi_url": None}
    return {
        "docs_url": "/docs",
        "redoc_url": "/redoc",
        "openapi_url": "/openapi.json",
    }


def set_auth_cookies(
    response: Response,
    *,
    refresh_token: str,
    csrf_token: str,
    settings: Settings,
) -> None:
    """Attach the HttpOnly refresh cookie and matching CSRF double-submit cookie."""
    max_age = settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400
    response.set_cookie(
        key=settings.REFRESH_TOKEN_COOKIE_NAME,
        value=refresh_token,
        max_age=max_age,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.REFRESH_TOKEN_COOKIE_SAMESITE,
        path=settings.REFRESH_TOKEN_COOKIE_PATH,
    )
    response.set_cookie(
        key=settings.CSRF_COOKIE_NAME,
        value=csrf_token,
        max_age=max_age,
        httponly=False,
        secure=settings.cookie_secure,
        samesite=settings.REFRESH_TOKEN_COOKIE_SAMESITE,
        # Root path allows same-origin frontend JavaScript at `/` to read the
        # non-HttpOnly double-submit token after a full browser reload.
        path="/",
    )


def clear_auth_cookies(response: Response, *, settings: Settings) -> None:
    """Expire refresh and CSRF cookies using matching cookie attributes."""
    response.delete_cookie(
        key=settings.REFRESH_TOKEN_COOKIE_NAME,
        path=settings.REFRESH_TOKEN_COOKIE_PATH,
        secure=settings.cookie_secure,
        samesite=settings.REFRESH_TOKEN_COOKIE_SAMESITE,
        httponly=True,
    )
    response.delete_cookie(
        key=settings.CSRF_COOKIE_NAME,
        path="/",
        secure=settings.cookie_secure,
        samesite=settings.REFRESH_TOKEN_COOKIE_SAMESITE,
        httponly=False,
    )


def verify_csrf_request(request: Request, *, settings: Settings) -> None:
    """Verify Origin (when sent) and double-submit CSRF token for cookie auth endpoints."""
    origin = request.headers.get("origin")
    if origin is not None:
        normalized_origin = origin.strip().rstrip("/")
        allowed = settings.allowed_origins_list
        if "*" not in allowed and normalized_origin not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Request origin is not allowed.",
            )

    csrf_cookie = request.cookies.get(settings.CSRF_COOKIE_NAME, "")
    csrf_header = request.headers.get(settings.CSRF_HEADER_NAME, "")
    if not csrf_cookie or not csrf_header:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Missing CSRF token.",
        )
    if not hmac.compare_digest(csrf_cookie, csrf_header):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid CSRF token.",
        )


class RequestBodyTooLargeError(Exception):
    """Internal signal raised when a streaming request body exceeds the configured limit."""


class MaxRequestBodySizeMiddleware:
    """Pure ASGI middleware enforcing request body caps (HTTP 413)."""

    def __init__(
        self,
        app,
        *,
        max_bytes: int = 1_048_576,
        upload_max_bytes: int | None = None,
    ) -> None:
        import re

        self.app = app
        self._max_bytes = max_bytes
        self._upload_max_bytes = (
            upload_max_bytes if upload_max_bytes is not None else max_bytes
        )
        self._upload_path_re = re.compile(
            r"^/api/v1/(?:admin|contractor|provider)/listings/[^/]+/images$"
        )

    def _limit_for_scope(self, scope) -> int:
        method = str(scope.get("method", "")).upper()
        path = str(scope.get("path", ""))
        if method == "POST" and self._upload_path_re.match(path):
            return self._upload_max_bytes
        return self._max_bytes

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        limit_bytes = self._limit_for_scope(scope)
        headers = dict(scope.get("headers", []))
        content_length_raw = headers.get(b"content-length")
        if content_length_raw is not None:
            try:
                content_length = int(content_length_raw.decode("latin-1").strip())
                if content_length < 0:
                    raise ValueError("negative content length")
            except (UnicodeDecodeError, ValueError):
                await self._send_json(send, 400, "Invalid Content-Length header.")
                return
            if content_length > limit_bytes:
                await self._send_json(send, 413, "Request payload is too large.")
                return

        received_bytes = 0
        response_started = False

        async def _limited_receive():
            nonlocal received_bytes
            message = await receive()
            if message["type"] == "http.request":
                chunk = message.get("body", b"")
                received_bytes += len(chunk)
                if received_bytes > limit_bytes:
                    raise RequestBodyTooLargeError()
            return message

        async def _tracked_send(message):
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, _limited_receive, _tracked_send)
        except RequestBodyTooLargeError:
            if not response_started:
                await self._send_json(send, 413, "Request payload is too large.")

    @staticmethod
    async def _send_json(send, status_code: int, detail: str) -> None:
        import json

        body = json.dumps({"detail": detail}).encode("utf-8")
        await send(
            {
                "type": "http.response.start",
                "status": status_code,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode("latin-1")),
                ],
            }
        )
        await send({"type": "http.response.body", "body": body})


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Attach baseline defensive HTTP security headers to every response."""

    def __init__(self, app, *, is_production: bool = False) -> None:
        super().__init__(app)
        self._is_production = is_production

    async def dispatch(self, request: Request, call_next) -> Response:
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault(
            "Permissions-Policy", "camera=(), microphone=(), geolocation=()"
        )
        if request.url.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
        if self._is_production:
            response.headers.setdefault(
                "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
            )
        return response

