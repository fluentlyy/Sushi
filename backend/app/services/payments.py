"""LiqPay v3 signing, callback verification, and local mock payment helpers."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
from typing import Any

from fastapi import HTTPException, status

from app.config import Settings
from app.schemas import PaymentWidgetData

LIQPAY_CHECKOUT_URL = "https://www.liqpay.ua/api/3/checkout"

PAYMENT_STATUS_LABELS: dict[str, str] = {
    "unpaid": "Оплата при отриманні",
    "pending": "Очікує онлайн-оплати",
    "paid": "Оплачено онлайн",
    "failed": "Помилка оплати",
    "refunded": "Повернено",
}

LIQPAY_PAID_STATUSES = {"success", "sandbox"}
LIQPAY_FAILED_STATUSES = {"failure", "error", "reversed"}


def payment_status_label(payment_status: str) -> str:
    return PAYMENT_STATUS_LABELS.get(payment_status, payment_status)


def encode_liqpay_data(params: dict[str, Any]) -> str:
    """Encode LiqPay parameter dictionary as base64 UTF-8 JSON."""
    raw = json.dumps(params, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return base64.b64encode(raw).decode("ascii")


def make_liqpay_signature(data: str, private_key: str) -> str:
    """Compute LiqPay v3 SHA-1 signature: base64(sha1(private_key + data + private_key))."""
    digest = hashlib.sha1(f"{private_key}{data}{private_key}".encode("utf-8")).digest()
    return base64.b64encode(digest).decode("ascii")


def verify_liqpay_signature(data: str, signature: str, private_key: str) -> bool:
    """Constant-time verification of LiqPay callback signature."""
    if not data or not signature or not private_key:
        return False
    expected = make_liqpay_signature(data, private_key)
    return hmac.compare_digest(expected, signature.strip())


def decode_liqpay_data(data: str) -> dict[str, Any]:
    """Decode base64 JSON payload received from LiqPay callback."""
    try:
        decoded = base64.b64decode(data.encode("ascii"), validate=True).decode("utf-8")
        parsed = json.loads(decoded)
    except Exception as exc:
        raise ValueError("Некоректний формат даних LiqPay") from exc
    if not isinstance(parsed, dict):
        raise ValueError("Очікувався JSON-об'єкт у даних LiqPay")
    return parsed


def build_payment_widget_data(
    *,
    order_number: str,
    amount: int,
    description: str,
    settings: Settings,
) -> PaymentWidgetData:
    """Create LiqPay widget payload (or local mock payload when keys are unconfigured)."""
    if settings.liqpay_configured:
        base_url = settings.public_base_url.rstrip("/")
        params: dict[str, Any] = {
            "version": 3,
            "public_key": settings.liqpay_public_key,
            "action": "pay",
            "amount": int(amount),
            "currency": "UAH",
            "description": description,
            "order_id": order_number,
            "language": "uk",
            "server_url": f"{base_url}/api/payments/liqpay/callback",
            "result_url": f"{base_url}/?payment_order={order_number}",
        }
        if settings.liqpay_sandbox:
            params["sandbox"] = 1

        data = encode_liqpay_data(params)
        signature = make_liqpay_signature(data, settings.liqpay_private_key)
        return PaymentWidgetData(
            mode="liqpay",
            order_number=order_number,
            amount=int(amount),
            currency="UAH",
            description=description,
            data=data,
            signature=signature,
            checkout_url=LIQPAY_CHECKOUT_URL,
            sandbox=settings.liqpay_sandbox,
        )

    if settings.payment_mock_mode:
        return PaymentWidgetData(
            mode="mock",
            order_number=order_number,
            amount=int(amount),
            currency="UAH",
            description=description,
            sandbox=True,
        )

    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Онлайн-оплата тимчасово недоступна. Оберіть оплату готівкою.",
    )
