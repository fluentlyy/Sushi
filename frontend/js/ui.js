/**
 * Shared UI utilities: safe HTML escaping, toast notifications, overlay/modal manager.
 */

const ESCAPE_MAP = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ESCAPE_MAP[ch]);
}

export function formatPrice(amount) {
  return `${Number(amount || 0).toLocaleString("uk-UA")} ₴`;
}

export function formatDate(isoString) {
  try {
    const date = new Date(isoString);
    return new Intl.DateTimeFormat("uk-UA", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(date);
  } catch {
    return "";
  }
}

export function showToast(message, type = "default", durationMs = 2800) {
  const stack = document.getElementById("toastStack");
  if (!stack) return;

  const toast = document.createElement("div");
  toast.className = `toast${type !== "default" ? ` toast--${type}` : ""}`;
  toast.textContent = message;
  stack.appendChild(toast);

  window.setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(8px)";
    toast.style.transition = "opacity 0.2s ease, transform 0.2s ease";
    window.setTimeout(() => toast.remove(), 220);
  }, durationMs);
}

const backdrop = document.getElementById("backdrop");
const overlayIds = ["mobileDrawer", "cartDrawer", "productModal", "checkoutModal"];
let activeOverlayEl = null;

export function closeAllOverlays() {
  overlayIds.forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.classList.remove("is-open");
      el.setAttribute("aria-hidden", "true");
    }
  });
  const burgerBtn = document.getElementById("burgerBtn");
  if (burgerBtn) burgerBtn.setAttribute("aria-expanded", "false");

  if (backdrop) {
    backdrop.classList.remove("is-open");
    backdrop.setAttribute("aria-hidden", "true");
  }
  document.body.classList.remove("no-scroll");
  activeOverlayEl = null;
}

export function openOverlay(elementId) {
  closeAllOverlays();
  const el = document.getElementById(elementId);
  if (!el) return;

  el.classList.add("is-open");
  el.setAttribute("aria-hidden", "false");
  if (backdrop) {
    backdrop.classList.add("is-open");
    backdrop.setAttribute("aria-hidden", "false");
  }
  document.body.classList.add("no-scroll");
  activeOverlayEl = el;
}

export function initOverlayListeners() {
  if (backdrop) {
    backdrop.addEventListener("click", closeAllOverlays);
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && activeOverlayEl) {
      closeAllOverlays();
    }
  });
}

export function getRestaurantOpenState() {
  // Opening hours: 11:00 - 21:00 daily (Europe/Kyiv)
  let hour;
  try {
    const formatted = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Kyiv",
      hour: "2-digit",
      hour12: false,
    }).format(new Date());
    hour = parseInt(formatted, 10);
  } catch {
    hour = new Date().getHours();
  }
  const isOpen = hour >= 11 && hour < 21;
  return {
    isOpen,
    label: isOpen ? "Працюємо • 11:00–21:00" : "Зачинено • Відкриваємось об 11:00",
  };
}
