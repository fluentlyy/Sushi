/**
 * Sushi Bar Berdichev — Admin Panel Frontend Application
 * Manages SQLite menu items (CRUD + drag-and-drop / arrow reordering),
 * promo codes, analytics, printable kitchen tickets, live order polling,
 * image gallery + uploads, reviews moderation, and menu.json sync.
 */

import { escapeHtml, formatDate, formatPrice, showToast } from "./ui.js";

const adminState = {
  username: "",
  authenticated: false,
  activeTab: "menu",
  activeCategory: "sets",
  menuSearch: "",
  availability: "all",
  categories: [],
  menuItems: [],
  allMenuItems: [],
  orders: [],
  orderStatusFilter: "all",
  orderSearch: "",
  promos: [],
  reviews: [],
  galleryImages: [],
  galleryLoaded: false,
  studioConfig: null,
  studioInputFile: null,
  studioInputObjectUrl: null,
  studioCustomRefFile: null,
  studioCustomRefObjectUrl: null,
  studioGalleryRefPath: "",
  studioResult: null,
  studioGenerating: false,
  draggedId: null,
  lastKnownNewOrders: null,
  pollTimer: null,
};

const ORDER_STATUS_OPTIONS = [
  { value: "new", label: "Нове" },
  { value: "confirmed", label: "Підтверджено" },
  { value: "preparing", label: "Готується" },
  { value: "delivering", label: "У кур'єра" },
  { value: "completed", label: "Виконано" },
  { value: "cancelled", label: "Скасовано" },
];

const APPLIES_LABELS = {
  all: "Усі замовлення",
  pickup: "Лише самовивіз",
  delivery: "Лише доставка",
};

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
const MODAL_IDS = ["dishModal", "promoModal", "confirmModal"];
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
  MODAL_IDS.forEach((id) => {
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
   SUBTLE NEW-ORDER CHIME
   =========================== */
function playNewOrderChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.38);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
  } catch {
    // Browser autoplay policy may block until user interacts
  }
}

/* ===========================
   AUTH & LIVE POLLING
   =========================== */
function stopPolling() {
  if (adminState.pollTimer) {
    window.clearInterval(adminState.pollTimer);
    adminState.pollTimer = null;
  }
}

function startPolling() {
  stopPolling();
  adminState.pollTimer = window.setInterval(async () => {
    if (!adminState.authenticated || document.hidden) return;
    try {
      const prevNew = adminState.lastKnownNewOrders;
      const stats = await loadStats();
      if (prevNew !== null && stats.new_orders > prevNew) {
        playNewOrderChime();
        showToast(
          `🍣 Надійшло нове замовлення! (Нових: ${stats.new_orders})`,
          "success",
          5000
        );
        const badge = document.getElementById("navNewOrdersCount");
        badge?.classList.remove("admin-nav__badge--pulse");
        void badge?.offsetWidth;
        badge?.classList.add("admin-nav__badge--pulse");
        await loadOrders();
      }
    } catch {
      // Ignore transient network hiccups
    }
  }, 20_000);
}

function showLoginScreen() {
  adminState.authenticated = false;
  stopPolling();
  document.getElementById("loginScreen").hidden = false;
  document.getElementById("adminShell").hidden = true;
}

