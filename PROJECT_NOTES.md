# Project Notes & Handoff Guide — Sushi Bar Berdichev

> **Purpose:** Complete context and workflow notes so any new AI chat / developer session on another machine (e.g. laptop) can pick up right where we left off without losing project history, conventions, or the dish photo-editing workflow.

---

## 1. Project Overview & Tech Stack

**Sushi Bar Berdichev** is a full-stack restaurant storefront + Admin Panel:
- **Backend:** Python 3, FastAPI, SQLite (`data/sushi.db`), Pydantic v2 (`backend/app/`)
- **Frontend:** Vanilla HTML5, CSS3, ES6 Modules (`frontend/`) — no bundler required
- **Server launcher:** `run.py` (serves storefront at `http://127.0.0.1:5000/`, Admin Panel at `/admin`, Swagger docs at `/docs`)
- **Tests:** `pytest` integration suite (`backend/tests/`, run with `.\.venv\Scripts\pytest.exe -v`)
- **Integrations:**
  - Telegram Bot HTML order notifications (`backend/app/services/`)
  - Online card payments (LiqPay + mock mode) & free delivery from 500 UAH
  - Admin Panel with HMAC-signed HttpOnly cookie auth, menu CRUD, drag/reorder, photo upload, **AI Photo Studio (Gemini image editing + style reference + `imgs/generated/` gallery)**, promo codes, analytics, and auto-sync to `frontend/menu.json`
  - GitHub Pages static storefront preview workflow (`.github/`)

---

## 2. Milestones & What Has Been Built (Git History)

1. **`v2.0` (`f0c9cc9`)** — Full rebuild into unified FastAPI + SQLite architecture with Admin Panel (`frontend/admin.html`, `backend/app/`).
2. **`v2.1` (`c25c434`)** — Editorial storefront redesign, promo codes, analytics, and admin security pack.
3. **CI (`9bfd7c5`)** — Added GitHub Pages static storefront preview workflow.
4. **`v2.2` (`68f961a`)** — 9-category menu restructure (152 items total) & retouched `frontend/imgs/interior.jpg`.
5. **`v2.3` (`299d283`)** — Online card payments (LiqPay + mock) and free delivery threshold from 500 UAH.
6. **Photo Library Cleanup (`794a295`, `bf27769` `v2.4`)** — Organized 82 dish photos into clean category folders (`burgers/`, `hot/`, `maki/`, `philadelphia/`, `rolls/`, `salads/`, `sets/`, `sushi/`, `unassigned/`, `wave3/`), polished admin photo management, and fixed image `Cache-Control` headers.
7. **Latest (`e098519`)** —
   - **Auto-sync `menu.json`:** `backend/app/routers/admin.py` now automatically exports SQLite `menu_items` to `frontend/menu.json` on every admin create / update / delete / reorder (via `_auto_sync_menu_json`, skipped in `test` env).
   - **Dynamic Hero Bento (`frontend/js/menu.js`, `frontend/js/app.js`, `frontend/index.html`):** Hero 3-photo bento grid dynamically picks 3 dishes with real photos (excluding drinks/placeholders): 1 main (`philadelfii`/`rolls`), 1 set (`sets`), 1 variety (`hot`/`burgers`/`sushi`/`soupes-salades`), and auto-rotates every 12s (pauses on hover or hidden tab).
   - **Mobile polish (`frontend/css/styles.css`):** Hides the redundant `#featured` carousel section and nav/footer links on mobile.
   - **Photo Waves 4 & 5:** Added raw + AI-edited studio photos in `frontend/imgs/wave4/` and `frontend/imgs/wave5/` and mapped them in `frontend/menu.json`.

---

## 3. Dish Photo Editing Workflow (IMPORTANT — Ongoing Task)

We have been progressively replacing `imgs/placeholder.jpg` across the 152-item menu with real, studio-styled dish photographs in **waves** (`wave3`, `wave4`, `wave5`, and future `wave6+`).

### Visual Style Specification (MUST Match Existing Edited Photos)
Every edited dish photo follows one consistent editorial restaurant look (see reference examples: `frontend/imgs/wave5/edited/empire-dragon.jpg` and `frontend/imgs/wave4/edited/set-4-rolls.jpg`):

