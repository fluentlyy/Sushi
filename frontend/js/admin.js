/**
 * Sushi Bar Berdichev — Admin Panel Frontend Application
 * Manages SQLite menu items (CRUD + drag-and-drop / arrow reordering),
 * image gallery + uploads, customer orders, reviews moderation, and menu.json sync.
 */

import { escapeHtml, formatDate, formatPrice, showToast } from "./ui.js";

const adminState = {
  username: "",
  activeTab: "menu",
  activeCategory: "sets",
  menuSearch: "",
  availability: "all",
  categories: [],
  menuItems: [],
  orders: [],
  orderStatusFilter: "all",
  orderSearch: "",
  reviews: [],
  galleryImages: [],
  galleryLoaded: false,
  draggedId: null,
};

const ORDER_STATUS_OPTIONS = [
  { value: "new", label: "Нове" },
  { value: "confirmed", label: "Підтверджено" },
  { value: "preparing", label: "Готується" },
  { value: "delivering", label: "У кур'єра" },
  { value: "completed", label: "Виконано" },
  { value: "cancelled", label: "Скасовано" },
];

async function api(path, options = {}) {
  const isFormData = options.body instanceof FormData;
  const headers = isFormData
    ? options.headers || {}
    : { "Content-Type": "application/json", ...(options.headers || {}) };

  const res = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers,
  });

  let data = null;
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("application/json")) {
    data = await res.json().catch(() => null);
  }

  if (res.status === 401 && path !== "/api/admin/login") {
    showLoginScreen();
    throw new Error("Сесія завершилась. Увійдіть повторно.");
  }

  if (!res.ok) {
    let msg = `Помилка (${res.status})`;
    if (data?.detail) {
      msg =
        typeof data.detail === "string"
          ? data.detail
          : data.detail[0]?.msg?.replace(/^Value error,\s*/i, "") || msg;
    }
    throw new Error(msg);
  }

  return data;
}

/* ===========================
   MODALS & CONFIRMATION
   =========================== */
const adminBackdrop = document.getElementById("adminBackdrop");
let activeModalId = null;

function openAdminModal(id) {
  closeAdminModals();
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add("is-open");
  el.setAttribute("aria-hidden", "false");
  adminBackdrop?.classList.add("is-open");
  document.body.classList.add("no-scroll");
  activeModalId = id;
}

function closeAdminModals() {
  ["dishModal", "confirmModal"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.classList.remove("is-open");
      el.setAttribute("aria-hidden", "true");
    }
  });
  adminBackdrop?.classList.remove("is-open");
  document.body.classList.remove("no-scroll");
  activeModalId = null;
}

function askConfirm(title, message, okLabel = "Видалити") {
  return new Promise((resolve) => {
    const titleEl = document.getElementById("confirmModalTitle");
    const textEl = document.getElementById("confirmModalText");
    const okBtn = document.getElementById("confirmOkBtn");
    const cancelBtn = document.getElementById("confirmCancelBtn");
    const closeBtn = document.getElementById("closeConfirmModal");

    if (titleEl) titleEl.textContent = title;
    if (textEl) textEl.textContent = message;
    if (okBtn) okBtn.textContent = okLabel;

    const cleanup = (result) => {
      okBtn?.removeEventListener("click", onOk);
      cancelBtn?.removeEventListener("click", onCancel);
      closeBtn?.removeEventListener("click", onCancel);
      closeAdminModals();
      resolve(result);
    };
    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);

    okBtn?.addEventListener("click", onOk);
    cancelBtn?.addEventListener("click", onCancel);
    closeBtn?.addEventListener("click", onCancel);
    openAdminModal("confirmModal");
  });
}

/* ===========================
   AUTH FLOW
   =========================== */
function showLoginScreen() {
  document.getElementById("loginScreen").hidden = false;
  document.getElementById("adminShell").hidden = true;
}

