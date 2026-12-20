"""Admin Panel API: auth, menu CRUD & reordering, promos, analytics, images, orders, reviews, export."""

from __future__ import annotations

import base64
import binascii
import json
import re
import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, Optional

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from fastapi.responses import JSONResponse

from app.auth import (
    clear_session_cookie,
    get_client_ip,
    login_lockout,
    login_rate_limiter,
    require_admin,
    set_session_cookie,
    verify_credentials,
)
from app.config import CATEGORY_META, get_settings
from app.database import get_db
from app.routers.orders import STATUS_LABELS
from app.services.payments import payment_status_label
from app.services.photo_studio import (
    ALLOWED_ASPECT_RATIOS,
    STUDIO_PRESETS,
    PhotoStudioError,
    detect_mime_type,
    ext_from_mime,
    generate_edited_photo,
    get_studio_config,
)
from app.services.telegram import send_security_alert
from app.schemas import (
    AdminDashboardStatsOut,
    AdminGeneratedPhotoSaveIn,
    AdminLoginIn,
    AdminMenuItemCreateIn,
    AdminMenuItemOut,
    AdminMenuItemUpdateIn,
    AdminOrderOut,
    AdminOrderStatusUpdateIn,
    AdminPromoCreateIn,
    AdminPromoOut,
    AdminPromoUpdateIn,
    AdminReorderIn,
    OrderItemOut,
    ReviewOut,
    TopDishStat,
    _validate_safe_image_path,
)

router = APIRouter(prefix="/api/admin", tags=["admin"])

ALLOWED_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}
MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB
SAFE_SLUG_RE = re.compile(r"[^a-zA-Z0-9_-]+")


def _row_to_admin_item(row) -> AdminMenuItemOut:
    cat = row["category"]
    label = str(CATEGORY_META.get(cat, {"label": cat})["label"])
    return AdminMenuItemOut(
        id=row["id"],
        category=cat,
        category_label=label,
        name=row["name"],
        description=row["description"],
        price=row["price"],
        image=row["image"],
        weight=row["weight"],
        unit=row["unit"],
        is_new=bool(row["is_new"]),
        on_sale=bool(row["on_sale"]),
        is_available=bool(row["is_available"]),
        sort_order=int(row["sort_order"]),
    )


def _row_to_promo(row) -> AdminPromoOut:
    return AdminPromoOut(
        id=int(row["id"]),
        code=str(row["code"]),
        description=str(row["description"] or ""),
        discount_type=row["discount_type"],
        discount_value=int(row["discount_value"]),
        min_order_amount=int(row["min_order_amount"]),
        applies_to=row["applies_to"],
        max_uses=int(row["max_uses"]) if row["max_uses"] is not None else None,
        usage_count=int(row["usage_count"]),
        is_active=bool(row["is_active"]),
        created_at=str(row["created_at"]),
    )


def _check_login_rate(request: Request) -> None:
    login_rate_limiter.check(request)


# ===========================
# AUTHENTICATION
# ===========================
@router.post("/login", dependencies=[Depends(_check_login_rate)])
async def admin_login(
    payload: AdminLoginIn,
    request: Request,
    response: Response,
) -> dict:
    client_ip = get_client_ip(request)
    locked, remaining_sec = login_lockout.is_locked(client_ip)
    if locked:
        mins = max(1, (remaining_sec + 59) // 60)
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Забагато невдалих спроб входу. Спробуйте знову через {mins} хв.",
        )

    now_str = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    user_agent = (request.headers.get("user-agent") or "unknown")[:120]

    if not verify_credentials(payload.username, payload.password):
        attempts, just_locked = login_lockout.record_failure(client_ip)
        if attempts >= 3:
            await send_security_alert(
                "⚠️ Підозріла активність в Адмін-панелі",
                [
                    f"Невдалих спроб поспіль: {attempts}"
                    + (" (IP заблоковано на 15 хв)" if just_locked else ""),
                    f"Логін: {payload.username.strip()}",
                    f"IP: {client_ip}",
                    f"Час: {now_str}",
                ],
            )
        if just_locked:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Забагато невдалих спроб входу. Доступ тимчасово заблоковано на 15 хвилин.",
            )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Невірний логін або пароль",
        )

    login_lockout.record_success(client_ip)
    clean_user = payload.username.strip()
    set_session_cookie(response, clean_user)
    await send_security_alert(
        "🔐 Вхід в Адмін-панель",
        [
            f"Користувач: {clean_user}",
            f"IP: {client_ip}",
            f"Пристрій: {user_agent}",
            f"Час: {now_str}",
        ],
    )
    return {"authenticated": True, "username": clean_user}


