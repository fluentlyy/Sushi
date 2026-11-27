/**
 * Checkout modal (delivery/pickup, payment, chopsticks, server validation & receipt)
 * and Order Status Lookup widget.
 */

import { lookupOrder, submitOrder } from "./api.js";
import { openCartDrawer } from "./cart.js";
import {
  MIN_ORDER_AMOUNT,
  clearCart,
  getCartStats,
  store,
} from "./state.js";
import {
  closeAllOverlays,
  escapeHtml,
  formatPrice,
  openOverlay,
  showToast,
} from "./ui.js";

export function openCheckoutModal() {
  const body = document.getElementById("checkoutModalBody");
  const title = document.getElementById("checkoutModalTitle");
  if (!body) return;

  const { subtotal, freeDelivery, count } = getCartStats();
  if (count === 0 || subtotal < MIN_ORDER_AMOUNT) {
    showToast(`Мінімальна сума замовлення — ${MIN_ORDER_AMOUNT} ₴`, "error");
    return;
  }

  if (title) title.textContent = "Оформлення замовлення";

  let deliveryType = "delivery";
  let paymentMethod = "cash";
  let utensilsCount = 1;

  body.innerHTML = `
    <form class="checkout-form" id="checkoutForm" novalidate>
      <div class="form-field">
        <span class="form-label">Спосіб отримання</span>
        <div class="segmented" role="group" aria-label="Спосіб отримання">
          <button type="button" class="segmented__btn is-active" data-delivery="delivery">🚚 Доставка</button>
          <button type="button" class="segmented__btn" data-delivery="pickup">🏪 Самовивіз</button>
        </div>
      </div>

      <div class="checkout-row">
        <div class="form-field">
          <label for="checkoutName" class="form-label">Ваше ім'я *</label>
          <input
            type="text"
            id="checkoutName"
            name="customer_name"
            class="form-input"
            placeholder="Іван"
            maxlength="80"
            required
          />
        </div>

        <div class="form-field">
          <label for="checkoutPhone" class="form-label">Номер телефону *</label>
          <input
            type="tel"
            id="checkoutPhone"
            name="phone"
            class="form-input"
            placeholder="068-674-18-20"
            maxlength="25"
            required
          />
        </div>
      </div>

      <div class="form-field" id="addressFieldWrap">
        <label for="checkoutAddress" class="form-label">Адреса доставки у Бердичеві *</label>
        <input
          type="text"
          id="checkoutAddress"
          name="address"
          class="form-input"
          placeholder="Вул. Житомирська, 12, кв. 45"
          maxlength="250"
          required
        />
      </div>

      <div class="form-field" id="pickupHint" hidden>
        <div class="checkout-summary">
          <strong>Самовивіз із закладу (безкоштовно)</strong>
          <span style="color:var(--text-secondary);font-size:0.86rem">
            м. Бердичів, вул. Віталія Дульчика, 3 • Щодня 11:00–21:00
          </span>
        </div>
      </div>

      <div class="form-field">
        <span class="form-label">Спосіб оплати</span>
        <div class="segmented" role="group" aria-label="Спосіб оплати">
          <button type="button" class="segmented__btn is-active" data-payment="cash">💵 Готівка</button>
          <button type="button" class="segmented__btn" data-payment="card_courier">💳 Карткою</button>
        </div>
      </div>

      <div class="checkout-row">
        <div class="form-field" id="changeFieldWrap">
          <label for="checkoutChange" class="form-label">Решта з (необов'язково)</label>
          <input
            type="number"
            id="checkoutChange"
            name="change_from"
            class="form-input"
            placeholder="Наприклад, 1000"
            min="1"
            max="100000"
          />
        </div>

        <div class="form-field">
          <span class="form-label">Кількість приборів (паличок)</span>
          <div class="qty-stepper" style="align-self:flex-start">
            <button type="button" class="qty-stepper__btn" id="utensilsMinus" aria-label="Менше приборів">−</button>
            <span class="qty-stepper__val" id="utensilsVal">1</span>
            <button type="button" class="qty-stepper__btn" id="utensilsPlus" aria-label="Більше приборів">+</button>
          </div>
        </div>
      </div>

      <div class="form-field">
        <label for="checkoutComment" class="form-label">Коментар до замовлення</label>
        <textarea
          id="checkoutComment"
          name="comment"
          class="form-textarea"
          placeholder="Код домофону, побажання щодо часу або соусів..."
          maxlength="400"
        ></textarea>
      </div>

      <div class="checkout-summary">
        <div class="cart-summary-row">
          <span>Страви (${count} шт.):</span>
          <span>${formatPrice(subtotal)}</span>
        </div>
        <div class="cart-summary-row">
          <span>Доставка:</span>
          <span id="checkoutDeliveryLabel">${freeDelivery ? "Безкоштовно" : "За тарифом таксі"}</span>
        </div>
        <div class="cart-summary-row cart-summary-row--total">
          <span>До сплати:</span>
          <span>${formatPrice(subtotal)}</span>
        </div>
      </div>

      <p class="form-error" id="checkoutError" hidden></p>

      <div style="display:flex;flex-direction:column;gap:8px">
        <button type="submit" class="btn btn--primary btn--full" id="checkoutSubmitBtn">
          Підтвердити замовлення
        </button>
        <button type="button" class="btn btn--ghost btn--full" id="backToCartBtn">
          ← Повернутися до кошика
        </button>
      </div>
    </form>
  `;

  const addressWrap = document.getElementById("addressFieldWrap");
  const addressInput = document.getElementById("checkoutAddress");
  const pickupHint = document.getElementById("pickupHint");
  const deliveryLabel = document.getElementById("checkoutDeliveryLabel");
  const changeWrap = document.getElementById("changeFieldWrap");
  const utensilsValEl = document.getElementById("utensilsVal");
  const errorEl = document.getElementById("checkoutError");
  const submitBtn = document.getElementById("checkoutSubmitBtn");

  body.querySelectorAll("[data-delivery]").forEach((btn) => {
    btn.addEventListener("click", () => {
      deliveryType = btn.dataset.delivery;
      body.querySelectorAll("[data-delivery]").forEach((b) => {
        b.classList.toggle("is-active", b === btn);
      });
      const isDelivery = deliveryType === "delivery";
      if (addressWrap) addressWrap.hidden = !isDelivery;
      if (addressInput) addressInput.required = isDelivery;
      if (pickupHint) pickupHint.hidden = isDelivery;
      if (deliveryLabel) {
        deliveryLabel.textContent = !isDelivery
          ? "Самовивіз (безкоштовно)"
          : freeDelivery
            ? "Безкоштовно"
            : "За тарифом таксі";
      }
    });
  });

  body.querySelectorAll("[data-payment]").forEach((btn) => {
    btn.addEventListener("click", () => {
      paymentMethod = btn.dataset.payment;
      body.querySelectorAll("[data-payment]").forEach((b) => {
        b.classList.toggle("is-active", b === btn);
      });
      if (changeWrap) changeWrap.hidden = paymentMethod !== "cash";
    });
  });

  document.getElementById("utensilsMinus")?.addEventListener("click", () => {
    if (utensilsCount > 0) {
      utensilsCount -= 1;
      if (utensilsValEl) utensilsValEl.textContent = String(utensilsCount);
    }
  });

  document.getElementById("utensilsPlus")?.addEventListener("click", () => {
    if (utensilsCount < 20) {
      utensilsCount += 1;
      if (utensilsValEl) utensilsValEl.textContent = String(utensilsCount);
    }
  });

  document.getElementById("backToCartBtn")?.addEventListener("click", () => {
    openCartDrawer();
  });

  const form = document.getElementById("checkoutForm");
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (errorEl) errorEl.hidden = true;

    const customerName = document.getElementById("checkoutName")?.value.trim() || "";
    const phone = document.getElementById("checkoutPhone")?.value.trim() || "";
    const address = addressInput?.value.trim() || "";
    const changeRaw = document.getElementById("checkoutChange")?.value.trim() || "";
    const comment = document.getElementById("checkoutComment")?.value.trim() || "";

    if (customerName.length < 2) {
      showFormError("Введіть ваше ім'я (мінімум 2 символи).");
      return;
    }
    if (phone.replace(/\D/g, "").length < 9) {
      showFormError("Введіть коректний номер телефону (наприклад, 068-674-18-20).");
      return;
    }
    if (deliveryType === "delivery" && address.length < 5) {
      showFormError("Вкажіть адресу доставки (вулиця та номер будинку).");
      return;
    }

    const payload = {
      customer_name: customerName,
      phone,
      delivery_type: deliveryType,
      address: deliveryType === "delivery" ? address : null,
      payment_method: paymentMethod,
      change_from:
        paymentMethod === "cash" && changeRaw ? parseInt(changeRaw, 10) : null,
      utensils_count: utensilsCount,
      comment: comment || null,
      items: store.cart.map((item) => ({
        id: item.id,
        quantity: item.quantity,
      })),
    };

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Відправляємо замовлення...";
    }

    try {
      const order = await submitOrder(payload);
      clearCart();
      renderOrderReceipt(order);
      showToast(`Замовлення ${order.order_number} прийнято!`, "success", 4000);
    } catch (err) {
      showFormError(err.message || "Не вдалося оформити замовлення. Спробуйте ще раз.");
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Підтвердити замовлення";
      }
    }
  });

  function showFormError(msg) {
    if (errorEl) {
      errorEl.textContent = msg;
      errorEl.hidden = false;
    }
  }

  openOverlay("checkoutModal");
}