function showAdminShell(username) {
  adminState.username = username;
  document.getElementById("loginScreen").hidden = true;
  document.getElementById("adminShell").hidden = false;
  const userEl = document.getElementById("adminUsernameLabel");
  if (userEl) userEl.textContent = username;
}

async function checkSession() {
  try {
    const me = await api("/api/admin/me");
    showAdminShell(me.username);
    await loadAllAdminData();
  } catch {
    showLoginScreen();
  }
}

/* ===========================
   STATS & DATA LOADING
   =========================== */
async function loadStats() {
  const stats = await api("/api/admin/stats");
  document.getElementById("statMenuTotal").textContent = String(stats.total_menu_items);
  document.getElementById("statMenuSub").textContent =
    `Активних: ${stats.available_menu_items} • Прихованих: ${stats.hidden_menu_items}`;
  document.getElementById("statNewOrders").textContent = String(stats.new_orders);
  document.getElementById("statOrdersTotal").textContent = `Всього замовлень: ${stats.total_orders}`;
  document.getElementById("statRevenue").textContent = formatPrice(stats.total_revenue);
  document.getElementById("statRating").textContent =
    stats.total_reviews > 0 ? `${stats.average_rating.toFixed(1)} ★` : "—";
  document.getElementById("statReviewsSub").textContent = `Відгуків: ${stats.total_reviews}`;

  document.getElementById("navMenuCount").textContent = String(stats.total_menu_items);
  document.getElementById("navNewOrdersCount").textContent = String(stats.new_orders);
  document.getElementById("navReviewsCount").textContent = String(stats.total_reviews);
}

async function loadMenu() {
  const params = new URLSearchParams();
  if (adminState.activeCategory && adminState.activeCategory !== "all") {
    params.set("category", adminState.activeCategory);
  }
  if (adminState.menuSearch.trim()) {
    params.set("search", adminState.menuSearch.trim());
  }
  if (adminState.availability !== "all") {
    params.set("availability", adminState.availability);
  }
  const data = await api(`/api/admin/menu?${params.toString()}`);
  adminState.categories = data.categories || [];
  adminState.menuItems = data.items || [];
  renderCategoryPills();
  renderMenuTable();
}

async function loadOrders() {
  const params = new URLSearchParams();
  if (adminState.orderStatusFilter !== "all") {
    params.set("status", adminState.orderStatusFilter);
  }
  if (adminState.orderSearch.trim()) {
    params.set("search", adminState.orderSearch.trim());
  }
  adminState.orders = await api(`/api/admin/orders?${params.toString()}`);
  renderOrdersList();
}

async function loadReviews() {
  adminState.reviews = await api("/api/admin/reviews");
  renderReviewsList();
}

async function loadAllAdminData() {
  await Promise.all([loadStats(), loadMenu(), loadOrders(), loadReviews()]);
}

/* ===========================
   MENU RENDERING & REORDERING
   =========================== */
function canReorderCurrently() {
  return (
    adminState.activeCategory !== "all" &&
    !adminState.menuSearch.trim() &&
    adminState.availability === "all"
  );
}

function renderCategoryPills() {
  const wrap = document.getElementById("adminCatPills");
  if (!wrap) return;

  const totalAll = adminState.categories.reduce((acc, c) => acc + c.count, 0);
  const pills = [
    ...adminState.categories,
    { slug: "all", label: "Усі категорії", count: totalAll },
  ];

  wrap.innerHTML = pills
    .map(
      (cat) => `
      <button
        type="button"
        class="chip${cat.slug === adminState.activeCategory ? " is-active" : ""}"
        data-admin-cat="${escapeHtml(cat.slug)}"
      >
        ${escapeHtml(cat.label)} (${cat.count})
      </button>
    `
    )
    .join("");
}

