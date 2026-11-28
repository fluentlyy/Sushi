"""Automated integration & unit tests for Sushi Bar Berdichev FastAPI backend."""

from __future__ import annotations

import os
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "test_sushi.db"
    monkeypatch.setenv("DATABASE_PATH", str(db_file))
    monkeypatch.setenv("TELEGRAM_ENABLED", "false")
    monkeypatch.setenv("ENVIRONMENT", "test")

    from app.database import init_db
    from app.main import create_app
    from app.middleware import order_rate_limiter, review_rate_limiter

    order_rate_limiter.reset()
    review_rate_limiter.reset()
    init_db(db_file, seed_menu=True)

    app = create_app()
    with TestClient(app) as test_client:
        yield test_client


def test_health_and_static_serving(client: TestClient):
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["menu_items"] >= 100

    # Frontend root & assets served cleanly with security + cache headers
    index_res = client.get("/")
    assert index_res.status_code == 200
    assert "Sushi Bar Berdichev" in index_res.text
    assert index_res.headers["x-content-type-options"] == "nosniff"
    assert index_res.headers["x-frame-options"] == "SAMEORIGIN"

    img_res = client.get("/imgs/logo.png")
    assert img_res.status_code == 200
    assert "max-age=604800" in img_res.headers.get("cache-control", "")


def test_menu_listing_filtering_search_and_sort(client: TestClient):
    res = client.get("/api/menu")
    assert res.status_code == 200
    data = res.json()
    assert data["total"] == len(data["items"])
    assert data["total"] >= 100
    slugs = [c["slug"] for c in data["categories"]]
    assert "drinks" in slugs
    assert "sets" in slugs

    # Category filter
    drinks = client.get("/api/menu?category=drinks").json()
    assert drinks["total"] == 11
    assert all(i["unit"] in {"мл", "г"} for i in drinks["items"])

    # Cyrillic case-insensitive search
    search_res = client.get("/api/menu?search=ФІЛАДЕЛЬФІЯ").json()
    assert search_res["total"] >= 10
    assert any("Філадельфія" in i["name"] for i in search_res["items"])

    # Ingredient tag + ascending price sort
    salmon_sorted = client.get("/api/menu?tag=salmon&sort=price_asc").json()
    prices = [i["price"] for i in salmon_sorted["items"]]
    assert prices == sorted(prices)
    assert len(prices) > 0

    # Single item lookup & 404
    item = client.get("/api/menu/111")
    assert item.status_code == 200
    assert item.json()["name"] == "Філадельфія преміум"
    assert client.get("/api/menu/999999").status_code == 404


