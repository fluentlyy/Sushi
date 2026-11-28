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
    min_order_amount: int = 150
    free_delivery_threshold: int = 350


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

    return Settings(
        port=int(os.getenv("PORT", "5000")),
        host=os.getenv("HOST", "0.0.0.0"),
        environment=os.getenv("ENVIRONMENT", "development").strip().lower(),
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
