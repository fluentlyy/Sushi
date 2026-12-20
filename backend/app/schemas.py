"""Pydantic v2 request and response schemas with strict validation."""

from __future__ import annotations

import re
from typing import Literal, Optional
from pydantic import BaseModel, Field, field_validator, model_validator

PHONE_DIGITS_RE = re.compile(r"\D+")
TIME_SLOT_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")
PROMO_CODE_RE = re.compile(r"^[A-Z0-9_-]{3,24}$")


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
    scheduled_time: Optional[str] = Field(default=None, max_length=20)
    payment_method: Literal["cash", "card_online"] = "cash"
    change_from: Optional[int] = Field(default=None, ge=1, le=100000)
    utensils_count: int = Field(default=1, ge=0, le=20)
    promo_code: Optional[str] = Field(default=None, max_length=24)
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

    @field_validator("scheduled_time")
    @classmethod
    def validate_scheduled_time(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned or cleaned.lower() == "asap":
            return None
        match = TIME_SLOT_RE.match(cleaned)
        if not match:
            raise ValueError("Вкажіть час у форматі ГГ:ХХ (наприклад, 18:30)")
        hour, minute = int(match.group(1)), int(match.group(2))
        if hour < 11 or hour > 21 or (hour == 21 and minute > 0):
            raise ValueError("Час замовлення має бути в межах графіку роботи (11:00–21:00)")
        return cleaned

    @field_validator("promo_code")
    @classmethod
    def clean_promo_code(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip().upper()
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


class PaymentWidgetData(BaseModel):
    mode: Literal["liqpay", "mock"]
    order_number: str
    amount: int
    currency: str = "UAH"
    description: str
    data: Optional[str] = None
    signature: Optional[str] = None
    checkout_url: Optional[str] = None
    sandbox: bool = False


class MockPaymentActionIn(BaseModel):
    order_number: str = Field(..., min_length=4, max_length=40)
    phone_last4: str = Field(..., min_length=4, max_length=4, pattern=r"^\d{4}$")
    outcome: Literal["success", "failure"] = "success"


class OrderResponse(BaseModel):
    order_number: str
    status: str
    customer_name: str
    phone: str
    delivery_type: str
    address: Optional[str]
    scheduled_time: Optional[str] = None
    payment_method: str
    payment_status: str = "unpaid"
    payment_status_label: str = "Оплата при отриманні"
    paid_at: Optional[str] = None
    payment: Optional[PaymentWidgetData] = None
    change_from: Optional[int]
    utensils_count: int
    comment: Optional[str]
    subtotal: int
    promo_code: Optional[str] = None
    discount_amount: int = 0
    final_total: int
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
    scheduled_time: Optional[str] = None
    payment_method: str = "cash"
    payment_status: str = "unpaid"
    payment_status_label: str = "Оплата при отриманні"
    paid_at: Optional[str] = None
    subtotal: int
    promo_code: Optional[str] = None
    discount_amount: int = 0
    final_total: int
    free_delivery: bool
    delivery_note: str
    created_at: str
    items: list[OrderItemOut]


class PromoValidateIn(BaseModel):
    code: str = Field(..., min_length=2, max_length=24)
    subtotal: int = Field(..., ge=0, le=500000)
    delivery_type: Literal["delivery", "pickup"] = "delivery"


class PromoValidateOut(BaseModel):
    valid: bool = True
    code: str
    description: str
    discount_type: Literal["percent", "fixed"]
    discount_value: int
    discount_amount: int
    final_total: int
    message: str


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
    "philadelfii",
    "rolls",
    "maki",
    "hot",
    "burgers",
    "sushi",
    "soupes-salades",
    "drinks",
)

CategoryLiteral = Literal[
    "sets",
    "philadelfii",
    "rolls",
    "maki",
    "hot",
    "burgers",
    "sushi",
    "soupes-salades",
    "drinks",
]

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
    category: CategoryLiteral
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
    category: Optional[CategoryLiteral] = None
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
    scheduled_time: Optional[str] = None
    payment_method: str
    payment_status: str = "unpaid"
    payment_status_label: str = "Оплата при отриманні"
    payment_provider: Optional[str] = None
    payment_transaction_id: Optional[str] = None
    paid_at: Optional[str] = None
    change_from: Optional[int]
    utensils_count: int
    comment: Optional[str]
    subtotal: int
    promo_code: Optional[str] = None
    discount_amount: int = 0
    final_total: int
    free_delivery: bool
    delivery_note: str
    telegram_sent: bool
    created_at: str
    items: list[OrderItemOut]


class AdminPromoOut(BaseModel):
    id: int
    code: str
    description: str
    discount_type: Literal["percent", "fixed"]
    discount_value: int
    min_order_amount: int
    applies_to: Literal["all", "delivery", "pickup"]
    max_uses: Optional[int] = None
    usage_count: int
    is_active: bool
    created_at: str


class AdminPromoCreateIn(BaseModel):
    code: str = Field(..., min_length=3, max_length=24)
    description: str = Field(default="", max_length=160)
    discount_type: Literal["percent", "fixed"] = "percent"
    discount_value: int = Field(..., ge=1, le=10000)
    min_order_amount: int = Field(default=150, ge=0, le=100000)
    applies_to: Literal["all", "delivery", "pickup"] = "all"
    max_uses: Optional[int] = Field(default=None, ge=1, le=1000000)
    is_active: bool = True

    @field_validator("code")
    @classmethod
    def validate_code(cls, v: str) -> str:
        code = v.strip().upper()
        if not PROMO_CODE_RE.match(code):
            raise ValueError("Код має містити 3–24 латинські літери, цифри, '-' або '_'")
        return code

    @model_validator(mode="after")
    def validate_discount_bounds(self) -> "AdminPromoCreateIn":
        if self.discount_type == "percent" and self.discount_value > 90:
            raise ValueError("Відсоткова знижка не може перевищувати 90%")
        return self


class AdminPromoUpdateIn(BaseModel):
    description: Optional[str] = Field(default=None, max_length=160)
    discount_type: Optional[Literal["percent", "fixed"]] = None
    discount_value: Optional[int] = Field(default=None, ge=1, le=10000)
    min_order_amount: Optional[int] = Field(default=None, ge=0, le=100000)
    applies_to: Optional[Literal["all", "delivery", "pickup"]] = None
    max_uses: Optional[int] = Field(default=None, ge=1, le=1000000)
    is_active: Optional[bool] = None


class TopDishStat(BaseModel):
    menu_item_id: int
    item_name: str
    total_qty: int
    total_revenue: int


class AdminDashboardStatsOut(BaseModel):
    total_menu_items: int
    available_menu_items: int
    hidden_menu_items: int
    total_orders: int
    new_orders: int
    today_orders: int = 0
    total_revenue: int
    today_revenue: int = 0
    active_promos: int = 0
    total_reviews: int
    average_rating: float
    top_dishes: list[TopDishStat] = Field(default_factory=list)


class AdminGeneratedPhotoSaveIn(BaseModel):
    image_base64: str = Field(..., min_length=32)
    mime_type: Literal["image/jpeg", "image/png", "image/webp"] = "image/jpeg"
    slug: str = Field(default="studio-dish", max_length=60)
    assign_dish_id: Optional[int] = Field(default=None, gt=0)