function renderOrderReceipt(order) {
  const body = document.getElementById("checkoutModalBody");
  const title = document.getElementById("checkoutModalTitle");
  if (!body) return;

  if (title) title.textContent = "Замовлення прийнято";

  const itemsHtml = order.items
    .map(
      (item) => `
      <div class="cart-summary-row">
        <span>${escapeHtml(item.item_name)} × ${item.quantity}</span>
        <span>${formatPrice(item.line_total)}</span>
      </div>
    `
    )
    .join("");

  body.innerHTML = `
    <div class="order-receipt">
      <div class="order-receipt__icon" aria-hidden="true">✓</div>
      <h3 class="product-modal__title" style="font-size:1.35rem">
        Дякуємо, ${escapeHtml(order.customer_name)}!
      </h3>
      <p style="color:var(--text-secondary);font-size:0.92rem">
        Ми отримали ваше замовлення і зателефонуємо на <strong>${escapeHtml(order.phone)}</strong> найближчим часом для підтвердження.
      </p>
      <div class="order-receipt__code">${escapeHtml(order.order_number)}</div>
      <div class="checkout-summary" style="width:100%;text-align:left">
        ${itemsHtml}
        <div class="cart-summary-row" style="margin-top:6px;padding-top:6px;border-top:1px solid var(--border)">
          <span>Доставка:</span>
          <span>${escapeHtml(order.delivery_note)}</span>
        </div>
        <div class="cart-summary-row cart-summary-row--total">
          <span>Разом:</span>
          <span>${formatPrice(order.subtotal)}</span>
        </div>
      </div>
      <button type="button" class="btn btn--primary btn--full" id="closeReceiptBtn">
        Чудово, повернутися на сайт
      </button>
    </div>
  `;

  document
    .getElementById("closeReceiptBtn")
    ?.addEventListener("click", closeAllOverlays);
}

