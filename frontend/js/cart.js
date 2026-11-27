/**
 * Slide-over Cart Drawer, free-delivery progress bar, extra add-ons, and cart badges.
 */

import {
  FREE_DELIVERY_THRESHOLD,
  MIN_ORDER_AMOUNT,
  addToCart,
  getCartStats,
  getItemById,
  removeFromCart,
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

export function openCartDrawer() {
  renderCartDrawer();
  openOverlay("cartDrawer");
}

function renderCartBadges() {
  const { count, subtotal } = getCartStats();
  const badge = document.getElementById("headerCartBadge");
  const headerTotal = document.getElementById("headerCartTotal");
  const mobileBar = document.getElementById("mobileCartBar");
  const mobileCount = document.getElementById("mobileCartCount");
  const mobileTotal = document.getElementById("mobileCartTotal");

  if (badge) badge.textContent = String(count);
  if (headerTotal) {
    headerTotal.textContent = count > 0 ? formatPrice(subtotal) : "Кошик";
  }

  if (mobileBar) {
    const isMobile = window.innerWidth <= 768;
    mobileBar.classList.toggle("is-visible", isMobile && count > 0);
  }
  if (mobileCount) mobileCount.textContent = `Кошик (${count})`;
  if (mobileTotal) mobileTotal.textContent = formatPrice(subtotal);
}

export function renderCartDrawer() {
  const progressEl = document.getElementById("deliveryProgress");
  const listEl = document.getElementById("cartItemsList");
  const addonsWrap = document.getElementById("cartAddons");
  const addonsList = document.getElementById("cartAddonsList");
  const footerEl = document.getElementById("cartDrawerFooter");

  if (!listEl || !footerEl) return;

  const { count, subtotal, freeDelivery, remainingForFree } = getCartStats();

  // Free delivery progress bar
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
      const pct = Math.min(100, Math.round((subtotal / FREE_DELIVERY_THRESHOLD) * 100));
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
          Оберіть улюблені роли, сети чи супи з нашого меню.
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

  // Quick extras strip
  if (addonsWrap && addonsList) {
    if (store.extraItems.length > 0) {
      addonsWrap.hidden = false;
      addonsList.innerHTML = store.extraItems
        .map(
          (extra) => `
          <button type="button" class="addon-chip" data-addon-id="${extra.id}">
            + ${escapeHtml(extra.name)} (${extra.price} ₴)
          </button>
        `
        )
        .join("");
    } else {
      addonsWrap.hidden = true;
    }
  }

  const belowMin = subtotal < MIN_ORDER_AMOUNT;
  footerEl.innerHTML = `
    <div class="cart-summary-row">
      <span>Товарів (${count}):</span>
      <span>${formatPrice(subtotal)}</span>
    </div>
    <div class="cart-summary-row">
      <span>Доставка:</span>
      <span>${freeDelivery ? '<strong style="color:var(--success)">Безкоштовно</strong>' : "За тарифом таксі"}</span>
    </div>
    <div class="cart-summary-row cart-summary-row--total">
      <span>Разом:</span>
      <span>${formatPrice(subtotal)}</span>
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
    renderCartBadges();
    const drawer = document.getElementById("cartDrawer");
    if (drawer?.classList.contains("is-open")) {
      renderCartDrawer();
    }
  });

  renderCartBadges();
}
