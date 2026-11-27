/**
 * Centralized state store for menu catalog and shopping cart.
 */

export const MIN_ORDER_AMOUNT = 150;
export const FREE_DELIVERY_THRESHOLD = 350;

const CART_STORAGE_KEY = "sushibar_cart_v2";
const LEGACY_CART_KEY = "cart";

function loadInitialCart() {
  try {
    const saved = localStorage.getItem(CART_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) return sanitizeCart(parsed);
    }
    // Migrate legacy cart format if present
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

function sanitizeCart(items) {
  return items
    .filter((it) => it && Number(it.id) > 0 && Number(it.quantity) > 0)
    .map((it) => ({
      id: Number(it.id),
      name: String(it.name || "Страва"),
      price: Number(it.price || 0),
      weight: Number(it.weight || 0),
      unit: String(it.unit || "г"),
      image: String(it.image || "imgs/placeholder.jpg"),
      quantity: Math.min(50, Math.max(1, Math.floor(Number(it.quantity)))),
    }));
}

const listeners = new Set();

export const store = {
  allItems: [],
  categories: [],
  extraItems: [],
  cart: loadInitialCart(),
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
    // Storage quota or private mode
  }
}

export function subscribeCart(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notifyCart() {
  persistCart();
  listeners.forEach((fn) => fn(store.cart));
}

export function syncCartWithCatalog(catalogItems) {
  store.allItems = catalogItems;
  store.extraItems = catalogItems.filter((item) => item.category === "extra");

  const byId = new Map(catalogItems.map((item) => [item.id, item]));
  let changed = false;
  store.cart = store.cart
    .filter((entry) => byId.has(entry.id))
    .map((entry) => {
      const fresh = byId.get(entry.id);
      if (
        entry.price !== fresh.price ||
        entry.name !== fresh.name ||
        entry.image !== fresh.image
      ) {
        changed = true;
      }
      return {
        ...entry,
        name: fresh.name,
        price: fresh.price,
        weight: fresh.weight,
        unit: fresh.unit || "г",
        image: fresh.image,
      };
    });

  if (changed) persistCart();
  listeners.forEach((fn) => fn(store.cart));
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
  notifyCart();
}

export function getCartStats() {
  let count = 0;
  let subtotal = 0;
  for (const item of store.cart) {
    count += item.quantity;
    subtotal += item.price * item.quantity;
  }
  const freeDelivery = subtotal >= FREE_DELIVERY_THRESHOLD;
  const remainingForFree = Math.max(0, FREE_DELIVERY_THRESHOLD - subtotal);
  return { count, subtotal, freeDelivery, remainingForFree };
}