- **Preserve the real dish 100%:** Keep the exact sushi pieces, fish cuts, toppings, sauces, sesame seeds, tobiko, piece count, and arrangement from the raw photo. Do not invent or swap ingredients.
- **Plating:** Replace white/plastic/takeaway plates with a **dark matte charcoal/slate ceramic rectangular sushi plate** (sleek matte black/dark-gray rectangular plate for single rolls; slightly wider dark stoneware platter with subtle organic rim for multi-roll sets).
- **Remove clutter:** Completely remove pink pickled ginger, green wasabi piles, soy sauce cups, chopsticks, plastic boxes, napkins, menus, or background clutter — only the dish on the dark plate.
- **Table surface:** Dark warm-toned rustic/walnut wood table with natural wood grain.
- **Lighting & mood:** Moody, warm editorial restaurant photography — soft directional spotlight illuminating the sushi and front rim of the plate, rich appetizing natural colors, smooth dark vignette fading into the top/back corners.
- **Framing & format:**
  - 35–45° three-quarter elevated food photography angle
  - Shallow depth of field, centered dish, landscape ~3:2 aspect ratio
  - Saved as `.jpg` (~700–850 KB high-quality JPEG)

### Step-by-Step Workflow for Adding a New Photo Wave (`wave6`, `wave7`, ...)
1. User drops raw dish photos into `frontend/imgs/wave<N>/` (or attaches them in chat).
2. Inspect each raw photo and identify which menu item(s) in `frontend/menu.json` it matches (confirm ambiguous matches with the user before assigning).
3. Edit each photo (using the image generator/editor tool) to match the **Visual Style Specification** above, using the raw photo as reference (and optionally `frontend/imgs/wave5/edited/empire-dragon.jpg` or `frontend/imgs/wave4/edited/set-4-rolls.jpg` as style reference).
4. Save edited outputs to `frontend/imgs/wave<N>/edited/<descriptive-slug>.jpg` (or move into the category folder `frontend/imgs/<category>/<slug>.jpg`).
5. Update the `image` field for each matched dish in:
   - `frontend/menu.json` (e.g., `"image": "imgs/wave6/edited/..."`)
   - `data/sushi.db` (`menu_items` table) if the local database already exists — **note:** `database.py` seeds from `menu.json` on fresh DB creation, while existing DB rows can be updated via Admin Panel (which now auto-syncs `menu.json`) or a quick SQLite update script.
6. Verify in the browser (`http://127.0.0.1:5000/`) that images load cleanly and look cohesive on the dark editorial storefront.

### Completed Wave Mappings (Waves 3–5 & Unassigned)
- **Wave 3 (`frontend/imgs/wave3/edited/`):**
  - `burgers` #133 `Хенд рол з тунцем` → `imgs/wave3/edited/burrito-5-tuna.jpg`
  - `burgers` #134 `Хенд рол з лососем` → `imgs/wave3/edited/burrito-4-salmon.jpg`
  - `burgers` #135 `Хенд рол з вугрем` → `imgs/wave3/edited/burrito-6-unagi.jpg`
  - `burgers` #139 `Хот Дог з креветкою` → `imgs/wave3/edited/hotdog-2-crispy.jpg`
  - `burgers` #140 `Хот Дог з вугрем` → `imgs/wave3/edited/hotdog-1-nori-shrimp.jpg`
  - *(Unused extra in wave3/edited: `hotdog-3-crispy-wide.jpg`)*
- **Wave 4 (`frontend/imgs/wave4/edited/`):**
  - `sets` #5 `Сет Вашингтон` → `imgs/wave4/edited/set-4-rolls.jpg`
  - `sets` #131 `Сет Запечений` → `imgs/wave4/edited/set-hot-3-rolls.jpg`
  - `philadelfii` #25 `Дракон` → `imgs/wave4/edited/drakon-imperatora.jpg`
  - `rolls` #132 `Унагі Преміум` → `imgs/wave4/edited/unahi-premium.jpg`
  - `soupes-salades` #141 `Равлики` → `imgs/wave4/edited/ravlyky-6pcs.jpg`
- **Wave 5 (`frontend/imgs/wave5/edited/`):**
  - `philadelfii` #24 `Червоний дракон` → `imgs/wave5/edited/tuna-top-roll.jpg`
  - `philadelfii` #29 `Дракон імператора` → `imgs/wave5/edited/empire-dragon.jpg`
  - `hot` #136 `Запечений з морським окунем` → `imgs/wave5/edited/hot-red-tobiko-cap.jpg`
  - `hot` #137 `Запечений з тунцем` → `imgs/wave5/edited/hot-black-sesame-unagi.jpg`
  - `hot` #138 `Запечений з лососем` → `imgs/wave5/edited/hot-white-sesame-dot.jpg`
