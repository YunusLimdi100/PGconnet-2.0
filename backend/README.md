# PGConnect 3.0 Backend

Modular FastAPI + SQLAlchemy 2.0 + Alembic backend scaffolded under `backend/app/`.
Legacy `backend/main.py` and `backend/pgconnect.db` remain separate and untouched.

## Local Startup

From the repository root:

```powershell
python -m uvicorn backend.app.main:app --reload --port 8001
```

Copy `backend/.env.example` to `backend/.env` and configure `DATABASE_URL`, `JWT_SECRET_KEY`, and `ALLOWED_ORIGINS` (never commit `.env`).

## Authentication & Token Transport (Phase 6.2)

Endpoints mounted under `/api/v1/auth`:

- `POST /api/v1/auth/register` — registers a normal user (`role` is always forced to `user`; unexpected fields rejected with `422`).
- `POST /api/v1/auth/login` — verifies Argon2id credentials, updates `last_login_at`, returns a short-lived `access_token` + `csrf_token`, and sets the `HttpOnly` refresh-token cookie + matching CSRF cookie.
- `POST /api/v1/auth/refresh` — verifies CSRF double-submit token, atomically rotates the refresh-token session, detects reuse (revoking the entire token family), and returns a new access token + rotated cookies.
- `POST /api/v1/auth/logout` — verifies CSRF double-submit token, revokes the current refresh session, and clears auth cookies.
- `GET /api/v1/auth/me` — returns the authenticated user's safe profile from the database.

### Frontend Integration Contract (React / Cloudflare + Render)

1. Hold `access_token` and `csrf_token` **in application memory only** (never store refresh tokens in `localStorage` or `sessionStorage`).
2. Send `Authorization: Bearer <access_token>` on protected API requests.
3. On `/api/v1/auth/login`, `/api/v1/auth/refresh`, and `/api/v1/auth/logout`, use `credentials: "include"`.
4. On `/api/v1/auth/refresh` and `/api/v1/auth/logout`, send header `X-CSRF-Token: <csrf_token>` (value received in memory from the latest `login`/`refresh` response, or read from cookie on same-origin deployments).
5. In cross-site HTTPS production deployments (Cloudflare Pages/Workers + Render API), set:
   - `APP_ENV=production`
   - `REFRESH_TOKEN_COOKIE_SAMESITE=none`
   - `REFRESH_TOKEN_COOKIE_SECURE=true` (enforced in staging/production)
   - `ALLOWED_ORIGINS=https://<your-frontend-domain>` (explicit origin, no `*`)
6. For same-origin local development behind the Vite proxy, `REFRESH_TOKEN_COOKIE_SAMESITE=lax` and `REFRESH_TOKEN_COOKIE_SECURE=false` work over HTTP.

## First Administrator Provisioning

Run interactively from the repository root (never executed automatically on startup):

```powershell
python -m backend.scripts.create_admin
```

The script prompts for email, full name, and password via `getpass`, validates strength, hashes with Argon2id, refuses duplicate administrators, and never overwrites existing accounts.

## API Reference & Deployment Readiness

- See [API_REFERENCE.md](API_REFERENCE.md) for the consolidated `/api/v1` contract, auth/CSRF flow, role matrix, and legacy-to-v1 migration notes.
- See [DEPLOYMENT.md](DEPLOYMENT.md) for the zero-cost deployment guide (Cloudflare Pages + Render Free + Neon PostgreSQL Free), environment variable matrix, migration procedure, cookie/CORS topology, and rate-limiting strategy.

## Alembic Migrations

From `backend/`:

```powershell
alembic upgrade head --sql   # Preview PostgreSQL DDL offline
alembic upgrade head         # Apply against configured DATABASE_URL
```

## Tests

From the repository root:

```powershell
python -m pytest backend/tests -v
```
