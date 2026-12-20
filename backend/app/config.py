"""Application configuration loaded from environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BACKEND_DIR.parent
ENV_FILE = PROJECT_ROOT / ".env"

# Load .env without overriding already-set process environment variables (important for tests)
load_dotenv(ENV_FILE, override=False)


def _parse_bool(value: str | None, default: bool = False) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _parse_origins(raw: str | None) -> list[str]:
    if not raw or not raw.strip():
        return [
            "http://localhost:5000",
            "http://127.0.0.1:5000",
            "http://localhost:5501",
            "http://127.0.0.1:5501",
        ]
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


@dataclass(frozen=True)
class Settings:
    port: int
    host: str
    environment: str
    allowed_origins: list[str]
    database_path: Path
    client_dir: Path
    menu_seed_path: Path
    telegram_bot_token: str
    telegram_chat_id: str
    telegram_enabled: bool
    admin_path: str
    admin_username: str
    admin_password: str
    admin_password_hash: str
    admin_secret_key: str
    liqpay_public_key: str = ""
    liqpay_private_key: str = ""
    liqpay_sandbox: bool = True
    liqpay_configured: bool = False
    payment_mock_mode: bool = True
    public_base_url: str = "http://127.0.0.1:5000"
    gemini_api_key: str = ""
    gemini_image_model: str = "gemini-2.5-flash-image"
    gemini_configured: bool = False
    min_order_amount: int = 150
    free_delivery_threshold: int = 500


def _normalize_admin_path(raw: str | None) -> str:
    val = (raw or "/admin").strip()
    if not val.startswith("/"):
        val = "/" + val
    val = val.rstrip("/")
    return val or "/admin"


def get_settings() -> Settings:
    db_raw = os.getenv("DATABASE_PATH", "data/sushi.db")
    db_path = Path(db_raw)
    if not db_path.is_absolute():
        db_path = PROJECT_ROOT / db_path

    token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.getenv("TELEGRAM_CHAT_ID", "").strip()
    tg_flag = _parse_bool(os.getenv("TELEGRAM_ENABLED"), default=True)
    environment = os.getenv("ENVIRONMENT", "development").strip().lower()

    liqpay_public = os.getenv("LIQPAY_PUBLIC_KEY", "").strip()
    liqpay_private = os.getenv("LIQPAY_PRIVATE_KEY", "").strip()
    liqpay_configured = bool(liqpay_public and liqpay_private)
    default_sandbox = liqpay_public.startswith("sandbox_") if liqpay_public else True
    liqpay_sandbox = _parse_bool(os.getenv("LIQPAY_SANDBOX"), default=default_sandbox)

    mock_default = (not liqpay_configured) and (environment != "production")
    payment_mock_mode = _parse_bool(
        os.getenv("PAYMENT_MOCK_MODE"), default=mock_default
    )
    port = int(os.getenv("PORT", "5000"))
    public_base_url = (
        os.getenv("PUBLIC_BASE_URL", f"http://127.0.0.1:{port}").strip().rstrip("/")
    )
    gemini_api_key = os.getenv("GEMINI_API_KEY", "").strip()
    gemini_image_model = (
        os.getenv("GEMINI_IMAGE_MODEL", "gemini-2.5-flash-image").strip()
        or "gemini-2.5-flash-image"
    )
    gemini_configured = bool(gemini_api_key)

    return Settings(
        port=port,
        host=os.getenv("HOST", "0.0.0.0"),
        environment=environment,
        allowed_origins=_parse_origins(os.getenv("ALLOWED_ORIGINS")),
        database_path=db_path,
        client_dir=PROJECT_ROOT / "frontend",
        menu_seed_path=PROJECT_ROOT / "frontend" / "menu.json",
        telegram_bot_token=token,
        telegram_chat_id=chat_id,
        telegram_enabled=bool(tg_flag and token and chat_id),
        admin_path=_normalize_admin_path(os.getenv("ADMIN_PATH", "/admin")),
        admin_username=os.getenv("ADMIN_USERNAME", "admin").strip(),
        admin_password=os.getenv("ADMIN_PASSWORD", ""),
        admin_password_hash=os.getenv("ADMIN_PASSWORD_HASH", "").strip(),
        admin_secret_key=os.getenv(
            "ADMIN_SECRET_KEY", "sb-default-change-me-in-env-00000000"
        ),
        liqpay_public_key=liqpay_public,
        liqpay_private_key=liqpay_private,
        liqpay_sandbox=liqpay_sandbox,
        liqpay_configured=liqpay_configured,
        payment_mock_mode=payment_mock_mode,
        public_base_url=public_base_url,
        gemini_api_key=gemini_api_key,
        gemini_image_model=gemini_image_model,
        gemini_configured=gemini_configured,
    )


CATEGORY_META: dict[str, dict[str, object]] = {
    "sets": {"label": "Сети", "order": 1},
    "philadelfii": {"label": "Філадельфії та Дракони", "order": 2},
    "rolls": {"label": "Роли", "order": 3},
    "maki": {"label": "Макі та Футо-макі", "order": 4},
    "hot": {"label": "Гарячі та запечені", "order": 5},
    "burgers": {"label": "Бургери, хот-доги та шоти", "order": 6},
    "sushi": {"label": "Суші та Інарі", "order": 7},
    "soupes-salades": {"label": "Закуски, супи та салати", "order": 8},
    "drinks": {"label": "Напої та доповнення", "order": 9},
}
