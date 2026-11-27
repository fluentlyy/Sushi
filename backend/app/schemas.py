"""Pydantic v2 request and response schemas with strict validation."""

from __future__ import annotations

import re
from typing import Literal, Optional
from pydantic import BaseModel, Field, field_validator, model_validator

PHONE_DIGITS_RE = re.compile(r"\D+")


def normalize_ua_phone(raw_phone: str) -> str:
    """Validate and normalize Ukrainian phone numbers into +380XXXXXXXXX format."""
    cleaned = raw_phone.strip()
    digits = PHONE_DIGITS_RE.sub("", cleaned)

    if len(digits) == 10 and digits.startswith("0"):
        return f"+38{digits}"
    if len(digits) == 12 and digits.startswith("380"):
        return f"+{digits}"
    if len(digits) == 9 and digits[0] in {"3", "5", "6", "7", "9"}:
        return f"+380{digits}"
    raise ValueError("Введіть коректний український номер телефону (наприклад, 068-674-18-20)")


class MenuItemOut(BaseModel):
    id: int
    category: str
    category_label: str
    name: str
    description: str
    price: int
    image: str
    weight: int
    unit: str = "г"
    is_new: bool = False
    on_sale: bool = False
    is_available: bool = True


class CategorySummary(BaseModel):
    slug: str
    label: str
    count: int


class MenuResponse(BaseModel):
    categories: list[CategorySummary]
    items: list[MenuItemOut]
    total: int


class OrderItemIn(BaseModel):
    id: int = Field(..., gt=0)
    quantity: int = Field(..., ge=1, le=50)


