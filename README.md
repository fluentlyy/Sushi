# Sushi Bar Berdichev

Full-stack restaurant website and Admin Panel for **Sushi Bar Berdichev**, built with **Python (FastAPI + SQLite)** and **Vanilla HTML / CSS / ES Modules**.

## Project Structure

```text
Sushi/
├── backend/              # Python FastAPI backend & automated tests
│   ├── app/
│   │   ├── main.py       # App factory, middleware, static serving
│   │   ├── config.py     # Environment settings loader (.env)
│   │   ├── database.py   # SQLite schema & menu seeding
│   │   ├── auth.py       # Admin HMAC-signed HttpOnly cookie auth
│   │   ├── middleware.py # Security headers, image cache, rate limiting
│   │   ├── schemas.py    # Pydantic v2 validation schemas
│   │   ├── routers/      # menu, orders, reviews, admin API routers
│   │   └── services/     # Telegram HTML order notification service
│   └── tests/            # pytest integration test suite
├── frontend/             # Public storefront & Admin Panel static files
│   ├── index.html        # Public storefront
│   ├── admin.html        # Admin Panel UI
│   ├── menu.json         # Menu catalog seed / sync snapshot
│   ├── css/              # reset.css, styles.css, admin.css
│   ├── js/               # Modular ES6 frontend application
│   └── imgs/             # Preserved product photographs (+ uploads/)
├── data/                 # Runtime SQLite database (sushi.db)
├── .env.example          # Environment variable template
├── requirements.txt      # Python dependencies
├── pytest.ini            # Pytest configuration
└── run.py                # Single-command server launcher
```

## Quick Start

1. **Create virtual environment & install dependencies:**
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\pip.exe install -r requirements.txt
   ```
2. **Configure environment variables:**
   Copy `.env.example` to `.env` and set your Telegram & Admin Panel credentials.
3. **Run the website:**
   ```powershell
   .\.venv\Scripts\python.exe run.py
   ```
4. **Open in browser:**
   - **Storefront:** http://127.0.0.1:5000/
   - **Admin Panel:** http://127.0.0.1:5000/admin
   - **API Docs (Swagger):** http://127.0.0.1:5000/docs

## Running Tests

```powershell
.\.venv\Scripts\pytest.exe -v
```
