/**
 * Menu rendering, category navigation, live search, ingredient tags, sorting,
 * pagination, and Product Detail modal.
 */

import {
  addToCart,
  getCartItemQuantity,
  getItemById,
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

const PAGE_SIZE = 12;

const TAG_KEYWORDS = {
  salmon: ["лосос", "сяке"],
  eel: ["вугор", "вугр", "унагі"],
  shrimp: ["кревет", "ебі"],
  tuna: ["тунец", "тунц", "магуро"],
  spicy: ["спайс", "чілі"],
};

const CATEGORY_TITLES = {
  new: "Новинки",
  all: "Усе меню",
  sets: "Сети",
  rolls: "Роли",
  philadelfii: "Філадельфії",
  hot: "Гарячі роли",
  sushi: "Суші",
  "soupes-salades": "Гаряче та салати",
  drinks: "Напої",
  extra: "Доповнення",
};

function getFilteredItems() {
  let items = [...store.allItems];

  const hasSearch = Boolean(store.searchQuery.trim());
  const hasSearchOrTag = Boolean(hasSearch || store.activeTag);

  if (hasSearch) {
    // Search across the entire catalog so customers always find dishes regardless of active tab
  } else if (store.activeCategory === "new" && !hasSearchOrTag) {
    items = items.filter((item) => item.is_new);
  } else if (
    store.activeCategory !== "all" &&
    store.activeCategory !== "new"
  ) {
    items = items.filter((item) => item.category === store.activeCategory);
  }

  if (store.activeTag && TAG_KEYWORDS[store.activeTag]) {
    const kws = TAG_KEYWORDS[store.activeTag];
    items = items.filter((item) => {
      const hay = `${item.name} ${item.description}`.toLowerCase();
      return kws.some((kw) => hay.includes(kw));
    });
  }

  if (store.searchQuery.trim()) {
    const q = store.searchQuery.trim().toLowerCase();
    items = items.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
    );
  }

  if (store.sortBy === "price_asc") {
    items.sort((a, b) => a.price - b.price || a.id - b.id);
  } else if (store.sortBy === "price_desc") {
    items.sort((a, b) => b.price - a.price || a.id - b.id);
  } else if (store.sortBy === "weight_desc") {
    items.sort((a, b) => b.weight - a.weight || a.id - b.id);
  }

  return items;
}

export function renderCategoryNav() {
  const nav = document.getElementById("categoryNav");
  if (!nav) return;

  const newCount = store.allItems.filter((i) => i.is_new).length;
  const tabs = [
    { slug: "new", label: "Новинки", count: newCount },
    ...store.categories.map((c) => ({
      slug: c.slug,
      label: c.label,
      count: c.count,
    })),
    { slug: "all", label: "Усе меню", count: store.allItems.length },
  ];

  nav.innerHTML = tabs
    .map((tab) => {
      const active = tab.slug === store.activeCategory ? " is-active" : "";
      return `
        <a
          href="?category=${encodeURIComponent(tab.slug)}"
          class="cat-pill${active}"
          data-category="${escapeHtml(tab.slug)}"
          ${active ? 'aria-current="page"' : ""}
        >
          <span>${escapeHtml(tab.label)}</span>
          <span class="cat-pill__count">${tab.count}</span>
        </a>
      `;
    })
    .join("");
}

function renderCardAction(item) {
  const qty = getCartItemQuantity(item.id);
  if (qty > 0) {
    return `
      <div class="qty-stepper" data-stepper="${item.id}">
        <button type="button" class="qty-stepper__btn" data-qty-delta="-1" data-id="${item.id}" aria-label="Зменшити кількість">−</button>
        <span class="qty-stepper__val">${qty}</span>
        <button type="button" class="qty-stepper__btn" data-qty-delta="1" data-id="${item.id}" aria-label="Збільшити кількість">+</button>
      </div>
    `;
  }
  return `
    <button type="button" class="btn btn--primary btn--sm" data-add-id="${item.id}">
      В кошик
    </button>
  `;
}

