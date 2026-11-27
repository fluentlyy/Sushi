/**
 * Header, scroll behavior, live working hours pill, and mobile drawer controls.
 */

import {
  closeAllOverlays,
  getRestaurantOpenState,
  openOverlay,
} from "./ui.js";

export function initHeader({ onSelectCategory }) {
  const header = document.getElementById("siteHeader");
  const scrollTopBtn = document.getElementById("scrollTopBtn");
  const burgerBtn = document.getElementById("burgerBtn");
  const closeDrawerBtn = document.getElementById("closeMobileDrawer");
  const openStatusPill = document.getElementById("openStatusPill");
  const drawerStatusPill = document.getElementById("drawerStatusPill");

  function refreshOpenStatus() {
    const state = getRestaurantOpenState();
    [openStatusPill, drawerStatusPill].forEach((pill) => {
      if (!pill) return;
      pill.textContent = state.label;
      pill.classList.toggle("is-closed", !state.isOpen);
    });
  }

  refreshOpenStatus();
  window.setInterval(refreshOpenStatus, 60_000);

  function handleScroll() {
    const y = window.scrollY;
    if (header) header.classList.toggle("is-scrolled", y > 12);
    if (scrollTopBtn) scrollTopBtn.classList.toggle("is-visible", y > 420);
  }

  window.addEventListener("scroll", handleScroll, { passive: true });
  handleScroll();

  if (scrollTopBtn) {
    scrollTopBtn.addEventListener("click", () => {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  if (burgerBtn) {
    burgerBtn.addEventListener("click", () => {
      openOverlay("mobileDrawer");
      burgerBtn.setAttribute("aria-expanded", "true");
    });
  }

  if (closeDrawerBtn) {
    closeDrawerBtn.addEventListener("click", closeAllOverlays);
  }

  document.querySelectorAll("[data-drawer-close]").forEach((link) => {
    link.addEventListener("click", () => closeAllOverlays());
  });

  // Footer menu category links trigger instant SPA switch
  const footerMenu = document.getElementById("footerMenuLinks");
  if (footerMenu && onSelectCategory) {
    footerMenu.addEventListener("click", (event) => {
      const link = event.target.closest("a[data-category]");
      if (!link) return;
      event.preventDefault();
      onSelectCategory(link.dataset.category, { scrollToMenu: true });
    });
  }
}
