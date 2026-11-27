"""Signed HttpOnly cookie authentication, PBKDF2 password hashing, and brute-force lockout."""

from __future__ import annotations

import base64
import getpass
import hashlib
import hmac
import json
import secrets
import time
from typing import Optional

from fastapi import HTTPException, Request, Response, status

from app.config import get_settings
from app.middleware import SlidingWindowRateLimiter

SESSION_COOKIE_NAME = "sushibar_admin_session"
SESSION_TTL_SECONDS = 60 * 60 * 12  # 12 hours
PBKDF2_ITERATIONS = 310_000
MAX_FAILED_LOGINS = 5
LOCKOUT_SECONDS = 15 * 60  # 15 minutes

login_rate_limiter = SlidingWindowRateLimiter(max_requests=15, window_seconds=300)


class LoginLockoutTracker:
    """Tracks consecutive failed admin login attempts per client IP."""

    def __init__(self, max_failures: int = MAX_FAILED_LOGINS, lockout_seconds: int = LOCKOUT_SECONDS) -> None:
        self.max_failures = max_failures
        self.lockout_seconds = lockout_seconds
        self._failures: dict[str, int] = {}
        self._locked_until: dict[str, float] = {}

    def reset(self) -> None:
        self._failures.clear()
        self._locked_until.clear()

    def is_locked(self, client_ip: str) -> tuple[bool, int]:
        until = self._locked_until.get(client_ip, 0.0)
        now = time.monotonic()
        if until > now:
            return True, int(until - now) + 1
        if until:
            self._locked_until.pop(client_ip, None)
            self._failures.pop(client_ip, None)
        return False, 0

    def record_failure(self, client_ip: str) -> tuple[int, bool]:
        count = self._failures.get(client_ip, 0) + 1
        self._failures[client_ip] = count
        locked = False
        if count >= self.max_failures:
            self._locked_until[client_ip] = time.monotonic() + self.lockout_seconds
            locked = True
        return count, locked

    def record_success(self, client_ip: str) -> None:
        self._failures.pop(client_ip, None)
        self._locked_until.pop(client_ip, None)


login_lockout = LoginLockoutTracker()


def get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    if request.client:
        return request.client.host
    return "unknown"


def hash_password(password: str, iterations: int = PBKDF2_ITERATIONS) -> str:
    """Create a salted PBKDF2-HMAC-SHA256 hash string for .env ADMIN_PASSWORD_HASH."""
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return f"pbkdf2_sha256${iterations}${salt.hex()}${dk.hex()}"


def verify_password_hash(password: str, stored_hash: str) -> bool:
    try:
        algo, iter_str, salt_hex, expected_hex = stored_hash.split("$", 3)
        if algo != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
        salt = bytes.fromhex(salt_hex)
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
        return hmac.compare_digest(dk.hex(), expected_hex)
    except Exception:
        return False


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

    if settings.admin_password_hash:
        pass_ok = verify_password_hash(password, settings.admin_password_hash)
    elif settings.admin_password:
        pass_ok = hmac.compare_digest(password, settings.admin_password)
    else:
        pass_ok = False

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


if __name__ == "__main__":
    pwd = getpass.getpass("Введіть новий пароль адміністратора: ")
    if len(pwd) < 8:
        print("Помилка: пароль має містити щонайменше 8 символів.")
    else:
        print("\nДодайте цей рядок у ваш .env (і видаліть ADMIN_PASSWORD):")
        print(f"ADMIN_PASSWORD_HASH={hash_password(pwd)}")
