/**
 * Centralized reactive store for menu catalog, cart, promo code, favorites,
 * repeat-order history, and remembered customer profile.
 */

export const MIN_ORDER_AMOUNT = 150;
export const FREE_DELIVERY_THRESHOLD = 350;

const CART_STORAGE_KEY = "sushibar_cart_v2";
const LEGACY_CART_KEY = "cart";
const FAVS_STORAGE_KEY = "sushibar_favorites_v1";
const LAST_ORDER_KEY = "sushibar_last_order_v1";
const PROFILE_KEY = "sushibar_customer_profile_v1";

function loadInitialCart() {
  try {
    const saved = localStorage.getItem(CART_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) return sanitizeCart(parsed);
    }
    const legacy = localStorage.getItem(LEGACY_CART_KEY);
    if (legacy) {
      const parsed = JSON.parse(legacy);
      if (Array.isArray(parsed)) {
        const clean = sanitizeCart(parsed);
        localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(clean));
        localStorage.removeItem(LEGACY_CART_KEY);
        return clean;
      }
    }
  } catch {
    // Ignore corrupt storage
  }
  return [];
}

function loadInitialFavorites() {
  try {
    const raw = localStorage.getItem(FAVS_STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      return new Set(arr.map(Number).filter((n) => n > 0));
    }
  } catch {
    // Ignore
  }
  return new Set();
}

function sanitizeCart(items) {
  return items
    .filter((it) => it && Number(it.id) > 0 && Number(it.quantity) > 0)
    .map((it) => ({
      id: Number(it.id),
      category: String(it.category || ""),
      name: String(it.name || "Страва"),
      price: Number(it.price || 0),
      weight: Number(it.weight || 0),
      unit: String(it.unit || "г"),
      image: String(it.image || "imgs/placeholder.jpg"),
      quantity: Math.min(50, Math.max(1, Math.floor(Number(it.quantity)))),
    }));
}

const cartListeners = new Set();
const favListeners = new Set();

export const store = {
  allItems: [],
  categories: [],
  extraItems: [],
  drinkItems: [],
  cart: loadInitialCart(),
  favorites: loadInitialFavorites(),
  appliedPromo: null, // { code, description, discount_type, discount_value }
  activeCategory: "new",
  searchQuery: "",
  activeTag: "",
  sortBy: "default",
  visibleLimit: 12,
};

function persistCart() {
  try {
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(store.cart));
  } catch {
    // Private mode / quota
  }
}

function persistFavorites() {
  try {
    localStorage.setItem(
      FAVS_STORAGE_KEY,
      JSON.stringify(Array.from(store.favorites))
    );
  } catch {
    // Private mode
  }
}

export function subscribeCart(fn) {
  cartListeners.add(fn);
  return () => cartListeners.delete(fn);
}

export function subscribeFavorites(fn) {
  favListeners.add(fn);
  return () => favListeners.delete(fn);
}

function notifyCart() {
  persistCart();
  cartListeners.forEach((fn) => fn(store.cart));
}

function notifyFavorites() {
  persistFavorites();
  favListeners.forEach((fn) => fn(store.favorites));
}

export function syncCartWithCatalog(catalogItems) {
  store.allItems = catalogItems;
  const isSauceOrExtra = (item) =>
    item.category === "extra" ||
    (item.category === "drinks" &&
      /(імбир|васабі|соус)/i.test(item.name || ""));
  store.extraItems = catalogItems.filter(isSauceOrExtra);
  store.drinkItems = catalogItems.filter(
    (item) => item.category === "drinks" && !isSauceOrExtra(item)
  );

  const byId = new Map(catalogItems.map((item) => [item.id, item]));
  let changed = false;
  store.cart = store.cart
    .filter((entry) => byId.has(entry.id))
    .map((entry) => {
      const fresh = byId.get(entry.id);
      if (
        entry.price !== fresh.price ||
        entry.name !== fresh.name ||
        entry.image !== fresh.image ||
        entry.category !== fresh.category
      ) {
        changed = true;
      }
      return {
        ...entry,
        category: fresh.category,
        name: fresh.name,
        price: fresh.price,
        weight: fresh.weight,
        unit: fresh.unit || "г",
        image: fresh.image,
      };
    });

  // Prune favorites referencing deleted dishes
  let favChanged = false;
  for (const fid of Array.from(store.favorites)) {
    if (!byId.has(fid)) {
      store.favorites.delete(fid);
      favChanged = true;
    }
  }
  if (favChanged) persistFavorites();
  if (changed) persistCart();

  cartListeners.forEach((fn) => fn(store.cart));
  favListeners.forEach((fn) => fn(store.favorites));
}

export function getItemById(id) {
  return store.allItems.find((item) => item.id === Number(id)) || null;
}

export function getCartItemQuantity(id) {
  const found = store.cart.find((entry) => entry.id === Number(id));
  return found ? found.quantity : 0;
}

export function addToCart(item, qty = 1) {
  const existing = store.cart.find((entry) => entry.id === item.id);
  if (existing) {
    existing.quantity = Math.min(50, existing.quantity + qty);
  } else {
    store.cart.push({
      id: item.id,
      category: item.category || "",
      name: item.name,
      price: item.price,
      weight: item.weight,
      unit: item.unit || "г",
      image: item.image,
      quantity: Math.min(50, Math.max(1, qty)),
    });
  }
  notifyCart();
}

