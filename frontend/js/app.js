/**
 * Application bootstrapper for Sushi Bar Berdichev.
 */

import { fetchMenu } from "./api.js";
import { initCart } from "./cart.js";
import { initCheckout, openCheckoutModal } from "./checkout.js";
import { initHeader } from "./header.js";
import {
  initMenuEvents,
  renderCategoryNav,
  renderFeaturedCarousel,
  renderHeroBento,
  renderMenuGrid,
  renderRepeatOrderBanner,
  selectCategory,
} from "./menu.js";
import { initReviews } from "./reviews.js";
import { store, syncCartWithCatalog } from "./state.js";
import { initOverlayListeners, showToast } from "./ui.js";

async function loadCatalog() {
  try {
    const data = await fetchMenu();
    store.categories = data.categories || [];
    syncCartWithCatalog(data.items || []);
  } catch (err) {
    console.error("Failed to fetch /api/menu, trying fallback menu.json:", err);
    const res = await fetch("./menu.json");
    const raw = await res.json();
    const labelMap = {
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
    const items = [];
    const categories = [];
    for (const [slug, list] of Object.entries(raw)) {
      categories.push({ slug, label: labelMap[slug] || slug, count: list.length });
      for (const it of list) {
        items.push({
          ...it,
          category: slug,
          category_label: labelMap[slug] || slug,
          is_new: Boolean(it.isNew),
          on_sale: Boolean(it.onSale),
          unit: it.unit || "г",
        });
      }
    }
    store.categories = categories;
    syncCartWithCatalog(items);
    showToast("Працює локальний режим каталогу", "default");
  }
}

async function bootstrap() {
  initOverlayListeners();
  initHeader({
    onSelectCategory: (cat, opts) => selectCategory(cat, opts),
  });
  initCart({ onOpenCheckout: openCheckoutModal });
  initCheckout();
  initMenuEvents();
  initReviews();

  await loadCatalog();
  renderHeroBento();
  renderFeaturedCarousel();
  renderRepeatOrderBanner();

  const params = new URLSearchParams(window.location.search);
  const initialCat = params.get("category");

  if (initialCat === "report") {
    store.activeCategory = "new";
    renderCategoryNav();
    renderMenuGrid();
    document.getElementById("reviews")?.scrollIntoView({ behavior: "smooth" });
  } else if (initialCat) {
    selectCategory(initialCat, { pushHistory: false });
  } else {
    store.activeCategory = "new";
    renderCategoryNav();
    renderMenuGrid();
  }
}

window.addEventListener("DOMContentLoaded", bootstrap);