- **Unassigned pool (`frontend/imgs/unassigned/`):**
  - `roll-seared-salmon.jpg` (currently used by #111 `Філадельфія преміум`)
  - Unused extras: `roll-18-17-41.jpg`, `roll-18-21-47.jpg`, `set-18-18-24.jpg`, `set-mega-hot-alt.jpg`

---

## 4. Current Menu Photo Coverage (92 / 152 Done, 60 Remaining)

| Category | Total | With Photo | Missing |
| --- | ---: | ---: | ---: |
| `sets` | 21 | 21 | **0** (Complete) |
| `hot` | 11 | 11 | **0** (Complete) |
| `burgers` | 11 | 11 | **0** (Complete) |
| `philadelfii` | 15 | 11 | 4 |
| `rolls` | 43 | 23 | 20 |
| `maki` | 9 | 3 | 6 |
| `sushi` | 20 | 9 | 11 |
| `soupes-salades` | 11 | 3 | 8 |
| `drinks` | 11 | 0 | 11 |
| **Total** | **152** | **92** | **60** |

### Dishes Still Needing Photos
- **`philadelfii` (4):** #27 Сріблястий дракон, #104 Філадельфія рол з копченим лососем, #106 Філадельфія абсолют, #107 Філадельфія креветка
- **`rolls` (20):** #28 Хатате спайс, #33 Рол 'Піттсбург', #35 Мон рол, #43 Арізона рол, #54 Рол Ебі Блек, #56 Рол Сакура, #61 Танейма унагі, #62 Танейма з лососем, #63 Танейма з лососем копченим, #65 Хаманіші, #68 Адзаяка, #69 Аніме, #71 Банзай, #73 Ебі Голд, #74 Чіз Сурімі, #75 Кіото, #76 Боніто, #144 Кранч креветка, #145 Кранч вугор, #146 Кранч лосось
- **`maki` (6):** #46 Макі з лососем, #47 Макі лосось копчений, #48 Рол з авокадо, #49 Макі з тунцем, #50 Хіяші рол, #52 Макі окунь
- **`sushi` (11):** #90 Ікра тобіко, #91 Лосось копчений, #92 Червоний окунь, #93 Ікра червона, #94 Тигрова креветка, #95 Хіяші вакаме, #96 Вугор копчений, #97 Лосось, #98 Спайсі з гребінцем, #100 Спайсі з вугром, #101 Спайсі з лососем
- **`soupes-salades` (8):** #112 Хіяші вакаме, #113 Кіцуне, #114 Якудза, #115 Суп Місо, #116 Суп Суімоно, #117 Суп Унагі, #118 Суп Сяке, #119 Суп Місо з тунцем
- **`drinks` (11):** #120 Імбир, #121 Васабі, #122 Соєвий соус, #123 Coca-Cola, #124 Coca-Cola Zero, #125 Fanta Апельсин, #126 Sprite, #127 Сік Rich Апельсин, #128 Сік Rich Мультифрукт, #129 Моршинська негазована, #142 Соус Унагі

---

## 5. Setup on a New Machine (Laptop Checklist)

```powershell
git clone https://github.com/fluentlyy/Sushi.git
cd Sushi
python -m venv .venv
.\.venv\Scripts\pip.exe install -r requirements.txt
```

1. Copy `.env` from the main PC (or recreate from `.env.example`).
   - To enable the **AI Фотостудія** tab in the Admin Panel, set `GEMINI_API_KEY` (and optionally `GEMINI_IMAGE_MODEL=gemini-2.5-flash-image`) in `.env`.
   - Generated photos saved from the Admin Panel are stored in `frontend/imgs/generated/` and automatically appear in the Dish Modal gallery picker.
2. *(Optional)* Copy `data/sushi.db` from the main PC if you want existing orders/reviews/admin data; otherwise `run.py` auto-creates and seeds `data/sushi.db` from `frontend/menu.json` (which already contains all 152 items and all wave 3–5 photo paths).
3. Start the server: `.\.venv\Scripts\python.exe run.py`
4. Run tests: `.\.venv\Scripts\pytest.exe -v`
