/**
 * Slide-over Cart Drawer: free-delivery progress bar, smart drink + sauce cross-sell,
 * live promo code preview, and bouncing cart badge feedback.
 */

import { validatePromoCode } from "./api.js";
import {
  FREE_DELIVERY_THRESHOLD,
  MIN_ORDER_AMOUNT,
  addToCart,
  getCartStats,
  getItemById,
  removeFromCart,
  setAppliedPromo,
  store,
  subscribeCart,
  updateCartQuantity,
} from "./state.js";
import {
  closeAllOverlays,
  escapeHtml,
  formatPrice,
  openOverlay,
  showToast,
} from "./ui.js";

let openCheckoutCallback = null;
let previousItemCount = store.cart.reduce((s, i) => s + i.quantity, 0);

export function openCartDrawer() {
  renderCartDrawer();
  openOverlay("cartDrawer");
}

function renderCartBadges() {
  const { count, finalTotal } = getCartStats();
  const headerBtn = document.getElementById("headerCartBtn");
  const badge = document.getElementById("headerCartBadge");
  const headerTotal = document.getElementById("headerCartTotal");
  const mobileBar = document.getElementById("mobileCartBar");
  const mobileCount = document.getElementById("mobileCartCount");
  const mobileTotal = document.getElementById("mobileCartTotal");

  if (badge) badge.textContent = String(count);
  if (headerTotal) {
    headerTotal.textContent = count > 0 ? formatPrice(finalTotal) : "Кошик";
  }

  if (count > previousItemCount && headerBtn) {
    headerBtn.classList.remove("is-bouncing");
    void headerBtn.offsetWidth;
    headerBtn.classList.add("is-bouncing");
  }
  previousItemCount = count;

  if (mobileBar) {
    const isMobile = window.innerWidth <= 768;
    mobileBar.classList.toggle("is-visible", isMobile && count > 0);
  }
  if (mobileCount) mobileCount.textContent = `Кошик (${count})`;
  if (mobileTotal) mobileTotal.textContent = formatPrice(finalTotal);
}

function getCrossSellSuggestions() {
  const inCartIds = new Set(store.cart.map((c) => c.id));
  const hasDrinkInCart = store.cart.some((c) => c.category === "drinks");

  const suggestions = [];
  if (!hasDrinkInCart && store.drinkItems.length > 0) {
    // Suggest up to 2 cold drinks first when cart has only food
    for (const d of store.drinkItems) {
      if (!inCartIds.has(d.id)) {
        suggestions.push({ item: d, prefix: "🥤" });
        if (suggestions.length >= 2) break;
      }
    }
  }
  for (const extra of store.extraItems) {
    suggestions.push({ item: extra, prefix: "+" });
  }
  return {
    title: !hasDrinkInCart ? "Додайте прохолодний напій або соуси" : "Додати до замовлення",
    suggestions: suggestions.slice(0, 5),
  };
}

