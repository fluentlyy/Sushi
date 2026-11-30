"""Order creation, promo code evaluation, status lookup, and legacy endpoint."""

from __future__ import annotations

import secrets
import sqlite3
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from app.config import get_settings
from app.database import get_db
from app.middleware import order_rate_limiter
from app.schemas import (
    LegacyCallRequestIn,
    OrderCreateIn,
    OrderItemIn,
    OrderItemOut,
    OrderResponse,
    OrderStatusResponse,
    PaymentWidgetData,
    PromoValidateIn,
    PromoValidateOut,
)
from app.services.payments import build_payment_widget_data, payment_status_label
from app.services.telegram import send_order_notification

router = APIRouter(prefix="/api", tags=["orders"])

STATUS_LABELS = {
    "new": "Прийнято — очікує підтвердження оператором",
    "confirmed": "Підтверджено",
    "preparing": "Готується на кухні",
    "delivering": "Передано кур'єру",
    "completed": "Виконано",
    "cancelled": "Скасовано",
}


def _check_order_rate_limit(request: Request) -> None:
    order_rate_limiter.check(request)


def _generate_order_number() -> str:
    today = datetime.now(timezone.utc).strftime("%Y%m%d")
    suffix = secrets.token_hex(2).upper()
    return f"SB-{today}-{suffix}"


def evaluate_promo(
    conn: sqlite3.Connection,
    raw_code: str,
    subtotal: int,
    delivery_type: str,
) -> PromoValidateOut:
    """Validate promo code rules and calculate exact discount amount."""
    code = raw_code.strip().upper()
    row = conn.execute(
        "SELECT * FROM promo_codes WHERE code = ?",
        (code,),
    ).fetchone()

    if not row or not bool(row["is_active"]):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Промокод не знайдено або він вже неактивний",
        )

    max_uses = row["max_uses"]
    if max_uses is not None and int(row["usage_count"]) >= int(max_uses):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Ліміт використань цього промокоду вичерпано",
        )

    applies_to = str(row["applies_to"])
    if applies_to == "pickup" and delivery_type != "pickup":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Цей промокод діє лише при самовивозі",
        )
    if applies_to == "delivery" and delivery_type != "delivery":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Цей промокод діє лише на доставку",
        )

    min_amt = int(row["min_order_amount"])
    if subtotal < min_amt:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Промокод {code} діє при замовленні від {min_amt} грн",
        )

    dtype = str(row["discount_type"])
    dval = int(row["discount_value"])
    if dtype == "percent":
        discount_amount = int(round(subtotal * dval / 100.0))
    else:
        discount_amount = min(subtotal, dval)

    final_total = max(0, subtotal - discount_amount)
    label = f"-{dval}%" if dtype == "percent" else f"-{dval} грн"

    return PromoValidateOut(
        valid=True,
        code=code,
        description=str(row["description"] or ""),
        discount_type=dtype,
        discount_value=dval,
        discount_amount=discount_amount,
        final_total=final_total,
        message=f"Промокод {code} застосовано ({label}, економія {discount_amount} грн)",
    )


@router.post("/promos/validate", response_model=PromoValidateOut)
def validate_promo_code(payload: PromoValidateIn) -> PromoValidateOut:
    with get_db() as conn:
        return evaluate_promo(
            conn,
            payload.code,
            payload.subtotal,
            payload.delivery_type,
        )


