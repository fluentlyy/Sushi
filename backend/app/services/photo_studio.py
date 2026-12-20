"""AI Photo Studio service powered by the Google Gemini API (image editing)."""

from __future__ import annotations

import base64
from typing import Any

import httpx

from app.config import Settings

GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"
ALLOWED_ASPECT_RATIOS: tuple[str, ...] = ("3:2", "4:3", "1:1", "16:9", "3:4")

STUDIO_PRESETS: dict[str, dict[str, str]] = {
    "single_roll": {
        "id": "single_roll",
        "label": "Студійний рол / страва",
        "description": "Точно така ж прямокутна темна глазурована керамічна тарілка, діагональний горіховий стіл та студійне світло.",
        "reference_image": "imgs/wave4/edited/unahi-premium.jpg",
        "aspect_ratio": "3:2",
        "prompt": (
            "Preserve the exact dish from Image 1 with 100% fidelity: keep the exact sushi pieces, "
            "piece count, fish cuts, fillings, toppings, sauces, sesame seeds, tobiko, and layout. "
            "Do not invent, swap, add, or remove any food ingredients. "
            "Completely remove all pink pickled ginger, green wasabi piles, soy sauce cups, "
            "chopsticks, plastic takeaway boxes, napkins, menus, hands, and background clutter — "
            "show ONLY the dish on the plate. "
            "Place the dish on the EXACT rectangular dark ceramic sushi plate shown in Image 2: "
            "positioned strictly horizontally straight-on (front and back edges perfectly horizontal, "
            "centered, filling roughly 85-90% of the 3:2 frame width), with gently rounded corners "
            "and a shallow, smoothly curved upturned lip/rim all around. The plate surface must have "
            "the exact speckled dark charcoal-gray to blue-black reactive satin-matte ceramic glaze "
            "with a subtle thin specular highlight along the front curved rim — NOT rough flat slate "
            "stone, NOT sharp 90-degree corners, and NOT tall vertical walls. "
            "Set the plate on the exact dark warm-toned walnut wood table with natural wood grain "
            "running diagonally from bottom-right to top-left, warmly illuminated in the foreground "
            "below the plate, with a deep soft shadow directly underneath the plate and fading "
            "smoothly into pure black in the upper background. "
            "Shoot from a front-facing 35-40 degree elevated food photography angle with shallow "
            "depth of field and rich, appetizing natural colors."
        ),
    },
    "set_platter": {
        "id": "set_platter",
        "label": "Студійний сет (велика тарілка)",
        "description": "Широке темне керамічне блюдо з органічним світло-бежевим краєм для сетів із кількох ролів.",
        "reference_image": "imgs/wave4/edited/set-4-rolls.jpg",
        "aspect_ratio": "3:2",
        "prompt": (
            "Preserve the exact sushi set from Image 1 with 100% fidelity: keep every roll, piece, "
            "piece count, fish cut, filling, topping, sauce, sesame seed, tobiko, and arrangement "
            "exactly as photographed. Do not invent, swap, add, or remove any food items. "
            "Completely remove all pink pickled ginger, green wasabi piles, soy sauce cups, "
            "chopsticks, plastic boxes, napkins, menus, hands, and background clutter — show ONLY "
            "the sushi set on the platter. "
            "Place the set on the EXACT wide stoneware platter shown in Image 2: a dark speckled "
            "charcoal-blue-gray satin-matte ceramic platter with a rounded-rectangle organic "
            "silhouette and a thin warm sandy-beige unglazed clay outer rim edge, sized naturally "
            "for a multi-roll set. Do NOT replace it with a rough flat slate slab, wooden board, "
            "or glossy black tray. "
            "Set the platter on the exact dark warm-toned walnut wood table with natural wood grain "
            "running diagonally, moody warm directional spotlight illuminating the sushi and front "
            "rim, deep soft contact shadow underneath, and a smooth dark vignette fading into pure "
            "black in the upper corners. "
            "Shoot from a 35-40 degree three-quarter elevated food photography angle with shallow "
            "depth of field, centered platter, landscape 3:2 framing."
        ),
    },
    "custom": {
        "id": "custom",
        "label": "Власна інструкція",
        "description": "Повністю власний опис редагування (за бажанням із еталонним фото стилю).",
        "reference_image": "imgs/wave4/edited/unahi-premium.jpg",
        "aspect_ratio": "3:2",
        "prompt": "",
    },
}

