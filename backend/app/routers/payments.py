"""LiqPay webhook callback, retry session, and local mock payment confirmation routes."""

from __future__ import annotations

import logging
import secrets
import sqlite3
from datetime import datetime, timezone

from fastapi import APIRouter, Form, HTTPException, Query, status

from app.config import get_settings
from app.database import get_db
from app.schemas import MockPaymentActionIn, OrderItemOut, OrderResponse, PaymentWidgetData
from app.services.payments import (
    LIQPAY_FAILED_STATUSES,
    LIQPAY_PAID_STATUSES,
    build_payment_widget_data,
    decode_liqpay_data,
    payment_status_label,
    verify_liqpay_signature,
)
from app.services.telegram import send_order_notification

logger = logging.getLogger("sushibar.payments")

router = APIRouter(prefix="/api/payments", tags=["payments"])


def _load_order_response(conn: sqlite3.Connection, order_number: str) -> OrderResponse | None:
    row = conn.execute(
        "SELECT * FROM orders WHERE order_number = ?",
        (order_number,),
    ).fetchone()
    if not row:
        return None

    item_rows = conn.execute(
        """
        SELECT menu_item_id, item_name, unit_price, quantity, line_total
        FROM order_items
        WHERE order_id = ?
        """,
        (row["id"],),
    ).fetchall()

    subtotal_val = int(row["subtotal"])
    discount_val = int(row["discount_amount"] or 0)
    final_val = int(row["final_total"] or max(0, subtotal_val - discount_val))
    p_status = str(row["payment_status"] or "unpaid")

    return OrderResponse(
        order_number=row["order_number"],
        status=row["status"],
        customer_name=row["customer_name"],
        phone=row["phone"],
        delivery_type=row["delivery_type"],
        address=row["address"],
        scheduled_time=row["scheduled_time"],
        payment_method=row["payment_method"],
        payment_status=p_status,
        payment_status_label=payment_status_label(p_status),
        paid_at=row["paid_at"],
        change_from=row["change_from"],
        utensils_count=row["utensils_count"],
        comment=row["comment"],
        subtotal=subtotal_val,
        promo_code=row["promo_code"],
        discount_amount=discount_val,
        final_total=final_val,
        free_delivery=bool(row["free_delivery"]),
        delivery_note=row["delivery_note"],
        telegram_notified=bool(row["telegram_sent"]),
        created_at=row["created_at"],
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


async def _mark_order_paid_and_notify(
    *,
    order_number: str,
    provider: str,
    transaction_id: str,
) -> OrderResponse:
    """Idempotently mark an order as paid and dispatch the deferred Telegram notification."""
    now = datetime.now(timezone.utc).isoformat()
    should_notify = False

    with get_db() as conn:
        row = conn.execute(
            "SELECT id, payment_status, telegram_sent FROM orders WHERE order_number = ?",
            (order_number,),
        ).fetchone()
        if not row:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Замовлення не знайдено",
            )

        already_paid = str(row["payment_status"]) == "paid"
        if not already_paid:
            conn.execute(
                """
                UPDATE orders
                SET payment_status = 'paid',
                    payment_provider = ?,
                    payment_transaction_id = ?,
                    paid_at = ?
                WHERE order_number = ?
                """,
                (provider, transaction_id, now, order_number),
            )
        should_notify = not bool(row["telegram_sent"])
        order_resp = _load_order_response(conn, order_number)

    assert order_resp is not None

    if should_notify:
        telegram_ok = await send_order_notification(order_resp)
        if telegram_ok:
            with get_db() as conn:
                conn.execute(
                    "UPDATE orders SET telegram_sent = 1 WHERE order_number = ?",
                    (order_number,),
                )
            order_resp.telegram_notified = True

    return order_resp