def test_order_validation_and_free_delivery_threshold(client: TestClient):
    # 1. Minimum order rejection (< 150 UAH): id 120 (Імбир, 10 грн) x 2 = 20 грн
    low_res = client.post(
        "/api/orders",
        json={
            "customer_name": "Тест Користувач",
            "phone": "068-674-18-20",
            "delivery_type": "pickup",
            "payment_method": "cash",
            "items": [{"id": 120, "quantity": 2}],
        },
    )
    assert low_res.status_code == 400
    assert "150" in low_res.json()["detail"]

    # 2. Delivery below 350 UAH: id 111 (325 грн) + id 122 (20 грн) = 345 грн -> NOT free
    with patch(
        "app.routers.orders.send_order_notification", new=AsyncMock(return_value=True)
    ) as mock_tg:
        under_res = client.post(
            "/api/orders",
            json={
                "customer_name": "Олена_Тест*",
                "phone": "0686741820",
                "delivery_type": "delivery",
                "address": "вул. Житомирська, 10, кв. 5",
                "payment_method": "cash",
                "change_from": 500,
                "utensils_count": 2,
                "comment": "Без <script>alert(1)</script>",
                "items": [{"id": 105, "quantity": 1}, {"id": 122, "quantity": 1}],
            },
        )
        assert under_res.status_code == 201
        under = under_res.json()
        assert under["subtotal"] == 280
        assert under["free_delivery"] is False
        assert under["delivery_note"] == "За тарифом таксі"
        assert under["phone"] == "+380686741820"
        assert under["telegram_notified"] is True
        mock_tg.assert_awaited_once()

    # 3. Delivery at EXACTLY 350 UAH: id 42 (Канадський рол, 350 грн) -> FREE delivery!
    with patch(
        "app.routers.orders.send_order_notification", new=AsyncMock(return_value=False)
    ):
        exact_res = client.post(
            "/api/orders",
            json={
                "customer_name": "Максим",
                "phone": "+38 (097) 123-45-67",
                "delivery_type": "delivery",
                "address": "вул. Європейська, 22",
                "payment_method": "card_courier",
                "utensils_count": 3,
                "items": [{"id": 42, "quantity": 1}],
            },
        )
        assert exact_res.status_code == 201
        exact = exact_res.json()
        assert exact["subtotal"] == 350
        assert exact["free_delivery"] is True
        assert exact["delivery_note"] == "Безкоштовно"
        assert exact["change_from"] is None  # cleared for card payment
        order_number = exact["order_number"]

    # 4. Privacy-safe order lookup
    ok_lookup = client.get(f"/api/orders/{order_number}?phone_last4=4567")
    assert ok_lookup.status_code == 200
    assert ok_lookup.json()["subtotal"] == 350

    bad_lookup = client.get(f"/api/orders/{order_number}?phone_last4=0000")
    assert bad_lookup.status_code == 404


def test_order_rejects_bad_inputs(client: TestClient):
    # Delivery missing address
    res1 = client.post(
        "/api/orders",
        json={
            "customer_name": "Іван",
            "phone": "0686741820",
            "delivery_type": "delivery",
            "items": [{"id": 8, "quantity": 1}],
        },
    )
    assert res1.status_code == 422

    # Invalid phone
    res2 = client.post(
        "/api/orders",
        json={
            "customer_name": "Іван",
            "phone": "12345",
            "delivery_type": "pickup",
            "items": [{"id": 8, "quantity": 1}],
        },
    )
    assert res2.status_code == 422

    # Non-existent menu item ID
    res3 = client.post(
        "/api/orders",
        json={
            "customer_name": "Іван",
            "phone": "0686741820",
            "delivery_type": "pickup",
            "items": [{"id": 99999, "quantity": 1}],
        },
    )
    assert res3.status_code == 400


def test_telegram_html_escaping():
    from app.schemas import OrderItemOut, OrderResponse
    from app.services.telegram import format_order_telegram_html

    sample = OrderResponse(
        order_number="SB-20261126-ABCD",
        status="new",
        customer_name="Олег <test> & _*",
        phone="+380686741820",
        delivery_type="delivery",
        address="вул. Тестова <1>",
        scheduled_time="18:30",
        payment_method="cash",
        change_from=500,
        utensils_count=2,
        comment="Соус & <палички>",
        subtotal=350,
        promo_code="SUSHI10",
        discount_amount=35,
        final_total=315,
        free_delivery=False,
        delivery_note="За тарифом таксі",
        telegram_notified=False,
        created_at="2026-11-26T12:00:00+00:00",
        items=[
            OrderItemOut(
                menu_item_id=8,
                item_name="Сет Бінго",
                unit_price=350,
                quantity=1,
                line_total=350,
            )
        ],
    )
    msg = format_order_telegram_html(sample)
    assert "&lt;test&gt; &amp; _*" in msg
    assert "&lt;палички&gt;" in msg
    assert "<script>" not in msg
    assert "На 18:30" in msg
    assert "Промокод SUSHI10" in msg
    assert "Сет Бінго × 1 — 350 грн" in msg


