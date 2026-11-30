"""FastAPI application entrypoint serving API endpoints and frontend static files."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.config import get_settings
from app.database import get_db, init_db
from app.middleware import SecurityAndCacheMiddleware
from app.routers import admin, menu, orders, payments, reviews

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


def create_app() -> FastAPI:
    settings = get_settings()

    is_prod = settings.environment == "production"
    application = FastAPI(
        title="Sushi Bar Berdichev API",
        version="2.1.0",
        description="Production REST API & storefront server for Sushi Bar Berdichev.",
        docs_url=None if is_prod else "/docs",
        redoc_url=None if is_prod else "/redoc",
        openapi_url=None if is_prod else "/openapi.json",
        lifespan=lifespan,
    )

    application.add_middleware(SecurityAndCacheMiddleware)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type"],
    )

    application.include_router(menu.router)
    application.include_router(orders.router)
    application.include_router(payments.router)
    application.include_router(reviews.router)
    application.include_router(admin.router)

    @application.get("/api/health", tags=["system"])
    def health_check():
        with get_db() as conn:
            menu_count = conn.execute("SELECT COUNT(*) FROM menu_items").fetchone()[0]
        return JSONResponse(
            {
                "status": "ok",
                "service": "sushi-bar-berdichev",
                "menu_items": menu_count,
                "telegram_configured": settings.telegram_enabled,
                "liqpay_configured": settings.liqpay_configured,
                "payment_mock_mode": settings.payment_mock_mode,
            }
        )

    client_dir = settings.client_dir
    if client_dir.exists():
        for subdir in ("css", "js", "imgs"):
            sub_path = client_dir / subdir
            if sub_path.exists():
                application.mount(
                    f"/{subdir}",
                    StaticFiles(directory=str(sub_path)),
                    name=subdir,
                )

        @application.get("/menu.json", include_in_schema=False)
        def serve_menu_json():
            return FileResponse(str(client_dir / "menu.json"))

        @application.get(settings.admin_path, include_in_schema=False)
        def serve_admin():
            return FileResponse(
                str(client_dir / "admin.html"),
                headers={
                    "X-Robots-Tag": "noindex, nofollow",
                    "Cache-Control": "no-store",
                },
            )

        @application.get("/", include_in_schema=False)
        def serve_index():
            return FileResponse(str(client_dir / "index.html"))

    return application


app = create_app()
