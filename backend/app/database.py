"""SQLite database initialization, connection handling, and menu seeding."""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from app.config import get_settings

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS menu_items (
    id INTEGER PRIMARY KEY,
    category TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    price INTEGER NOT NULL CHECK(price >= 0),
    image TEXT NOT NULL,
    weight INTEGER NOT NULL CHECK(weight >= 0),
    unit TEXT NOT NULL DEFAULT 'г',
    is_new INTEGER NOT NULL DEFAULT 0,
    on_sale INTEGER NOT NULL DEFAULT 0,
    is_available INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_menu_items_category ON menu_items(category);
CREATE INDEX IF NOT EXISTS idx_menu_items_is_new ON menu_items(is_new);

CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_number TEXT UNIQUE NOT NULL,
    customer_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    delivery_type TEXT NOT NULL CHECK(delivery_type IN ('delivery', 'pickup')),
    address TEXT,
    payment_method TEXT NOT NULL CHECK(payment_method IN ('cash', 'card_courier')),
    change_from INTEGER,
    utensils_count INTEGER NOT NULL DEFAULT 1,
    comment TEXT,
    subtotal INTEGER NOT NULL CHECK(subtotal >= 0),
    free_delivery INTEGER NOT NULL DEFAULT 0,
    delivery_note TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
    telegram_sent INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_number ON orders(order_number);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC);

CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    menu_item_id INTEGER NOT NULL,
    item_name TEXT NOT NULL,
    unit_price INTEGER NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    line_total INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON order_items(order_id);

CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    author_name TEXT NOT NULL,
    rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
    comment TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reviews_created_at ON reviews(created_at DESC);
"""


def _connect(db_path: Path) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=15.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    return conn


@contextmanager
def get_db(db_path: Path | None = None) -> Iterator[sqlite3.Connection]:
    path = db_path or get_settings().database_path
    conn = _connect(path)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(db_path: Path | None = None, seed_menu: bool = True) -> None:
    settings = get_settings()
    path = db_path or settings.database_path
    with get_db(path) as conn:
        conn.executescript(SCHEMA_SQL)
        if seed_menu:
            seed_menu_from_json(conn, settings.menu_seed_path)


def seed_menu_from_json(conn: sqlite3.Connection, seed_path: Path) -> int:
    """Seed menu_items from client/menu.json if the table is empty."""
    existing = conn.execute("SELECT COUNT(*) AS cnt FROM menu_items").fetchone()["cnt"]
    if existing > 0 or not seed_path.exists():
        return 0

    raw = json.loads(seed_path.read_text(encoding="utf-8"))
    rows: list[tuple] = []
    sort_order = 0
    for category, items in raw.items():
        if not isinstance(items, list):
            continue
        for item in items:
            sort_order += 1
            rows.append(
                (
                    int(item["id"]),
                    str(category),
                    str(item["name"]).strip(),
                    str(item.get("description", "")).strip(),
                    int(item["price"]),
                    str(item.get("image", "imgs/placeholder.jpg")).strip(),
                    int(item.get("weight", 0)),
                    str(item.get("unit", "г")).strip() or "г",
                    1 if item.get("isNew") else 0,
                    1 if item.get("onSale") else 0,
                    1,
                    sort_order,
                )
            )

    conn.executemany(
        """
        INSERT OR REPLACE INTO menu_items (
            id, category, name, description, price, image, weight, unit,
            is_new, on_sale, is_available, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        rows,
    )
    return len(rows)