REFERENCE_OPTIONS: list[dict[str, str]] = [
    {
        "path": "imgs/wave4/edited/unahi-premium.jpg",
        "label": "Еталон: рол 2×4 (Унагі Преміум)",
    },
    {
        "path": "imgs/wave5/edited/empire-dragon.jpg",
        "label": "Еталон: рол в ряд (Empire Dragon)",
    },
    {
        "path": "imgs/wave4/edited/set-4-rolls.jpg",
        "label": "Еталон: сет (4 роли)",
    },
]

_EXT_TO_MIME: dict[str, str] = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}

_MIME_TO_EXT: dict[str, str] = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
}


class PhotoStudioError(Exception):
    """Domain error raised when Gemini image generation fails."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def detect_mime_type(ext: str) -> str:
    return _EXT_TO_MIME.get(ext.lower(), "image/jpeg")


def ext_from_mime(mime_type: str) -> str:
    return _MIME_TO_EXT.get(mime_type.lower().strip(), ".jpg")


def get_studio_config(settings: Settings) -> dict[str, Any]:
    """Return safe frontend configuration for the AI Photo Studio (never exposes API keys)."""
    available_refs = [
        ref for ref in REFERENCE_OPTIONS if (settings.client_dir / ref["path"]).is_file()
    ]
    return {
        "configured": settings.gemini_configured,
        "provider": "gemini",
        "model": settings.gemini_image_model,
        "aspect_ratios": list(ALLOWED_ASPECT_RATIOS),
        "default_aspect_ratio": "3:2",
        "default_preset": "single_roll",
        "presets": list(STUDIO_PRESETS.values()),
        "reference_options": available_refs,
    }


def _compose_prompt(prompt: str, extra_notes: str, has_reference: bool) -> str:
    sections: list[str] = []
    if has_reference:
        sections.append(
            "You are given two images:\n"
            "- Image 1 is the RAW dish photograph to edit. Preserve the food in Image 1 100% accurately.\n"
            "- Image 2 is the EXACT SCENE AND PLATE TEMPLATE. Replace the food sitting on the plate "
            "in Image 2 with ONLY the exact dish from Image 1.\n"
            "CRITICAL — PLATE & SCENE LOCK:\n"
            "- Keep the EXACT SAME plate from Image 2: identical silhouette, gently rounded corners, "
            "shallow smoothly curved upturned rim, speckled dark charcoal reactive ceramic glaze, "
            "horizontal alignment, and proportion in the frame. Do NOT invent a different plate, "
            "do NOT use rough flat slate stone, and do NOT rotate or reshape the plate.\n"
            "- Keep the EXACT SAME dark walnut wood table, diagonal wood grain, camera elevation, "
            "warm directional spotlight, and dark vignette fading to pure black at the top.\n"
            "- Re-light the dish from Image 1 naturally so it sits believably on the plate from "
            "Image 2 with realistic contact shadows and subtle sauce reflections, while keeping "
            "every ingredient, topping, and piece count 100% faithful to Image 1 and removing all "
            "clutter (ginger, wasabi, soy cups, chopsticks, plastic boxes, napkins)."
        )
    cleaned_prompt = prompt.strip()
    if cleaned_prompt:
        sections.append(cleaned_prompt)
    cleaned_notes = extra_notes.strip()
    if cleaned_notes:
        sections.append(f"Additional instructions: {cleaned_notes}")
    return "\n\n".join(sections)


async def generate_edited_photo(
    *,
    input_bytes: bytes,
    input_mime: str,
    prompt: str,
    extra_notes: str = "",
    reference_bytes: bytes | None = None,
    reference_mime: str | None = None,
    aspect_ratio: str = "3:2",
    api_key: str,
    model: str,
) -> dict[str, str]:
    """Call Google Gemini image generation API to edit the uploaded dish photo."""
    if not api_key:
        raise PhotoStudioError(
            "GEMINI_API_KEY не налаштовано в .env. Додайте ключ і перезапустіть сервер.",
            status_code=503,
        )

    final_prompt = _compose_prompt(
        prompt=prompt,
        extra_notes=extra_notes,
        has_reference=bool(reference_bytes),
    )
    if not final_prompt:
        raise PhotoStudioError("Вкажіть інструкцію для редагування фото.", status_code=400)

    parts: list[dict[str, Any]] = [
        {"text": final_prompt},
        {
            "inlineData": {
                "mimeType": input_mime,
                "data": base64.b64encode(input_bytes).decode("ascii"),
            }
        },
    ]
    if reference_bytes:
        parts.append(
            {
                "inlineData": {
                    "mimeType": reference_mime or "image/jpeg",
                    "data": base64.b64encode(reference_bytes).decode("ascii"),
                }
            }
        )

    payload: dict[str, Any] = {
        "contents": [{"parts": parts}],
        "generationConfig": {
            "responseModalities": ["TEXT", "IMAGE"],
            "imageConfig": {"aspectRatio": aspect_ratio},
        },
    }

    url = f"{GEMINI_API_BASE}/{model}:generateContent"
    headers = {
        "x-goog-api-key": api_key,
        "Content-Type": "application/json",
    }

    try:
        async with httpx.AsyncClient(timeout=120.0) as client:
            resp = await client.post(url, headers=headers, json=payload)
    except httpx.TimeoutException as exc:
        raise PhotoStudioError(
            "Перевищено час очікування відповіді від Gemini API. Спробуйте ще раз.",
            status_code=504,
        ) from exc
    except httpx.HTTPError as exc:
        raise PhotoStudioError(
            "Не вдалося з'єднатися з Gemini API. Перевірте мережу та спробуйте ще раз.",
            status_code=502,
        ) from exc

    if resp.status_code >= 400:
        detail = ""
        try:
            err_body = resp.json()
            if isinstance(err_body, dict):
                err_obj = err_body.get("error")
                if isinstance(err_obj, dict):
                    detail = str(err_obj.get("message") or "").strip()
        except ValueError:
            detail = ""
        # Ensure the key is never echoed in error details
        if api_key and detail:
            detail = detail.replace(api_key, "[REDACTED]")
        msg = f"Gemini API повернув помилку ({resp.status_code})"
        if detail:
            msg = f"{msg}: {detail[:300]}"
        mapped_status = 429 if resp.status_code == 429 else 502
        raise PhotoStudioError(msg, status_code=mapped_status)

    try:
        data = resp.json()
    except ValueError as exc:
        raise PhotoStudioError(
            "Gemini API повернув некоректний JSON.",
            status_code=502,
        ) from exc

    candidates = data.get("candidates") or []
    if not candidates:
        block_reason = (data.get("promptFeedback") or {}).get("blockReason")
        reason_text = f" ({block_reason})" if block_reason else ""
        raise PhotoStudioError(
            f"Gemini API не повернув жодного варіанта зображення{reason_text}.",
            status_code=502,
        )

    candidate = candidates[0] or {}
    content_parts = (candidate.get("content") or {}).get("parts") or []
    text_notes: list[str] = []
    image_b64 = ""
    image_mime = "image/jpeg"

    for part in content_parts:
        if not isinstance(part, dict):
            continue
        if part.get("text"):
            text_notes.append(str(part["text"]).strip())
        inline = part.get("inlineData") or part.get("inline_data")
        if isinstance(inline, dict) and inline.get("data") and not image_b64:
            image_b64 = str(inline["data"]).strip()
            image_mime = str(
                inline.get("mimeType") or inline.get("mime_type") or "image/jpeg"
            ).strip()

    if not image_b64:
        finish_reason = candidate.get("finishReason") or "unknown"
        note_hint = " ".join(text_notes).strip()
        extra = f" Повідомлення моделі: {note_hint[:240]}" if note_hint else f" Причина: {finish_reason}."
        raise PhotoStudioError(
            f"Модель не повернула зображення.{extra}",
            status_code=502,
        )

    return {
        "image_base64": image_b64,
        "mime_type": image_mime,
        "model": model,
        "note": "\n".join(text_notes).strip(),
    }