class OrderCreateIn(BaseModel):
    customer_name: str = Field(..., min_length=2, max_length=80)
    phone: str = Field(..., min_length=9, max_length=25)
    delivery_type: Literal["delivery", "pickup"] = "delivery"
    address: Optional[str] = Field(default=None, max_length=250)
    payment_method: Literal["cash", "card_courier"] = "cash"
    change_from: Optional[int] = Field(default=None, ge=1, le=100000)
    utensils_count: int = Field(default=1, ge=0, le=20)
    comment: Optional[str] = Field(default=None, max_length=400)
    items: list[OrderItemIn] = Field(..., min_length=1, max_length=50)

    @field_validator("customer_name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        val = " ".join(v.strip().split())
        if len(val) < 2:
            raise ValueError("Ім'я повинно містити щонайменше 2 символи")
        return val

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, v: str) -> str:
        return normalize_ua_phone(v)

    @field_validator("address", "comment")
    @classmethod
    def strip_optional(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = " ".join(v.strip().split())
        return cleaned or None

    @model_validator(mode="after")
    def validate_delivery_and_payment(self) -> "OrderCreateIn":
        if self.delivery_type == "delivery":
            if not self.address or len(self.address) < 5:
                raise ValueError("Вкажіть адресу доставки (вулиця, номер будинку/квартири)")
        else:
            self.address = None

        if self.payment_method != "cash":
            self.change_from = None
        return self


class OrderItemOut(BaseModel):
    menu_item_id: int
    item_name: str
    unit_price: int
    quantity: int
    line_total: int


class OrderResponse(BaseModel):
    order_number: str
    status: str
    customer_name: str
    phone: str
    delivery_type: str
    address: Optional[str]
    payment_method: str
    change_from: Optional[int]
    utensils_count: int
    comment: Optional[str]
    subtotal: int
    free_delivery: bool
    delivery_note: str
    telegram_notified: bool
    created_at: str
    items: list[OrderItemOut]


class OrderStatusResponse(BaseModel):
    order_number: str
    status: str
    status_label: str
    delivery_type: str
    subtotal: int
    free_delivery: bool
    delivery_note: str
    created_at: str
    items: list[OrderItemOut]


class LegacyCartItem(BaseModel):
    id: int = Field(..., gt=0)
    quantity: int = Field(default=1, ge=1, le=50)


class LegacyCallRequestIn(BaseModel):
    name: Optional[str] = Field(default="Клієнт", max_length=80)
    phone: str = Field(..., min_length=9, max_length=25)
    cartCatalog: list[LegacyCartItem] = Field(..., min_length=1, max_length=50)
    delivery_type: Literal["delivery", "pickup"] = "pickup"
    address: Optional[str] = Field(default=None, max_length=250)


class ReviewCreateIn(BaseModel):
    author_name: str = Field(..., min_length=2, max_length=60)
    rating: int = Field(..., ge=1, le=5)
    comment: str = Field(..., min_length=5, max_length=800)

    @field_validator("author_name", "comment")
    @classmethod
    def clean_text(cls, v: str) -> str:
        val = " ".join(v.strip().split())
        if not val:
            raise ValueError("Поле не може бути порожнім")
        return val


class ReviewOut(BaseModel):
    id: int
    author_name: str
    rating: int
    comment: str
    created_at: str


class ReviewsListResponse(BaseModel):
    average_rating: float
    total_count: int
    reviews: list[ReviewOut]


# ===========================
# ADMIN SCHEMAS
# ===========================
VALID_CATEGORIES = (
    "sets",
    "rolls",
    "philadelfii",
    "hot",
    "sushi",
    "soupes-salades",
    "drinks",
    "extra",
)

OrderStatusLiteral = Literal[
    "new",
    "confirmed",
    "preparing",
    "delivering",
    "completed",
    "cancelled",
]


class AdminLoginIn(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=1, max_length=128)


class AdminMenuItemOut(MenuItemOut):
    sort_order: int = 0


def _validate_safe_image_path(path: str) -> str:
    cleaned = path.strip().replace("\\", "/").lstrip("/")
    if not cleaned:
        return "imgs/placeholder.jpg"
    if ".." in cleaned or not cleaned.startswith("imgs/"):
        raise ValueError("Шлях до зображення має починатися з imgs/ без '..'")
    return cleaned


class AdminMenuItemCreateIn(BaseModel):
    category: Literal[
        "sets",
        "rolls",
        "philadelfii",
        "hot",
        "sushi",
        "soupes-salades",
        "drinks",
        "extra",
    ]
    name: str = Field(..., min_length=2, max_length=120)
    description: str = Field(default="", max_length=500)
    price: int = Field(..., ge=1, le=50000)
    weight: int = Field(..., ge=1, le=20000)
    unit: Literal["г", "мл", "шт"] = "г"
    image: str = Field(default="imgs/placeholder.jpg", max_length=255)
    is_new: bool = False
    on_sale: bool = False
    is_available: bool = True
    sort_order: Optional[int] = Field(default=None, ge=0, le=100000)

    @field_validator("name", "description")
    @classmethod
    def clean_str(cls, v: str) -> str:
        return " ".join(v.strip().split())

    @field_validator("image")
    @classmethod
    def clean_img(cls, v: str) -> str:
        return _validate_safe_image_path(v)


class AdminMenuItemUpdateIn(BaseModel):
    category: Optional[
        Literal[
            "sets",
            "rolls",
            "philadelfii",
            "hot",
            "sushi",
            "soupes-salades",
            "drinks",
            "extra",
        ]
    ] = None
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    description: Optional[str] = Field(default=None, max_length=500)
    price: Optional[int] = Field(default=None, ge=1, le=50000)
    weight: Optional[int] = Field(default=None, ge=1, le=20000)
    unit: Optional[Literal["г", "мл", "шт"]] = None
    image: Optional[str] = Field(default=None, max_length=255)
    is_new: Optional[bool] = None
    on_sale: Optional[bool] = None
    is_available: Optional[bool] = None
    sort_order: Optional[int] = Field(default=None, ge=0, le=100000)

    @field_validator("name", "description")
    @classmethod
    def clean_opt_str(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        return " ".join(v.strip().split())

    @field_validator("image")
    @classmethod
    def clean_opt_img(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        return _validate_safe_image_path(v)


class AdminReorderIn(BaseModel):
    category: Optional[str] = Field(default=None, max_length=40)
    ordered_ids: list[int] = Field(..., min_length=1, max_length=500)


class AdminOrderStatusUpdateIn(BaseModel):
    status: OrderStatusLiteral


class AdminOrderOut(BaseModel):
    id: int
    order_number: str
    status: str
    status_label: str
    customer_name: str
    phone: str
    delivery_type: str
    address: Optional[str]
    payment_method: str
    change_from: Optional[int]
    utensils_count: int
    comment: Optional[str]
    subtotal: int
    free_delivery: bool
    delivery_note: str
    telegram_sent: bool
    created_at: str
    items: list[OrderItemOut]


class AdminDashboardStatsOut(BaseModel):
    total_menu_items: int
    available_menu_items: int
    hidden_menu_items: int
    total_orders: int
    new_orders: int
    total_revenue: int
    total_reviews: int
    average_rating: float
