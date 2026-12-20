"""Automated integration tests for Sushi Bar Berdichev Admin Panel API."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def admin_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "test_admin.db"
    monkeypatch.setenv("DATABASE_PATH", str(db_file))
    monkeypatch.setenv("TELEGRAM_ENABLED", "false")
    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.setenv("ADMIN_PATH", "/admin")
    monkeypatch.setenv("ADMIN_USERNAME", "testadmin")
    monkeypatch.setenv("ADMIN_PASSWORD", "test-secret-123")
    monkeypatch.setenv("ADMIN_PASSWORD_HASH", "")
    monkeypatch.setenv("ADMIN_SECRET_KEY", "unit-test-hmac-secret-key-999999")

    from app.auth import login_lockout, login_rate_limiter
    from app.database import init_db
    from app.main import create_app
    from app.middleware import order_rate_limiter, review_rate_limiter

    login_lockout.reset()
    login_rate_limiter.reset()
    order_rate_limiter.reset()
    review_rate_limiter.reset()
    init_db(db_file, seed_menu=True)

    app = create_app()
    with TestClient(app) as client:
        yield client


def _login(client: TestClient) -> None:
    res = client.post(
        "/api/admin/login",
        json={"username": "testadmin", "password": "test-secret-123"},
    )
    assert res.status_code == 200
    assert res.json()["authenticated"] is True


def test_admin_auth_guards_and_login_logout(admin_client: TestClient):
    # Admin HTML page is served
    page = admin_client.get("/admin")
    assert page.status_code == 200
    assert "Адмін-панель" in page.text

    # Unauthenticated API calls blocked
    assert admin_client.get("/api/admin/me").status_code == 401
    assert admin_client.get("/api/admin/stats").status_code == 401
    assert admin_client.get("/api/admin/menu").status_code == 401

    # Wrong password rejected
    bad = admin_client.post(
        "/api/admin/login",
        json={"username": "testadmin", "password": "wrong-password"},
    )
    assert bad.status_code == 401

    # Valid login sets HttpOnly cookie
    _login(admin_client)
    me = admin_client.get("/api/admin/me")
    assert me.status_code == 200
    assert me.json()["username"] == "testadmin"

    # Logout clears cookie
    admin_client.post("/api/admin/logout")
    assert admin_client.get("/api/admin/me").status_code == 401


def test_admin_menu_crud_and_reorder(admin_client: TestClient):
    _login(admin_client)

    # Create a new dish
    created = admin_client.post(
        "/api/admin/menu",
        json={
            "category": "rolls",
            "name": "Тестовий Рол Адмін",
            "description": "Рис, норі, лосось, авокадо",
            "price": 210,
            "weight": 260,
            "unit": "г",
            "image": "imgs/placeholder.jpg",
            "is_new": True,
            "is_available": True,
        },
    )
    assert created.status_code == 201
    dish = created.json()
    dish_id = dish["id"]
    assert dish["name"] == "Тестовий Рол Адмін"

    # Public menu sees it
    pub = admin_client.get(f"/api/menu/{dish_id}")
    assert pub.status_code == 200

    # Edit dish & hide from public menu
    patched = admin_client.patch(
        f"/api/admin/menu/{dish_id}",
        json={"name": "Оновлений Рол", "price": 230, "is_available": False},
    )
    assert patched.status_code == 200
    assert patched.json()["name"] == "Оновлений Рол"
    assert patched.json()["price"] == 230
    assert patched.json()["is_available"] is False

    # Hidden from public API, still visible in admin hidden filter
    assert admin_client.get(f"/api/menu/{dish_id}").status_code == 404
    hidden_list = admin_client.get("/api/admin/menu?availability=hidden").json()
    assert any(i["id"] == dish_id for i in hidden_list["items"])

    # Reorder sets: swap first two sets and verify public API reflects new order
    sets_before = admin_client.get("/api/admin/menu?category=sets").json()["items"]
    ids_before = [i["id"] for i in sets_before]
    swapped = [ids_before[1], ids_before[0], *ids_before[2:]]

    reorder_res = admin_client.put(
        "/api/admin/menu/reorder",
        json={"category": "sets", "ordered_ids": swapped},
    )
    assert reorder_res.status_code == 200

    pub_sets = admin_client.get("/api/menu?category=sets").json()["items"]
    assert [i["id"] for i in pub_sets[:2]] == [ids_before[1], ids_before[0]]

    # Delete created dish
    del_res = admin_client.delete(f"/api/admin/menu/{dish_id}")
    assert del_res.status_code == 200
    assert del_res.json()["deleted"] is True


def test_admin_orders_reviews_images_and_export(admin_client: TestClient):
    _login(admin_client)

    # Create a public order & review
    with patch(
        "app.routers.orders.send_order_notification", new=AsyncMock(return_value=False)
    ):
        ord_res = admin_client.post(
            "/api/orders",
            json={
                "customer_name": "Клієнт Тест",
                "phone": "068-123-45-67",
                "delivery_type": "pickup",
                "payment_method": "cash",
                "items": [{"id": 8, "quantity": 1}],
            },
        )
        assert ord_res.status_code == 201
        order_code = ord_res.json()["order_number"]

    rev_res = admin_client.post(
        "/api/reviews",
        json={
            "author_name": "Спам Бот",
            "rating": 1,
            "comment": "Небажаний тестовий відгук",
        },
    )
    assert rev_res.status_code == 201
    rev_id = rev_res.json()["id"]

    # Admin sees order & updates status to preparing
    orders = admin_client.get("/api/admin/orders").json()
    assert any(o["order_number"] == order_code for o in orders)

    upd = admin_client.patch(
        f"/api/admin/orders/{order_code}/status",
        json={"status": "preparing"},
    )
    assert upd.status_code == 200
    assert upd.json()["status"] == "preparing"

    # Public order lookup immediately shows updated status
    lookup = admin_client.get(f"/api/orders/{order_code}?phone_last4=4567").json()
    assert lookup["status"] == "preparing"

    # Admin deletes order & spam review
    assert admin_client.delete(f"/api/admin/orders/{order_code}").status_code == 200
    assert admin_client.delete(f"/api/admin/reviews/{rev_id}").status_code == 200

    # Image gallery returns all existing images
    gallery = admin_client.get("/api/admin/images").json()
    assert gallery["total"] >= 36

    # Reject invalid uploaded file (bad magic bytes)
    bad_up = admin_client.post(
        "/api/admin/images/upload",
        files={"file": ("fake.png", b"not-a-png-file", "image/png")},
    )
    assert bad_up.status_code == 400

    # Export JSON backup
    exp = admin_client.get("/api/admin/export")
    assert exp.status_code == 200
    assert "menu" in exp.json()
    assert "promo_codes" in exp.json()


def test_admin_promos_crud_and_top_dishes_analytics(admin_client: TestClient):
    _login(admin_client)

    # Starter promos seeded
    promos = admin_client.get("/api/admin/promos").json()
    codes = {p["code"] for p in promos}
    assert "PICKUP5" in codes
    assert "SUSHI10" in codes

    # Create a single-use fixed promo
    created = admin_client.post(
        "/api/admin/promos",
        json={
            "code": "ONCE50",
            "description": "Одноразова знижка 50 грн",
            "discount_type": "fixed",
            "discount_value": 50,
            "min_order_amount": 300,
            "applies_to": "all",
            "max_uses": 1,
            "is_active": True,
        },
    )
    assert created.status_code == 201
    promo_id = created.json()["id"]

    # Place one order using ONCE50 -> succeeds, second order -> rejected (max_uses=1)
    with patch(
        "app.routers.orders.send_order_notification", new=AsyncMock(return_value=False)
    ):
        o1 = admin_client.post(
            "/api/orders",
            json={
                "customer_name": "Тарас",
                "phone": "068-777-88-99",
                "delivery_type": "pickup",
                "promo_code": "ONCE50",
                "payment_method": "cash",
                "items": [{"id": 8, "quantity": 1}],
            },
        )
        assert o1.status_code == 201
        assert o1.json()["final_total"] == 390

        o2 = admin_client.post(
            "/api/orders",
            json={
                "customer_name": "Тарас",
                "phone": "068-777-88-99",
                "delivery_type": "pickup",
                "promo_code": "ONCE50",
                "payment_method": "cash",
                "items": [{"id": 8, "quantity": 1}],
            },
        )
        assert o2.status_code == 400

    # Analytics reflects top dish & revenue
    stats = admin_client.get("/api/admin/stats").json()
    assert stats["today_orders"] == 1
    assert stats["today_revenue"] == 390
    assert len(stats["top_dishes"]) == 1
    assert stats["top_dishes"][0]["menu_item_id"] == 8

    # Toggle & delete promo
    toggled = admin_client.patch(
        f"/api/admin/promos/{promo_id}",
        json={"is_active": False},
    )
    assert toggled.status_code == 200
    assert toggled.json()["is_active"] is False
    assert admin_client.delete(f"/api/admin/promos/{promo_id}").status_code == 200


def test_admin_security_pack_hash_secret_path_lockout_and_alerts(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    from app.auth import hash_password, login_lockout, login_rate_limiter
    from app.database import init_db
    from app.main import create_app

    db_file = tmp_path / "test_sec.db"
    hashed = hash_password("UltraStrongSushi#2026!")

    monkeypatch.setenv("DATABASE_PATH", str(db_file))
    monkeypatch.setenv("TELEGRAM_ENABLED", "false")
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("ADMIN_PATH", "/staff-sb-secret99")
    monkeypatch.setenv("ADMIN_USERNAME", "chef_owner")
    monkeypatch.delenv("ADMIN_PASSWORD", raising=False)
    monkeypatch.setenv("ADMIN_PASSWORD_HASH", hashed)
    monkeypatch.setenv("ADMIN_SECRET_KEY", "a" * 64)

    login_lockout.reset()
    login_rate_limiter.reset()
    init_db(db_file, seed_menu=True)

    with TestClient(create_app()) as client:
        # Default /admin and /docs hidden in production with custom ADMIN_PATH
        assert client.get("/admin").status_code == 404
        assert client.get("/docs").status_code == 404

        # Secret path serves Admin Panel with noindex header
        secret_page = client.get("/staff-sb-secret99")
        assert secret_page.status_code == 200
        assert "noindex" in secret_page.headers.get("x-robots-tag", "")

        # 5 failed logins trigger Telegram warning (at 3+) and 15-min lockout (429) on 5th
        with patch(
            "app.routers.admin.send_security_alert", new=AsyncMock(return_value=True)
        ) as mock_alert:
            for attempt in range(4):
                r = client.post(
                    "/api/admin/login",
                    json={"username": "chef_owner", "password": "wrong"},
                )
                assert r.status_code == 401
            # 5th failed attempt locks IP -> 429
            r5 = client.post(
                "/api/admin/login",
                json={"username": "chef_owner", "password": "wrong"},
            )
            assert r5.status_code == 429
            assert mock_alert.await_count >= 3

            # Even correct password blocked while locked
            r6 = client.post(
                "/api/admin/login",
                json={"username": "chef_owner", "password": "UltraStrongSushi#2026!"},
            )
            assert r6.status_code == 429

        # After lockout reset, valid PBKDF2 password logs in and triggers login alert
        login_lockout.reset()
        with patch(
            "app.routers.admin.send_security_alert", new=AsyncMock(return_value=True)
        ) as mock_ok_alert:
            ok = client.post(
                "/api/admin/login",
                json={"username": "chef_owner", "password": "UltraStrongSushi#2026!"},
            )
            assert ok.status_code == 200
            mock_ok_alert.assert_awaited_once()


def test_admin_photo_studio_config_and_guards(
    admin_client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    # Unauthenticated access blocked
    assert admin_client.get("/api/admin/photo-studio/config").status_code == 401
    assert admin_client.post("/api/admin/photo-studio/generate").status_code == 401
    assert (
        admin_client.post(
            "/api/admin/photo-studio/save",
            json={"image_base64": "a" * 64, "mime_type": "image/png"},
        ).status_code
        == 401
    )
    assert admin_client.delete("/api/admin/images/generated/sample.png").status_code == 401

    _login(admin_client)

    # Unconfigured without GEMINI_API_KEY
    monkeypatch.setenv("GEMINI_API_KEY", "")
    cfg = admin_client.get("/api/admin/photo-studio/config")
    assert cfg.status_code == 200
    data = cfg.json()
    assert data["configured"] is False
    assert data["provider"] == "gemini"
    assert len(data["presets"]) >= 3
    assert any(r["path"] == "imgs/wave4/edited/unahi-premium.jpg" for r in data["reference_options"])
    assert any(r["path"] == "imgs/wave5/edited/empire-dragon.jpg" for r in data["reference_options"])
    assert "gemini_api_key" not in data

    # Generate returns 503 when not configured
    tiny_png = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x02\x00\x00\x00\x90wS\xde"
    )
    unconf = admin_client.post(
        "/api/admin/photo-studio/generate",
        files={"file": ("raw.png", tiny_png, "image/png")},
        data={"preset": "single_roll"},
    )
    assert unconf.status_code == 503

    # Configured when GEMINI_API_KEY is present
    monkeypatch.setenv("GEMINI_API_KEY", "test-gemini-key-abc")
    cfg2 = admin_client.get("/api/admin/photo-studio/config").json()
    assert cfg2["configured"] is True
    assert "test-gemini-key-abc" not in str(cfg2)


def test_admin_photo_studio_generate_save_assign_and_delete(
    admin_client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    import base64
    from app.config import get_settings

    _login(admin_client)
    monkeypatch.setenv("GEMINI_API_KEY", "test-gemini-key-xyz")
    monkeypatch.setenv("GEMINI_IMAGE_MODEL", "gemini-2.5-flash-image")

    tiny_png = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
        b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0"
        b"\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    b64_png = base64.b64encode(tiny_png).decode("ascii")

    captured_calls: list[dict] = []

    class _FakeResponse:
        status_code = 200

        def json(self):
            return {
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {"text": "Edited successfully."},
                                {
                                    "inlineData": {
                                        "mimeType": "image/png",
                                        "data": b64_png,
                                    }
                                },
                            ]
                        }
                    }
                ]
            }

    async def _fake_post(self, url, headers=None, json=None):
        captured_calls.append({"url": url, "headers": headers, "json": json})
        return _FakeResponse()

    with patch("app.services.photo_studio.httpx.AsyncClient.post", new=_fake_post):
        gen_res = admin_client.post(
            "/api/admin/photo-studio/generate",
            files={"file": ("raw-roll.png", tiny_png, "image/png")},
            data={
                "preset": "single_roll",
                "extra_notes": "Slightly warmer spotlight",
                "aspect_ratio": "3:2",
                "reference_path": "imgs/wave5/edited/empire-dragon.jpg",
            },
        )

    assert gen_res.status_code == 200
    gen_body = gen_res.json()
    assert gen_body["mime_type"] == "image/png"
    assert gen_body["data_url"].startswith("data:image/png;base64,")
    assert gen_body["note"] == "Edited successfully."

    # Verify both raw input image and reference style image were sent to Gemini
    assert len(captured_calls) == 1
    sent = captured_calls[0]
    assert sent["headers"]["x-goog-api-key"] == "test-gemini-key-xyz"
    parts = sent["json"]["contents"][0]["parts"]
    inline_parts = [p for p in parts if "inlineData" in p]
    assert len(inline_parts) == 2
    assert "Slightly warmer spotlight" in parts[0]["text"]
    assert "EXACT SCENE AND PLATE TEMPLATE" in parts[0]["text"]

    # Also verify choosing any existing website gallery image outside default presets works
    with patch("app.services.photo_studio.httpx.AsyncClient.post", new=_fake_post):
        gallery_ref_res = admin_client.post(
            "/api/admin/photo-studio/generate",
            files={"file": ("raw-roll.png", tiny_png, "image/png")},
            data={
                "preset": "single_roll",
                "aspect_ratio": "3:2",
                "reference_path": "imgs/rolls/ameryka-rol.jpg",
            },
        )
    assert gallery_ref_res.status_code == 200
    assert len(captured_calls) == 2
    parts2 = captured_calls[1]["json"]["contents"][0]["parts"]
    assert len([p for p in parts2 if "inlineData" in p]) == 2

    # Create a temporary test dish to assign the saved image to
    dish_res = admin_client.post(
        "/api/admin/menu",
        json={
            "category": "rolls",
            "name": "Тестовий Рол Студія",
            "description": "Тест фотостудії",
            "price": 199,
            "weight": 250,
            "unit": "г",
            "image": "imgs/placeholder.jpg",
        },
    )
    assert dish_res.status_code == 201
    dish_id = dish_res.json()["id"]

    settings = get_settings()
    gen_dir = settings.client_dir / "imgs" / "generated"
    existed_before = gen_dir.exists()
    saved_path: Path | None = None

    try:
        save_res = admin_client.post(
            "/api/admin/photo-studio/save",
            json={
                "image_base64": gen_body["image_base64"],
                "mime_type": "image/png",
                "slug": "test-studio-roll",
                "assign_dish_id": dish_id,
            },
        )
        assert save_res.status_code == 201
        saved = save_res.json()
        saved_name = saved["name"]
        saved_rel = saved["path"]
        assert saved_rel == f"imgs/generated/{saved_name}"
        assert saved["assigned_dish_id"] == dish_id
        saved_path = gen_dir / saved_name
        assert saved_path.is_file()

        # Gallery lists the generated photo with is_generated=True
        gallery = admin_client.get("/api/admin/images").json()["images"]
        match = next((g for g in gallery if g["path"] == saved_rel), None)
        assert match is not None
        assert match["folder"] == "generated"
        assert match["is_generated"] is True

        # Dish image was updated
        dish_check = admin_client.get(f"/api/menu/{dish_id}").json()
        assert dish_check["image"] == saved_rel

        # Deleting while assigned returns 409 Conflict
        conflict = admin_client.delete(f"/api/admin/images/generated/{saved_name}")
        assert conflict.status_code == 409

        # Path traversal rejected
        bad_del = admin_client.delete("/api/admin/images/generated/..%2Flogo.png")
        assert bad_del.status_code in {400, 404}

        # Remove test dish, then delete generated image succeeds
        assert admin_client.delete(f"/api/admin/menu/{dish_id}").status_code == 200
        del_img = admin_client.delete(f"/api/admin/images/generated/{saved_name}")
        assert del_img.status_code == 200
        assert not saved_path.exists()
        saved_path = None
    finally:
        if saved_path is not None and saved_path.exists():
            saved_path.unlink()
        if not existed_before and gen_dir.exists() and not any(gen_dir.iterdir()):
            gen_dir.rmdir()
