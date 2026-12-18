/**
 * Menu rendering, Chef's Picks carousel, Favorites, Repeat Last Order banner,
 * category navigation, live search, ingredient tags, sorting, and Product Detail modal.
 */

import { openCartDrawer } from "./cart.js";
import {
  addToCart,
  deriveDishTags,
  dismissLastOrder,
  getCartItemQuantity,
  getItemById,
  getLastOrder,
  isFavorite,
  store,
  subscribeCart,
  subscribeFavorites,
  toggleFavorite,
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
const FEATURED_PREFERRED_IDS = [10, 111, 16, 18, 79, 41, 89, 42, 26, 77];

const TAG_KEYWORDS = {
  salmon: ["лосос", "сяке"],
  eel: ["вугор", "вугр", "унагі"],
  shrimp: ["кревет", "ебі"],
  tuna: ["тунец", "тунц", "магуро"],
  spicy: ["спайс", "чілі"],
};

const CATEGORY_TITLES = {
  new: "Новинки",
  favorites: "Обрані страви",
  all: "Усе меню",
  sets: "Сети",
  philadelfii: "Філадельфії та Дракони",
  rolls: "Роли",
  maki: "Макі та Футо-макі",
  hot: "Гарячі та запечені",
  burgers: "Бургери, хот-доги та шоти",
  sushi: "Суші та Інарі",
  "soupes-salades": "Закуски, супи та салати",
  drinks: "Напої та доповнення",
};

function isPlaceholderImage(path) {
  return !path || path.endsWith("placeholder.jpg");
}

function getFilteredItems() {
  let items = [...store.allItems];

  const hasSearch = Boolean(store.searchQuery.trim());
  const hasSearchOrTag = Boolean(hasSearch || store.activeTag);

  if (hasSearch) {
    // Search across the entire catalog regardless of active tab
  } else if (store.activeCategory === "favorites") {
    items = items.filter((item) => isFavorite(item.id));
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

  if (hasSearch) {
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

let heroRotateTimer = null;
let heroBentoHovered = false;

function pickRandomItem(pool, excludeIds) {
  const candidates = pool.filter((i) => !excludeIds.has(i.id));
  if (candidates.length === 0) return null;
  const chosen = candidates[Math.floor(Math.random() * candidates.length)];
  excludeIds.add(chosen.id);
  return chosen;
}

export function renderHeroBento() {
  const container = document.getElementById("heroBento") || document.querySelector(".hero-bento");
  if (!container) return;

  const withPhotos = store.allItems.filter(
    (item) => !isPlaceholderImage(item.image) && item.category !== "drinks"
  );
  if (withPhotos.length < 3) return;

  const used = new Set();
  const mainPool = withPhotos.filter(
    (i) => i.category === "philadelfii" || i.category === "rolls"
  );
  const setsPool = withPhotos.filter((i) => i.category === "sets");
  const varietyPool = withPhotos.filter((i) =>
    ["hot", "burgers", "sushi", "soupes-salades"].includes(i.category)
  );

  const mainItem = pickRandomItem(mainPool, used) || pickRandomItem(withPhotos, used);
  const subItem1 = pickRandomItem(setsPool, used) || pickRandomItem(withPhotos, used);
  const subItem2 = pickRandomItem(varietyPool, used) || pickRandomItem(withPhotos, used);
  if (!mainItem || !subItem1 || !subItem2) return;

  container.innerHTML = `
    <article class="hero-frame hero-frame--main" data-hero-dish="${mainItem.id}">
      <img
        src="${escapeHtml(mainItem.image)}"
        alt="${escapeHtml(mainItem.name)}"
        decoding="async"
      />
      <div class="hero-frame__caption">
        <div>
          <span class="hero-frame__tag">Хіт шефа • ${mainItem.weight} ${escapeHtml(mainItem.unit || "г")}</span>
          <div class="hero-frame__dish">${escapeHtml(mainItem.name)}</div>
        </div>
        <button type="button" class="hero-quick-add" data-quick-add="${mainItem.id}" aria-label="Додати ${escapeHtml(mainItem.name)} у кошик">
          ${mainItem.price} ₴ <span>+</span>
        </button>
      </div>
    </article>

    <div class="hero-bento__sub">
      <article class="hero-frame hero-frame--sub" data-hero-dish="${subItem1.id}">
        <img
          src="${escapeHtml(subItem1.image)}"
          alt="${escapeHtml(subItem1.name)}"
          loading="lazy"
          decoding="async"
        />
        <div class="hero-frame__caption hero-frame__caption--compact">
          <div>
            <div class="hero-frame__dish">${escapeHtml(subItem1.name)}</div>
            <span class="hero-frame__meta">${subItem1.weight} ${escapeHtml(subItem1.unit || "г")} • ${escapeHtml(subItem1.category_label || "Для компанії")}</span>
          </div>
          <button type="button" class="hero-quick-add" data-quick-add="${subItem1.id}" aria-label="Додати ${escapeHtml(subItem1.name)} у кошик">
            ${subItem1.price} ₴ <span>+</span>
          </button>
        </div>
      </article>

      <article class="hero-frame hero-frame--sub" data-hero-dish="${subItem2.id}">
        <img
          src="${escapeHtml(subItem2.image)}"
          alt="${escapeHtml(subItem2.name)}"
          loading="lazy"
          decoding="async"
        />
        <div class="hero-frame__caption hero-frame__caption--compact">
          <div>
            <div class="hero-frame__dish">${escapeHtml(subItem2.name)}</div>
            <span class="hero-frame__meta">${subItem2.weight} ${escapeHtml(subItem2.unit || "г")} • ${escapeHtml(subItem2.category_label || "Вибір гостей")}</span>
          </div>
          <button type="button" class="hero-quick-add" data-quick-add="${subItem2.id}" aria-label="Додати ${escapeHtml(subItem2.name)} у кошик">
            ${subItem2.price} ₴ <span>+</span>
          </button>
        </div>
      </article>
    </div>
  `;

  if (!heroRotateTimer) {
    container.addEventListener("mouseenter", () => {
      heroBentoHovered = true;
    });
    container.addEventListener("mouseleave", () => {
      heroBentoHovered = false;
    });
    heroRotateTimer = window.setInterval(() => {
      if (!heroBentoHovered && !document.hidden) {
        renderHeroBento();
      }
    }, 12000);
  }
}

export function renderFeaturedCarousel() {
  const track = document.getElementById("featuredTrack");
  const section = document.getElementById("featured");
  if (!track) return;

  const byId = new Map(store.allItems.map((i) => [i.id, i]));
  const picks = [];
  for (const id of FEATURED_PREFERRED_IDS) {
    const found = byId.get(id);
    if (found && !isPlaceholderImage(found.image)) {
      picks.push(found);
    }
  }

  if (picks.length < 6) {
    for (const item of store.allItems) {
      if (!isPlaceholderImage(item.image) && !picks.some((p) => p.id === item.id)) {
        picks.push(item);
        if (picks.length >= 8) break;
      }
    }
  }

  if (picks.length === 0) {
    if (section) section.hidden = true;
    return;
  }
  if (section) section.hidden = false;

  track.innerHTML = picks
    .map(
      (item) => `
      <article class="featured-card">
        <div class="featured-card__img-wrap" data-open-id="${item.id}">
          <img
            src="${escapeHtml(item.image)}"
            alt="${escapeHtml(item.name)}"
            loading="lazy"
            decoding="async"
          />
        </div>
        <div class="featured-card__body">
          <div class="featured-card__title" data-open-id="${item.id}">${escapeHtml(item.name)}</div>
          <div class="featured-card__sub">${escapeHtml(item.category_label)} • ${item.weight} ${escapeHtml(item.unit || "г")}</div>
          <div class="featured-card__foot">
            <strong class="dish-card__price" style="font-size:1.05rem">${item.price} <span>₴</span></strong>
            <div data-action-slot="${item.id}">
              ${renderCardAction(item)}
            </div>
          </div>
        </div>
      </article>
    `
    )
    .join("");
}

export function renderRepeatOrderBanner() {
  const banner = document.getElementById("repeatOrderBanner");
  const textEl = document.getElementById("repeatOrderText");
  if (!banner || !textEl) return;

  const lastOrder = getLastOrder();
  if (!lastOrder) {
    banner.hidden = true;
    return;
  }

  const availableEntries = lastOrder.items
    .map((entry) => {
      const item = getItemById(entry.id);
      return item ? { item, quantity: entry.quantity } : null;
    })
    .filter(Boolean);

  if (availableEntries.length === 0) {
    banner.hidden = true;
    return;
  }

  const summary = availableEntries
    .slice(0, 3)
    .map((e) => `${e.item.name} × ${e.quantity}`)
    .join(", ");
  const extraCount = availableEntries.length - 3;

  textEl.textContent = `Минуле замовлення: ${summary}${extraCount > 0 ? ` + ще ${extraCount}` : ""}`;
  banner.hidden = false;
}

export function renderCategoryNav() {
  const nav = document.getElementById("categoryNav");
  const headerFavBtn = document.getElementById("headerFavBtn");
  const headerFavCount = document.getElementById("headerFavCount");
  if (!nav) return;

  const favCount = store.favorites.size;
  if (headerFavBtn) headerFavBtn.classList.toggle("has-favs", favCount > 0);
  if (headerFavCount) {
    headerFavCount.textContent = String(favCount);
    headerFavCount.hidden = favCount === 0;
  }

  const newCount = store.allItems.filter((i) => i.is_new).length;
  const tabs = [
    ...(favCount > 0
      ? [{ slug: "favorites", label: "♥ Обране", count: favCount }]
      : []),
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

  const activePill = nav.querySelector(".cat-pill.is-active");
  activePill?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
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
    const emptyMsg =
      store.activeCategory === "favorites"
        ? "Натисніть ♥ на будь-якій страві, щоб додати її до обраного."
        : "Спробуйте змінити пошуковий запит або скинути фільтри.";
    grid.innerHTML = `
      <li class="empty-state">
        <div class="empty-state__title">${store.activeCategory === "favorites" ? "У вибраному поки порожньо" : "Нічого не знайдено"}</div>
        <p class="empty-state__text">${emptyMsg}</p>
        <button type="button" class="btn btn--secondary btn--sm" id="resetFiltersBtn">
          Переглянути все меню
        </button>
      </li>
    `;
    if (paginationEl) paginationEl.innerHTML = "";
    document.getElementById("resetFiltersBtn")?.addEventListener("click", resetFilters);
    return;
  }

  const visibleItems = items.slice(0, store.visibleLimit);

  grid.innerHTML = visibleItems
    .map((item) => {
      const unit = item.unit || "г";
      const safeImg = escapeHtml(item.image);
      const safeName = escapeHtml(item.name);
      const safeDesc = escapeHtml(item.description);
      const isPlaceholder = isPlaceholderImage(item.image);
      const favActive = isFavorite(item.id);
      const tags = deriveDishTags(item);

      return `
        <li class="dish-card" data-card-id="${item.id}">
          <button
            type="button"
            class="fav-btn${favActive ? " is-fav" : ""}"
            data-fav-id="${item.id}"
            aria-label="${favActive ? "Прибрати з обраного" : "Додати в обране"}"
            title="${favActive ? "В обраному" : "Додати в обране"}"
          >
            ${favActive ? "♥" : "♡"}
          </button>
          <div class="dish-card__media is-loading${isPlaceholder ? " dish-card__media--placeholder" : ""}" data-open-id="${item.id}">
            <img
              src="${safeImg}"
              alt="${safeName}"
              class="dish-card__img"
              loading="lazy"
              decoding="async"
            />
            <div class="dish-card__badges">
              ${item.is_new ? '<span class="badge badge--new">Новинка</span>' : ""}
              ${isPlaceholder ? '<span class="badge badge--subtle">Фото готується</span>' : ""}
            </div>
          </div>
          <div class="dish-card__body">
            <div class="dish-card__top">
              <h3 class="dish-card__name" data-open-id="${item.id}">${safeName}</h3>
              <span class="dish-card__weight">${item.weight} ${escapeHtml(unit)}</span>
            </div>
            ${
              tags.length > 0
                ? `<div class="dish-tags">${tags
                    .map(
                      (t) =>
                        `<span class="dish-tag${t.spicy ? " dish-tag--spicy" : ""}">${escapeHtml(t.label)}</span>`
                    )
                    .join("")}</div>`
                : ""
            }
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
            media?.classList.add("dish-card__media--placeholder");
          }
          done();
        },
        { once: true }
      );
    }
  });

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

function syncFavButtons() {
  renderCategoryNav();
  if (store.activeCategory === "favorites") {
    renderMenuGrid();
    return;
  }
  document.querySelectorAll("[data-fav-id]").forEach((btn) => {
    const fav = isFavorite(btn.dataset.favId);
    btn.classList.toggle("is-fav", fav);
    btn.textContent = fav ? "♥" : "♡";
  });
}

export function selectCategory(category, { pushHistory = true, scrollToMenu = false } = {}) {
  const validCategories = new Set([
    "new",
    "favorites",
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
    catBadge.textContent =
      item.category_label || CATEGORY_TITLES[item.category] || "Меню";
  }

  let modalQty = 1;
  const unit = item.unit || "г";
  const tags = deriveDishTags(item);
  const fav = isFavorite(item.id);

  body.innerHTML = `
    <div class="product-modal-grid">
      <div class="product-modal__img-wrap">
        <button
          type="button"
          class="fav-btn${fav ? " is-fav" : ""}"
          id="modalFavBtn"
          aria-label="Обране"
        >
          ${fav ? "♥" : "♡"}
        </button>
        <img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" />
      </div>
      <div class="product-modal__info">
        <div style="display:flex;flex-wrap:wrap;gap:6px">
          ${item.is_new ? '<span class="badge badge--new">Новинка</span>' : ""}
          ${tags
            .map(
              (t) =>
                `<span class="dish-tag${t.spicy ? " dish-tag--spicy" : ""}">${escapeHtml(t.label)}</span>`
            )
            .join("")}
        </div>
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

  const modalFavBtn = document.getElementById("modalFavBtn");
  modalFavBtn?.addEventListener("click", () => {
    const nowFav = toggleFavorite(item.id);
    modalFavBtn.classList.toggle("is-fav", nowFav);
    modalFavBtn.textContent = nowFav ? "♥" : "♡";
    showToast(
      nowFav ? `«${item.name}» додано в обране` : `Прибрано з обраного`,
      "default",
      1800
    );
  });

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

function handleSharedCardInteractions(event) {
  const favBtn = event.target.closest("[data-fav-id]");
  if (favBtn) {
    event.stopPropagation();
    const id = Number(favBtn.dataset.favId);
    const item = getItemById(id);
    const nowFav = toggleFavorite(id);
    if (item) {
      showToast(
        nowFav ? `♥ «${item.name}» в обраному` : `Прибрано з обраного`,
        "default",
        1800
      );
    }
    return;
  }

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
}

export function initMenuEvents() {
  const categoryNav = document.getElementById("categoryNav");
  const menuGrid = document.getElementById("menuGrid");
  const featuredTrack = document.getElementById("featuredTrack");
  const searchInput = document.getElementById("menuSearch");
  const clearSearchBtn = document.getElementById("clearSearchBtn");
  const sortSelect = document.getElementById("menuSort");
  const tagFilters = document.getElementById("tagFilters");
  const closeModalBtn = document.getElementById("closeProductModal");
  const heroSetsBtn = document.getElementById("heroSetsBtn");
  const headerFavBtn = document.getElementById("headerFavBtn");

  categoryNav?.addEventListener("click", (event) => {
    const link = event.target.closest("a[data-category]");
    if (!link) return;
    event.preventDefault();
    selectCategory(link.dataset.category, { scrollToMenu: true });
  });

  headerFavBtn?.addEventListener("click", () => {
    selectCategory("favorites", { scrollToMenu: true });
  });

  menuGrid?.addEventListener("click", handleSharedCardInteractions);
  featuredTrack?.addEventListener("click", handleSharedCardInteractions);

  // Featured carousel prev/next buttons + smooth wheel scrolling on horizontal bars
  document.getElementById("featuredPrevBtn")?.addEventListener("click", () => {
    featuredTrack?.scrollBy({ left: -320, behavior: "smooth" });
  });
  document.getElementById("featuredNextBtn")?.addEventListener("click", () => {
    featuredTrack?.scrollBy({ left: 320, behavior: "smooth" });
  });

  [featuredTrack, categoryNav].forEach((scroller) => {
    if (!scroller) return;
    scroller.addEventListener(
      "wheel",
      (event) => {
        if (scroller.scrollWidth <= scroller.clientWidth) return;
        if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
          event.preventDefault();
          scroller.scrollBy({ left: event.deltaY * 1.4, behavior: "smooth" });
        }
      },
      { passive: false }
    );
  });

  // Hero Bento Showcase clicks & 1-click quick add
  document.querySelector(".hero-bento")?.addEventListener("click", (event) => {
    const quickBtn = event.target.closest("[data-quick-add]");
    if (quickBtn) {
      event.stopPropagation();
      const item = getItemById(quickBtn.dataset.quickAdd);
      if (item) {
        addToCart(item, 1);
        showToast(`«${item.name}» додано в кошик`, "success");
      }
      return;
    }
    const card = event.target.closest("[data-hero-dish]");
    if (card) {
      openProductModal(card.dataset.heroDish);
    }
  });

  // Repeat Last Order banner actions
  document.getElementById("repeatOrderApplyBtn")?.addEventListener("click", () => {
    const last = getLastOrder();
    if (!last) return;
    let addedCount = 0;
    for (const entry of last.items) {
      const item = getItemById(entry.id);
      if (item) {
        addToCart(item, entry.quantity);
        addedCount += entry.quantity;
      }
    }
    if (addedCount > 0) {
      showToast("Попереднє замовлення додано в кошик", "success");
      openCartDrawer();
    }
  });

  document.getElementById("repeatOrderDismissBtn")?.addEventListener("click", () => {
    dismissLastOrder();
    renderRepeatOrderBanner();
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

  window.addEventListener("popstate", () => {
    const params = new URLSearchParams(window.location.search);
    const cat = params.get("category") || "new";
    selectCategory(cat, { pushHistory: false });
  });

  subscribeCart(syncCardButtons);
  subscribeFavorites(syncFavButtons);
}