export function renderCartDrawer() {
  const progressEl = document.getElementById("deliveryProgress");
  const listEl = document.getElementById("cartItemsList");
  const addonsWrap = document.getElementById("cartAddons");
  const addonsTitle = document.getElementById("cartAddonsTitle");
  const addonsList = document.getElementById("cartAddonsList");
  const footerEl = document.getElementById("cartDrawerFooter");

  if (!listEl || !footerEl) return;

  const {
    count,
    subtotal,
    discountAmount,
    finalTotal,
    freeDelivery,
    remainingForFree,
  } = getCartStats();

  if (progressEl) {
    if (count === 0) {
      progressEl.classList.remove("is-free");
      progressEl.innerHTML = `
        <span>Безкоштовна доставка по Бердичеву від <strong>${FREE_DELIVERY_THRESHOLD} ₴</strong></span>
      `;
    } else if (freeDelivery) {
      progressEl.classList.add("is-free");
      progressEl.innerHTML = `
        <span>✓ Вітаємо! <strong>Безкоштовна доставка</strong> активована</span>
        <div class="delivery-progress__bar">
          <div class="delivery-progress__fill" style="width: 100%"></div>
        </div>
      `;
    } else {
      const pct = Math.min(100, Math.round((finalTotal / FREE_DELIVERY_THRESHOLD) * 100));
      progressEl.classList.remove("is-free");
      progressEl.innerHTML = `
        <span>До безкоштовної доставки залишилось <strong>${formatPrice(remainingForFree)}</strong></span>
        <div class="delivery-progress__bar">
          <div class="delivery-progress__fill" style="width: ${pct}%"></div>
        </div>
      `;
    }
  }

  if (count === 0) {
    listEl.innerHTML = `
      <div class="empty-state" style="margin: auto 0">
        <div class="empty-state__title">Ваш кошик порожній</div>
        <p class="empty-state__text">
          Оберіть улюблені роли, сети чи напої з нашого меню.
        </p>
        <button type="button" class="btn btn--primary btn--sm" id="emptyCartBrowseBtn">
          Перейти до меню
        </button>
      </div>
    `;
    document.getElementById("emptyCartBrowseBtn")?.addEventListener("click", () => {
      closeAllOverlays();
      document.getElementById("menu")?.scrollIntoView({ behavior: "smooth" });
    });

    if (addonsWrap) addonsWrap.hidden = true;
    footerEl.innerHTML = "";
    return;
  }

  listEl.innerHTML = store.cart
    .map(
      (item) => `
      <div class="cart-item" data-cart-row="${item.id}">
        <img
          src="${escapeHtml(item.image)}"
          alt="${escapeHtml(item.name)}"
          class="cart-item__img"
        />
        <div>
          <div class="cart-item__name">${escapeHtml(item.name)}</div>
          <div class="cart-item__meta">${formatPrice(item.price)} • ${item.weight} ${escapeHtml(item.unit || "г")}</div>
        </div>
        <div class="cart-item__right">
          <div class="qty-stepper">
            <button type="button" class="qty-stepper__btn" data-cart-delta="-1" data-id="${item.id}" aria-label="Зменшити кількість">−</button>
            <span class="qty-stepper__val">${item.quantity}</span>
            <button type="button" class="qty-stepper__btn" data-cart-delta="1" data-id="${item.id}" aria-label="Збільшити кількість">+</button>
          </div>
          <div style="display:flex;align-items:center;gap:10px">
            <span class="cart-item__total">${formatPrice(item.price * item.quantity)}</span>
            <button type="button" class="close-icon-btn" style="width:24px;height:24px;font-size:1.1rem" data-cart-remove="${item.id}" aria-label="Видалити позицію">&times;</button>
          </div>
        </div>
      </div>
    `
    )
    .join("");

  if (addonsWrap && addonsList) {
    const { title, suggestions } = getCrossSellSuggestions();
    if (suggestions.length > 0) {
      addonsWrap.hidden = false;
      if (addonsTitle) addonsTitle.textContent = title;
      addonsList.innerHTML = suggestions
        .map(
          ({ item, prefix }) => `
          <button type="button" class="addon-chip" data-addon-id="${item.id}">
            ${prefix} ${escapeHtml(item.name)} (${item.price} ₴)
          </button>
        `
        )
        .join("");
    } else {
      addonsWrap.hidden = true;
    }
  }

  const promoBlock = store.appliedPromo
    ? `
      <div class="promo-applied-pill">
        <span>🎟 ${escapeHtml(store.appliedPromo.code)} (−${formatPrice(discountAmount)})</span>
        <button type="button" class="close-icon-btn" id="removeCartPromoBtn" style="width:22px;height:22px;font-size:1rem" aria-label="Скасувати промокод">&times;</button>
      </div>
    `
    : `
      <div class="promo-inline">
        <input
          type="text"
          id="cartPromoInput"
          class="form-input"
          style="padding:8px 11px;font-size:0.82rem"
          placeholder="Промокод (напр. SUSHI10)"
          maxlength="24"
        />
        <button type="button" class="btn btn--secondary btn--sm" id="applyCartPromoBtn">
          Застосувати
        </button>
      </div>
    `;

  const belowMin = subtotal < MIN_ORDER_AMOUNT;
  footerEl.innerHTML = `
    ${promoBlock}
    <div class="cart-summary-row">
      <span>Товарів (${count}):</span>
      <span>${formatPrice(subtotal)}</span>
    </div>
    ${
      discountAmount > 0
        ? `
      <div class="cart-summary-row cart-summary-row--discount">
        <span>Знижка (${escapeHtml(store.appliedPromo?.code || "")}):</span>
        <span>−${formatPrice(discountAmount)}</span>
      </div>
    `
        : ""
    }
    <div class="cart-summary-row">
      <span>Доставка:</span>
      <span>${freeDelivery ? '<strong style="color:var(--success)">Безкоштовно</strong>' : "За тарифом таксі"}</span>
    </div>
    <div class="cart-summary-row cart-summary-row--total">
      <span>До сплати:</span>
      <span>${formatPrice(finalTotal)}</span>
    </div>
    ${
      belowMin
        ? `<p class="form-error">Мінімальна сума замовлення — ${MIN_ORDER_AMOUNT} ₴ (додайте ще ${formatPrice(MIN_ORDER_AMOUNT - subtotal)}).</p>`
        : ""
    }
    <button type="button" class="btn btn--primary btn--full" id="proceedCheckoutBtn" ${belowMin ? "disabled" : ""}>
      Оформити замовлення
    </button>
    <button type="button" class="btn btn--ghost btn--full" id="continueShoppingBtn">
      Продовжити перегляд
    </button>
  `;

  document.getElementById("applyCartPromoBtn")?.addEventListener("click", async () => {
    const code = document.getElementById("cartPromoInput")?.value.trim() || "";
    if (!code) return;
    try {
      const res = await validatePromoCode(code, subtotal, "delivery");
      setAppliedPromo({
        code: res.code,
        description: res.description,
        discount_type: res.discount_type,
        discount_value: res.discount_value,
      });
      showToast(res.message, "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.getElementById("removeCartPromoBtn")?.addEventListener("click", () => {
    setAppliedPromo(null);
    showToast("Промокод скасовано");
  });

  document.getElementById("proceedCheckoutBtn")?.addEventListener("click", () => {
    if (openCheckoutCallback) openCheckoutCallback();
  });
  document
    .getElementById("continueShoppingBtn")
    ?.addEventListener("click", closeAllOverlays);
}

export function initCart({ onOpenCheckout }) {
  openCheckoutCallback = onOpenCheckout;

  const headerCartBtn = document.getElementById("headerCartBtn");
  const mobileCartBar = document.getElementById("mobileCartBar");
  const closeCartBtn = document.getElementById("closeCartDrawer");
  const listEl = document.getElementById("cartItemsList");
  const addonsList = document.getElementById("cartAddonsList");

  headerCartBtn?.addEventListener("click", openCartDrawer);
  mobileCartBar?.addEventListener("click", openCartDrawer);
  closeCartBtn?.addEventListener("click", closeAllOverlays);

  listEl?.addEventListener("click", (event) => {
    const deltaBtn = event.target.closest("[data-cart-delta]");
    if (deltaBtn) {
      updateCartQuantity(deltaBtn.dataset.id, Number(deltaBtn.dataset.cartDelta));
      return;
    }
    const removeBtn = event.target.closest("[data-cart-remove]");
    if (removeBtn) {
      removeFromCart(removeBtn.dataset.cartRemove);
    }
  });

  addonsList?.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-addon-id]");
    if (!chip) return;
    const extra = getItemById(chip.dataset.addonId);
    if (extra) {
      addToCart(extra, 1);
      showToast(`Додано: ${extra.name}`, "success");
    }
  });

  window.addEventListener("resize", renderCartBadges);

  subscribeCart(() => {
    // Auto-clear promo if subtotal falls below minimum or cart empties
    if (store.cart.length === 0 && store.appliedPromo) {
      store.appliedPromo = null;
    }
    renderCartBadges();
    const drawer = document.getElementById("cartDrawer");
    if (drawer?.classList.contains("is-open")) {
      renderCartDrawer();
    }
  });

  renderCartBadges();
}
