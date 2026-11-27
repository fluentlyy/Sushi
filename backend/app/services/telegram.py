"""Safe HTML-formatted Telegram notification service for new orders."""

from __future__ import annotations

import html
import logging
import httpx

from app.config import get_settings
from app.schemas import OrderResponse

logger = logging.getLogger("sushibar.telegram")


def format_order_telegram_html(order: OrderResponse) -> str:
    """Format an order safely as Telegram HTML (prevents Markdown parse crashes)."""
    esc = html.escape
    delivery_label = (
        f"🚚 Доставка: {esc(order.address or 'не вказано')}"
        if order.delivery_type == "delivery"
        else "🏪 Самовивіз (вул. Віталія Дульчика, 3)"
    )

    if order.payment_method == "cash":
        payment_label = "💵 Готівка"
        if order.change_from:
            payment_label += f" (решта з {order.change_from} грн)"
    else:
        payment_label = "💳 Карткою кур'єру"

    item_lines = [
        f"• {esc(item.item_name)} × {item.quantity} — {item.line_total} грн"
        for item in order.items
    ]

    lines = [
        f"🍣 <b>Нове замовлення {esc(order.order_number)}</b>",
        "",
        f"👤 <b>Клієнт:</b> {esc(order.customer_name)}",
        f"📱 <b>Телефон:</b> <code>{esc(order.phone)}</code>",
        delivery_label,
        f"💳 <b>Оплата:</b> {payment_label}",
        f"🥢 <b>Прибори:</b> {order.utensils_count} персон(и)",
    ]

    if order.comment:
        lines.append(f"💬 <b>Коментар:</b> {esc(order.comment)}")

    lines.extend(
        [
            "",
            "<b>Склад замовлення:</b>",
            *item_lines,
            "",
            f"💰 <b>Сума:</b> {order.subtotal} грн",
            f"📦 <b>Доставка:</b> {esc(order.delivery_note)}",
        ]
    )
    return "\n".join(lines)


async def send_order_notification(order: OrderResponse) -> bool:
    """Send order notification to Telegram. Returns True on success, False otherwise."""
    settings = get_settings()
    message_text = format_order_telegram_html(order)

    if not settings.telegram_enabled:
        logger.info(
            "Telegram disabled or unconfigured; order %s logged locally only.",
            order.order_number,
        )
        return False

    url = f"https://api.telegram.org/bot{settings.telegram_bot_token}/sendMessage"
    payload = {
        "chat_id": settings.telegram_chat_id,
        "text": message_text,
        "parse_mode": "HTML",
        "disable_web_page_preview": True,
    }

    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(url, json=payload)
            if resp.status_code == 200:
                return True
            logger.warning(
                "Telegram API returned %s for order %s: %s",
                resp.status_code,
                order.order_number,
                resp.text[:300],
            )
            return False
    except httpx.HTTPError as exc:
        logger.warning(
            "Telegram request failed for order %s: %s",
            order.order_number,
            exc,
        )
        return False