export function renderMenuGrid() {
  const grid = document.getElementById("menuGrid");
  const titleEl = document.getElementById("menuTitle");
  const countEl = document.getElementById("menuCount");
  const paginationEl = document.getElementById("menuPagination");
  if (!grid) return;

  const items = getFilteredItems();

  if (titleEl) {
    if (store.searchQuery.trim()) {
      titleEl.textContent = `Пошук: «${store.searchQuery.trim()}»`;
    } else {
      titleEl.textContent =
        CATEGORY_TITLES[store.activeCategory] || store.activeCategory;
    }
  }

  if (countEl) {
    countEl.textContent = `${items.length} страв`;
  }

  if (items.length === 0) {
    grid.innerHTML = `
      <li class="empty-state">
        <div class="empty-state__title">Нічого не знайдено</div>
        <p class="empty-state__text">
          Спробуйте змінити пошуковий запит або скинути фільтри.
        </p>
        <button type="button" class="btn btn--secondary btn--sm" id="resetFiltersBtn">
          Скинути фільтри
        </button>
      </li>
    `;
    if (paginationEl) paginationEl.innerHTML = "";
    const resetBtn = document.getElementById("resetFiltersBtn");
    if (resetBtn) {
      resetBtn.addEventListener("click", resetFilters);
    }
    return;
  }

  const visibleItems = items.slice(0, store.visibleLimit);

  grid.innerHTML = visibleItems
    .map((item) => {
      const unit = item.unit || "г";
      const safeImg = escapeHtml(item.image);
      const safeName = escapeHtml(item.name);
      const safeDesc = escapeHtml(item.description);
      return `
        <li class="dish-card" data-card-id="${item.id}">
          <div class="dish-card__media is-loading" data-open-id="${item.id}">
            <img
              src="${safeImg}"
              alt="${safeName}"
              class="dish-card__img"
              loading="lazy"
              decoding="async"
            />
            <div class="dish-card__badges">
              ${item.is_new ? '<span class="badge badge--new">Новинка</span>' : ""}
            </div>
          </div>
          <div class="dish-card__body">
            <div class="dish-card__top">
              <h3 class="dish-card__name" data-open-id="${item.id}">${safeName}</h3>
              <span class="dish-card__weight">${item.weight} ${escapeHtml(unit)}</span>
            </div>
            <p class="dish-card__desc" data-open-id="${item.id}">${safeDesc}</p>
            <div class="dish-card__footer">
              <div class="dish-card__price">${item.price} <span>₴</span></div>
              <div class="dish-card__action" data-action-slot="${item.id}">
                ${renderCardAction(item)}
              </div>
            </div>
          </div>
        </li>
      `;
    })
    .join("");

  // Attach image load / error handlers cleanly
  grid.querySelectorAll(".dish-card__img").forEach((img) => {
    const media = img.closest(".dish-card__media");
    const done = () => media && media.classList.remove("is-loading");
    if (img.complete) {
      done();
    } else {
      img.addEventListener("load", done, { once: true });
      img.addEventListener(
        "error",
        () => {
          if (!img.src.endsWith("imgs/placeholder.jpg")) {
            img.src = "imgs/placeholder.jpg";
          }
          done();
        },
        { once: true }
      );
    }
  });

  // Pagination controls
  if (paginationEl) {
    const remaining = items.length - visibleItems.length;
    if (remaining > 0) {
      const nextStep = Math.min(PAGE_SIZE, remaining);
      paginationEl.innerHTML = `
        <button type="button" class="btn btn--secondary" id="loadMoreBtn">
          Показати ще (${nextStep} із ${remaining})
        </button>
        ${
          remaining > PAGE_SIZE
            ? `<button type="button" class="btn btn--ghost" id="showAllBtn">Показати всі (${items.length})</button>`
            : ""
        }
      `;
      document.getElementById("loadMoreBtn")?.addEventListener("click", () => {
        store.visibleLimit += PAGE_SIZE;
        renderMenuGrid();
      });
      document.getElementById("showAllBtn")?.addEventListener("click", () => {
        store.visibleLimit = items.length;
        renderMenuGrid();
      });
    } else {
      paginationEl.innerHTML = "";
    }
  }
}

