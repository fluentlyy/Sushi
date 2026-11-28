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