@router.post("/logout")
def admin_logout(response: Response) -> dict:
    clear_session_cookie(response)
    return {"authenticated": False}


@router.get("/me")
def admin_me(username: str = Depends(require_admin)) -> dict:
    return {"authenticated": True, "username": username}


# ===========================
# DASHBOARD STATS & ANALYTICS
# ===========================
@router.get("/stats", response_model=AdminDashboardStatsOut)
def admin_stats(_admin: str = Depends(require_admin)) -> AdminDashboardStatsOut:
    today_prefix = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    with get_db() as conn:
        menu_stats = conn.execute(
            """
            SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN is_available = 1 THEN 1 ELSE 0 END) AS available,
                SUM(CASE WHEN is_available = 0 THEN 1 ELSE 0 END) AS hidden
            FROM menu_items
            """
        ).fetchone()
        order_stats = conn.execute(
            """
            SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN status = 'new' THEN 1 ELSE 0 END) AS new_cnt,
                SUM(CASE WHEN created_at LIKE ? THEN 1 ELSE 0 END) AS today_cnt,
                COALESCE(SUM(CASE WHEN status != 'cancelled' THEN final_total ELSE 0 END), 0) AS revenue,
                COALESCE(SUM(CASE WHEN status != 'cancelled' AND created_at LIKE ? THEN final_total ELSE 0 END), 0) AS today_rev
            FROM orders
            """,
            (f"{today_prefix}%", f"{today_prefix}%"),
        ).fetchone()
        promo_stats = conn.execute(
            "SELECT COUNT(*) AS active_cnt FROM promo_codes WHERE is_active = 1"
        ).fetchone()
        rev_stats = conn.execute(
            "SELECT COUNT(*) AS cnt, COALESCE(AVG(rating), 0) AS avg_rating FROM reviews"
        ).fetchone()
        top_rows = conn.execute(
            """
            SELECT
                oi.menu_item_id,
                oi.item_name,
                SUM(oi.quantity) AS total_qty,
                SUM(oi.line_total) AS total_rev
            FROM order_items oi
            JOIN orders o ON o.id = oi.order_id
            WHERE o.status != 'cancelled'
            GROUP BY oi.menu_item_id, oi.item_name
            ORDER BY total_qty DESC, total_rev DESC
            LIMIT 5
            """
        ).fetchall()

    return AdminDashboardStatsOut(
        total_menu_items=int(menu_stats["total"] or 0),
        available_menu_items=int(menu_stats["available"] or 0),
        hidden_menu_items=int(menu_stats["hidden"] or 0),
        total_orders=int(order_stats["total"] or 0),
        new_orders=int(order_stats["new_cnt"] or 0),
        today_orders=int(order_stats["today_cnt"] or 0),
        total_revenue=int(order_stats["revenue"] or 0),
        today_revenue=int(order_stats["today_rev"] or 0),
        active_promos=int(promo_stats["active_cnt"] or 0),
        total_reviews=int(rev_stats["cnt"] or 0),
        average_rating=round(float(rev_stats["avg_rating"] or 0), 1),
        top_dishes=[
            TopDishStat(
                menu_item_id=int(r["menu_item_id"]),
                item_name=str(r["item_name"]),
                total_qty=int(r["total_qty"]),
                total_revenue=int(r["total_rev"]),
            )
            for r in top_rows
        ],
    )


