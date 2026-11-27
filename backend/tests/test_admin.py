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
    monkeypatch.setenv("ADMIN_USERNAME", "testadmin")
    monkeypatch.setenv("ADMIN_PASSWORD", "test-secret-123")
    monkeypatch.setenv("ADMIN_SECRET_KEY", "unit-test-hmac-secret-key-999999")

    from app.auth import login_rate_limiter
    from app.database import init_db
    from app.main import create_app
    from app.middleware import order_rate_limiter, review_rate_limiter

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
