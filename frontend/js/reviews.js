/**
 * Customer Reviews section: load SQLite reviews, render rating summary,
 * interactive star picker, and validated submission.
 */

import { fetchReviews, submitReview } from "./api.js";
import { escapeHtml, formatDate, showToast } from "./ui.js";

function renderStars(rating) {
  const filled = Math.max(0, Math.min(5, Math.round(rating)));
  return "★".repeat(filled) + "☆".repeat(5 - filled);
}

function renderReviewsData(data) {
  const avgEl = document.getElementById("reviewsAvgScore");
  const starsEl = document.getElementById("reviewsStarsSummary");
  const countEl = document.getElementById("reviewsTotalCount");
  const listEl = document.getElementById("reviewsList");

  if (!listEl) return;

  const total = Number(data?.total_count || 0);
  const avg = Number(data?.average_rating || 0);

  if (avgEl) avgEl.textContent = total > 0 ? avg.toFixed(1) : "—";
  if (starsEl) {
    starsEl.textContent = total > 0 ? renderStars(avg) : "Поки без оцінок";
  }
  if (countEl) {
    countEl.textContent =
      total === 0
        ? "Станьте першим, хто залишить відгук"
        : `На основі ${total} відгуків`;
  }

  const reviews = data?.reviews || [];
  if (reviews.length === 0) {
    listEl.innerHTML = `
      <div class="empty-state">
        <div class="empty-state__title">Поки що немає відгуків</div>
        <p class="empty-state__text">
          Замовляли у нас роли чи сети? Поділіться своїм враженням — це допоможе іншим гостям і зробить наш сервіс ще кращим!
        </p>
      </div>
    `;
    return;
  }

  listEl.innerHTML = reviews
    .map(
      (rev) => `
      <article class="review-card">
        <div class="review-card__head">
          <span class="review-card__author">${escapeHtml(rev.author_name)}</span>
          <span class="review-card__stars" aria-label="Оцінка ${rev.rating} з 5">${renderStars(rev.rating)}</span>
        </div>
        <p class="review-card__text">${escapeHtml(rev.comment)}</p>
        <span class="review-card__date">${escapeHtml(formatDate(rev.created_at))}</span>
      </article>
    `
    )
    .join("");
}

export async function loadReviews() {
  try {
    const data = await fetchReviews();
    renderReviewsData(data);
  } catch {
    const countEl = document.getElementById("reviewsTotalCount");
    if (countEl) countEl.textContent = "Не вдалося завантажити відгуки";
  }
}

export function initReviews() {
  const starPicker = document.getElementById("starPicker");
  const ratingInput = document.getElementById("reviewRating");
  const form = document.getElementById("reviewForm");
  const errorEl = document.getElementById("reviewFormError");
  const submitBtn = document.getElementById("reviewSubmitBtn");

  function setRating(val) {
    if (ratingInput) ratingInput.value = String(val);
    starPicker?.querySelectorAll(".star-btn").forEach((btn) => {
      btn.classList.toggle("is-active", Number(btn.dataset.rating) <= val);
    });
  }

  starPicker?.addEventListener("click", (event) => {
    const btn = event.target.closest(".star-btn");
    if (!btn) return;
    setRating(Number(btn.dataset.rating));
  });

  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (errorEl) errorEl.hidden = true;

    const authorName = document.getElementById("reviewAuthor")?.value.trim() || "";
    const comment = document.getElementById("reviewComment")?.value.trim() || "";
    const rating = Number(ratingInput?.value || 5);

    if (authorName.length < 2) {
      if (errorEl) {
        errorEl.textContent = "Вкажіть ваше ім'я (мінімум 2 символи).";
        errorEl.hidden = false;
      }
      return;
    }

    if (comment.length < 5) {
      if (errorEl) {
        errorEl.textContent = "Напишіть хоча б кілька слів у відгуку (мінімум 5 символів).";
        errorEl.hidden = false;
      }
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Публікуємо...";
    }

    try {
      await submitReview({ author_name: authorName, rating, comment });
      form.reset();
      setRating(5);
      showToast("Дякуємо! Ваш відгук опубліковано.", "success");
      await loadReviews();
    } catch (err) {
      if (errorEl) {
        errorEl.textContent = err.message || "Не вдалося надіслати відгук.";
        errorEl.hidden = false;
      }
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Опублікувати відгук";
      }
    }
  });

  loadReviews();
}