export function updateCartQuantity(itemId, delta) {
  const idx = store.cart.findIndex((entry) => entry.id === Number(itemId));
  if (idx === -1) return;

  const nextQty = store.cart[idx].quantity + delta;
  if (nextQty <= 0) {
    store.cart.splice(idx, 1);
  } else {
    store.cart[idx].quantity = Math.min(50, nextQty);
  }
  notifyCart();
}

export function removeFromCart(itemId) {
  store.cart = store.cart.filter((entry) => entry.id !== Number(itemId));
  notifyCart();
}

export function clearCart() {
  store.cart = [];
  store.appliedPromo = null;
  notifyCart();
}

export function setAppliedPromo(promoObj) {
  store.appliedPromo = promoObj ? { ...promoObj } : null;
  cartListeners.forEach((fn) => fn(store.cart));
}

export function getCartStats() {
  let count = 0;
  let subtotal = 0;
  for (const item of store.cart) {
    count += item.quantity;
    subtotal += item.price * item.quantity;
  }

  let discountAmount = 0;
  if (store.appliedPromo && subtotal > 0) {
    if (store.appliedPromo.discount_type === "percent") {
      discountAmount = Math.round(
        (subtotal * Number(store.appliedPromo.discount_value || 0)) / 100
      );
    } else {
      discountAmount = Math.min(
        subtotal,
        Number(store.appliedPromo.discount_value || 0)
      );
    }
  }
  const finalTotal = Math.max(0, subtotal - discountAmount);
  const freeDelivery = finalTotal >= FREE_DELIVERY_THRESHOLD;
  const remainingForFree = Math.max(0, FREE_DELIVERY_THRESHOLD - finalTotal);

  return {
    count,
    subtotal,
    discountAmount,
    finalTotal,
    freeDelivery,
    remainingForFree,
  };
}

/* Favorites */
export function isFavorite(itemId) {
  return store.favorites.has(Number(itemId));
}

export function toggleFavorite(itemId) {
  const id = Number(itemId);
  const added = !store.favorites.has(id);
  if (added) {
    store.favorites.add(id);
  } else {
    store.favorites.delete(id);
  }
  notifyFavorites();
  return added;
}

/* Repeat Last Order & Saved Customer Profile */
export function saveLastOrder(order) {
  try {
    if (!order || !Array.isArray(order.items) || order.items.length === 0) return;
    const snapshot = {
      order_number: order.order_number,
      created_at: order.created_at,
      dismissed: false,
      items: order.items.map((i) => ({
        id: Number(i.menu_item_id),
        name: i.item_name,
        quantity: Number(i.quantity),
      })),
    };
    localStorage.setItem(LAST_ORDER_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore
  }
}

export function getLastOrder() {
  try {
    const raw = localStorage.getItem(LAST_ORDER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.dismissed || !Array.isArray(parsed.items)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function dismissLastOrder() {
  try {
    const current = getLastOrder();
    if (current) {
      current.dismissed = true;
      localStorage.setItem(LAST_ORDER_KEY, JSON.stringify(current));
    }
  } catch {
    // Ignore
  }
}

export function saveCustomerProfile(profile) {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore
  }
}

export function clearCustomerProfile() {
  try {
    localStorage.removeItem(PROFILE_KEY);
  } catch {
    // Ignore
  }
}

export function getCustomerProfile() {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/* Automatic Ingredient & Taste Badges */
const SEAFOOD_MEAT_KEYWORDS = [
  "лосос",
  "сяке",
  "вугор",
  "вугр",
  "унагі",
  "кревет",
  "ебі",
  "тунец",
  "тунц",
  "магуро",
  "краб",
  "сурімі",
  "міді",
  "окун",
  "кальмар",
  "восьмин",
  "гребін",
  "ікра",
  "тобіко",
  "масаго",
  "риб",
];

export function isVegetarianDish(item) {
  if (!item || item.category === "drinks" || item.category === "extra" || item.category === "sets") {
    return false;
  }
  const hay = `${item.name} ${item.description}`.toLowerCase();
  return !SEAFOOD_MEAT_KEYWORDS.some((kw) => hay.includes(kw));
}

export function deriveDishTags(item) {
  if (!item || item.category === "drinks" || item.category === "extra") {
    return [];
  }
  const hay = `${item.name} ${item.description}`.toLowerCase();
  const tags = [];

  if (hay.includes("спайс") || hay.includes("чілі") || hay.includes("гостр")) {
    tags.push({ label: "🔥 Гострий", spicy: true });
  }
  if (hay.includes("лосос") || hay.includes("сяке")) {
    tags.push({ label: "🐟 Лосось" });
  }
  if (hay.includes("вугор") || hay.includes("вугр") || hay.includes("унагі")) {
    tags.push({ label: "🐉 Вугор" });
  }
  if (hay.includes("кревет") || hay.includes("ебі")) {
    tags.push({ label: "🦐 Креветка" });
  }
  if (hay.includes("тунец") || hay.includes("тунц")) {
    tags.push({ label: "🍣 Тунець" });
  }

  return tags.slice(0, 3);
}
