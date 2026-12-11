"""Security headers, static image caching, and sliding-window rate limiting."""

from __future__ import annotations

import time
from collections import defaultdict, deque
from typing import Deque

from fastapi import HTTPException, Request, status
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import Response


class SecurityAndCacheMiddleware(BaseHTTPMiddleware):
    """Attach standard security headers and long-lived cache headers for static photos."""

    async def dispatch(self, request: Request, call_next) -> Response:
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")

        path = request.url.path
        if path.startswith("/imgs/"):
            if response.status_code == 200:
                # Original photos are immutable static assets; cache aggressively only on 200 OK
                response.headers["Cache-Control"] = "public, max-age=604800"
            else:
                response.headers["Cache-Control"] = "no-store"
        elif path == "/" or path.endswith(".html") or path.startswith("/css/") or path.startswith("/js/"):
            response.headers["Cache-Control"] = "no-cache"
        elif path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
        if path.startswith("/api/admin"):
            response.headers["X-Robots-Tag"] = "noindex, nofollow"
        return response


class SlidingWindowRateLimiter:
    """Simple per-IP sliding-window rate limiter for write endpoints."""

    def __init__(self, max_requests: int, window_seconds: int) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._hits: dict[str, Deque[float]] = defaultdict(deque)

    def reset(self) -> None:
        self._hits.clear()

    def check(self, request: Request) -> None:
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            client_ip = forwarded.split(",")[0].strip()
        elif request.client:
            client_ip = request.client.host
        else:
            client_ip = "unknown"

        now = time.monotonic()
        cutoff = now - self.window_seconds
        bucket = self._hits[client_ip]

        while bucket and bucket[0] < cutoff:
            bucket.popleft()

        if len(bucket) >= self.max_requests:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Забагато запитів. Будь ласка, спробуйте ще раз через хвилину.",
            )

        bucket.append(now)


order_rate_limiter = SlidingWindowRateLimiter(max_requests=8, window_seconds=60)
review_rate_limiter = SlidingWindowRateLimiter(max_requests=5, window_seconds=300)