# ===========================
# MENU MANAGEMENT & REORDER
# ===========================
@router.get("/menu")
def admin_list_menu(
    category: Optional[str] = Query(default=None, max_length=40),
    search: Optional[str] = Query(default=None, max_length=100),
    availability: Literal["all", "available", "hidden"] = Query(default="all"),
    _admin: str = Depends(require_admin),
) -> dict:
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT id, category, name, description, price, image, weight, unit,
                   is_new, on_sale, is_available, sort_order
            FROM menu_items
            ORDER BY sort_order ASC, id ASC
            """
        ).fetchall()

    all_items = [_row_to_admin_item(r) for r in rows]

    counts: dict[str, int] = {}
    for it in all_items:
        counts[it.category] = counts.get(it.category, 0) + 1

    categories = [
        {
            "slug": slug,
            "label": str(meta["label"]),
            "count": counts.get(slug, 0),
        }
        for slug, meta in sorted(CATEGORY_META.items(), key=lambda kv: int(kv[1]["order"]))
    ]

    filtered = all_items
    if category and category != "all":
        filtered = [i for i in filtered if i.category == category]
    if availability == "available":
        filtered = [i for i in filtered if i.is_available]
    elif availability == "hidden":
        filtered = [i for i in filtered if not i.is_available]
    if search and search.strip():
        q = search.strip().casefold()
        filtered = [
            i
            for i in filtered
            if q in i.name.casefold()
            or q in i.description.casefold()
            or q == str(i.id)
        ]

    return {
        "categories": categories,
        "items": [i.model_dump() for i in filtered],
        "total": len(filtered),
    }


@router.post(
    "/menu",
    response_model=AdminMenuItemOut,
    status_code=status.HTTP_201_CREATED,
)
def admin_create_menu_item(
    payload: AdminMenuItemCreateIn,
    _admin: str = Depends(require_admin),
) -> AdminMenuItemOut:
    with get_db() as conn:
        next_id_row = conn.execute("SELECT COALESCE(MAX(id), 0) + 1 AS nid FROM menu_items").fetchone()
        new_id = int(next_id_row["nid"])

        if payload.sort_order is None:
            max_sort = conn.execute(
                "SELECT COALESCE(MAX(sort_order), 0) + 1 AS ms FROM menu_items WHERE category = ?",
                (payload.category,),
            ).fetchone()["ms"]
            sort_order = int(max_sort)
        else:
            sort_order = payload.sort_order

        conn.execute(
            """
            INSERT INTO menu_items (
                id, category, name, description, price, image, weight, unit,
                is_new, on_sale, is_available, sort_order
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                new_id,
                payload.category,
                payload.name,
                payload.description,
                payload.price,
                payload.image,
                payload.weight,
                payload.unit,
                1 if payload.is_new else 0,
                1 if payload.on_sale else 0,
                1 if payload.is_available else 0,
                sort_order,
            ),
        )
        row = conn.execute("SELECT * FROM menu_items WHERE id = ?", (new_id,)).fetchone()
        _auto_sync_menu_json(conn)
    return _row_to_admin_item(row)


@router.put("/menu/reorder")
def admin_reorder_menu(
    payload: AdminReorderIn,
    _admin: str = Depends(require_admin),
) -> dict:
    with get_db() as conn:
        placeholders = ",".join("?" for _ in payload.ordered_ids)
        rows = conn.execute(
            f"SELECT id, sort_order FROM menu_items WHERE id IN ({placeholders})",
            payload.ordered_ids,
        ).fetchall()
        found_ids = {int(r["id"]) for r in rows}
        missing = [mid for mid in payload.ordered_ids if mid not in found_ids]
        if missing:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Позиції не знайдено: {missing}",
            )

        base_order = min((int(r["sort_order"]) for r in rows), default=1)
        if base_order <= 0:
            base_order = 1

        updates = [
            (base_order + idx, item_id)
            for idx, item_id in enumerate(payload.ordered_ids)
        ]
        conn.executemany(
            "UPDATE menu_items SET sort_order = ? WHERE id = ?",
            updates,
        )
        _auto_sync_menu_json(conn)

    return {"updated": len(updates), "category": payload.category}


