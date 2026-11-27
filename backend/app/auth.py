"""Signed HttpOnly cookie authentication for the Admin Panel."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from typing import Optional

from fastapi import HTTPException, Request, Response, status

from app.config import get_settings
from app.middleware import SlidingWindowRateLimiter

SESSION_COOKIE_NAME = "sushibar_admin_session"
SESSION_TTL_SECONDS = 60 * 60 * 12  # 12 hours

login_rate_limiter = SlidingWindowRateLimiter(max_requests=10, window_seconds=300)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def _sign(payload_b64: str, secret: str) -> str:
    sig = hmac.new(
        secret.encode("utf-8"),
        payload_b64.encode("ascii"),
        hashlib.sha256,
    ).digest()
    return _b64url_encode(sig)


def verify_credentials(username: str, password: str) -> bool:
    settings = get_settings()
    user_ok = hmac.compare_digest(username.strip(), settings.admin_username)
    pass_ok = hmac.compare_digest(password, settings.admin_password)
    return user_ok and pass_ok


def create_session_token(username: str) -> str:
    settings = get_settings()
    payload = {
        "u": username,
        "exp": int(time.time()) + SESSION_TTL_SECONDS,
    }
    payload_b64 = _b64url_encode(
        json.dumps(payload, separators=(",", ":")).encode("utf-8")
    )
    signature = _sign(payload_b64, settings.admin_secret_key)
    return f"{payload_b64}.{signature}"


def verify_session_token(token: str) -> Optional[str]:
    if not token or "." not in token:
        return None
    try:
        payload_b64, provided_sig = token.split(".", 1)
    except ValueError:
        return None

    settings = get_settings()
    expected_sig = _sign(payload_b64, settings.admin_secret_key)
    if not hmac.compare_digest(provided_sig, expected_sig):
        return None

    try:
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except Exception:
        return None

    username = str(payload.get("u", ""))
    exp = int(payload.get("exp", 0))
    if exp < int(time.time()):
        return None
    if not hmac.compare_digest(username, settings.admin_username):
        return None
    return username


def set_session_cookie(response: Response, username: str) -> None:
    settings = get_settings()
    token = create_session_token(username)
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=SESSION_TTL_SECONDS,
        httponly=True,
        samesite="lax",
        secure=(settings.environment == "production"),
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/")


def require_admin(request: Request) -> str:
    token = request.cookies.get(SESSION_COOKIE_NAME, "")
    username = verify_session_token(token)
    if not username:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Необхідна авторизація адміністратора",
        )
    return username