function syncCardButtons() {
  document.querySelectorAll("[data-action-slot]").forEach((slot) => {
    const id = Number(slot.dataset.actionSlot);
    const item = getItemById(id);
    if (item) {
      slot.innerHTML = renderCardAction(item);
    }
  });
}

export function selectCategory(category, { pushHistory = true, scrollToMenu = false } = {}) {
  const validCategories = new Set([
    "new",
    "all",
    ...store.categories.map((c) => c.slug),
  ]);
  store.activeCategory = validCategories.has(category) ? category : "new";
  store.visibleLimit = PAGE_SIZE;

  if (pushHistory) {
    const url = new URL(window.location.href);
    if (store.activeCategory === "new") {
      url.searchParams.delete("category");
    } else {
      url.searchParams.set("category", store.activeCategory);
    }
    window.history.pushState({ category: store.activeCategory }, "", url);
  }

  renderCategoryNav();
  renderMenuGrid();

  if (scrollToMenu) {
    document.getElementById("menu")?.scrollIntoView({ behavior: "smooth" });
  }
}

function resetFilters() {
  store.searchQuery = "";
  store.activeTag = "";
  store.sortBy = "default";
  store.activeCategory = "all";
  store.visibleLimit = PAGE_SIZE;

  const searchInput = document.getElementById("menuSearch");
  const clearBtn = document.getElementById("clearSearchBtn");
  const sortSelect = document.getElementById("menuSort");
  if (searchInput) searchInput.value = "";
  if (clearBtn) clearBtn.hidden = true;
  if (sortSelect) sortSelect.value = "default";

  document.querySelectorAll("#tagFilters .chip").forEach((chip) => {
    chip.classList.toggle("is-active", chip.dataset.tag === "");
  });

  renderCategoryNav();
  renderMenuGrid();
}

export function openProductModal(itemId) {
  const item = getItemById(itemId);
  if (!item) return;

  const body = document.getElementById("productModalBody");
  const catBadge = document.getElementById("productModalCategory");
  if (!body) return;

  if (catBadge) {
    catBadge.textContent = item.category_label || CATEGORY_TITLES[item.category] || "Меню";
  }

  let modalQty = 1;
  const unit = item.unit || "г";

  body.innerHTML = `
    <div class="product-modal-grid">
      <div class="product-modal__img-wrap">
        <img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" />
      </div>
      <div class="product-modal__info">
        ${item.is_new ? '<span class="badge badge--new" style="align-self:flex-start">Новинка</span>' : ""}
        <h2 class="product-modal__title" id="productModalTitle">${escapeHtml(item.name)}</h2>
        <div class="product-modal__meta">
          <span>Вага / об'єм: <strong>${item.weight} ${escapeHtml(unit)}</strong></span>
        </div>
        <p class="product-modal__desc">
          <strong>Склад:</strong> ${escapeHtml(item.description)}
        </p>
        <div class="product-modal__buy">
          <span class="product-modal__price" id="modalTotalPrice">${formatPrice(item.price)}</span>
          <div class="qty-stepper">
            <button type="button" class="qty-stepper__btn" id="modalQtyMinus" aria-label="Зменшити кількість">−</button>
            <span class="qty-stepper__val" id="modalQtyVal">1</span>
            <button type="button" class="qty-stepper__btn" id="modalQtyPlus" aria-label="Збільшити кількість">+</button>
          </div>
        </div>
        <button type="button" class="btn btn--primary btn--full" id="modalAddCartBtn">
          Додати в кошик • ${formatPrice(item.price)}
        </button>
      </div>
    </div>
  `;

  const img = body.querySelector("img");
  img?.addEventListener(
    "error",
    () => {
      if (!img.src.endsWith("imgs/placeholder.jpg")) {
        img.src = "imgs/placeholder.jpg";
      }
    },
    { once: true }
  );

  const qtyValEl = document.getElementById("modalQtyVal");
  const totalEl = document.getElementById("modalTotalPrice");
  const addBtn = document.getElementById("modalAddCartBtn");

  function syncModalQty() {
    if (qtyValEl) qtyValEl.textContent = String(modalQty);
    const total = item.price * modalQty;
    if (totalEl) totalEl.textContent = formatPrice(total);
    if (addBtn) addBtn.textContent = `Додати в кошик • ${formatPrice(total)}`;
  }

  document.getElementById("modalQtyMinus")?.addEventListener("click", () => {
    if (modalQty > 1) {
      modalQty -= 1;
      syncModalQty();
    }
  });

  document.getElementById("modalQtyPlus")?.addEventListener("click", () => {
    if (modalQty < 50) {
      modalQty += 1;
      syncModalQty();
    }
  });

  addBtn?.addEventListener("click", () => {
    addToCart(item, modalQty);
    closeAllOverlays();
    showToast(`«${item.name}» додано в кошик`, "success");
  });

  openOverlay("productModal");
}