@router.patch("/menu/{item_id}", response_model=AdminMenuItemOut)
def admin_update_menu_item(
    item_id: int,
    payload: AdminMenuItemUpdateIn,
    _admin: str = Depends(require_admin),
) -> AdminMenuItemOut:
    data = payload.model_dump(exclude_unset=True)
    if not data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Не передано жодного поля для оновлення",
        )

    bool_cols = {"is_new", "on_sale", "is_available"}
    set_clauses: list[str] = []
    values: list[object] = []

    for col, val in data.items():
        set_clauses.append(f"{col} = ?")
        values.append((1 if val else 0) if col in bool_cols else val)
    values.append(item_id)

    with get_db() as conn:
        existing = conn.execute("SELECT id FROM menu_items WHERE id = ?", (item_id,)).fetchone()
        if not existing:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Страву не знайдено",
            )
        conn.execute(
            f"UPDATE menu_items SET {', '.join(set_clauses)} WHERE id = ?",
            values,
        )
        row = conn.execute("SELECT * FROM menu_items WHERE id = ?", (item_id,)).fetchone()
        _auto_sync_menu_json(conn)

    return _row_to_admin_item(row)


@router.delete("/menu/{item_id}")
def admin_delete_menu_item(
    item_id: int,
    _admin: str = Depends(require_admin),
) -> dict:
    with get_db() as conn:
        cur = conn.execute("DELETE FROM menu_items WHERE id = ?", (item_id,))
        if cur.rowcount == 0:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Страву не знайдено",
            )
        _auto_sync_menu_json(conn)
    return {"deleted": True, "id": item_id}


# ===========================
# PROMO CODES MANAGEMENT
# ===========================
@router.get("/promos", response_model=list[AdminPromoOut])
def admin_list_promos(_admin: str = Depends(require_admin)) -> list[AdminPromoOut]:
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM promo_codes ORDER BY id DESC").fetchall()
    return [_row_to_promo(r) for r in rows]