export function initCheckout() {
  document
    .getElementById("closeCheckoutModal")
    ?.addEventListener("click", closeAllOverlays);

  // Order status lookup form in Delivery section
  const lookupForm = document.getElementById("orderLookupForm");
  const resultEl = document.getElementById("orderLookupResult");
  const submitBtn = document.getElementById("lookupSubmitBtn");

  lookupForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const orderNumber =
      document.getElementById("lookupOrderNumber")?.value.trim() || "";
    const phoneLast4 =
      document.getElementById("lookupPhoneLast4")?.value.trim() || "";

    if (!resultEl) return;

    if (!orderNumber || !/^\d{4}$/.test(phoneLast4)) {
      resultEl.hidden = false;
      resultEl.innerHTML = `<span style="color:var(--danger)">Введіть номер замовлення та рівно 4 останні цифри телефону.</span>`;
      return;
    }

    if (submitBtn) submitBtn.disabled = true;
    resultEl.hidden = false;
    resultEl.textContent = "Перевіряємо статус...";

    try {
      const statusData = await lookupOrder(orderNumber, phoneLast4);
      const list = statusData.items
        .map((i) => `${escapeHtml(i.item_name)} × ${i.quantity}`)
        .join(", ");
      resultEl.innerHTML = `
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;margin-bottom:6px">
          <strong>Замовлення ${escapeHtml(statusData.order_number)}</strong>
          <span class="badge badge--new">${escapeHtml(statusData.status_label)}</span>
        </div>
        <div style="color:var(--text-secondary);font-size:0.86rem">
          Склад: ${list}<br />
          Сума: <strong>${formatPrice(statusData.subtotal)}</strong> • ${escapeHtml(statusData.delivery_note)}
        </div>
      `;
    } catch (err) {
      resultEl.innerHTML = `<span style="color:var(--danger)">${escapeHtml(err.message)}</span>`;
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}
