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

    time_label = (
        f"На {esc(order.scheduled_time)}"
        if order.scheduled_time
        else "Якнайшвидше (~45–60 хв)"
    )

    if order.payment_method == "cash":
        payment_label = "💵 Готівка"
        if order.change_from:
            payment_label += f" (решта з {order.change_from} грн)"
    elif order.payment_method == "card_online":
        if order.payment_status == "paid":
            payment_label = "💳 Карткою онлайн — ✅ ОПЛАЧЕНО"
        else:
            payment_label = "💳 Карткою онлайн (⏳ очікує оплати)"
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
        f"⏰ <b>Час:</b> {time_label}",
        f"💳 <b>Оплата:</b> {payment_label}",
        f"🥢 <b>Прибори:</b> {order.utensils_count} персон(и)",
    ]

    if order.comment:
        lines.append(f"💬 <b>Коментар:</b> {esc(order.comment)}")

    lines.extend(["", "<b>Склад замовлення:</b>", *item_lines, ""])

    if order.promo_code and order.discount_amount > 0:
        lines.append(f"🧾 <b>Сума страв:</b> {order.subtotal} грн")
        lines.append(
            f"🎟 <b>Промокод {esc(order.promo_code)}:</b> −{order.discount_amount} грн"
        )
        lines.append(f"💰 <b>До сплати:</b> {order.final_total} грн")
    else:
        lines.append(f"💰 <b>Сума:</b> {order.final_total} грн")

    lines.append(f"📦 <b>Доставка:</b> {esc(order.delivery_note)}")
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


async def send_security_alert(title: str, details: list[str]) -> bool:
    """Send an HTML-escaped Admin Panel security alert to Telegram."""
    settings = get_settings()
    esc = html.escape
    lines = [f"<b>{esc(title)}</b>", "", *[esc(d) for d in details]]
    text = "\n".join(lines)

    if not settings.telegram_enabled:
        logger.info("Security alert (Telegram disabled): %s | %s", title, " | ".join(details))
        return False

    url = f"https://api.telegram.org/bot{settings.telegram_bot_token}/sendMessage"
    payload = {
        "chat_id": settings.telegram_chat_id,
        "text": text,
        "parse_mode": "HTML",
        "disable_web_page_preview": True,
    }
    try:
        async with httpx.AsyncClient(timeout=6.0) as client:
            resp = await client.post(url, json=payload)
            return resp.status_code == 200
    except httpx.HTTPError as exc:
        logger.warning("Telegram security alert failed: %s", exc)
        return False
