/**
 * Checkout modal (delivery/pickup, scheduled time slots, promo codes,
 * remembered customer profile, server receipt) & Order Status Lookup.
 */

import {
  confirmMockPayment,
  fetchPaymentSession,
  lookupOrder,
  submitOrder,
  validatePromoCode,
} from "./api.js";
import { openCartDrawer } from "./cart.js";
import { renderRepeatOrderBanner } from "./menu.js";
import {
  FREE_DELIVERY_THRESHOLD,
  MIN_ORDER_AMOUNT,
  clearCart,
  clearCustomerProfile,
  getCartStats,
  getCustomerProfile,
  saveCustomerProfile,
  saveLastOrder,
  setAppliedPromo,
  store,
} from "./state.js";
import {
  closeAllOverlays,
  escapeHtml,
  formatPrice,
  openOverlay,
  showToast,
} from "./ui.js";

function buildTimeSlots() {
  const slots = [];
  for (let h = 11; h <= 20; h += 1) {
    for (const m of [0, 30]) {
      if (h === 11 && m === 0) continue;
      slots.push(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
    }
  }
  slots.push("21:00");
  return slots;
}

export function openCheckoutModal() {
  const body = document.getElementById("checkoutModalBody");
  const title = document.getElementById("checkoutModalTitle");
  if (!body) return;

  const initialStats = getCartStats();
  if (initialStats.count === 0 || initialStats.subtotal < MIN_ORDER_AMOUNT) {
    showToast(`Мінімальна сума замовлення — ${MIN_ORDER_AMOUNT} ₴`, "error");
    return;
  }

  if (title) title.textContent = "Оформлення замовлення";

  const savedProfile = getCustomerProfile();
  let deliveryType = "delivery";
  let timeMode = "asap";
  let paymentMethod = "cash";
  let utensilsCount = Math.max(1, Math.min(6, initialStats.count));

  const timeSlotsOptions = buildTimeSlots()
    .map((s) => `<option value="${s}">Сьогодні на ${s}</option>`)
    .join("");

  body.innerHTML = `
    <form class="checkout-form" id="checkoutForm" novalidate>
      <div class="form-field">
        <span class="form-label">Спосіб отримання</span>
        <div class="segmented" role="group" aria-label="Спосіб отримання">
          <button type="button" class="segmented__btn is-active" data-delivery="delivery">🚚 Доставка</button>
          <button type="button" class="segmented__btn" data-delivery="pickup">🏪 Самовивіз (−5%)</button>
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
            value="${escapeHtml(savedProfile?.name || "")}"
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
            value="${escapeHtml(savedProfile?.phone || "")}"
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
          value="${escapeHtml(savedProfile?.address || "")}"
          maxlength="250"
          required
        />
      </div>

      <div class="form-field" id="pickupHint" hidden>
        <div class="checkout-summary">
          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px">
            <strong>Самовивіз: вул. Віталія Дульчика, 3</strong>
            <button type="button" class="addon-chip" id="quickApplyPickupPromoBtn">
              🎟 Застосувати PICKUP5 (−5%)
            </button>
          </div>
          <span style="color:var(--text-secondary);font-size:0.82rem">
            Заберіть замовлення у зручний час з 11:00 до 21:00 безкоштовно.
          </span>
        </div>
      </div>

      <!-- Delivery / Pickup Time Selector -->
      <div class="form-field">
        <span class="form-label">Час готовності / доставки</span>
        <div class="segmented" role="group" aria-label="Час доставки">
          <button type="button" class="segmented__btn is-active" data-time-mode="asap">⚡ Якнайшвидше (~45–60 хв)</button>
          <button type="button" class="segmented__btn" data-time-mode="scheduled">🕐 На конкретний час</button>
        </div>
        <select id="checkoutScheduledTime" class="form-input" style="margin-top:6px" hidden>
          ${timeSlotsOptions}
        </select>
      </div>

      <div class="form-field">
        <span class="form-label">Спосіб оплати</span>
        <div class="segmented" role="group" aria-label="Спосіб оплати">
          <button type="button" class="segmented__btn is-active" data-payment="cash">💵 Готівка</button>
          <button type="button" class="segmented__btn" data-payment="card_online">💳 Карткою онлайн</button>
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
            <span class="qty-stepper__val" id="utensilsVal">${utensilsCount}</span>
            <button type="button" class="qty-stepper__btn" id="utensilsPlus" aria-label="Більше приборів">+</button>
          </div>
        </div>
      </div>

      <!-- Promo Code in Checkout -->
      <div class="form-field">
        <label for="checkoutPromoInput" class="form-label">Промокод</label>
        <div class="promo-inline">
          <input
            type="text"
            id="checkoutPromoInput"
            class="form-input"
            placeholder="Введіть код (напр. PICKUP5 або SUSHI10)"
            value="${escapeHtml(store.appliedPromo?.code || "")}"
            maxlength="24"
          />
          <button type="button" class="btn btn--secondary btn--sm" id="checkoutApplyPromoBtn">
            Застосувати
          </button>
        </div>
      </div>

      <div class="form-field">
        <label for="checkoutComment" class="form-label">Коментар до замовлення</label>
        <textarea
          id="checkoutComment"
          name="comment"
          class="form-textarea"
          placeholder="Код домофону, побажання щодо соусів або дзвінка..."
          maxlength="400"
        ></textarea>
      </div>

      <label style="display:inline-flex;align-items:center;gap:8px;font-size:0.83rem;color:var(--text-secondary);cursor:pointer">
        <input type="checkbox" id="rememberProfileCheck" style="accent-color:var(--accent);width:16px;height:16px" checked />
        <span>Запам'ятати мої контакти для наступних замовлень</span>
      </label>

      <div class="checkout-summary" id="checkoutTotalsBox"></div>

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
  const timeSelect = document.getElementById("checkoutScheduledTime");
  const changeWrap = document.getElementById("changeFieldWrap");
  const utensilsValEl = document.getElementById("utensilsVal");
  const promoInput = document.getElementById("checkoutPromoInput");
  const totalsBox = document.getElementById("checkoutTotalsBox");
  const errorEl = document.getElementById("checkoutError");
  const submitBtn = document.getElementById("checkoutSubmitBtn");

  function updateSubmitButtonLabel() {
    if (!submitBtn || submitBtn.disabled) return;
    const { finalTotal } = getCartStats();
    submitBtn.textContent =
      paymentMethod === "card_online"
        ? `Перейти до оплати • ${formatPrice(finalTotal)}`
        : "Підтвердити замовлення";
  }

  function refreshTotalsBox() {
    if (!totalsBox) return;
    const { count, subtotal, discountAmount, finalTotal } = getCartStats();
    const isFree =
      deliveryType === "pickup" || finalTotal >= FREE_DELIVERY_THRESHOLD;
    const delivText =
      deliveryType === "pickup"
        ? "Самовивіз (безкоштовно)"
        : isFree
          ? "Безкоштовно"
          : "За тарифом таксі";

    totalsBox.innerHTML = `
      <div class="cart-summary-row">
        <span>Страви (${count} шт.):</span>
        <span>${formatPrice(subtotal)}</span>
      </div>
      ${
        discountAmount > 0
          ? `
        <div class="cart-summary-row cart-summary-row--discount">
          <span>Промокод ${escapeHtml(store.appliedPromo?.code || "")}:</span>
          <span>−${formatPrice(discountAmount)}</span>
        </div>
      `
          : ""
      }
      <div class="cart-summary-row">
        <span>Доставка:</span>
        <span>${delivText}</span>
      </div>
      <div class="cart-summary-row cart-summary-row--total">
        <span>До сплати:</span>
        <span>${formatPrice(finalTotal)}</span>
      </div>
    `;
    updateSubmitButtonLabel();
  }

  async function tryApplyPromoCode(codeRaw, { silent = false } = {}) {
    const code = (codeRaw || "").trim().toUpperCase();
    if (!code) {
      setAppliedPromo(null);
      refreshTotalsBox();
      return;
    }
    const { subtotal } = getCartStats();
    try {
      const res = await validatePromoCode(code, subtotal, deliveryType);
      setAppliedPromo({
        code: res.code,
        description: res.description,
        discount_type: res.discount_type,
        discount_value: res.discount_value,
      });
      if (promoInput) promoInput.value = res.code;
      refreshTotalsBox();
      if (!silent) showToast(res.message, "success");
    } catch (err) {
      setAppliedPromo(null);
      refreshTotalsBox();
      if (!silent) showToast(err.message, "error");
    }
  }

  refreshTotalsBox();

  body.querySelectorAll("[data-delivery]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      deliveryType = btn.dataset.delivery;
      body.querySelectorAll("[data-delivery]").forEach((b) => {
        b.classList.toggle("is-active", b === btn);
      });
      const isDelivery = deliveryType === "delivery";
      if (addressWrap) addressWrap.hidden = !isDelivery;
      if (addressInput) addressInput.required = isDelivery;
      if (pickupHint) pickupHint.hidden = isDelivery;

      if (store.appliedPromo?.code) {
        await tryApplyPromoCode(store.appliedPromo.code, { silent: true });
      } else {
        refreshTotalsBox();
      }
    });
  });

  document.getElementById("quickApplyPickupPromoBtn")?.addEventListener("click", () => {
    tryApplyPromoCode("PICKUP5");
  });

  document.getElementById("checkoutApplyPromoBtn")?.addEventListener("click", () => {
    tryApplyPromoCode(promoInput?.value || "");
  });

  body.querySelectorAll("[data-time-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      timeMode = btn.dataset.timeMode;
      body.querySelectorAll("[data-time-mode]").forEach((b) => {
        b.classList.toggle("is-active", b === btn);
      });
      if (timeSelect) timeSelect.hidden = timeMode !== "scheduled";
    });
  });

  body.querySelectorAll("[data-payment]").forEach((btn) => {
    btn.addEventListener("click", () => {
      paymentMethod = btn.dataset.payment;
      body.querySelectorAll("[data-payment]").forEach((b) => {
        b.classList.toggle("is-active", b === btn);
      });
      if (changeWrap) changeWrap.hidden = paymentMethod !== "cash";
      updateSubmitButtonLabel();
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
    const remember = document.getElementById("rememberProfileCheck")?.checked;
    const typedPromo = promoInput?.value.trim().toUpperCase() || "";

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

    if (remember) {
      saveCustomerProfile({
        name: customerName,
        phone,
        address: deliveryType === "delivery" ? address : savedProfile?.address || "",
      });
    } else {
      clearCustomerProfile();
    }

    const payload = {
      customer_name: customerName,
      phone,
      delivery_type: deliveryType,
      address: deliveryType === "delivery" ? address : null,
      scheduled_time:
        timeMode === "scheduled" ? timeSelect?.value || null : null,
      payment_method: paymentMethod,
      change_from:
        paymentMethod === "cash" && changeRaw ? parseInt(changeRaw, 10) : null,
      utensils_count: utensilsCount,
      promo_code: typedPromo || store.appliedPromo?.code || null,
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
      saveLastOrder(order);
      clearCart();
      renderRepeatOrderBanner();
      const phoneLast4 = String(order.phone || "").replace(/\D/g, "").slice(-4);

      if (order.payment_method === "card_online" && order.payment) {
        renderOnlinePaymentStep(order, order.payment, phoneLast4);
        showToast(`Замовлення ${order.order_number} створено. Завершіть оплату.`, "info", 4000);
      } else {
        renderOrderReceipt(order, phoneLast4);
        showToast(`Замовлення ${order.order_number} прийнято!`, "success", 4000);
      }
    } catch (err) {
      showFormError(err.message || "Не вдалося оформити замовлення. Спробуйте ще раз.");
      if (submitBtn) {
        submitBtn.disabled = false;
        updateSubmitButtonLabel();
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

let liqpaySdkPromise = null;

function loadLiqPaySdk() {
  if (window.LiqPayCheckout) return Promise.resolve(window.LiqPayCheckout);
  if (liqpaySdkPromise) return liqpaySdkPromise;

  liqpaySdkPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://static.liqpay.ua/libjs/checkout.js";
    script.async = true;
    script.onload = () => {
      if (window.LiqPayCheckout) {
        resolve(window.LiqPayCheckout);
      } else {
        reject(new Error("LiqPay SDK не ініціалізовано"));
      }
    };
    script.onerror = () => reject(new Error("Не вдалося завантажити LiqPay SDK"));
    document.head.appendChild(script);
  });
  return liqpaySdkPromise;
}

function renderPaymentStatusPill(paymentMethod, paymentStatus, label) {
  if (paymentMethod !== "card_online") return "";
  const cls =
    paymentStatus === "paid"
      ? "payment-status-pill--paid"
      : paymentStatus === "failed"
        ? "payment-status-pill--failed"
        : "payment-status-pill--pending";
  const icon =
    paymentStatus === "paid" ? "✓" : paymentStatus === "failed" ? "✕" : "⏳";
  return `<span class="payment-status-pill ${cls}">${icon} ${escapeHtml(label || paymentStatus)}</span>`;
}

function renderOnlinePaymentStep(order, paymentData, phoneLast4) {
  const body = document.getElementById("checkoutModalBody");
  const title = document.getElementById("checkoutModalTitle");
  if (!body) return;

  if (title) title.textContent = "Онлайн-оплата замовлення";
  openOverlay("checkoutModal");

  const amount = paymentData.amount ?? order.final_total;
  const orderNumber = order.order_number;

  if (paymentData.mode === "mock") {
    body.innerHTML = `
      <div class="payment-panel">
        <div class="payment-panel__header">
          <div>
            <div style="font-size:0.8rem;color:var(--text-secondary)">Замовлення</div>
            <strong style="font-family:monospace;color:var(--gold)">${escapeHtml(orderNumber)}</strong>
          </div>
          <div class="payment-panel__amount">${formatPrice(amount)}</div>
        </div>

        <div class="payment-sandbox-banner">
          🧪 <strong>Тестовий режим (LiqPay Sandbox Simulator)</strong><br />
          Реальні кошти не списуються. Додайте ключі <code>LIQPAY_PUBLIC_KEY</code> та <code>LIQPAY_PRIVATE_KEY</code> у <code>.env</code>, щоб увімкнути справжній віджет LiqPay.
        </div>

        <div class="mock-card-box">
          <div class="mock-card-box__brand">
            <span>💳 Банківська картка (Тест)</span>
            <strong>Visa / Mastercard</strong>
          </div>

          <div class="form-field">
            <label for="mockCardNumber" class="form-label">Номер картки</label>
            <input type="text" id="mockCardNumber" class="form-input" value="4242 4242 4242 4242" maxlength="19" autocomplete="off" />
          </div>

          <div class="checkout-row">
            <div class="form-field">
              <label for="mockCardExp" class="form-label">Термін дії</label>
              <input type="text" id="mockCardExp" class="form-input" value="12/28" maxlength="5" autocomplete="off" />
            </div>
            <div class="form-field">
              <label for="mockCardCvv" class="form-label">CVV2</label>
              <input type="password" id="mockCardCvv" class="form-input" value="123" maxlength="3" autocomplete="off" />
            </div>
          </div>
        </div>

        <p class="form-error" id="mockPaymentError" hidden></p>

        <div style="display:flex;flex-direction:column;gap:8px">
          <button type="button" class="btn btn--primary btn--full" id="mockPaySuccessBtn">
            💳 Оплатити ${formatPrice(amount)} (Успішна оплата)
          </button>
          <button type="button" class="btn btn--secondary btn--full" id="mockPayFailBtn">
            ✕ Симулювати помилку оплати
          </button>
          <button type="button" class="btn btn--ghost btn--full" id="mockPayLaterBtn">
            Закрити (оплатити пізніше)
          </button>
        </div>
      </div>
    `;

    const successBtn = document.getElementById("mockPaySuccessBtn");
    const failBtn = document.getElementById("mockPayFailBtn");
    const errEl = document.getElementById("mockPaymentError");

    async function runMock(outcome) {
      if (errEl) errEl.hidden = true;
      if (successBtn) successBtn.disabled = true;
      if (failBtn) failBtn.disabled = true;
      if (successBtn && outcome === "success") {
        successBtn.textContent = "Обробка платежу...";
      }
      try {
        const updatedOrder = await confirmMockPayment(orderNumber, phoneLast4, outcome);
        renderOrderReceipt(updatedOrder, phoneLast4);
        if (outcome === "success") {
          showToast(`Замовлення ${orderNumber} успішно оплачено!`, "success", 4500);
        } else {
          showToast("Оплату відхилено (тестова симуляція).", "error", 4000);
        }
      } catch (err) {
        if (errEl) {
          errEl.textContent = err.message || "Помилка обробки платежу.";
          errEl.hidden = false;
        }
        if (successBtn) {
          successBtn.disabled = false;
          successBtn.textContent = `💳 Оплатити ${formatPrice(amount)} (Успішна оплата)`;
        }
        if (failBtn) failBtn.disabled = false;
      }
    }

    successBtn?.addEventListener("click", () => runMock("success"));
    failBtn?.addEventListener("click", () => runMock("failure"));
    document.getElementById("mockPayLaterBtn")?.addEventListener("click", () => {
      renderOrderReceipt(order, phoneLast4);
    });
    return;
  }

  // Real LiqPay Embedded Checkout Widget + Fallback Redirect Form
  body.innerHTML = `
    <div class="payment-panel">
      <div class="payment-panel__header">
        <div>
          <div style="font-size:0.8rem;color:var(--text-secondary)">Замовлення</div>
          <strong style="font-family:monospace;color:var(--gold)">${escapeHtml(orderNumber)}</strong>
        </div>
        <div class="payment-panel__amount">${formatPrice(amount)}</div>
      </div>

      ${
        paymentData.sandbox
          ? `<div class="payment-sandbox-banner">🧪 LiqPay працює у тестовому режимі (Sandbox).</div>`
          : ""
      }

      <div id="liqpayEmbedContainer" class="payment-liqpay-embed">
        <div style="padding:32px;text-align:center;color:#555;font-size:0.9rem">
          Завантажуємо платіжну форму LiqPay...
        </div>
      </div>

      <form method="POST" action="${escapeHtml(paymentData.checkout_url || "https://www.liqpay.ua/api/3/checkout")}" target="_blank" rel="noopener">
        <input type="hidden" name="data" value="${escapeHtml(paymentData.data || "")}" />
        <input type="hidden" name="signature" value="${escapeHtml(paymentData.signature || "")}" />
        <button type="submit" class="btn btn--secondary btn--full">
          Відкрити сторінку оплати LiqPay у новій вкладці ↗
        </button>
      </form>

      <button type="button" class="btn btn--ghost btn--full" id="liqpayCheckStatusBtn">
        Я вже оплатив — перевірити статус
      </button>
    </div>
  `;

  async function refreshStatusFromServer() {
    try {
      const statusData = await lookupOrder(orderNumber, phoneLast4);
      const merged = { ...order, ...statusData };
      if (statusData.payment_status === "paid") {
        renderOrderReceipt(merged, phoneLast4);
        showToast(`Оплату за ${orderNumber} підтверджено!`, "success", 4500);
      } else if (statusData.payment_status === "failed") {
        renderOrderReceipt(merged, phoneLast4);
        showToast("Оплату не підтверджено. Ви можете спробувати ще раз.", "error", 4500);
      } else {
        showToast("Платіж ще обробляється. Перевірте за кілька секунд.", "info", 3500);
      }
    } catch (err) {
      showToast(err.message || "Не вдалося перевірити статус оплати", "error");
    }
  }

  document
    .getElementById("liqpayCheckStatusBtn")
    ?.addEventListener("click", refreshStatusFromServer);

  loadLiqPaySdk()
    .then((LiqPayCheckout) => {
      const container = document.getElementById("liqpayEmbedContainer");
      if (!container) return;
      container.innerHTML = "";
      LiqPayCheckout.init({
        data: paymentData.data,
        signature: paymentData.signature,
        embedTo: "#liqpayEmbedContainer",
        language: "uk",
        mode: "embed",
      })
        .on("liqpay.callback", (lpData) => {
          const st = String(lpData?.status || "").toLowerCase();
          if (st === "success" || st === "sandbox") {
            setTimeout(() => refreshStatusFromServer(), 600);
          } else if (st === "failure" || st === "error" || st === "reversed") {
            renderOrderReceipt(
              {
                ...order,
                payment_status: "failed",
                payment_status_label: "Помилка оплати",
              },
              phoneLast4
            );
            showToast("Оплату відхилено. Спробуйте ще раз.", "error", 4500);
          }
        })
        .on("liqpay.close", () => {
          refreshStatusFromServer();
        });
    })
    .catch(() => {
      const container = document.getElementById("liqpayEmbedContainer");
      if (container) {
        container.innerHTML = `
          <div style="padding:28px;text-align:center;color:#333;font-size:0.9rem">
            Не вдалося завантажити вбудований віджет LiqPay.<br/>
            Натисніть кнопку нижче, щоб оплатити на сторінці LiqPay.
          </div>
        `;
      }
    });
}

function renderOrderReceipt(order, phoneLast4 = "") {
  const body = document.getElementById("checkoutModalBody");
  const title = document.getElementById("checkoutModalTitle");
  if (!body) return;

  const isOnline = order.payment_method === "card_online";
  const pStatus = order.payment_status || (isOnline ? "pending" : "unpaid");
  const isPaid = pStatus === "paid";
  const isFailed = pStatus === "failed";

  if (title) {
    title.textContent = isOnline
      ? isPaid
        ? "Замовлення оплачено!"
        : isFailed
          ? "Оплату не завершено"
          : "Очікує оплати"
      : "Замовлення прийнято";
  }

  const itemsHtml = (order.items || [])
    .map(
      (item) => `
      <div class="cart-summary-row">
        <span>${escapeHtml(item.item_name)} × ${item.quantity}</span>
        <span>${formatPrice(item.line_total)}</span>
      </div>
    `
    )
    .join("");

  const timeNote = order.scheduled_time
    ? `На ${escapeHtml(order.scheduled_time)}`
    : "Якнайшвидше (~45–60 хв)";

  const iconClass = isOnline
    ? isPaid
      ? ""
      : isFailed
        ? "order-receipt__icon--error"
        : "order-receipt__icon--warn"
    : "";
  const iconChar = isOnline ? (isPaid ? "✓" : isFailed ? "✕" : "⏳") : "✓";

  const subtitleText = isOnline
    ? isPaid
      ? `Оплату отримано! Замовлення передано на кухню. За потреби зателефонуємо на <strong>${escapeHtml(order.phone || "")}</strong>.`
      : isFailed
        ? `Оплату не вдалося завершити. Спробуйте оплатити замовлення ще раз, щоб ми почали його готувати.`
        : `Замовлення створено та очікує онлайн-оплати. Щойно оплата надійде, ми одразу почнемо готувати.`
    : `Замовлення прийнято. Зателефонуємо на <strong>${escapeHtml(order.phone || "")}</strong> для підтвердження.`;

  const resolvedLast4 =
    phoneLast4 || String(order.phone || "").replace(/\D/g, "").slice(-4);

  body.innerHTML = `
    <div class="order-receipt">
      <div class="order-receipt__icon ${iconClass}" aria-hidden="true">${iconChar}</div>
      <h3 class="product-modal__title" style="font-size:1.55rem">
        ${isOnline && !isPaid ? "Замовлення очікує оплати" : `Дякуємо${order.customer_name ? `, ${escapeHtml(order.customer_name)}` : ""}!`}
      </h3>
      ${renderPaymentStatusPill(order.payment_method, pStatus, order.payment_status_label)}
      <p style="color:var(--text-secondary);font-size:0.9rem">
        ${subtitleText}
      </p>
      <div class="order-receipt__code">${escapeHtml(order.order_number)}</div>
      <div class="checkout-summary" style="width:100%;text-align:left">
        ${itemsHtml}
        ${
          order.discount_amount > 0
            ? `
          <div class="cart-summary-row cart-summary-row--discount" style="margin-top:4px">
            <span>Промокод ${escapeHtml(order.promo_code || "")}:</span>
            <span>−${formatPrice(order.discount_amount)}</span>
          </div>
        `
            : ""
        }
        <div class="cart-summary-row" style="margin-top:6px;padding-top:6px;border-top:1px solid var(--border)">
          <span>Час:</span>
          <span>${timeNote}</span>
        </div>
        <div class="cart-summary-row">
          <span>Доставка:</span>
          <span>${escapeHtml(order.delivery_note)}</span>
        </div>
        <div class="cart-summary-row cart-summary-row--total">
          <span>${isPaid ? "Оплачено:" : "До сплати:"}</span>
          <span>${formatPrice(order.final_total)}</span>
        </div>
      </div>
      ${
        isOnline && !isPaid && resolvedLast4.length === 4
          ? `
        <button type="button" class="btn btn--primary btn--full" id="retryPaymentBtn">
          💳 Спробувати оплатити ще раз • ${formatPrice(order.final_total)}
        </button>
      `
          : ""
      }
      <button type="button" class="btn ${isOnline && !isPaid ? "btn--ghost" : "btn--primary"} btn--full" id="closeReceiptBtn">
        ${isOnline && !isPaid ? "Закрити" : "Чудово, повернутися на сайт"}
      </button>
    </div>
  `;

  document
    .getElementById("retryPaymentBtn")
    ?.addEventListener("click", async () => {
      try {
        const session = await fetchPaymentSession(order.order_number, resolvedLast4);
        renderOnlinePaymentStep(order, session, resolvedLast4);
      } catch (err) {
        showToast(err.message || "Не вдалося відкрити оплату", "error");
      }
    });

  document
    .getElementById("closeReceiptBtn")
    ?.addEventListener("click", closeAllOverlays);
}

export function initCheckout() {
  document
    .getElementById("closeCheckoutModal")
    ?.addEventListener("click", closeAllOverlays);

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
      const timeStr = statusData.scheduled_time
        ? ` • На ${escapeHtml(statusData.scheduled_time)}`
        : "";
      const payPill = renderPaymentStatusPill(
        statusData.payment_method,
        statusData.payment_status,
        statusData.payment_status_label
      );
      const canRetryPay =
        statusData.payment_method === "card_online" &&
        statusData.payment_status !== "paid";

      resultEl.innerHTML = `
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
          <strong>Замовлення ${escapeHtml(statusData.order_number)}</strong>
          <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">
            ${payPill}
            <span class="badge badge--new">${escapeHtml(statusData.status_label)}</span>
          </div>
        </div>
        <div style="color:var(--text-secondary);font-size:0.86rem">
          Склад: ${list}<br />
          ${statusData.payment_status === "paid" ? "Оплачено" : "До сплати"}: <strong>${formatPrice(statusData.final_total)}</strong> • ${escapeHtml(statusData.delivery_note)}${timeStr}
        </div>
        ${
          canRetryPay
            ? `<div style="margin-top:10px">
                 <button type="button" class="btn btn--primary btn--sm" id="lookupPayNowBtn">
                   💳 Оплатити замовлення онлайн • ${formatPrice(statusData.final_total)}
                 </button>
               </div>`
            : ""
        }
      `;

      document
        .getElementById("lookupPayNowBtn")
        ?.addEventListener("click", async () => {
          try {
            const session = await fetchPaymentSession(statusData.order_number, phoneLast4);
            renderOnlinePaymentStep(statusData, session, phoneLast4);
          } catch (err) {
            showToast(err.message || "Не вдалося відкрити оплату", "error");
          }
        });
    } catch (err) {
      resultEl.innerHTML = `<span style="color:var(--danger)">${escapeHtml(err.message)}</span>`;
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  // Handle return from LiqPay hosted redirect (?payment_order=SB-...)
  const params = new URLSearchParams(window.location.search);
  const returnedOrder = params.get("payment_order");
  if (returnedOrder) {
    const orderInput = document.getElementById("lookupOrderNumber");
    if (orderInput) orderInput.value = returnedOrder.trim().toUpperCase();
    showToast(
      `Перевірте статус оплати замовлення ${returnedOrder.trim().toUpperCase()} у розділі відстеження.`,
      "info",
      5000
    );
    params.delete("payment_order");
    const cleanUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}${window.location.hash}`;
    window.history.replaceState({}, "", cleanUrl);
  }
}
