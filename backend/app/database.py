"""SQLite database initialization, non-destructive migrations, and seeding."""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from app.config import get_settings

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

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

CREATE TABLE IF NOT EXISTS promo_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    discount_type TEXT NOT NULL CHECK(discount_type IN ('percent', 'fixed')),
    discount_value INTEGER NOT NULL CHECK(discount_value > 0),
    min_order_amount INTEGER NOT NULL DEFAULT 0,
    applies_to TEXT NOT NULL DEFAULT 'all' CHECK(applies_to IN ('all', 'delivery', 'pickup')),
    max_uses INTEGER,
    usage_count INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_promo_codes_code ON promo_codes(code);

CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_number TEXT UNIQUE NOT NULL,
    customer_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    delivery_type TEXT NOT NULL CHECK(delivery_type IN ('delivery', 'pickup')),
    address TEXT,
    scheduled_time TEXT,
    payment_method TEXT NOT NULL CHECK(payment_method IN ('cash', 'card_online', 'card_courier')),
    payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK(payment_status IN ('unpaid', 'pending', 'paid', 'failed', 'refunded')),
    payment_provider TEXT,
    payment_transaction_id TEXT,
    paid_at TEXT,
    change_from INTEGER,
    utensils_count INTEGER NOT NULL DEFAULT 1,
    comment TEXT,
    subtotal INTEGER NOT NULL CHECK(subtotal >= 0),
    promo_code TEXT,
    discount_amount INTEGER NOT NULL DEFAULT 0,
    final_total INTEGER NOT NULL DEFAULT 0,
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


def _migrate_orders_columns(conn: sqlite3.Connection) -> None:
    """Safely upgrade pre-existing orders tables with v2.1+ and online payment columns."""
    existing_cols = {
        row["name"] for row in conn.execute("PRAGMA table_info(orders)").fetchall()
    }
    migrations = [
        ("scheduled_time", "ALTER TABLE orders ADD COLUMN scheduled_time TEXT"),
        ("promo_code", "ALTER TABLE orders ADD COLUMN promo_code TEXT"),
        (
            "discount_amount",
            "ALTER TABLE orders ADD COLUMN discount_amount INTEGER NOT NULL DEFAULT 0",
        ),
        (
            "final_total",
            "ALTER TABLE orders ADD COLUMN final_total INTEGER NOT NULL DEFAULT 0",
        ),
        (
            "payment_status",
            "ALTER TABLE orders ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'unpaid'",
        ),
        ("payment_provider", "ALTER TABLE orders ADD COLUMN payment_provider TEXT"),
        (
            "payment_transaction_id",
            "ALTER TABLE orders ADD COLUMN payment_transaction_id TEXT",
        ),
        ("paid_at", "ALTER TABLE orders ADD COLUMN paid_at TEXT"),
    ]
    for col_name, ddl in migrations:
        if col_name not in existing_cols:
            conn.execute(ddl)

    # Upgrade legacy CHECK(payment_method IN ('cash', 'card_courier')) constraint so 'card_online' is allowed.
    table_sql_row = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'orders'"
    ).fetchone()
    table_sql = str(table_sql_row["sql"] or "") if table_sql_row else ""
    if table_sql and "'card_online'" not in table_sql:
        conn.commit()
        conn.execute("PRAGMA foreign_keys = OFF;")
        conn.execute(
            """
            CREATE TABLE orders_migrated (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                order_number TEXT UNIQUE NOT NULL,
                customer_name TEXT NOT NULL,
                phone TEXT NOT NULL,
                delivery_type TEXT NOT NULL CHECK(delivery_type IN ('delivery', 'pickup')),
                address TEXT,
                scheduled_time TEXT,
                payment_method TEXT NOT NULL CHECK(payment_method IN ('cash', 'card_online', 'card_courier')),
                payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK(payment_status IN ('unpaid', 'pending', 'paid', 'failed', 'refunded')),
                payment_provider TEXT,
                payment_transaction_id TEXT,
                paid_at TEXT,
                change_from INTEGER,
                utensils_count INTEGER NOT NULL DEFAULT 1,
                comment TEXT,
                subtotal INTEGER NOT NULL CHECK(subtotal >= 0),
                promo_code TEXT,
                discount_amount INTEGER NOT NULL DEFAULT 0,
                final_total INTEGER NOT NULL DEFAULT 0,
                free_delivery INTEGER NOT NULL DEFAULT 0,
                delivery_note TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'new',
                telegram_sent INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            INSERT INTO orders_migrated (
                id, order_number, customer_name, phone, delivery_type, address,
                scheduled_time, payment_method, payment_status, payment_provider,
                payment_transaction_id, paid_at, change_from, utensils_count, comment,
                subtotal, promo_code, discount_amount, final_total, free_delivery,
                delivery_note, status, telegram_sent, created_at
            )
            SELECT
                id, order_number, customer_name, phone, delivery_type, address,
                scheduled_time, payment_method, payment_status, payment_provider,
                payment_transaction_id, paid_at, change_from, utensils_count, comment,
                subtotal, promo_code, discount_amount, final_total, free_delivery,
                delivery_note, status, telegram_sent, created_at
            FROM orders
            """
        )
        conn.execute("DROP TABLE orders")
        conn.execute("ALTER TABLE orders_migrated RENAME TO orders")
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_orders_number ON orders(order_number)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC)"
        )
        conn.commit()
        conn.execute("PRAGMA foreign_keys = ON;")

    conn.execute(
        "UPDATE orders SET final_total = subtotal WHERE final_total = 0 AND discount_amount = 0"
    )


def seed_default_promos(conn: sqlite3.Connection) -> None:
    """Seed starter promo codes once so admins can edit/toggle/delete them freely."""
    already = conn.execute(
        "SELECT value FROM app_meta WHERE key = 'promos_seeded'"
    ).fetchone()
    if already:
        return

    now = datetime.now(timezone.utc).isoformat()
    starters = [
        (
            "PICKUP5",
            "Знижка 5% на замовлення із самовивозом",
            "percent",
            5,
            150,
            "pickup",
            None,
            1,
            now,
        ),
        (
            "SUSHI10",
            "Знижка 10% на замовлення від 600 грн",
            "percent",
            10,
            600,
            "all",
            None,
            1,
            now,
        ),
    ]
    conn.executemany(
        """
        INSERT OR IGNORE INTO promo_codes (
            code, description, discount_type, discount_value,
            min_order_amount, applies_to, max_uses, is_active, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        starters,
    )
    conn.execute(
        "INSERT OR REPLACE INTO app_meta (key, value) VALUES ('promos_seeded', '1')"
    )


def init_db(db_path: Path | None = None, seed_menu: bool = True) -> None:
    settings = get_settings()
    path = db_path or settings.database_path
    with get_db(path) as conn:
        conn.executescript(SCHEMA_SQL)
        _migrate_orders_columns(conn)
        if seed_menu:
            seed_menu_from_json(conn, settings.menu_seed_path)
            seed_default_promos(conn)


def seed_menu_from_json(conn: sqlite3.Connection, seed_path: Path) -> int:
    """Seed menu_items from frontend/menu.json if the table is empty."""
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
