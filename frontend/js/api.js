/**
 * API client for Sushi Bar Berdichev FastAPI backend.
 * Uses relative paths by default so the same build works locally and in production.
 */

const API_BASE = (window.SUSHIBAR_API_URL || "").replace(/\/+$/, "");

function extractErrorMessage(data, fallback) {
  if (!data) return fallback;
  if (typeof data.detail === "string") return data.detail;
  if (Array.isArray(data.detail) && data.detail.length > 0) {
    const first = data.detail[0];
    if (first && typeof first.msg === "string") {
      return first.msg.replace(/^Value error,\s*/i, "");
    }
  }
  if (typeof data.error === "string") return data.error;
  return fallback;
}

async function request(path, options = {}) {
  const url = `${API_BASE}${path}`;
  const response = await fetch(url, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });

  let data = null;
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    data = await response.json().catch(() => null);
  }

  if (!response.ok) {
    const msg = extractErrorMessage(
      data,
      `Помилка сервера (${response.status}). Спробуйте ще раз.`
    );
    const err = new Error(msg);
    err.status = response.status;
    err.data = data;
    throw err;
  }

  return data;
}

export async function fetchMenu(params = {}) {
  const query = new URLSearchParams();
  if (params.category && params.category !== "all") {
    query.set("category", params.category);
  }
  if (params.search && params.search.trim()) {
    query.set("search", params.search.trim());
  }
  if (params.tag) {
    query.set("tag", params.tag);
  }
  if (params.sort && params.sort !== "default") {
    query.set("sort", params.sort);
  }
  const qs = query.toString();
  return request(`/api/menu${qs ? `?${qs}` : ""}`, { method: "GET" });
}

export async function validatePromoCode(code, subtotal, deliveryType = "delivery") {
  return request("/api/promos/validate", {
    method: "POST",
    body: JSON.stringify({
      code: code.trim().toUpperCase(),
      subtotal: Number(subtotal || 0),
      delivery_type: deliveryType,
    }),
  });
}

export async function submitOrder(payload) {
  return request("/api/orders", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function lookupOrder(orderNumber, phoneLast4) {
  const code = encodeURIComponent(orderNumber.trim().toUpperCase());
  const digits = encodeURIComponent(phoneLast4.trim());
  return request(`/api/orders/${code}?phone_last4=${digits}`, {
    method: "GET",
  });
}

export async function confirmMockPayment(orderNumber, phoneLast4, outcome = "success") {
  return request("/api/payments/mock/confirm", {
    method: "POST",
    body: JSON.stringify({
      order_number: orderNumber.trim().toUpperCase(),
      phone_last4: phoneLast4.trim(),
      outcome,
    }),
  });
}

export async function fetchPaymentSession(orderNumber, phoneLast4) {
  const code = encodeURIComponent(orderNumber.trim().toUpperCase());
  const digits = encodeURIComponent(phoneLast4.trim());
  return request(`/api/payments/session/${code}?phone_last4=${digits}`, {
    method: "GET",
  });
}

export async function fetchReviews() {
  return request("/api/reviews", { method: "GET" });
}

export async function submitReview(payload) {
  return request("/api/reviews", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
