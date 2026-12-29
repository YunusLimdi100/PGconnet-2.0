"""Configurable sliding-window rate limiting with a pluggable backend protocol.

The default `InMemorySlidingWindowRateLimiter` requires no paid external service
and is suitable for single-process development, tests, and small deployments.
For horizontally scaled / multi-worker production hosting, swap in a shared
backend (e.g., Redis/Upstash) or enforce edge limits (e.g., Cloudflare WAF).
"""

from __future__ import annotations

import math
import threading
import time
from collections import deque
from dataclasses import dataclass
from typing import Protocol

from fastapi import HTTPException, Request, status

from backend.app.core.config import Settings


@dataclass(frozen=True, slots=True)
class RateLimitResult:
    """Outcome of a single rate-limit evaluation."""

    allowed: bool
    limit: int
    remaining: int
    retry_after_seconds: int


class RateLimiterBackend(Protocol):
    """Protocol enabling future Redis or edge-backed rate limiters."""

    def check(
        self,
        key: str,
        *,
        limit: int,
        window_seconds: int = 60,
    ) -> RateLimitResult: ...

    def reset(self) -> None: ...


class InMemorySlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter with bounded memory."""

    def __init__(self, *, max_keys: int = 10_000) -> None:
        self._max_keys = max_keys
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = {}

    def check(
        self,
        key: str,
        *,
        limit: int,
        window_seconds: int = 60,
    ) -> RateLimitResult:
        now = time.monotonic()
        cutoff = now - window_seconds

        with self._lock:
            if len(self._buckets) >= self._max_keys and key not in self._buckets:
                self._evict_expired(cutoff)

            bucket = self._buckets.get(key)
            if bucket is None:
                bucket = deque()
                self._buckets[key] = bucket

            while bucket and bucket[0] <= cutoff:
                bucket.popleft()

            if len(bucket) >= limit:
                retry_after = max(1, math.ceil((bucket[0] + window_seconds) - now))
                return RateLimitResult(
                    allowed=False,
                    limit=limit,
                    remaining=0,
                    retry_after_seconds=retry_after,
                )

            bucket.append(now)
            return RateLimitResult(
                allowed=True,
                limit=limit,
                remaining=max(0, limit - len(bucket)),
                retry_after_seconds=0,
            )

    def _evict_expired(self, cutoff: float) -> None:
        stale_keys = [
            bucket_key
            for bucket_key, timestamps in self._buckets.items()
            if not timestamps or timestamps[-1] <= cutoff
        ]
        for bucket_key in stale_keys:
            del self._buckets[bucket_key]

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()


def get_client_ip(request: Request, *, trusted_proxy_count: int = 0) -> str:
    """Extract client IP without trusting spoofable X-Forwarded-For headers.

    Only reads X-Forwarded-For (counting from the right) when the deployment
    explicitly configures `TRUSTED_PROXY_COUNT > 0`.
    """
    if trusted_proxy_count > 0:
        forwarded_for = request.headers.get("x-forwarded-for", "")
        if forwarded_for:
            hops = [part.strip() for part in forwarded_for.split(",") if part.strip()]
            if len(hops) >= trusted_proxy_count:
                return hops[-trusted_proxy_count]
            # Do not trust a header containing fewer hops than configured proxies.

    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def get_rate_limiter(request: Request) -> RateLimiterBackend:
    """Retrieve the per-app rate limiter instance."""
    limiter = getattr(request.app.state, "rate_limiter", None)
    if limiter is None:
        limiter = InMemorySlidingWindowRateLimiter()
        request.app.state.rate_limiter = limiter
    return limiter


def enforce_rate_limit(
    request: Request,
    *,
    settings: Settings,
    scope: str,
    identifier: str,
    limit: int,
    window_seconds: int = 60,
) -> None:
    """Raise HTTP 429 with Retry-After when a scoped rate limit is exceeded."""
    if not settings.RATE_LIMIT_ENABLED:
        return

    limiter = get_rate_limiter(request)
    result = limiter.check(
        f"{scope}:{identifier}",
        limit=limit,
        window_seconds=window_seconds,
    )
    if not result.allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests. Please try again later.",
            headers={"Retry-After": str(result.retry_after_seconds)},
        )