@router.post(
    "/promos",
    response_model=AdminPromoOut,
    status_code=status.HTTP_201_CREATED,
)
def admin_create_promo(
    payload: AdminPromoCreateIn,
    _admin: str = Depends(require_admin),
) -> AdminPromoOut:
    created_at = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        try:
            cur = conn.execute(
                """
                INSERT INTO promo_codes (
                    code, description, discount_type, discount_value,
                    min_order_amount, applies_to, max_uses, is_active, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    payload.code,
                    payload.description.strip(),
                    payload.discount_type,
                    payload.discount_value,
                    payload.min_order_amount,
                    payload.applies_to,
                    payload.max_uses,
                    1 if payload.is_active else 0,
                    created_at,
                ),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Промокод «{payload.code}» вже існує",
            )
        row = conn.execute("SELECT * FROM promo_codes WHERE id = ?", (cur.lastrowid,)).fetchone()
    return _row_to_promo(row)


@router.patch("/promos/{promo_id}", response_model=AdminPromoOut)
def admin_update_promo(
    promo_id: int,
    payload: AdminPromoUpdateIn,
    _admin: str = Depends(require_admin),
) -> AdminPromoOut:
    data = payload.model_dump(exclude_unset=True)
    if not data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Не передано полів для оновлення",
        )

    set_clauses: list[str] = []
    values: list[object] = []
    for col, val in data.items():
        set_clauses.append(f"{col} = ?")
        values.append((1 if val else 0) if col == "is_active" else val)
    values.append(promo_id)

    with get_db() as conn:
        cur = conn.execute(
            f"UPDATE promo_codes SET {', '.join(set_clauses)} WHERE id = ?",
            values,
        )
        if cur.rowcount == 0:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Промокод не знайдено",
            )
        row = conn.execute("SELECT * FROM promo_codes WHERE id = ?", (promo_id,)).fetchone()
    return _row_to_promo(row)


@router.delete("/promos/{promo_id}")
def admin_delete_promo(
    promo_id: int,
    _admin: str = Depends(require_admin),
) -> dict:
    with get_db() as conn:
        cur = conn.execute("DELETE FROM promo_codes WHERE id = ?", (promo_id,))
        if cur.rowcount == 0:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Промокод не знайдено",
            )
    return {"deleted": True, "id": promo_id}


# ===========================
# IMAGE GALLERY & SAFE UPLOAD
# ===========================
def _has_valid_image_magic(content: bytes, ext: str) -> bool:
    if ext == ".png":
        return content.startswith(b"\x89PNG\r\n\x1a\n")
    if ext in {".jpg", ".jpeg"}:
        return content.startswith(b"\xff\xd8\xff")
    if ext == ".webp":
        return len(content) >= 12 and content[:4] == b"RIFF" and content[8:12] == b"WEBP"
    return False


@router.get("/images")
def admin_list_images(_admin: str = Depends(require_admin)) -> dict:
    settings = get_settings()
    imgs_root = settings.client_dir / "imgs"
    items: list[dict] = []

    if imgs_root.exists():
        for file_path in sorted(imgs_root.rglob("*")):
            if not file_path.is_file():
                continue
            if file_path.suffix.lower() not in ALLOWED_IMAGE_EXTS:
                continue
            rel = file_path.relative_to(settings.client_dir).as_posix()
            parent_rel = file_path.parent.relative_to(imgs_root).as_posix()
            folder = "root" if parent_rel == "." else parent_rel
            items.append(
                {
                    "path": rel,
                    "name": file_path.name,
                    "folder": folder,
                    "is_upload": folder == "uploads",
                    "is_generated": folder == "generated",
                    "mtime": int(file_path.stat().st_mtime),
                }
            )

    return {"images": items, "total": len(items)}


@router.post("/images/upload", status_code=status.HTTP_201_CREATED)
async def admin_upload_image(
    file: UploadFile = File(...),
    _admin: str = Depends(require_admin),
) -> dict:
    """Save a NEW uploaded image strictly into frontend/imgs/uploads/ without touching existing assets."""
    original_name = file.filename or "photo.png"
    ext = Path(original_name).suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Дозволені лише зображення PNG, JPG, JPEG або WEBP",
        )

    content = await file.read()
    if not content:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Файл порожній",
        )
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Максимальний розмір зображення — 10 МБ",
        )
    if not _has_valid_image_magic(content, ext):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Файл пошкоджений або не є дійсним зображенням",
        )

    stem = SAFE_SLUG_RE.sub("-", Path(original_name).stem).strip("-").lower()[:40] or "dish"
    unique_name = f"{int(time.time())}-{stem}{ext}"

    settings = get_settings()
    uploads_dir = settings.client_dir / "imgs" / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)
    target = uploads_dir / unique_name
    target.write_bytes(content)

    rel_path = f"imgs/uploads/{unique_name}"
    return {"path": rel_path, "name": unique_name}


# ===========================
# AI PHOTO STUDIO (GEMINI)
# ===========================
async def _read_and_validate_upload(upload: UploadFile, label: str) -> tuple[bytes, str]:
    original_name = upload.filename or "photo.jpg"
    ext = Path(original_name).suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"{label}: дозволені лише зображення PNG, JPG, JPEG або WEBP",
        )
    content = await upload.read()
    if not content:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"{label}: файл порожній",
        )
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"{label}: максимальний розмір зображення — 10 МБ",
        )
    if not _has_valid_image_magic(content, ext):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"{label}: файл пошкоджений або не є дійсним зображенням",
        )
    return content, detect_mime_type(ext)


@router.get("/photo-studio/config")
def admin_photo_studio_config(_admin: str = Depends(require_admin)) -> dict:
    return get_studio_config(get_settings())


@router.post("/photo-studio/generate")
async def admin_photo_studio_generate(
    file: UploadFile = File(...),
    preset: str = Form("single_roll"),
    prompt: str = Form(""),
    extra_notes: str = Form(""),
    aspect_ratio: str = Form("3:2"),
    reference_path: str = Form(""),
    reference_file: Optional[UploadFile] = File(None),
    _admin: str = Depends(require_admin),
) -> dict:
    settings = get_settings()
    if not settings.gemini_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="GEMINI_API_KEY не налаштовано в .env. Додайте ключ і перезапустіть сервер.",
        )

    input_bytes, input_mime = await _read_and_validate_upload(file, "Вхідне фото")

    chosen_ratio = aspect_ratio.strip() or "3:2"
    if chosen_ratio not in ALLOWED_ASPECT_RATIOS:
        chosen_ratio = "3:2"

    preset_data = STUDIO_PRESETS.get(preset.strip(), STUDIO_PRESETS["single_roll"])
    effective_prompt = prompt.strip() or preset_data.get("prompt", "").strip()
    if not effective_prompt:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Введіть інструкцію для редагування фото або оберіть пресет.",
        )

    ref_bytes: bytes | None = None
    ref_mime: str | None = None

    if reference_file is not None and (reference_file.filename or "").strip():
        ref_bytes, ref_mime = await _read_and_validate_upload(reference_file, "Еталонне фото")
    elif reference_path.strip():
        try:
            safe_rel = _validate_safe_image_path(reference_path)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            ) from exc

        imgs_root = (settings.client_dir / "imgs").resolve()
        candidate_path = (settings.client_dir / safe_rel).resolve()
        try:
            candidate_path.relative_to(imgs_root)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Некоректний шлях до еталонного зображення",
            ) from exc
        if not candidate_path.is_file():
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Еталонне зображення не знайдено",
            )
        ref_ext = candidate_path.suffix.lower()
        if ref_ext not in ALLOWED_IMAGE_EXTS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Непідтримуваний формат еталонного зображення",
            )
        ref_bytes = candidate_path.read_bytes()
        ref_mime = detect_mime_type(ref_ext)

    try:
        result = await generate_edited_photo(
            input_bytes=input_bytes,
            input_mime=input_mime,
            prompt=effective_prompt,
            extra_notes=extra_notes,
            reference_bytes=ref_bytes,
            reference_mime=ref_mime,
            aspect_ratio=chosen_ratio,
            api_key=settings.gemini_api_key,
            model=settings.gemini_image_model,
        )
    except PhotoStudioError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail=exc.message,
        ) from exc

    b64 = result["image_base64"]
    mime = result["mime_type"]
    return {
        "image_base64": b64,
        "mime_type": mime,
        "data_url": f"data:{mime};base64,{b64}",
        "model": result["model"],
        "note": result["note"],
    }


@router.post("/photo-studio/save", status_code=status.HTTP_201_CREATED)
def admin_photo_studio_save(
    payload: AdminGeneratedPhotoSaveIn,
    _admin: str = Depends(require_admin),
) -> dict:
    raw_b64 = payload.image_base64.strip()
    if "," in raw_b64 and raw_b64.lower().startswith("data:"):
        raw_b64 = raw_b64.split(",", 1)[1].strip()

    try:
        content = base64.b64decode(raw_b64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Некоректні дані зображення (base64)",
        ) from exc

    if not content:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Зображення порожнє",
        )
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Максимальний розмір зображення — 10 МБ",
        )

    ext = ext_from_mime(payload.mime_type)
    if not _has_valid_image_magic(content, ext):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Згенерований файл не є дійсним зображенням",
        )

    # Verify target dish exists before writing the file to disk
    if payload.assign_dish_id is not None:
        with get_db() as conn:
            dish_row = conn.execute(
                "SELECT id FROM menu_items WHERE id = ?", (payload.assign_dish_id,)
            ).fetchone()
            if not dish_row:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Обрану страву не знайдено",
                )

    clean_slug = SAFE_SLUG_RE.sub("-", payload.slug).strip("-").lower()[:40] or "studio-dish"
    unique_name = f"{int(time.time())}-{clean_slug}{ext}"

    settings = get_settings()
    gen_dir = settings.client_dir / "imgs" / "generated"
    gen_dir.mkdir(parents=True, exist_ok=True)
    target = gen_dir / unique_name
    counter = 1
    while target.exists():
        unique_name = f"{int(time.time())}-{clean_slug}-{counter}{ext}"
        target = gen_dir / unique_name
        counter += 1

    target.write_bytes(content)
    rel_path = f"imgs/generated/{unique_name}"

    if payload.assign_dish_id is not None:
        with get_db() as conn:
            conn.execute(
                "UPDATE menu_items SET image = ? WHERE id = ?",
                (rel_path, payload.assign_dish_id),
            )
            _auto_sync_menu_json(conn)

    return {
        "path": rel_path,
        "name": unique_name,
        "assigned_dish_id": payload.assign_dish_id,
    }


@router.delete("/images/generated/{filename}")
def admin_delete_generated_image(
    filename: str,
    _admin: str = Depends(require_admin),
) -> dict:
    if not filename or "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Некоректна назва файлу",
        )

    settings = get_settings()
    gen_root = (settings.client_dir / "imgs" / "generated").resolve()
    target = (gen_root / filename).resolve()
    try:
        target.relative_to(gen_root)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Некоректна назва файлу",
        ) from exc

    if not target.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Зображення не знайдено",
        )

    rel_path = f"imgs/generated/{filename}"
    with get_db() as conn:
        in_use = conn.execute(
            "SELECT id, name FROM menu_items WHERE image = ? LIMIT 1",
            (rel_path,),
        ).fetchone()
    if in_use:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Фото використовується у страві «{in_use['name']}» (ID {in_use['id']}). Спочатку змініть фото страви.",
        )

    target.unlink()
    return {"deleted": True, "path": rel_path}


# ===========================
# ORDERS MANAGEMENT
# ===========================
@router.get("/orders", response_model=list[AdminOrderOut])
def admin_list_orders(
    status_filter: Optional[str] = Query(default=None, alias="status", max_length=30),
    search: Optional[str] = Query(default=None, max_length=100),
    limit: int = Query(default=100, ge=1, le=500),
    _admin: str = Depends(require_admin),
) -> list[AdminOrderOut]:
    with get_db() as conn:
        order_rows = conn.execute(
            """
            SELECT * FROM orders
            ORDER BY id DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()

        order_ids = [int(r["id"]) for r in order_rows]
        items_by_order: dict[int, list[OrderItemOut]] = {oid: [] for oid in order_ids}
        if order_ids:
            placeholders = ",".join("?" for _ in order_ids)
            item_rows = conn.execute(
                f"SELECT * FROM order_items WHERE order_id IN ({placeholders}) ORDER BY id ASC",
                order_ids,
            ).fetchall()
            for ir in item_rows:
                items_by_order[int(ir["order_id"])].append(
                    OrderItemOut(
                        menu_item_id=ir["menu_item_id"],
                        item_name=ir["item_name"],
                        unit_price=ir["unit_price"],
                        quantity=ir["quantity"],
                        line_total=ir["line_total"],
                    )
                )

    result: list[AdminOrderOut] = []
    q = search.strip().casefold() if search and search.strip() else ""

    for r in order_rows:
        if status_filter and status_filter != "all" and r["status"] != status_filter:
            continue
        if q:
            hay = f"{r['order_number']} {r['customer_name']} {r['phone']} {r['address'] or ''}".casefold()
            if q not in hay:
                continue

        subtotal_val = int(r["subtotal"])
        discount_val = int(r["discount_amount"] or 0)
        final_val = int(r["final_total"] or max(0, subtotal_val - discount_val))
        p_status = str(r["payment_status"] or "unpaid")

        result.append(
            AdminOrderOut(
                id=r["id"],
                order_number=r["order_number"],
                status=r["status"],
                status_label=STATUS_LABELS.get(r["status"], r["status"]),
                customer_name=r["customer_name"],
                phone=r["phone"],
                delivery_type=r["delivery_type"],
                address=r["address"],
                scheduled_time=r["scheduled_time"],
                payment_method=r["payment_method"],
                payment_status=p_status,
                payment_status_label=payment_status_label(p_status),
                payment_provider=r["payment_provider"],
                payment_transaction_id=r["payment_transaction_id"],
                paid_at=r["paid_at"],
                change_from=r["change_from"],
                utensils_count=r["utensils_count"],
                comment=r["comment"],
                subtotal=subtotal_val,
                promo_code=r["promo_code"],
                discount_amount=discount_val,
                final_total=final_val,
                free_delivery=bool(r["free_delivery"]),
                delivery_note=r["delivery_note"],
                telegram_sent=bool(r["telegram_sent"]),
                created_at=r["created_at"],
                items=items_by_order.get(int(r["id"]), []),
            )
        )

    return result


@router.patch("/orders/{order_number}/status")
def admin_update_order_status(
    order_number: str,
    payload: AdminOrderStatusUpdateIn,
    _admin: str = Depends(require_admin),
) -> dict:
    code = order_number.strip().upper()
    with get_db() as conn:
        cur = conn.execute(
            "UPDATE orders SET status = ? WHERE order_number = ?",
            (payload.status, code),
        )
        if cur.rowcount == 0:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Замовлення не знайдено",
            )
    return {
        "order_number": code,
        "status": payload.status,
        "status_label": STATUS_LABELS.get(payload.status, payload.status),
    }