function renderMenuTable() {
  const tbody = document.getElementById("adminMenuTbody");
  const hint = document.getElementById("reorderHint");
  if (!tbody) return;

  const reorderable = canReorderCurrently();
  if (hint) {
    hint.textContent = reorderable
      ? "Перетягування та ↑/↓ активні"
      : "Оберіть конкретну категорію без пошуку, щоб змінювати порядок";
  }

  if (adminState.menuItems.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align:center;padding:36px;color:var(--text-muted)">
          Страв за обраним фільтром не знайдено.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = adminState.menuItems
    .map((item, idx) => {
      const isFirst = idx === 0;
      const isLast = idx === adminState.menuItems.length - 1;
      return `
        <tr
          data-item-id="${item.id}"
          class="${item.is_available ? "" : "is-hidden-item"}"
          draggable="${reorderable ? "true" : "false"}"
        >
          <td>
            <div class="pos-controls">
              <span class="drag-handle" title="${reorderable ? "Перетягнути" : "Оберіть категорію"}" style="opacity:${reorderable ? 1 : 0.25}">⋮⋮</span>
              <span class="pos-num">#${idx + 1}</span>
              <div class="move-btns">
                <button type="button" class="icon-mini-btn" data-move="up" data-id="${item.id}" ${!reorderable || isFirst ? "disabled" : ""} aria-label="Вгору">▲</button>
                <button type="button" class="icon-mini-btn" data-move="down" data-id="${item.id}" ${!reorderable || isLast ? "disabled" : ""} aria-label="Вниз">▼</button>
              </div>
            </div>
          </td>
          <td>
            <img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" class="table-thumb" loading="lazy" />
          </td>
          <td>
            <div class="dish-cell-name">${escapeHtml(item.name)} <span style="font-weight:500;color:var(--text-muted);font-size:0.75rem">ID ${item.id}</span></div>
            <div class="dish-cell-desc">${escapeHtml(item.description || "Без опису")}</div>
          </td>
          <td><span class="badge badge--category">${escapeHtml(item.category_label)}</span></td>
          <td>
            <strong>${item.price} ₴</strong>
            <div style="font-size:0.76rem;color:var(--text-muted)">${item.weight} ${escapeHtml(item.unit || "г")}</div>
          </td>
          <td>
            <div class="status-toggles">
              <button
                type="button"
                class="pill-toggle${item.is_available ? " is-on-available" : ""}"
                data-toggle-field="is_available"
                data-id="${item.id}"
              >
                ${item.is_available ? "✓ Активна" : "Прихована"}
              </button>
              <button
                type="button"
                class="pill-toggle${item.is_new ? " is-on-new" : ""}"
                data-toggle-field="is_new"
                data-id="${item.id}"
              >
                ${item.is_new ? "★ Новинка" : "Звичайна"}
              </button>
            </div>
          </td>
          <td>
            <div class="row-actions">
              <button type="button" class="btn btn--secondary btn--sm" data-edit-id="${item.id}">
                Ред.
              </button>
              <button type="button" class="btn btn--ghost btn--sm" style="color:var(--danger)" data-delete-id="${item.id}" aria-label="Видалити">
                ✕
              </button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");
}

async function persistCurrentOrder() {
  const orderedIds = adminState.menuItems.map((i) => i.id);
  try {
    await api("/api/admin/menu/reorder", {
      method: "PUT",
      body: JSON.stringify({
        category: adminState.activeCategory,
        ordered_ids: orderedIds,
      }),
    });
    showToast("Порядок позицій збережено", "success", 1800);
  } catch (err) {
    showToast(err.message, "error");
    await loadMenu();
  }
}

async function moveItem(itemId, direction) {
  if (!canReorderCurrently()) return;
  const idx = adminState.menuItems.findIndex((i) => i.id === Number(itemId));
  if (idx === -1) return;
  const targetIdx = direction === "up" ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= adminState.menuItems.length) return;

  const [moved] = adminState.menuItems.splice(idx, 1);
  adminState.menuItems.splice(targetIdx, 0, moved);
  renderMenuTable();
  await persistCurrentOrder();
}

/* ===========================
   DISH MODAL + IMAGE GALLERY
   =========================== */
async function ensureGalleryLoaded(force = false) {
  if (adminState.galleryLoaded && !force) return;
  const data = await api("/api/admin/images");
  adminState.galleryImages = data.images || [];
  adminState.galleryLoaded = true;
}

function renderGallery(filter = "") {
  const grid = document.getElementById("galleryGrid");
  const currentImg = document.getElementById("dishImage")?.value.trim() || "";
  if (!grid) return;

  const q = filter.trim().toLowerCase();
  const list = q
    ? adminState.galleryImages.filter(
        (img) =>
          img.path.toLowerCase().includes(q) || img.folder.toLowerCase().includes(q)
      )
    : adminState.galleryImages;

  grid.innerHTML = list
    .map(
      (img) => `
      <button
        type="button"
        class="gallery-item${img.path === currentImg ? " is-selected" : ""}"
        data-pick-img="${escapeHtml(img.path)}"
        title="${escapeHtml(img.path)}"
      >
        <img src="${escapeHtml(img.path)}" alt="${escapeHtml(img.name)}" loading="lazy" />
        <span>${escapeHtml(img.name)}</span>
      </button>
    `
    )
    .join("");
}

function setSelectedImage(path) {
  const input = document.getElementById("dishImage");
  const preview = document.getElementById("dishImagePreview");
  if (input) input.value = path;
  if (preview) preview.src = path || "imgs/placeholder.jpg";
  renderGallery(document.getElementById("gallerySearch")?.value || "");
}

function openDishModal(item = null) {
  const titleEl = document.getElementById("dishModalTitle");
  const errorEl = document.getElementById("dishFormError");
  const galleryDrawer = document.getElementById("galleryDrawer");
  if (errorEl) errorEl.hidden = true;
  if (galleryDrawer) galleryDrawer.hidden = true;

  if (item) {
    titleEl.textContent = `Редагувати страву (ID ${item.id})`;
    document.getElementById("dishId").value = String(item.id);
    document.getElementById("dishName").value = item.name;
    document.getElementById("dishCategory").value = item.category;
    document.getElementById("dishPrice").value = String(item.price);
    document.getElementById("dishWeight").value = String(item.weight);
    document.getElementById("dishUnit").value = item.unit || "г";
    document.getElementById("dishSortOrder").value = String(item.sort_order ?? "");
    document.getElementById("dishDescription").value = item.description || "";
    document.getElementById("dishIsAvailable").checked = Boolean(item.is_available);
    document.getElementById("dishIsNew").checked = Boolean(item.is_new);
    document.getElementById("dishOnSale").checked = Boolean(item.on_sale);
    setSelectedImage(item.image || "imgs/placeholder.jpg");
  } else {
    titleEl.textContent = "Додати нову страву";
    document.getElementById("dishForm").reset();
    document.getElementById("dishId").value = "";
    const defaultCat =
      adminState.activeCategory !== "all" ? adminState.activeCategory : "rolls";
    document.getElementById("dishCategory").value = defaultCat;
    document.getElementById("dishUnit").value = defaultCat === "drinks" ? "мл" : "г";
    document.getElementById("dishIsAvailable").checked = true;
    document.getElementById("dishIsNew").checked = false;
    document.getElementById("dishOnSale").checked = false;
    setSelectedImage("imgs/placeholder.jpg");
  }

  openAdminModal("dishModal");
}

/* ===========================
   ORDERS & REVIEWS RENDERING
   =========================== */
function renderOrdersList() {
  const container = document.getElementById("adminOrdersList");
  if (!container) return;

  if (adminState.orders.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-state__title">Замовлень поки немає</div>
        <p class="empty-state__text">Нові замовлення з сайту з'являтимуться тут автоматично.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = adminState.orders
    .map((order) => {
      const optionsHtml = ORDER_STATUS_OPTIONS.map(
        (opt) =>
          `<option value="${opt.value}" ${order.status === opt.value ? "selected" : ""}>${opt.label}</option>`
      ).join("");

      const itemsHtml = order.items
        .map(
          (i) => `
          <div style="display:flex;justify-content:space-between;gap:10px">
            <span>${escapeHtml(i.item_name)} × ${i.quantity}</span>
            <strong>${formatPrice(i.line_total)}</strong>
          </div>
        `
        )
        .join("");

      const deliveryLine =
        order.delivery_type === "delivery"
          ? `🚚 Доставка: ${escapeHtml(order.address || "не вказано")}`
          : "🏪 Самовивіз із закладу";

      const paymentLine =
        order.payment_method === "cash"
          ? `💵 Готівка${order.change_from ? ` (решта з ${order.change_from} ₴)` : ""}`
          : "💳 Карткою кур'єру";

      return `
        <article class="order-card" data-order-code="${escapeHtml(order.order_number)}">
          <div class="order-card__top">
            <div>
              <span class="order-card__code">${escapeHtml(order.order_number)}</span>
              <span style="margin-left:10px;font-size:0.8rem;color:var(--text-muted)">${escapeHtml(formatDate(order.created_at))}</span>
              ${order.telegram_sent ? '<span class="badge badge--category" style="margin-left:8px">TG ✓</span>' : ""}
            </div>
            <div style="display:flex;align-items:center;gap:8px">
              <select class="sort-select" data-order-status="${escapeHtml(order.order_number)}" aria-label="Статус замовлення">
                ${optionsHtml}
              </select>
              <button type="button" class="btn btn--ghost btn--sm" style="color:var(--danger)" data-delete-order="${escapeHtml(order.order_number)}" title="Видалити замовлення">
                ✕
              </button>
            </div>
          </div>

          <div class="order-card__grid">
            <div style="display:flex;flex-direction:column;gap:6px">
              <div><strong>${escapeHtml(order.customer_name)}</strong> • <a href="tel:${escapeHtml(order.phone)}" class="text-accent">${escapeHtml(order.phone)}</a></div>
              <div style="color:var(--text-secondary)">${deliveryLine}</div>
              <div style="color:var(--text-secondary)">${paymentLine} • 🥢 Приборів: ${order.utensils_count}</div>
              ${order.comment ? `<div style="color:var(--gold)">💬 ${escapeHtml(order.comment)}</div>` : ""}
            </div>

            <div class="order-card__items">
              ${itemsHtml}
              <div style="display:flex;justify-content:space-between;padding-top:8px;margin-top:4px;border-top:1px solid var(--border)">
                <span style="color:var(--text-secondary)">${escapeHtml(order.delivery_note)}</span>
                <strong style="font-size:1rem;color:var(--accent)">Разом: ${formatPrice(order.subtotal)}</strong>
              </div>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderReviewsList() {
  const container = document.getElementById("adminReviewsList");
  if (!container) return;

  if (adminState.reviews.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-state__title">Відгуків поки немає</div>
        <p class="empty-state__text">Коли гості залишать відгуки на сайті, ви зможете модерувати їх тут.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = adminState.reviews
    .map(
      (rev) => `
      <article class="order-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px">
          <div>
            <strong>${escapeHtml(rev.author_name)}</strong>
            <span style="color:var(--gold);margin-left:10px">${"★".repeat(rev.rating)}${"☆".repeat(5 - rev.rating)}</span>
            <span style="color:var(--text-muted);font-size:0.8rem;margin-left:10px">${escapeHtml(formatDate(rev.created_at))}</span>
          </div>
          <button type="button" class="btn btn--ghost btn--sm" style="color:var(--danger)" data-delete-review="${rev.id}">
            Видалити
          </button>
        </div>
        <p style="color:var(--text-secondary);font-size:0.9rem">${escapeHtml(rev.comment)}</p>
      </article>
    `
    )
    .join("");
}

/* ===========================
   EVENT WIRING
   =========================== */
function initEvents() {
  // Login submit
  document.getElementById("loginForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("loginError");
    const btn = document.getElementById("loginSubmitBtn");
    errEl.hidden = true;

    const username = document.getElementById("loginUsername").value.trim();
    const password = document.getElementById("loginPassword").value;

    btn.disabled = true;
    btn.textContent = "Перевірка...";
    try {
      const res = await api("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
      showAdminShell(res.username);
      await loadAllAdminData();
      showToast("Вхід виконано успішно", "success");
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = "Увійти";
    }
  });

  // Logout
  document.getElementById("logoutBtn")?.addEventListener("click", async () => {
    await api("/api/admin/logout", { method: "POST" }).catch(() => {});
    showLoginScreen();
    showToast("Ви вийшли з адмін-панелі");
  });

  // Sidebar tab switching
  document.querySelectorAll(".admin-nav__btn[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      adminState.activeTab = btn.dataset.tab;
      document.querySelectorAll(".admin-nav__btn[data-tab]").forEach((b) => {
        b.classList.toggle("is-active", b === btn);
      });
      ["menu", "orders", "reviews", "tools"].forEach((tab) => {
        const panel = document.getElementById(`tab-${tab}`);
        if (panel) panel.hidden = tab !== adminState.activeTab;
      });
    });
  });

  // Category filter pills
  document.getElementById("adminCatPills")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-admin-cat]");
    if (!btn) return;
    adminState.activeCategory = btn.dataset.adminCat;
    loadMenu();
  });

  // Search & availability filter
  let searchTimer = null;
  document.getElementById("adminMenuSearch")?.addEventListener("input", (e) => {
    adminState.menuSearch = e.target.value;
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(loadMenu, 180);
  });

  document.getElementById("adminAvailabilityFilter")?.addEventListener("change", (e) => {
    adminState.availability = e.target.value;
    loadMenu();
  });

  // Menu table actions (move up/down, quick toggles, edit, delete)
  const tbody = document.getElementById("adminMenuTbody");
  tbody?.addEventListener("click", async (e) => {
    const moveBtn = e.target.closest("[data-move]");
    if (moveBtn) {
      await moveItem(moveBtn.dataset.id, moveBtn.dataset.move);
      return;
    }

    const toggleBtn = e.target.closest("[data-toggle-field]");
    if (toggleBtn) {
      const id = Number(toggleBtn.dataset.id);
      const field = toggleBtn.dataset.toggleField;
      const item = adminState.menuItems.find((i) => i.id === id);
      if (!item) return;
      try {
        const updated = await api(`/api/admin/menu/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ [field]: !item[field] }),
        });
        Object.assign(item, updated);
        renderMenuTable();
        loadStats();
        showToast("Статус оновлено", "success", 1600);
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }

    const editBtn = e.target.closest("[data-edit-id]");
    if (editBtn) {
      const item = adminState.menuItems.find((i) => i.id === Number(editBtn.dataset.editId));
      if (item) openDishModal(item);
      return;
    }

    const delBtn = e.target.closest("[data-delete-id]");
    if (delBtn) {
      const id = Number(delBtn.dataset.deleteId);
      const item = adminState.menuItems.find((i) => i.id === id);
      if (!item) return;
      const ok = await askConfirm(
        "Видалити страву?",
        `Ви впевнені, що хочете назавжди видалити «${item.name}» з бази даних?`
      );
      if (!ok) return;
      try {
        await api(`/api/admin/menu/${id}`, { method: "DELETE" });
        showToast(`«${item.name}» видалено`, "success");
        await Promise.all([loadMenu(), loadStats()]);
      } catch (err) {
        showToast(err.message, "error");
      }
    }
  });

  // Drag-and-Drop reordering on tbody
  tbody?.addEventListener("dragstart", (e) => {
    if (!canReorderCurrently()) return;
    const row = e.target.closest("tr[data-item-id]");
    if (!row) return;
    adminState.draggedId = Number(row.dataset.itemId);
    row.classList.add("is-dragging");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(adminState.draggedId));
  });

  tbody?.addEventListener("dragover", (e) => {
    if (!canReorderCurrently() || !adminState.draggedId) return;
    const row = e.target.closest("tr[data-item-id]");
    if (!row) return;
    e.preventDefault();
    tbody.querySelectorAll("tr.is-drag-over").forEach((r) => r.classList.remove("is-drag-over"));
    row.classList.add("is-drag-over");
  });

  tbody?.addEventListener("drop", async (e) => {
    if (!canReorderCurrently() || !adminState.draggedId) return;
    e.preventDefault();
    const targetRow = e.target.closest("tr[data-item-id]");
    tbody.querySelectorAll("tr").forEach((r) => r.classList.remove("is-dragging", "is-drag-over"));
    if (!targetRow) return;

    const targetId = Number(targetRow.dataset.itemId);
    const fromIdx = adminState.menuItems.findIndex((i) => i.id === adminState.draggedId);
    const toIdx = adminState.menuItems.findIndex((i) => i.id === targetId);
    adminState.draggedId = null;

    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
    const [moved] = adminState.menuItems.splice(fromIdx, 1);
    adminState.menuItems.splice(toIdx, 0, moved);
    renderMenuTable();
    await persistCurrentOrder();
  });

  tbody?.addEventListener("dragend", () => {
    adminState.draggedId = null;
    tbody.querySelectorAll("tr").forEach((r) => r.classList.remove("is-dragging", "is-drag-over"));
  });

  // Add Dish button & Modal controls
  document.getElementById("addDishBtn")?.addEventListener("click", () => openDishModal(null));
  document.getElementById("closeDishModal")?.addEventListener("click", closeAdminModals);
  document.getElementById("cancelDishBtn")?.addEventListener("click", closeAdminModals);
  adminBackdrop?.addEventListener("click", closeAdminModals);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && activeModalId) closeAdminModals();
  });

  // Image path input live preview
  document.getElementById("dishImage")?.addEventListener("input", (e) => {
    const preview = document.getElementById("dishImagePreview");
    if (preview) preview.src = e.target.value.trim() || "imgs/placeholder.jpg";
  });

  // Gallery picker toggle & selection
  document.getElementById("toggleGalleryBtn")?.addEventListener("click", async () => {
    const drawer = document.getElementById("galleryDrawer");
    if (!drawer) return;
    if (drawer.hidden) {
      await ensureGalleryLoaded();
      renderGallery(document.getElementById("gallerySearch")?.value || "");
      drawer.hidden = false;
    } else {
      drawer.hidden = true;
    }
  });

  document.getElementById("gallerySearch")?.addEventListener("input", (e) => {
    renderGallery(e.target.value);
  });

  document.getElementById("galleryGrid")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pick-img]");
    if (!btn) return;
    setSelectedImage(btn.dataset.pickImg);
  });

  // New image upload into client/imgs/uploads/
  document.getElementById("uploadImageInput")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const formData = new FormData();
    formData.append("file", file);
    try {
      showToast("Завантаження фото...", "default", 1500);
      const res = await api("/api/admin/images/upload", {
        method: "POST",
        body: formData,
      });
      await ensureGalleryLoaded(true);
      setSelectedImage(res.path);
      showToast("Нове фото завантажено", "success");
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      e.target.value = "";
    }
  });

  // Save dish (Create or Patch)
  document.getElementById("dishForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("dishFormError");
    const saveBtn = document.getElementById("saveDishBtn");
    errEl.hidden = true;

    const dishId = document.getElementById("dishId").value.trim();
    const sortRaw = document.getElementById("dishSortOrder").value.trim();

    const payload = {
      name: document.getElementById("dishName").value.trim(),
      category: document.getElementById("dishCategory").value,
      price: parseInt(document.getElementById("dishPrice").value, 10),
      weight: parseInt(document.getElementById("dishWeight").value, 10),
      unit: document.getElementById("dishUnit").value,
      description: document.getElementById("dishDescription").value.trim(),
      image: document.getElementById("dishImage").value.trim() || "imgs/placeholder.jpg",
      is_available: document.getElementById("dishIsAvailable").checked,
      is_new: document.getElementById("dishIsNew").checked,
      on_sale: document.getElementById("dishOnSale").checked,
    };
    if (sortRaw !== "") payload.sort_order = parseInt(sortRaw, 10);

    if (payload.name.length < 2 || Number.isNaN(payload.price) || Number.isNaN(payload.weight)) {
      errEl.textContent = "Заповніть коректно назву, ціну та вагу страви.";
      errEl.hidden = false;
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = "Збереження...";
    try {
      if (dishId) {
        await api(`/api/admin/menu/${dishId}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
        showToast("Страву оновлено", "success");
      } else {
        await api("/api/admin/menu", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        showToast("Нову страву додано", "success");
      }
      closeAdminModals();
      await Promise.all([loadMenu(), loadStats()]);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = "Зберегти страву";
    }
  });

  // Orders filters, status change, delete
  document.getElementById("orderStatusFilters")?.addEventListener("click", (e) => {
    const chip = e.target.closest(".chip[data-status]");
    if (!chip) return;
    adminState.orderStatusFilter = chip.dataset.status;
    document.querySelectorAll("#orderStatusFilters .chip").forEach((c) => {
      c.classList.toggle("is-active", c === chip);
    });
    loadOrders();
  });

  let orderSearchTimer = null;
  document.getElementById("adminOrdersSearch")?.addEventListener("input", (e) => {
    adminState.orderSearch = e.target.value;
    window.clearTimeout(orderSearchTimer);
    orderSearchTimer = window.setTimeout(loadOrders, 200);
  });

  document.getElementById("refreshOrdersBtn")?.addEventListener("click", () => {
    Promise.all([loadOrders(), loadStats()]);
  });

  document.getElementById("adminOrdersList")?.addEventListener("change", async (e) => {
    const sel = e.target.closest("[data-order-status]");
    if (!sel) return;
    const code = sel.dataset.orderStatus;
    try {
      await api(`/api/admin/orders/${encodeURIComponent(code)}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: sel.value }),
      });
      showToast(`Статус ${code} оновлено`, "success");
      loadStats();
    } catch (err) {
      showToast(err.message, "error");
      loadOrders();
    }
  });

  document.getElementById("adminOrdersList")?.addEventListener("click", async (e) => {
    const delBtn = e.target.closest("[data-delete-order]");
    if (!delBtn) return;
    const code = delBtn.dataset.deleteOrder;
    const ok = await askConfirm(
      "Видалити замовлення?",
      `Видалити замовлення ${code} з бази даних? Цю дію неможливо скасувати.`
    );
    if (!ok) return;
    try {
      await api(`/api/admin/orders/${encodeURIComponent(code)}`, { method: "DELETE" });
      showToast(`Замовлення ${code} видалено`, "success");
      await Promise.all([loadOrders(), loadStats()]);
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // Reviews moderation
  document.getElementById("refreshReviewsBtn")?.addEventListener("click", () => {
    Promise.all([loadReviews(), loadStats()]);
  });

  document.getElementById("adminReviewsList")?.addEventListener("click", async (e) => {
    const delBtn = e.target.closest("[data-delete-review]");
    if (!delBtn) return;
    const id = Number(delBtn.dataset.deleteReview);
    const ok = await askConfirm(
      "Видалити відгук?",
      "Ви впевнені, що хочете видалити цей відгук?"
    );
    if (!ok) return;
    try {
      await api(`/api/admin/reviews/${id}`, { method: "DELETE" });
      showToast("Відгук видалено", "success");
      await Promise.all([loadReviews(), loadStats()]);
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // Sync to client/menu.json
  document.getElementById("syncMenuJsonBtn")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/admin/sync-menu-json", { method: "POST" });
      showToast(`Синхронізовано ${res.total_items} страв у ${res.path}`, "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });
}

window.addEventListener("DOMContentLoaded", () => {
  initEvents();
  checkSession();
});