@router.post("/liqpay/callback")
async def liqpay_callback(
    data: str = Form(...),
    signature: str = Form(...),
) -> dict:
    """Receive and verify server-to-server payment confirmation from LiqPay."""
    settings = get_settings()
    if not settings.liqpay_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="LiqPay не налаштовано на сервері",
        )

    if not verify_liqpay_signature(data, signature, settings.liqpay_private_key):
        logger.warning("Rejected LiqPay callback with invalid signature")
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Недійсний підпис LiqPay",
        )

    try:
        payload = decode_liqpay_data(data)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    order_number = str(payload.get("order_id") or "").strip().upper()
    lp_status = str(payload.get("status") or "").strip().lower()
    currency = str(payload.get("currency") or "").strip().upper()
    tx_id = str(payload.get("payment_id") or payload.get("transaction_id") or "").strip()

    try:
        paid_amount = float(payload.get("amount", 0))
    except (TypeError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Некоректна сума платежу",
        ) from exc

    if not order_number:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Відсутній order_id у відповіді LiqPay",
        )

    with get_db() as conn:
        row = conn.execute(
            "SELECT final_total, payment_status FROM orders WHERE order_number = ?",
            (order_number,),
        ).fetchone()
        if not row:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Замовлення не знайдено",
            )
        expected_total = float(row["final_total"])
        current_status = str(row["payment_status"] or "pending")

    if currency != "UAH" or abs(paid_amount - expected_total) >= 0.01:
        logger.warning(
            "LiqPay amount/currency mismatch for %s: got %s %s, expected %s UAH",
            order_number,
            paid_amount,
            currency,
            expected_total,
        )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Сума або валюта платежу не відповідає замовленню",
        )

    if lp_status in LIQPAY_PAID_STATUSES:
        order_resp = await _mark_order_paid_and_notify(
            order_number=order_number,
            provider="liqpay",
            transaction_id=tx_id or f"LP-{secrets.token_hex(4).upper()}",
        )
        return {
            "ok": True,
            "order_number": order_resp.order_number,
            "payment_status": order_resp.payment_status,
        }

    if lp_status in LIQPAY_FAILED_STATUSES and current_status != "paid":
        with get_db() as conn:
            conn.execute(
                """
                UPDATE orders
                SET payment_status = 'failed',
                    payment_provider = 'liqpay',
                    payment_transaction_id = ?
                WHERE order_number = ?
                """,
                (tx_id or None, order_number),
            )
        return {
            "ok": True,
            "order_number": order_number,
            "payment_status": "failed",
        }

    return {
        "ok": True,
        "order_number": order_number,
        "payment_status": current_status,
    }


@router.post("/mock/confirm", response_model=OrderResponse)
async def confirm_mock_payment(payload: MockPaymentActionIn) -> OrderResponse:
    """Local sandbox/mock payment confirmation endpoint for testing without LiqPay keys."""
    settings = get_settings()
    if not settings.payment_mock_mode:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Тестовий режим оплати вимкнено",
        )

    code = payload.order_number.strip().upper()
    with get_db() as conn:
        row = conn.execute(
            "SELECT phone, payment_method, payment_status FROM orders WHERE order_number = ?",
            (code,),
        ).fetchone()
        if not row or not str(row["phone"]).endswith(payload.phone_last4):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Замовлення не знайдено",
            )
        if row["payment_method"] != "card_online":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Це замовлення оформлено з оплатою готівкою",
            )

    if payload.outcome == "success":
        return await _mark_order_paid_and_notify(
            order_number=code,
            provider="mock",
            transaction_id=f"MOCK-{secrets.token_hex(4).upper()}",
        )

    with get_db() as conn:
        conn.execute(
            """
            UPDATE orders
            SET payment_status = 'failed',
                payment_provider = 'mock'
            WHERE order_number = ? AND payment_status != 'paid'
            """,
            (code,),
        )
        order_resp = _load_order_response(conn, code)

    assert order_resp is not None
    return order_resp


@router.get("/session/{order_number}", response_model=PaymentWidgetData)
def get_payment_session(
    order_number: str,
    phone_last4: str = Query(..., min_length=4, max_length=4, pattern=r"^\d{4}$"),
) -> PaymentWidgetData:
    """Create a fresh payment session so the customer can retry an unpaid online order."""
    settings = get_settings()
    code = order_number.strip().upper()

    with get_db() as conn:
        row = conn.execute(
            """
            SELECT order_number, phone, payment_method, payment_status, final_total
            FROM orders
            WHERE order_number = ?
            """,
            (code,),
        ).fetchone()
        if not row or not str(row["phone"]).endswith(phone_last4):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Замовлення не знайдено",
            )
        if row["payment_method"] != "card_online":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Це замовлення не потребує онлайн-оплати",
            )
        if row["payment_status"] == "paid":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Це замовлення вже оплачено",
            )
        final_total = int(row["final_total"])

    return build_payment_widget_data(
        order_number=code,
        amount=final_total,
        description=f"Замовлення {code} — Sushi Bar Berdichev",
        settings=settings,
    )
