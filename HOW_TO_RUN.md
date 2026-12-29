# How to Run PGConnect 3.0 Locally

This guide covers running the **PGConnect 3.0** modular FastAPI backend (`backend.app.main:app`) and React/Vite frontend (`apps/web`) locally on Windows PowerShell.

> **Important:** Always run the modular backend (`backend.app.main:app`), **not** the legacy monolithic backend (`backend.main:app`). Both default to port `8001`.

---

## Prerequisites

- **Python 3.13+** with project dependencies installed (`backend/requirements.txt`)
- **Node.js 20+** and `npm`
- **PostgreSQL** running locally (default database: `pgconnect_v3` on `localhost:5432`)

---

## 1. Environment Setup (One-Time)

1. Create `backend/.env` from `backend/.env.example` if you haven't already:

   ```powershell
   Copy-Item backend\.env.example backend\.env
   ```

2. Configure at least these values in `backend/.env`:

   - `DATABASE_URL`: your local PostgreSQL URL targeting `pgconnect_v3`
     (example format: `postgresql+psycopg://USER:PASSWORD@localhost:5432/pgconnect_v3`)
   - `JWT_SECRET_KEY`: generate a random local secret:

     ```powershell
     python -c "import secrets; print(secrets.token_urlsafe(48))"
     ```

   - `ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173`

   > Leaving the Cloudflare R2 fields blank is fine for local development (media upload endpoints return `503` until R2 is configured). Never commit `backend/.env`.

3. *(Optional)* Frontend overrides: copy `apps/web/.env.example` to `apps/web/.env.local` if you need a custom API URL or fixture mode. By default, the Vite dev server proxies `/api/*` to `http://127.0.0.1:8001`.

---

## 2. Database Migrations (First-Time Setup or After New Migrations)

Make sure the `pgconnect_v3` database exists in PostgreSQL, then run from `backend/`:

```powershell
cd backend
alembic upgrade head
alembic current
cd ..
```

Expected revision: `0006_provider_inquiries (head)`.

---

## 3. Start the Application (Two Terminals)

### Terminal 1 — Backend (FastAPI)

From the **project root**:

```powershell
uvicorn backend.app.main:app --reload --host 127.0.0.1 --port 8001
```

`backend/app/core/config.py` automatically loads `backend/.env`, so no extra `--env-file` flag is needed.

- API base URL: `http://127.0.0.1:8001/api/v1`
- Swagger UI: `http://127.0.0.1:8001/docs`
- Liveness check: `http://127.0.0.1:8001/api/v1/health`
- DB readiness check: `http://127.0.0.1:8001/api/v1/ready`

### Terminal 2 — Frontend (React + Vite)

```powershell
cd apps/web
npm install   # only needed first time or after dependency changes
npm run dev
```

- App URL: `http://localhost:5173`
- Browse listings: `http://localhost:5173/browse`
- Register (Student or Property Provider): `http://localhost:5173/register`
- Sign in: `http://localhost:5173/login`

---

## 4. Quick Health & Proxy Checks

Run these in a third PowerShell terminal while both servers are up:

```powershell
Invoke-RestMethod http://127.0.0.1:8001/api/v1/ready
Invoke-RestMethod "http://127.0.0.1:8001/api/v1/listings?page=1&limit=6"
Invoke-RestMethod "http://localhost:5173/api/v1/listings?page=1&limit=6"
```

- `ready` should return `status : ready`.
- `listings` may return `items: []` on a fresh database until active listings are added.

---

## 5. Running Tests & Builds

### Backend

From the project root:

```powershell
python -m pytest backend/tests -v
python -m compileall -q backend/app backend/scripts backend/alembic/env.py backend/alembic/versions
```

### Frontend

From `apps/web/`:

```powershell
npm run typecheck
npm run build
```

---

## 6. Troubleshooting

### Browse page shows `"Unable to load listings"` / `"Not Found"`
You likely have the **legacy** backend (`backend.main:app`) still listening on port `8001`, which shadows the v3 backend on Windows.

1. Check what owns port `8001`:

   ```powershell
   Get-NetTCPConnection -LocalPort 8001 | Select-Object LocalAddress, LocalPort, State, OwningProcess
   Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'python|uvicorn' } | Select-Object ProcessId, CommandLine | Format-List
   ```

2. Stop only the conflicting PGConnect `uvicorn` processes, then restart with:

   ```powershell
   uvicorn backend.app.main:app --reload --host 127.0.0.1 --port 8001
   ```

3. Verify `http://127.0.0.1:8001/openapi.json` shows version `3.0.0` and includes `/api/v1/listings`.

### Login fails with `500 Authentication service is misconfigured`
Check that `JWT_SECRET_KEY` in `backend/.env` is not empty.

### Browse page loads but shows zero listings
The `pgconnect_v3` database has no active rows in `pg_listings` yet. Register a **Property Provider** at `/register`, sign in, and create an active listing via `POST /api/v1/provider/listings` (or use `http://127.0.0.1:8001/docs` while authenticated).