function showAdminShell(username) {
  adminState.username = username;
  adminState.authenticated = true;
  document.getElementById("loginScreen").hidden = true;
  document.getElementById("adminShell").hidden = false;
  const userEl = document.getElementById("adminUsernameLabel");
  if (userEl) userEl.textContent = username;
  startPolling();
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
  adminState.lastKnownNewOrders = stats.new_orders;

  document.getElementById("statMenuTotal").textContent = String(stats.total_menu_items);
  document.getElementById("statMenuSub").textContent =
    `Активних: ${stats.available_menu_items} • Прихованих: ${stats.hidden_menu_items}`;
  document.getElementById("statNewOrders").textContent = String(stats.new_orders);
  document.getElementById("statOrdersTotal").textContent =
    `Сьогодні: ${stats.today_orders} • Всього: ${stats.total_orders}`;
  document.getElementById("statRevenue").textContent = formatPrice(stats.total_revenue);
  document.getElementById("statRevenueToday").textContent =
    `Сьогодні: ${formatPrice(stats.today_revenue)}`;
  document.getElementById("statRating").textContent =
    stats.total_reviews > 0 ? `${stats.average_rating.toFixed(1)} ★` : "—";
  document.getElementById("statReviewsSub").textContent =
    `Відгуків: ${stats.total_reviews} • Активних промо: ${stats.active_promos}`;

  document.getElementById("navMenuCount").textContent = String(stats.total_menu_items);
  document.getElementById("navNewOrdersCount").textContent = String(stats.new_orders);
  document.getElementById("navPromosCount").textContent = String(stats.active_promos);
  document.getElementById("navReviewsCount").textContent = String(stats.total_reviews);

  const topBar = document.getElementById("topDishesBar");
  const topList = document.getElementById("topDishesList");
  if (topBar && topList) {
    if (stats.top_dishes && stats.top_dishes.length > 0) {
      topBar.hidden = false;
      topList.innerHTML = stats.top_dishes
        .map(
          (d, idx) => `
          <span class="top-dish-chip">
            #${idx + 1} <strong>${escapeHtml(d.item_name)}</strong> (${d.total_qty} шт. • ${formatPrice(d.total_revenue)})
          </span>
        `
        )
        .join("");
    } else {
      topBar.hidden = true;
    }
  }

  return stats;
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

async function loadPromos() {
  adminState.promos = await api("/api/admin/promos");
  renderPromosList();
}

async function loadReviews() {
  adminState.reviews = await api("/api/admin/reviews");
  renderReviewsList();
}

async function loadAllMenuItems() {
  const data = await api("/api/admin/menu");
  adminState.allMenuItems = data.items || [];
  renderStudioDishSelect();
}

async function loadStudioConfig() {
  try {
    adminState.studioConfig = await api("/api/admin/photo-studio/config");
    renderStudioConfig();
  } catch (err) {
    const pill = document.getElementById("studioStatusPill");
    if (pill) {
      pill.textContent = "Помилка конфігу";
      pill.className = "studio-status-pill is-missing";
    }
    showToast(err.message, "error");
  }
}

async function loadAllAdminData() {
  await Promise.all([
    loadStats(),
    loadMenu(),
    loadAllMenuItems(),
    loadOrders(),
    loadPromos(),
    loadReviews(),
    loadStudioConfig(),
    ensureGalleryLoaded(true).then(() => renderStudioGallery()),
  ]);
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
      ? "Перетягування та ▲/▼ активні"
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
  populateGalleryFolders();
  updateGeneratedCountBadge();
}

function updateGeneratedCountBadge() {
  const badge = document.getElementById("navGeneratedCount");
  if (!badge) return;
  const count = adminState.galleryImages.filter((img) => img.is_generated || img.folder === "generated").length;
  badge.textContent = String(count);
}

function populateGalleryFolders() {
  const select = document.getElementById("galleryFolder");
  if (!select) return;
  const prev = select.value;
  const counts = new Map();
  for (const img of adminState.galleryImages) {
    counts.set(img.folder, (counts.get(img.folder) || 0) + 1);
  }
  const folders = Array.from(counts.keys()).sort((a, b) => a.localeCompare(b));
  select.innerHTML =
    `<option value="">Усі папки (${adminState.galleryImages.length})</option>` +
    folders
      .map(
        (f) =>
          `<option value="${escapeHtml(f)}">${escapeHtml(f)} (${counts.get(f)})</option>`
      )
      .join("");
  if (prev && counts.has(prev)) select.value = prev;
}

function galleryImageUrl(img) {
  const base = encodeURI(img.path);
  return img.mtime ? `${base}?v=${img.mtime}` : base;
}

function renderGallery(filter = "") {
  const grid = document.getElementById("galleryGrid");
  const currentImg = document.getElementById("dishImage")?.value.trim() || "";
  const selectedFolder = document.getElementById("galleryFolder")?.value || "";
  if (!grid) return;

  const q = filter.trim().toLowerCase();
  const list = adminState.galleryImages.filter((img) => {
    if (selectedFolder && img.folder !== selectedFolder) return false;
    if (!q) return true;
    return (
      img.path.toLowerCase().includes(q) ||
      img.folder.toLowerCase().includes(q) ||
      img.name.toLowerCase().includes(q)
    );
  });

  grid.innerHTML = list
    .map(
      (img) => `
      <button
        type="button"
        class="gallery-item${img.path === currentImg ? " is-selected" : ""}"
        data-pick-img="${escapeHtml(img.path)}"
        title="${escapeHtml(img.path)}"
      >
        <img src="${escapeHtml(galleryImageUrl(img))}" alt="${escapeHtml(img.name)}" loading="lazy" />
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
  const match = adminState.galleryImages.find((img) => img.path === path);
  if (preview) {
    preview.src = match
      ? galleryImageUrl(match)
      : path
        ? encodeURI(path)
        : "imgs/placeholder.jpg";
  }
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
   ORDERS + PRINTABLE KITCHEN TICKET
   =========================== */
function printKitchenTicket(order) {
  const win = window.open("", "_blank", "width=420,height=640");
  if (!win) {
    showToast("Дозвольте спливаючі вікна для друку чека", "error");
    return;
  }

  const timeLine = order.scheduled_time
    ? `На час: ${escapeHtml(order.scheduled_time)}`
    : "Якнайшвидше";
  const delivLine =
    order.delivery_type === "delivery"
      ? `Доставка: ${escapeHtml(order.address || "")}`
      : "Самовивіз із закладу";
  const payLine =
    order.payment_method === "cash"
      ? `Готівка${order.change_from ? ` (решта з ${order.change_from} грн)` : ""}`
      : order.payment_method === "card_online"
        ? `Карткою онлайн (${escapeHtml(order.payment_status_label || order.payment_status || "очікує оплати")})`
        : "Карткою кур'єру";

  const rowsHtml = order.items
    .map(
      (i) => `
      <tr>
        <td style="padding:4px 0">${escapeHtml(i.item_name)}</td>
        <td style="text-align:center;padding:4px 6px">×${i.quantity}</td>
        <td style="text-align:right;padding:4px 0">${i.line_total} ₴</td>
      </tr>
    `
    )
    .join("");

  win.document.write(`<!doctype html>
<html lang="uk">
<head>
  <meta charset="UTF-8" />
  <title>Чек ${escapeHtml(order.order_number)}</title>
  <style>
    body { font-family: monospace; max-width: 340px; margin: 16px auto; color: #111; font-size: 13px; line-height: 1.45; }
    h1 { font-size: 16px; text-align: center; margin: 0 0 4px; }
    .sub { text-align: center; font-size: 12px; margin-bottom: 10px; border-bottom: 1px dashed #333; padding-bottom: 8px; }
    .meta div { margin-bottom: 3px; }
    table { width: 100%; border-collapse: collapse; margin: 10px 0; border-top: 1px dashed #333; border-bottom: 1px dashed #333; }
    .tot { display: flex; justify-content: space-between; font-weight: bold; font-size: 15px; margin-top: 6px; }
    @media print { button { display: none; } }
  </style>
</head>
<body>
  <h1>SUSHI BAR BERDICHEV</h1>
  <div class="sub">Замовлення <strong>${escapeHtml(order.order_number)}</strong><br/>${escapeHtml(formatDate(order.created_at))}</div>
  <div class="meta">
    <div><strong>Клієнт:</strong> ${escapeHtml(order.customer_name)}</div>
    <div><strong>Тел:</strong> ${escapeHtml(order.phone)}</div>
    <div><strong>Отримання:</strong> ${delivLine}</div>
    <div><strong>Час:</strong> ${timeLine}</div>
    <div><strong>Оплата:</strong> ${payLine}</div>
    <div><strong>Приборів:</strong> ${order.utensils_count}</div>
    ${order.comment ? `<div><strong>Коментар:</strong> ${escapeHtml(order.comment)}</div>` : ""}
  </div>
  <table>${rowsHtml}</table>
  ${
    order.discount_amount > 0
      ? `<div style="display:flex;justify-content:space-between"><span>Промокод ${escapeHtml(order.promo_code || "")}:</span><span>−${order.discount_amount} ₴</span></div>`
      : ""
  }
  <div style="display:flex;justify-content:space-between"><span>Доставка:</span><span>${escapeHtml(order.delivery_note)}</span></div>
  <div class="tot"><span>ДО СПЛАТИ:</span><span>${order.final_total} ₴</span></div>
  <div style="text-align:center;margin-top:16px">
    <button onclick="window.print()" style="padding:8px 16px;cursor:pointer">Друкувати</button>
  </div>
  <script>window.onload = () => { window.print(); };<\/script>
</body>
</html>`);
  win.document.close();
}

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

      const timeBadge = order.scheduled_time
        ? `<span class="badge badge--new" style="margin-left:8px">🕐 На ${escapeHtml(order.scheduled_time)}</span>`
        : `<span class="badge badge--category" style="margin-left:8px">⚡ Якнайшвидше</span>`;

      const paymentLine =
        order.payment_method === "cash"
          ? `💵 Готівка${order.change_from ? ` (решта з ${order.change_from} ₴)` : ""}`
          : order.payment_method === "card_online"
            ? `💳 Карткою онлайн • ${escapeHtml(order.payment_status_label || "")}`
            : "💳 Карткою кур'єру";

      const paymentStatusBadge =
        order.payment_method === "card_online"
          ? order.payment_status === "paid"
            ? '<span class="badge badge--new" style="margin-left:6px;background:rgba(46,204,113,0.18);color:#2ecc71;border-color:rgba(46,204,113,0.4)">✓ Оплачено онлайн</span>'
            : order.payment_status === "failed"
              ? '<span class="badge badge--category" style="margin-left:6px;background:rgba(231,76,60,0.16);color:#ff6b6b;border-color:rgba(231,76,60,0.4)">✕ Помилка оплати</span>'
              : '<span class="badge badge--category" style="margin-left:6px;background:rgba(241,196,15,0.16);color:#f1c40f;border-color:rgba(241,196,15,0.4)">⏳ Очікує оплати</span>'
          : "";

      return `
        <article class="order-card" data-order-code="${escapeHtml(order.order_number)}">
          <div class="order-card__top">
            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:4px">
              <span class="order-card__code">${escapeHtml(order.order_number)}</span>
              <span style="margin-left:8px;font-size:0.8rem;color:var(--text-muted)">${escapeHtml(formatDate(order.created_at))}</span>
              ${timeBadge}
              ${paymentStatusBadge}
              ${order.telegram_sent ? '<span class="badge badge--category" style="margin-left:6px">TG ✓</span>' : ""}
            </div>
            <div style="display:flex;align-items:center;gap:8px">
              <button type="button" class="btn btn--secondary btn--sm" data-print-order="${escapeHtml(order.order_number)}" title="Друк кухонного чека">
                🖨 Друк чека
              </button>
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
              ${
                order.discount_amount > 0
                  ? `<div style="display:flex;justify-content:space-between;color:var(--success);font-size:0.84rem"><span>🎟 Промокод ${escapeHtml(order.promo_code || "")}:</span><span>−${formatPrice(order.discount_amount)}</span></div>`
                  : ""
              }
              <div style="display:flex;justify-content:space-between;padding-top:8px;margin-top:4px;border-top:1px solid var(--border)">
                <span style="color:var(--text-secondary)">${escapeHtml(order.delivery_note)}</span>
                <strong style="font-size:1rem;color:var(--accent)">До сплати: ${formatPrice(order.final_total)}</strong>
              </div>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

/* ===========================
   PROMO CODES RENDERING
   =========================== */
function renderPromosList() {
  const container = document.getElementById("adminPromosList");
  if (!container) return;

  if (adminState.promos.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-state__title">Промокодів поки немає</div>
        <p class="empty-state__text">Натисніть «+ Новий промокод», щоб створити акцію для гостей.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = adminState.promos
    .map((p) => {
      const valLabel =
        p.discount_type === "percent"
          ? `−${p.discount_value}%`
          : `−${p.discount_value} ₴`;
      const usesLabel =
        p.max_uses !== null
          ? `${p.usage_count} / ${p.max_uses}`
          : `${p.usage_count} (без ліміту)`;

      return `
        <article class="order-card">
          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px">
            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px">
              <span class="order-card__code" style="font-size:1.15rem">${escapeHtml(p.code)}</span>
              <span class="badge badge--new">${valLabel}</span>
              <span class="badge badge--category">${escapeHtml(APPLIES_LABELS[p.applies_to] || p.applies_to)}</span>
              <span style="font-size:0.82rem;color:var(--text-secondary)">від ${p.min_order_amount} ₴ • Використано: <strong>${usesLabel}</strong></span>
            </div>
            <div style="display:flex;align-items:center;gap:8px">
              <button
                type="button"
                class="pill-toggle${p.is_active ? " is-on-available" : ""}"
                data-toggle-promo="${p.id}"
              >
                ${p.is_active ? "✓ Активний" : "Вимкнений"}
              </button>
              <button
                type="button"
                class="btn btn--ghost btn--sm"
                style="color:var(--danger)"
                data-delete-promo="${p.id}"
              >
                Видалити
              </button>
            </div>
          </div>
          ${p.description ? `<p style="font-size:0.86rem;color:var(--text-secondary)">${escapeHtml(p.description)}</p>` : ""}
        </article>
      `;
    })
    .join("");
}

/* ===========================
   REVIEWS RENDERING
   =========================== */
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
   AI PHOTO STUDIO (GEMINI)
   =========================== */
function renderStudioConfig() {
  const cfg = adminState.studioConfig;
  if (!cfg) return;

  const pill = document.getElementById("studioStatusPill");
  const alertEl = document.getElementById("studioConfigAlert");
  const genBtn = document.getElementById("studioGenerateBtn");
  if (pill) {
    if (cfg.configured) {
      pill.textContent = `✓ Gemini готовий (${cfg.model})`;
      pill.className = "studio-status-pill is-ok";
    } else {
      pill.textContent = "⚠ GEMINI_API_KEY не задано";
      pill.className = "studio-status-pill is-missing";
    }
  }
  if (alertEl) alertEl.hidden = Boolean(cfg.configured);
  if (genBtn && !adminState.studioGenerating) {
    genBtn.disabled = !cfg.configured;
  }

  const presetSelect = document.getElementById("studioPreset");
  if (presetSelect && Array.isArray(cfg.presets)) {
    const prevPreset = presetSelect.value || cfg.default_preset;
    presetSelect.innerHTML = cfg.presets
      .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`)
      .join("");
    presetSelect.value = cfg.presets.some((p) => p.id === prevPreset)
      ? prevPreset
      : cfg.default_preset;
  }

  const refSelect = document.getElementById("studioRefSelect");
  if (refSelect) {
    const prevRef = adminState.studioGalleryRefPath || refSelect.value;
    const refOptions = cfg.reference_options || [];
    const refOpts = refOptions
      .map((r) => `<option value="${escapeHtml(r.path)}">${escapeHtml(r.label)}</option>`)
      .join("");
    const hasGalleryOpt =
      adminState.studioGalleryRefPath &&
      !refOptions.some((r) => r.path === adminState.studioGalleryRefPath);
    const galleryOptHtml = hasGalleryOpt
      ? `<option value="${escapeHtml(adminState.studioGalleryRefPath)}" data-gallery-ref="true">Галерея сайту: ${escapeHtml(adminState.studioGalleryRefPath)}</option>`
      : "";
    refSelect.innerHTML =
      refOpts +
      galleryOptHtml +
      `<option value="__custom__" ${adminState.studioCustomRefFile ? "" : "hidden"}>Власний завантажений еталон</option>` +
      `<option value="">Без еталонного фото</option>`;
    if (prevRef && Array.from(refSelect.options).some((o) => o.value === prevRef)) {
      refSelect.value = prevRef;
    }
  }

  applyStudioPreset(presetSelect?.value || cfg.default_preset, { onlyIfEmpty: true });
  updateStudioReferencePreview();
}

function applyStudioPreset(presetId, { onlyIfEmpty = false } = {}) {
  const cfg = adminState.studioConfig;
  if (!cfg || !Array.isArray(cfg.presets)) return;
  const preset = cfg.presets.find((p) => p.id === presetId);
  if (!preset) return;

  const promptEl = document.getElementById("studioPrompt");
  if (promptEl && (!onlyIfEmpty || !promptEl.value.trim())) {
    promptEl.value = preset.prompt || "";
  }

  const ratioEl = document.getElementById("studioAspectRatio");
  if (ratioEl && preset.aspect_ratio) {
    ratioEl.value = preset.aspect_ratio;
  }

  const refSelect = document.getElementById("studioRefSelect");
  if (
    refSelect &&
    !adminState.studioCustomRefFile &&
    !adminState.studioGalleryRefPath &&
    preset.reference_image
  ) {
    if (Array.from(refSelect.options).some((o) => o.value === preset.reference_image)) {
      refSelect.value = preset.reference_image;
    }
  }
  updateStudioReferencePreview();
}

function updateStudioReferencePreview() {
  const refSelect = document.getElementById("studioRefSelect");
  const refPreview = document.getElementById("studioRefPreview");
  const refNote = document.getElementById("studioRefNote");
  if (!refPreview) return;

  const val = refSelect?.value || "";
  if (val === "__custom__" && adminState.studioCustomRefObjectUrl) {
    refPreview.src = adminState.studioCustomRefObjectUrl;
    refPreview.hidden = false;
    if (refNote) refNote.textContent = `Власний: ${adminState.studioCustomRefFile?.name || "файл"}`;
    return;
  }

  if (val && val !== "__custom__") {
    refPreview.src = encodeURI(val);
    refPreview.hidden = false;
    if (refNote) refNote.textContent = val;
    return;
  }

  refPreview.hidden = true;
  if (refNote) refNote.textContent = "Еталонне фото вимкнено";
}

function suggestSlugFromFilename(filename) {
  return (filename || "")
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

function setStudioInputFile(file) {
  if (!file) return;
  if (adminState.studioInputObjectUrl) {
    URL.revokeObjectURL(adminState.studioInputObjectUrl);
  }
  adminState.studioInputFile = file;
  adminState.studioInputObjectUrl = URL.createObjectURL(file);

  const preview = document.getElementById("studioInputPreview");
  const empty = document.getElementById("studioDropzoneEmpty");
  const beforeImg = document.getElementById("studioBeforeImg");
  const beforeEmpty = document.getElementById("studioBeforeEmpty");
  const slugEl = document.getElementById("studioSaveSlug");
  const errEl = document.getElementById("studioError");

  if (errEl) errEl.hidden = true;
  if (preview) {
    preview.src = adminState.studioInputObjectUrl;
    preview.hidden = false;
  }
  if (empty) empty.hidden = true;
  if (beforeImg) {
    beforeImg.src = adminState.studioInputObjectUrl;
    beforeImg.hidden = false;
  }
  if (beforeEmpty) beforeEmpty.hidden = true;

  if (slugEl && !slugEl.value.trim()) {
    slugEl.value = suggestSlugFromFilename(file.name) || "studio-dish";
  }

  updateStudioActionButtons();
}

function setStudioCustomRefFile(file) {
  if (!file) return;
  if (adminState.studioCustomRefObjectUrl) {
    URL.revokeObjectURL(adminState.studioCustomRefObjectUrl);
  }
  adminState.studioCustomRefFile = file;
  adminState.studioCustomRefObjectUrl = URL.createObjectURL(file);
  adminState.studioGalleryRefPath = "";

  const refSelect = document.getElementById("studioRefSelect");
  if (refSelect) {
    const customOpt = Array.from(refSelect.options).find((o) => o.value === "__custom__");
    if (customOpt) customOpt.hidden = false;
    refSelect.value = "__custom__";
  }
  updateStudioReferencePreview();
  renderStudioRefGallery(document.getElementById("studioRefGallerySearch")?.value || "");
}

function populateStudioRefGalleryFolders() {
  const select = document.getElementById("studioRefGalleryFolder");
  if (!select) return;
  const prev = select.value;
  const counts = new Map();
  for (const img of adminState.galleryImages) {
    counts.set(img.folder, (counts.get(img.folder) || 0) + 1);
  }
  const folders = Array.from(counts.keys()).sort((a, b) => a.localeCompare(b));
  select.innerHTML =
    `<option value="">Усі папки (${adminState.galleryImages.length})</option>` +
    folders
      .map(
        (f) =>
          `<option value="${escapeHtml(f)}">${escapeHtml(f)} (${counts.get(f)})</option>`
      )
      .join("");
  if (prev && counts.has(prev)) select.value = prev;
}

function renderStudioRefGallery(filter = "") {
  const grid = document.getElementById("studioRefGalleryGrid");
  const currentRef = document.getElementById("studioRefSelect")?.value || "";
  const selectedFolder = document.getElementById("studioRefGalleryFolder")?.value || "";
  if (!grid) return;

  const q = filter.trim().toLowerCase();
  const list = adminState.galleryImages.filter((img) => {
    if (selectedFolder && img.folder !== selectedFolder) return false;
    if (!q) return true;
    return (
      img.path.toLowerCase().includes(q) ||
      img.folder.toLowerCase().includes(q) ||
      img.name.toLowerCase().includes(q)
    );
  });

  if (list.length === 0) {
    grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:18px;font-size:0.82rem;color:var(--text-muted)">Нічого не знайдено.</div>`;
    return;
  }

  grid.innerHTML = list
    .map(
      (img) => `
      <button
        type="button"
        class="gallery-item${img.path === currentRef ? " is-selected" : ""}"
        data-pick-ref-img="${escapeHtml(img.path)}"
        title="${escapeHtml(img.path)}"
      >
        <img src="${escapeHtml(galleryImageUrl(img))}" alt="${escapeHtml(img.name)}" loading="lazy" />
        <span>${escapeHtml(img.name)}</span>
      </button>
    `
    )
    .join("");
}

function setStudioGalleryReference(path) {
  if (!path) return;
  if (adminState.studioCustomRefObjectUrl) {
    URL.revokeObjectURL(adminState.studioCustomRefObjectUrl);
    adminState.studioCustomRefObjectUrl = null;
  }
  adminState.studioCustomRefFile = null;
  adminState.studioGalleryRefPath = path;

  const refSelect = document.getElementById("studioRefSelect");
  if (refSelect) {
    let existing = Array.from(refSelect.options).find((o) => o.value === path);
    if (!existing) {
      let galleryOpt = refSelect.querySelector('option[data-gallery-ref="true"]');
      if (!galleryOpt) {
        galleryOpt = document.createElement("option");
        galleryOpt.dataset.galleryRef = "true";
        const customOpt = Array.from(refSelect.options).find((o) => o.value === "__custom__");
        refSelect.insertBefore(galleryOpt, customOpt || null);
      }
      galleryOpt.value = path;
      galleryOpt.textContent = `Галерея сайту: ${path}`;
      existing = galleryOpt;
    }
    const customOpt = Array.from(refSelect.options).find((o) => o.value === "__custom__");
    if (customOpt) customOpt.hidden = true;
    refSelect.value = path;
  }

  updateStudioReferencePreview();
  renderStudioRefGallery(document.getElementById("studioRefGallerySearch")?.value || "");
  const drawer = document.getElementById("studioRefGalleryDrawer");
  if (drawer) drawer.hidden = true;
  showToast(`Обрано еталон з галереї: ${path}`, "success", 2000);
}

function renderStudioDishSelect() {
  const select = document.getElementById("studioAssignDishSelect");
  if (!select) return;
  const prev = select.value;
  const items = adminState.allMenuItems || [];
  const options = items
    .map((item) => {
      const missingTag = item.image === "imgs/placeholder.jpg" ? " [без фото]" : "";
      return `<option value="${item.id}">${escapeHtml(item.name)} (#${item.id} • ${escapeHtml(item.category_label)})${missingTag}</option>`;
    })
    .join("");
  select.innerHTML = `<option value="">— Не призначати зараз —</option>${options}`;
  if (prev && items.some((i) => String(i.id) === prev)) {
    select.value = prev;
  }
  updateStudioActionButtons();
}

function updateStudioActionButtons() {
  const hasResult = Boolean(adminState.studioResult?.image_base64);
  const hasDish = Boolean(document.getElementById("studioAssignDishSelect")?.value);
  const saveBtn = document.getElementById("studioSaveBtn");
  const saveAssignBtn = document.getElementById("studioSaveAssignBtn");
  const regenBtn = document.getElementById("studioRegenerateBtn");
  const genBtn = document.getElementById("studioGenerateBtn");

  if (saveBtn) saveBtn.disabled = !hasResult || adminState.studioGenerating;
  if (saveAssignBtn) saveAssignBtn.disabled = !hasResult || !hasDish || adminState.studioGenerating;
  if (regenBtn) regenBtn.disabled = !adminState.studioInputFile || adminState.studioGenerating;
  if (genBtn) {
    const configured = Boolean(adminState.studioConfig?.configured);
    genBtn.disabled = adminState.studioGenerating || (adminState.studioConfig !== null && !configured);
    genBtn.textContent = adminState.studioGenerating
      ? "Генерація через Gemini..."
      : "✨ Згенерувати студійне фото";
  }
}

async function runStudioGenerate() {
  const errEl = document.getElementById("studioError");
  const overlay = document.getElementById("studioLoadingOverlay");
  const afterImg = document.getElementById("studioAfterImg");
  const afterEmpty = document.getElementById("studioAfterEmpty");
  const noteEl = document.getElementById("studioModelNote");
  if (errEl) errEl.hidden = true;

  if (!adminState.studioInputFile) {
    if (errEl) {
      errEl.textContent = "Спочатку завантажте вхідне фото страви.";
      errEl.hidden = false;
    }
    return;
  }

  const preset = document.getElementById("studioPreset")?.value || "single_roll";
  const aspectRatio = document.getElementById("studioAspectRatio")?.value || "3:2";
  const prompt = document.getElementById("studioPrompt")?.value.trim() || "";
  const extraNotes = document.getElementById("studioExtraNotes")?.value.trim() || "";
  const refVal = document.getElementById("studioRefSelect")?.value || "";

  if (!prompt && preset === "custom") {
    if (errEl) {
      errEl.textContent = "Для власного режиму введіть інструкцію редагування.";
      errEl.hidden = false;
    }
    return;
  }

  const formData = new FormData();
  formData.append("file", adminState.studioInputFile);
  formData.append("preset", preset);
  formData.append("prompt", prompt);
  formData.append("extra_notes", extraNotes);
  formData.append("aspect_ratio", aspectRatio);
  if (refVal === "__custom__" && adminState.studioCustomRefFile) {
    formData.append("reference_file", adminState.studioCustomRefFile);
  } else if (refVal && refVal !== "__custom__") {
    formData.append("reference_path", refVal);
  }

  adminState.studioGenerating = true;
  if (overlay) overlay.hidden = false;
  if (noteEl) noteEl.hidden = true;
  updateStudioActionButtons();

  try {
    const res = await api("/api/admin/photo-studio/generate", {
      method: "POST",
      body: formData,
    });
    adminState.studioResult = res;
    if (afterImg) {
      afterImg.src = res.data_url;
      afterImg.hidden = false;
    }
    if (afterEmpty) afterEmpty.hidden = true;
    if (noteEl && res.note) {
      noteEl.textContent = res.note;
      noteEl.hidden = false;
    }
    showToast("Фото згенеровано! Перевірте та збережіть у галерею.", "success");
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
    showToast(err.message, "error");
  } finally {
    adminState.studioGenerating = false;
    if (overlay) overlay.hidden = true;
    updateStudioActionButtons();
  }
}

async function saveStudioResult(assignDishId = null) {
  if (!adminState.studioResult?.image_base64) return;
  const errEl = document.getElementById("studioError");
  const saveBtn = document.getElementById("studioSaveBtn");
  const saveAssignBtn = document.getElementById("studioSaveAssignBtn");
  if (errEl) errEl.hidden = true;

  const slug = document.getElementById("studioSaveSlug")?.value.trim() || "studio-dish";
  const payload = {
    image_base64: adminState.studioResult.image_base64,
    mime_type: adminState.studioResult.mime_type || "image/jpeg",
    slug,
  };
  if (assignDishId) payload.assign_dish_id = Number(assignDishId);

  if (saveBtn) saveBtn.disabled = true;
  if (saveAssignBtn) saveAssignBtn.disabled = true;
  try {
    const res = await api("/api/admin/photo-studio/save", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    await ensureGalleryLoaded(true);
    renderStudioGallery();
    if (res.assigned_dish_id) {
      await Promise.all([loadMenu(), loadAllMenuItems(), loadStats()]);
      showToast(`Збережено (${res.name}) і призначено страві #${res.assigned_dish_id}`, "success");
    } else {
      showToast(`Збережено в галерею: ${res.path}`, "success");
    }
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
    showToast(err.message, "error");
  } finally {
    updateStudioActionButtons();
  }
}

function renderStudioGallery() {
  const grid = document.getElementById("studioGalleryGrid");
  if (!grid) return;

  const generated = adminState.galleryImages
    .filter((img) => img.is_generated || img.folder === "generated")
    .slice()
    .sort((a, b) => (b.mtime || 0) - (a.mtime || 0));

  updateGeneratedCountBadge();

  if (generated.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1">
        <div class="empty-state__title">Згенерованих фото поки немає</div>
        <p class="empty-state__text">Створіть перше студійне фото вище та натисніть «Зберегти в галерею».</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = generated
    .map((img) => {
      const assigned = (adminState.allMenuItems || []).filter((item) => item.image === img.path);
      const assignedText =
        assigned.length > 0
          ? `Використовується: ${assigned.map((a) => `#${a.id} ${a.name}`).join(", ")}`
          : "Не призначено жодній страві";
      return `
        <article class="studio-gallery-card">
          <img src="${escapeHtml(galleryImageUrl(img))}" alt="${escapeHtml(img.name)}" class="studio-gallery-card__img" loading="lazy" />
          <div class="studio-gallery-card__body">
            <div class="studio-gallery-card__name" title="${escapeHtml(img.path)}">${escapeHtml(img.name)}</div>
            <div class="studio-gallery-card__meta" title="${escapeHtml(assignedText)}">${escapeHtml(assignedText)}</div>
            <div class="studio-gallery-card__actions">
              <button type="button" class="btn btn--secondary btn--sm" data-studio-copy="${escapeHtml(img.path)}">
                Копіювати шлях
              </button>
              <button type="button" class="btn btn--primary btn--sm" data-studio-assign="${escapeHtml(img.path)}">
                Призначити
              </button>
              <button type="button" class="btn btn--ghost btn--sm" style="color:var(--danger)" data-studio-delete="${escapeHtml(img.name)}">
                ✕
              </button>
            </div>
          </div>
        </article>
      `;
    })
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
      ["menu", "orders", "promos", "reviews", "photo-studio", "tools"].forEach((tab) => {
        const panel = document.getElementById(`tab-${tab}`);
        if (panel) panel.hidden = tab !== adminState.activeTab;
      });
      if (adminState.activeTab === "photo-studio") {
        if (!adminState.studioConfig) loadStudioConfig();
        ensureGalleryLoaded(true).then(() => renderStudioGallery());
        if (adminState.allMenuItems.length === 0) loadAllMenuItems();
      }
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

  // Menu table actions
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

  // Drag-and-Drop reordering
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

  // Dish Modal & Promo Modal close controls
  document.getElementById("addDishBtn")?.addEventListener("click", () => openDishModal(null));
  document.getElementById("closeDishModal")?.addEventListener("click", closeAdminModals);
  document.getElementById("cancelDishBtn")?.addEventListener("click", closeAdminModals);

  document.getElementById("addPromoBtn")?.addEventListener("click", () => {
    document.getElementById("promoForm")?.reset();
    document.getElementById("promoFormError").hidden = true;
    openAdminModal("promoModal");
  });
  document.getElementById("closePromoModal")?.addEventListener("click", closeAdminModals);
  document.getElementById("cancelPromoBtn")?.addEventListener("click", closeAdminModals);

  adminBackdrop?.addEventListener("click", closeAdminModals);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && activeModalId) closeAdminModals();
  });

  // Image preview & Gallery
  document.getElementById("dishImage")?.addEventListener("input", (e) => {
    const preview = document.getElementById("dishImagePreview");
    if (preview) preview.src = e.target.value.trim() || "imgs/placeholder.jpg";
  });

  document.getElementById("toggleGalleryBtn")?.addEventListener("click", async () => {
    const drawer = document.getElementById("galleryDrawer");
    if (!drawer) return;
    if (drawer.hidden) {
      await ensureGalleryLoaded(true);
      renderGallery(document.getElementById("gallerySearch")?.value || "");
      drawer.hidden = false;
    } else {
      drawer.hidden = true;
    }
  });

  document.getElementById("galleryFolder")?.addEventListener("change", () => {
    renderGallery(document.getElementById("gallerySearch")?.value || "");
  });

  document.getElementById("gallerySearch")?.addEventListener("input", (e) => {
    renderGallery(e.target.value);
  });

  document.getElementById("galleryGrid")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pick-img]");
    if (!btn) return;
    setSelectedImage(btn.dataset.pickImg);
  });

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

  // Save dish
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

  // Promo Codes create, toggle, delete
  document.getElementById("promoForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("promoFormError");
    const saveBtn = document.getElementById("savePromoBtn");
    errEl.hidden = true;

    const maxRaw = document.getElementById("promoMaxUses").value.trim();
    const payload = {
      code: document.getElementById("promoCodeInput").value.trim().toUpperCase(),
      description: document.getElementById("promoDescription").value.trim(),
      discount_type: document.getElementById("promoDiscountType").value,
      discount_value: parseInt(document.getElementById("promoDiscountVal").value, 10),
      min_order_amount: parseInt(document.getElementById("promoMinOrder").value || "0", 10),
      applies_to: document.getElementById("promoAppliesTo").value,
      max_uses: maxRaw ? parseInt(maxRaw, 10) : null,
      is_active: true,
    };

    saveBtn.disabled = true;
    try {
      await api("/api/admin/promos", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      closeAdminModals();
      showToast(`Промокод ${payload.code} створено`, "success");
      await Promise.all([loadPromos(), loadStats()]);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      saveBtn.disabled = false;
    }
  });

  document.getElementById("adminPromosList")?.addEventListener("click", async (e) => {
    const toggleBtn = e.target.closest("[data-toggle-promo]");
    if (toggleBtn) {
      const id = Number(toggleBtn.dataset.togglePromo);
      const promo = adminState.promos.find((p) => p.id === id);
      if (!promo) return;
      try {
        await api(`/api/admin/promos/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ is_active: !promo.is_active }),
        });
        showToast("Статус промокоду оновлено", "success");
        await Promise.all([loadPromos(), loadStats()]);
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }

    const delBtn = e.target.closest("[data-delete-promo]");
    if (delBtn) {
      const id = Number(delBtn.dataset.deletePromo);
      const promo = adminState.promos.find((p) => p.id === id);
      if (!promo) return;
      const ok = await askConfirm(
        "Видалити промокод?",
        `Видалити промокод «${promo.code}» назавжди?`
      );
      if (!ok) return;
      try {
        await api(`/api/admin/promos/${id}`, { method: "DELETE" });
        showToast("Промокод видалено", "success");
        await Promise.all([loadPromos(), loadStats()]);
      } catch (err) {
        showToast(err.message, "error");
      }
    }
  });

  // Orders filters, print, status change, delete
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
    const printBtn = e.target.closest("[data-print-order]");
    if (printBtn) {
      const order = adminState.orders.find(
        (o) => o.order_number === printBtn.dataset.printOrder
      );
      if (order) printKitchenTicket(order);
      return;
    }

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

  // Sync to frontend/menu.json
  document.getElementById("syncMenuJsonBtn")?.addEventListener("click", async () => {
    try {
      const res = await api("/api/admin/sync-menu-json", { method: "POST" });
      showToast(`Синхронізовано ${res.total_items} страв у ${res.path}`, "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // AI Photo Studio events
  const dropzone = document.getElementById("studioDropzone");
  const inputFileEl = document.getElementById("studioInputFile");
  dropzone?.addEventListener("click", () => inputFileEl?.click());
  dropzone?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      inputFileEl?.click();
    }
  });
  dropzone?.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzone.classList.add("is-dragover");
  });
  dropzone?.addEventListener("dragleave", () => {
    dropzone.classList.remove("is-dragover");
  });
  dropzone?.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("is-dragover");
    const file = e.dataTransfer?.files?.[0];
    if (file) setStudioInputFile(file);
  });
  inputFileEl?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (file) setStudioInputFile(file);
  });

  document.getElementById("studioRefSelect")?.addEventListener("change", (e) => {
    const val = e.target.value;
    if (val !== "__custom__") {
      if (adminState.studioCustomRefObjectUrl) {
        URL.revokeObjectURL(adminState.studioCustomRefObjectUrl);
        adminState.studioCustomRefObjectUrl = null;
      }
      adminState.studioCustomRefFile = null;
      const customOpt = Array.from(e.target.options).find((o) => o.value === "__custom__");
      if (customOpt) customOpt.hidden = true;
      const selectedOpt = e.target.selectedOptions?.[0];
      adminState.studioGalleryRefPath = selectedOpt?.dataset?.galleryRef === "true" ? val : "";
    }
    updateStudioReferencePreview();
    renderStudioRefGallery(document.getElementById("studioRefGallerySearch")?.value || "");
  });

  document.getElementById("toggleStudioRefGalleryBtn")?.addEventListener("click", async () => {
    const drawer = document.getElementById("studioRefGalleryDrawer");
    if (!drawer) return;
    if (drawer.hidden) {
      await ensureGalleryLoaded(true);
      populateStudioRefGalleryFolders();
      renderStudioRefGallery(document.getElementById("studioRefGallerySearch")?.value || "");
      drawer.hidden = false;
    } else {
      drawer.hidden = true;
    }
  });

  document.getElementById("studioRefGalleryFolder")?.addEventListener("change", () => {
    renderStudioRefGallery(document.getElementById("studioRefGallerySearch")?.value || "");
  });

  document.getElementById("studioRefGallerySearch")?.addEventListener("input", (e) => {
    renderStudioRefGallery(e.target.value);
  });

  document.getElementById("studioRefGalleryGrid")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pick-ref-img]");
    if (!btn) return;
    setStudioGalleryReference(btn.dataset.pickRefImg);
  });

  document.getElementById("studioRefFile")?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (file) setStudioCustomRefFile(file);
    e.target.value = "";
  });

  document.getElementById("studioPreset")?.addEventListener("change", (e) => {
    applyStudioPreset(e.target.value, { onlyIfEmpty: false });
  });

  document.getElementById("studioAssignDishSelect")?.addEventListener("change", () => {
    updateStudioActionButtons();
  });

  document.getElementById("studioGenerateBtn")?.addEventListener("click", runStudioGenerate);
  document.getElementById("studioRegenerateBtn")?.addEventListener("click", runStudioGenerate);
  document.getElementById("studioSaveBtn")?.addEventListener("click", () => saveStudioResult(null));
  document.getElementById("studioSaveAssignBtn")?.addEventListener("click", () => {
    const dishId = document.getElementById("studioAssignDishSelect")?.value;
    if (!dishId) {
      showToast("Оберіть страву зі списку", "error");
      return;
    }
    saveStudioResult(dishId);
  });

  document.getElementById("refreshStudioGalleryBtn")?.addEventListener("click", async () => {
    await Promise.all([ensureGalleryLoaded(true), loadAllMenuItems()]);
    renderStudioGallery();
    showToast("Галерею оновлено", "success", 1500);
  });

  document.getElementById("studioGalleryGrid")?.addEventListener("click", async (e) => {
    const copyBtn = e.target.closest("[data-studio-copy]");
    if (copyBtn) {
      const path = copyBtn.dataset.studioCopy;
      try {
        await navigator.clipboard.writeText(path);
        showToast(`Скопійовано: ${path}`, "success", 1800);
      } catch {
        showToast(path, "default", 2500);
      }
      return;
    }

    const assignBtn = e.target.closest("[data-studio-assign]");
    if (assignBtn) {
      const path = assignBtn.dataset.studioAssign;
      const dishId = document.getElementById("studioAssignDishSelect")?.value;
      if (!dishId) {
        showToast("Спочатку оберіть страву у полі «Призначити страві» вище", "error");
        return;
      }
      try {
        await api(`/api/admin/menu/${dishId}`, {
          method: "PATCH",
          body: JSON.stringify({ image: path }),
        });
        await Promise.all([loadMenu(), loadAllMenuItems(), loadStats()]);
        renderStudioGallery();
        showToast(`Фото призначено страві #${dishId}`, "success");
      } catch (err) {
        showToast(err.message, "error");
      }
      return;
    }

    const delBtn = e.target.closest("[data-studio-delete]");
    if (delBtn) {
      const filename = delBtn.dataset.studioDelete;
      const ok = await askConfirm(
        "Видалити згенероване фото?",
        `Видалити файл «${filename}» із галереї назавжди?`
      );
      if (!ok) return;
      try {
        await api(`/api/admin/images/generated/${encodeURIComponent(filename)}`, {
          method: "DELETE",
        });
        await ensureGalleryLoaded(true);
        renderStudioGallery();
        showToast("Фото видалено", "success");
      } catch (err) {
        showToast(err.message, "error");
      }
    }
  });
}

window.addEventListener("DOMContentLoaded", () => {
  initEvents();
  checkSession();
});