@router.delete("/orders/{order_number}")
def admin_delete_order(
    order_number: str,
    _admin: str = Depends(require_admin),
) -> dict:
    code = order_number.strip().upper()
    with get_db() as conn:
        cur = conn.execute("DELETE FROM orders WHERE order_number = ?", (code,))
        if cur.rowcount == 0:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Замовлення не знайдено",
            )
    return {"deleted": True, "order_number": code}


# ===========================
# REVIEWS MODERATION
# ===========================
@router.get("/reviews", response_model=list[ReviewOut])
def admin_list_reviews(_admin: str = Depends(require_admin)) -> list[ReviewOut]:
    with get_db() as conn:
        rows = conn.execute(
            "SELECT id, author_name, rating, comment, created_at FROM reviews ORDER BY id DESC"
        ).fetchall()
    return [
        ReviewOut(
            id=r["id"],
            author_name=r["author_name"],
            rating=r["rating"],
            comment=r["comment"],
            created_at=r["created_at"],
        )
        for r in rows
    ]


@router.delete("/reviews/{review_id}")
def admin_delete_review(
    review_id: int,
    _admin: str = Depends(require_admin),
) -> dict:
    with get_db() as conn:
        cur = conn.execute("DELETE FROM reviews WHERE id = ?", (review_id,))
        if cur.rowcount == 0:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Відгук не знайдено",
            )
    return {"deleted": True, "id": review_id}