def test_promos_and_scheduled_time_orders(client: TestClient):
    # PICKUP5 is rejected for delivery, accepted for pickup
    bad_delivery = client.post(
        "/api/promos/validate",
        json={"code": "pickup5", "subtotal": 400, "delivery_type": "delivery"},
    )
    assert bad_delivery.status_code == 400

    ok_pickup = client.post(
        "/api/promos/validate",
        json={"code": "pickup5", "subtotal": 400, "delivery_type": "pickup"},
    )
    assert ok_pickup.status_code == 200
    assert ok_pickup.json()["discount_amount"] == 20
    assert ok_pickup.json()["final_total"] == 380

    # Out-of-hours scheduled_time rejected
    bad_time = client.post(
        "/api/orders",
        json={
            "customer_name": "Ірина",
            "phone": "068-111-22-33",
            "delivery_type": "pickup",
            "scheduled_time": "23:30",
            "payment_method": "cash",
            "items": [{"id": 8, "quantity": 1}],
        },
    )
    assert bad_time.status_code == 422

    # Valid pickup order with PICKUP5 + scheduled_time 18:30
    with patch(
        "app.routers.orders.send_order_notification", new=AsyncMock(return_value=False)
    ):
        good_order = client.post(
            "/api/orders",
            json={
                "customer_name": "Ірина",
                "phone": "068-111-22-33",
                "delivery_type": "pickup",
                "scheduled_time": "18:30",
                "promo_code": "pickup5",
                "payment_method": "card_courier",
                "items": [{"id": 10, "quantity": 1}],  # 1050 грн -> -5% = 52 грн -> 998 грн
            },
        )
        assert good_order.status_code == 201
        body = good_order.json()
        assert body["scheduled_time"] == "18:30"
        assert body["promo_code"] == "PICKUP5"
        assert body["discount_amount"] == 52
        assert body["final_total"] == 998


def test_legacy_call_request_endpoint(client: TestClient):
    with patch(
        "app.routers.orders.send_order_notification", new=AsyncMock(return_value=True)
    ):
        res = client.post(
            "/api/call-request",
            json={
                "name": "Анна",
                "phone": "068-674-18-20",
                "cartCatalog": [{"id": 8, "quantity": 1}],
            },
        )
        assert res.status_code == 201
        body = res.json()
        assert body["success"] is True
        assert body["subtotal"] == 440


def test_reviews_crud_and_validation(client: TestClient):
    empty = client.get("/api/reviews").json()
    assert empty["total_count"] == 0
    assert empty["average_rating"] == 0.0

    r1 = client.post(
        "/api/reviews",
        json={
            "author_name": "Марія",
            "rating": 5,
            "comment": "Найсмачніша Філадельфія в Бердичеві, швидка доставка!",
        },
    )
    assert r1.status_code == 201

    r2 = client.post(
        "/api/reviews",
        json={
            "author_name": "Дмитро",
            "rating": 4,
            "comment": "Все свіже й тепле, гарячі роли дуже сподобались.",
        },
    )
    assert r2.status_code == 201

    listing = client.get("/api/reviews").json()
    assert listing["total_count"] == 2
    assert listing["average_rating"] == 4.5
    assert listing["reviews"][0]["author_name"] == "Дмитро"

    # Invalid rating
    bad = client.post(
        "/api/reviews",
        json={"author_name": "Тест", "rating": 7, "comment": "Занадто висока оцінка"},
    )
    assert bad.status_code == 422


def test_rate_limiting_on_reviews(client: TestClient):
    for idx in range(5):
        res = client.post(
            "/api/reviews",
            json={
                "author_name": f"Гість {idx}",
                "rating": 5,
                "comment": f"Дуже смачні роли номер {idx}!",
            },
        )
        assert res.status_code == 201

    blocked = client.post(
        "/api/reviews",
        json={
            "author_name": "Спамер",
            "rating": 5,
            "comment": "Шостий відгук підряд має бути заблокований",
        },
    )
    assert blocked.status_code == 429
