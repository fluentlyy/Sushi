"""Menu browsing, search, tag filtering, and sorting API endpoints."""

from __future__ import annotations

from typing import Literal, Optional
from fastapi import APIRouter, HTTPException, Query, status

from app.config import CATEGORY_META
from app.database import get_db
from app.schemas import CategorySummary, MenuItemOut, MenuResponse

router = APIRouter(prefix="/api/menu", tags=["menu"])

TAG_KEYWORDS: dict[str, tuple[str, ...]] = {
    "salmon": ("лосос", "сяке"),
    "eel": ("вугор", "вугр", "унагі"),
    "shrimp": ("кревет", "ебі"),
    "spicy": ("спайс", "чілі"),
    "tuna": ("тунец", "тунц", "магуро"),
    "cheese": ("філадельфія", "сир"),
}


def _row_to_item(row) -> MenuItemOut:
    cat = row["category"]
    meta = CATEGORY_META.get(cat, {"label": cat})
    return MenuItemOut(
        id=row["id"],
        category=cat,
        category_label=str(meta["label"]),
        name=row["name"],
        description=row["description"],
        price=row["price"],
        image=row["image"],
        weight=row["weight"],
        unit=row["unit"],
        is_new=bool(row["is_new"]),
        on_sale=bool(row["on_sale"]),
        is_available=bool(row["is_available"]),
    )


@router.get("", response_model=MenuResponse)
def list_menu(
    category: Optional[str] = Query(default=None, max_length=40),
    search: Optional[str] = Query(default=None, max_length=100),
    tag: Optional[str] = Query(default=None, max_length=30),
    only_new: bool = Query(default=False),
    sort: Literal["default", "price_asc", "price_desc", "weight_desc"] = Query(
        default="default"
    ),
) -> MenuResponse:
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT id, category, name, description, price, image, weight, unit,
                   is_new, on_sale, is_available, sort_order
            FROM menu_items
            WHERE is_available = 1
            ORDER BY sort_order ASC, id ASC
            """
        ).fetchall()

    counts: dict[str, int] = {}
    all_items: list[MenuItemOut] = []
    for row in rows:
        item = _row_to_item(row)
        counts[item.category] = counts.get(item.category, 0) + 1
        all_items.append(item)

    categories = [
        CategorySummary(
            slug=slug,
            label=str(CATEGORY_META.get(slug, {"label": slug})["label"]),
            count=counts[slug],
        )
        for slug in sorted(
            counts.keys(),
            key=lambda s: int(CATEGORY_META.get(s, {"order": 99})["order"]),
        )
    ]

    filtered = all_items
    if category and category != "all":
        if category == "new":
            filtered = [i for i in filtered if i.is_new]
        else:
            filtered = [i for i in filtered if i.category == category]

    if only_new:
        filtered = [i for i in filtered if i.is_new]

    if tag and tag in TAG_KEYWORDS:
        keywords = TAG_KEYWORDS[tag]
        filtered = [
            i
            for i in filtered
            if any(
                kw in i.name.casefold() or kw in i.description.casefold()
                for kw in keywords
            )
        ]

    if search and search.strip():
        q = search.strip().casefold()
        filtered = [
            i
            for i in filtered
            if q in i.name.casefold() or q in i.description.casefold()
        ]

    if sort == "price_asc":
        filtered.sort(key=lambda i: (i.price, i.id))
    elif sort == "price_desc":
        filtered.sort(key=lambda i: (-i.price, i.id))
    elif sort == "weight_desc":
        filtered.sort(key=lambda i: (-i.weight, i.id))

    return MenuResponse(categories=categories, items=filtered, total=len(filtered))


@router.get("/{item_id}", response_model=MenuItemOut)
def get_menu_item(item_id: int) -> MenuItemOut:
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT id, category, name, description, price, image, weight, unit,
                   is_new, on_sale, is_available, sort_order
            FROM menu_items
            WHERE id = ? AND is_available = 1
            """,
            (item_id,),
        ).fetchone()

    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Страву не знайдено",
        )
    return _row_to_item(row)