# ===========================
# SYNC TO menu.json & BACKUP
# ===========================
def _build_menu_json_dict(conn) -> dict[str, list[dict]]:
    rows = conn.execute(
        """
        SELECT id, category, name, description, price, image, weight, unit,
               is_new, on_sale, is_available, sort_order
        FROM menu_items
        ORDER BY sort_order ASC, id ASC
        """
    ).fetchall()

    grouped: dict[str, list[dict]] = {
        slug: []
        for slug, _ in sorted(CATEGORY_META.items(), key=lambda kv: int(kv[1]["order"]))
    }
    for r in rows:
        cat = r["category"]
        grouped.setdefault(cat, []).append(
            {
                "id": int(r["id"]),
                "name": r["name"],
                "description": r["description"],
                "price": int(r["price"]),
                "image": r["image"],
                "weight": int(r["weight"]),
                "unit": r["unit"],
                "isNew": bool(r["is_new"]),
                "onSale": bool(r["on_sale"]),
            }
        )
    return grouped


def _auto_sync_menu_json(conn) -> int:
    """Export current SQLite menu_items to frontend/menu.json (skipped in test env)."""
    settings = get_settings()
    if settings.environment == "test":
        return 0
    grouped = _build_menu_json_dict(conn)
    settings.menu_seed_path.write_text(
        json.dumps(grouped, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return sum(len(v) for v in grouped.values())


@router.post("/sync-menu-json")
def admin_sync_menu_json(_admin: str = Depends(require_admin)) -> dict:
    """Export current SQLite menu_items back to frontend/menu.json."""
    settings = get_settings()
    with get_db() as conn:
        grouped = _build_menu_json_dict(conn)

    total = sum(len(v) for v in grouped.values())
    settings.menu_seed_path.write_text(
        json.dumps(grouped, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return {
        "synced": True,
        "total_items": total,
        "path": str(settings.menu_seed_path.name),
    }


@router.get("/export")
def admin_export_backup(_admin: str = Depends(require_admin)) -> JSONResponse:
    """Download a full JSON backup of menu, promo codes, orders, and reviews."""
    with get_db() as conn:
        menu_grouped = _build_menu_json_dict(conn)
        promos = [
            dict(r)
            for r in conn.execute("SELECT * FROM promo_codes ORDER BY id DESC").fetchall()
        ]
        orders = [
            dict(r)
            for r in conn.execute("SELECT * FROM orders ORDER BY id DESC").fetchall()
        ]
        order_items = [
            dict(r)
            for r in conn.execute("SELECT * FROM order_items ORDER BY id ASC").fetchall()
        ]
        reviews = [
            dict(r)
            for r in conn.execute("SELECT * FROM reviews ORDER BY id DESC").fetchall()
        ]

    payload = {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "menu": menu_grouped,
        "promo_codes": promos,
        "orders": orders,
        "order_items": order_items,
        "reviews": reviews,
    }
    return JSONResponse(
        content=payload,
        headers={
            "Content-Disposition": 'attachment; filename="sushibar-backup.json"'
        },
    )