async def _create_and_notify_order(payload: OrderCreateIn) -> OrderResponse:
    settings = get_settings()

    qty_by_id: dict[int, int] = {}
    for entry in payload.items:
        qty_by_id[entry.id] = qty_by_id.get(entry.id, 0) + entry.quantity
        if qty_by_id[entry.id] > 50:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Максимальна кількість однієї позиції — 50 шт.",
            )

    item_ids = list(qty_by_id.keys())
    placeholders = ",".join("?" for _ in item_ids)

    with get_db() as conn:
        rows = conn.execute(
            f"""
            SELECT id, name, price
            FROM menu_items
            WHERE id IN ({placeholders}) AND is_available = 1
            """,
            item_ids,
        ).fetchall()

        catalog = {row["id"]: row for row in rows}
        missing_ids = [mid for mid in item_ids if mid not in catalog]
        if missing_ids:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Деякі страви недоступні або не знайдені (ID: {', '.join(map(str, missing_ids))})",
            )

        computed_items: list[OrderItemOut] = []
        subtotal = 0
        for mid, quantity in qty_by_id.items():
            row = catalog[mid]
            unit_price = int(row["price"])
            line_total = unit_price * quantity
            subtotal += line_total
            computed_items.append(
                OrderItemOut(
                    menu_item_id=mid,
                    item_name=str(row["name"]),
                    unit_price=unit_price,
                    quantity=quantity,
                    line_total=line_total,
                )
            )

        if subtotal < settings.min_order_amount:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Мінімальна сума замовлення — {settings.min_order_amount} грн (зараз {subtotal} грн).",
            )

        applied_promo: str | None = None
        discount_amount = 0
        final_total = subtotal

        if payload.promo_code:
            promo_eval = evaluate_promo(
                conn,
                payload.promo_code,
                subtotal,
                payload.delivery_type,
            )
            applied_promo = promo_eval.code
            discount_amount = promo_eval.discount_amount
            final_total = promo_eval.final_total
            conn.execute(
                "UPDATE promo_codes SET usage_count = usage_count + 1 WHERE code = ?",
                (applied_promo,),
            )

        if payload.delivery_type == "pickup":
            free_delivery = True
            delivery_note = "Самовивіз (безкоштовно)"
        elif final_total >= settings.free_delivery_threshold:
            free_delivery = True
            delivery_note = "Безкоштовно"
        else:
            free_delivery = False
            delivery_note = "За тарифом таксі"

        created_at = datetime.now(timezone.utc).isoformat()
        order_number = _generate_order_number()

        payment_widget: PaymentWidgetData | None = None
        if payload.payment_method == "card_online":
            payment_widget = build_payment_widget_data(
                order_number=order_number,
                amount=final_total,
                description=f"Замовлення {order_number} — Sushi Bar Berdichev",
                settings=settings,
            )
            payment_status = "pending"
            payment_provider = payment_widget.mode
        else:
            payment_status = "unpaid"
            payment_provider = None

        cursor = conn.execute(
            """
            INSERT INTO orders (
                order_number, customer_name, phone, delivery_type, address,
                scheduled_time, payment_method, payment_status, payment_provider,
                change_from, utensils_count, comment,
                subtotal, promo_code, discount_amount, final_total,
                free_delivery, delivery_note, status, telegram_sent, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', 0, ?)
            """,
            (
                order_number,
                payload.customer_name,
                payload.phone,
                payload.delivery_type,
                payload.address,
                payload.scheduled_time,
                payload.payment_method,
                payment_status,
                payment_provider,
                payload.change_from,
                payload.utensils_count,
                payload.comment,
                subtotal,
                applied_promo,
                discount_amount,
                final_total,
                1 if free_delivery else 0,
                delivery_note,
                created_at,
            ),
        )
        order_id = cursor.lastrowid

        conn.executemany(
            """
            INSERT INTO order_items (
                order_id, menu_item_id, item_name, unit_price, quantity, line_total
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    order_id,
                    item.menu_item_id,
                    item.item_name,
                    item.unit_price,
                    item.quantity,
                    item.line_total,
                )
                for item in computed_items
            ],
        )

    order_resp = OrderResponse(
        order_number=order_number,
        status="new",
        customer_name=payload.customer_name,
        phone=payload.phone,
        delivery_type=payload.delivery_type,
        address=payload.address,
        scheduled_time=payload.scheduled_time,
        payment_method=payload.payment_method,
        payment_status=payment_status,
        payment_status_label=payment_status_label(payment_status),
        paid_at=None,
        payment=payment_widget,
        change_from=payload.change_from,
        utensils_count=payload.utensils_count,
        comment=payload.comment,
        subtotal=subtotal,
        promo_code=applied_promo,
        discount_amount=discount_amount,
        final_total=final_total,
        free_delivery=free_delivery,
        delivery_note=delivery_note,
        telegram_notified=False,
        created_at=created_at,
        items=computed_items,
    )

    # For cash orders notify Telegram immediately; for online card orders notify only after payment is confirmed.
    if payload.payment_method != "card_online":
        telegram_ok = await send_order_notification(order_resp)
        if telegram_ok:
            with get_db() as conn:
                conn.execute(
                    "UPDATE orders SET telegram_sent = 1 WHERE order_number = ?",
                    (order_number,),
                )
            order_resp.telegram_notified = True

    return order_resp


@router.post(
    "/orders",
    response_model=OrderResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(_check_order_rate_limit)],
)
async def create_order(payload: OrderCreateIn) -> OrderResponse:
    return await _create_and_notify_order(payload)


@router.get("/orders/{order_number}", response_model=OrderStatusResponse)
def lookup_order_status(
    order_number: str,
    phone_last4: str = Query(..., min_length=4, max_length=4, pattern=r"^\d{4}$"),
) -> OrderStatusResponse:
    with get_db() as conn:
        order_row = conn.execute(
            """
            SELECT id, order_number, phone, delivery_type, scheduled_time,
                   payment_method, payment_status, paid_at,
                   subtotal, promo_code, discount_amount, final_total,
                   free_delivery, delivery_note, status, created_at
            FROM orders
            WHERE order_number = ?
            """,
            (order_number.strip().upper(),),
        ).fetchone()

        if not order_row or not str(order_row["phone"]).endswith(phone_last4):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Замовлення не знайдено. Перевірте номер замовлення та останні 4 цифри телефону.",
            )

        item_rows = conn.execute(
            """
            SELECT menu_item_id, item_name, unit_price, quantity, line_total
            FROM order_items
            WHERE order_id = ?
            """,
            (order_row["id"],),
        ).fetchall()

    subtotal_val = int(order_row["subtotal"])
    discount_val = int(order_row["discount_amount"] or 0)
    final_val = int(order_row["final_total"] or max(0, subtotal_val - discount_val))
    p_status = str(order_row["payment_status"] or "unpaid")

    return OrderStatusResponse(
        order_number=order_row["order_number"],
        status=order_row["status"],
        status_label=STATUS_LABELS.get(order_row["status"], order_row["status"]),
        delivery_type=order_row["delivery_type"],
        scheduled_time=order_row["scheduled_time"],
        payment_method=order_row["payment_method"],
        payment_status=p_status,
        payment_status_label=payment_status_label(p_status),
        paid_at=order_row["paid_at"],
        subtotal=subtotal_val,
        promo_code=order_row["promo_code"],
        discount_amount=discount_val,
        final_total=final_val,
        free_delivery=bool(order_row["free_delivery"]),
        delivery_note=order_row["delivery_note"],
        created_at=order_row["created_at"],
        items=[
            OrderItemOut(
                menu_item_id=r["menu_item_id"],
                item_name=r["item_name"],
                unit_price=r["unit_price"],
                quantity=r["quantity"],
                line_total=r["line_total"],
            )
            for r in item_rows
        ],
    )


@router.post(
    "/call-request",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(_check_order_rate_limit)],
)
async def legacy_call_request(payload: LegacyCallRequestIn) -> dict:
    """Backwards-compatible endpoint preserving the legacy route with server-side validation."""
    order_in = OrderCreateIn(
        customer_name=(payload.name or "Клієнт").strip() or "Клієнт",
        phone=payload.phone,
        delivery_type=payload.delivery_type,
        address=payload.address,
        payment_method="cash",
        utensils_count=1,
        items=[
            OrderItemIn(id=item.id, quantity=item.quantity)
            for item in payload.cartCatalog
        ],
    )
    order = await _create_and_notify_order(order_in)
    return {
        "success": True,
        "message": "Заявку успішно відправлено!",
        "order_number": order.order_number,
        "subtotal": order.subtotal,
        "final_total": order.final_total,
    }