export function initMenuEvents() {
  const categoryNav = document.getElementById("categoryNav");
  const menuGrid = document.getElementById("menuGrid");
  const searchInput = document.getElementById("menuSearch");
  const clearSearchBtn = document.getElementById("clearSearchBtn");
  const sortSelect = document.getElementById("menuSort");
  const tagFilters = document.getElementById("tagFilters");
  const closeModalBtn = document.getElementById("closeProductModal");
  const heroSetsBtn = document.getElementById("heroSetsBtn");
  const heroShowcaseCard = document.getElementById("heroShowcaseCard");

  categoryNav?.addEventListener("click", (event) => {
    const link = event.target.closest("a[data-category]");
    if (!link) return;
    event.preventDefault();
    selectCategory(link.dataset.category, { scrollToMenu: true });
  });

  menuGrid?.addEventListener("click", (event) => {
    const addBtn = event.target.closest("[data-add-id]");
    if (addBtn) {
      const item = getItemById(addBtn.dataset.addId);
      if (item) {
        addToCart(item, 1);
        showToast(`«${item.name}» додано в кошик`, "success");
      }
      return;
    }

    const qtyBtn = event.target.closest("[data-qty-delta]");
    if (qtyBtn) {
      const delta = Number(qtyBtn.dataset.qtyDelta);
      updateCartQuantity(qtyBtn.dataset.id, delta);
      return;
    }

    const openTrigger = event.target.closest("[data-open-id]");
    if (openTrigger) {
      openProductModal(openTrigger.dataset.openId);
    }
  });

  let searchTimer = null;
  searchInput?.addEventListener("input", () => {
    const val = searchInput.value;
    if (clearSearchBtn) clearSearchBtn.hidden = !val;
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      store.searchQuery = val;
      store.visibleLimit = PAGE_SIZE;
      renderMenuGrid();
    }, 180);
  });

  clearSearchBtn?.addEventListener("click", () => {
    if (searchInput) searchInput.value = "";
    clearSearchBtn.hidden = true;
    store.searchQuery = "";
    store.visibleLimit = PAGE_SIZE;
    renderMenuGrid();
    searchInput?.focus();
  });

  sortSelect?.addEventListener("change", () => {
    store.sortBy = sortSelect.value;
    renderMenuGrid();
  });

  tagFilters?.addEventListener("click", (event) => {
    const chip = event.target.closest(".chip[data-tag]");
    if (!chip) return;
    store.activeTag = chip.dataset.tag;
    store.visibleLimit = PAGE_SIZE;
    tagFilters.querySelectorAll(".chip").forEach((c) => {
      c.classList.toggle("is-active", c === chip);
    });
    renderMenuGrid();
  });

  closeModalBtn?.addEventListener("click", closeAllOverlays);

  heroSetsBtn?.addEventListener("click", () => {
    selectCategory("sets", { scrollToMenu: true });
  });

  if (heroShowcaseCard) {
    const openFeatured = () => openProductModal(111);
    heroShowcaseCard.addEventListener("click", openFeatured);
    heroShowcaseCard.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openFeatured();
      }
    });
  }

  window.addEventListener("popstate", () => {
    const params = new URLSearchParams(window.location.search);
    const cat = params.get("category") || "new";
    selectCategory(cat, { pushHistory: false });
  });

  subscribeCart(syncCardButtons);
}
