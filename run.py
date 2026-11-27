"""Single-command launcher for Sushi Bar Berdichev (FastAPI + Frontend)."""

from __future__ import annotations

import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
BACKEND_DIR = ROOT_DIR / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import uvicorn
from app.config import get_settings


def main() -> None:
    settings = get_settings()
    uvicorn.run(
        "app.main:app",
        app_dir=str(BACKEND_DIR),
        host=settings.host,
        port=settings.port,
        reload=(settings.environment == "development"),
    )


if __name__ == "__main__":
    main()
