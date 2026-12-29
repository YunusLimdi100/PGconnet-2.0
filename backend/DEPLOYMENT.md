# PGConnect 3.0 — Zero-Cost Production Deployment Guide

Target architecture under a **strict ₹0 budget**:

| Layer | Service | Tier Notes |
|---|---|---|
| Frontend | **Cloudflare Pages** | Free static hosting with global CDN and HTTPS |
| Backend | **Render Free** (Python Web Service) | Spins down when idle (cold starts on first request); ephemeral local disk; single-process recommended on free memory |
| Database | **Neon PostgreSQL Free** | Serverless PostgreSQL; suspends idle compute (brief wake-up latency); free storage/compute quotas apply |

> **Important free-tier caveat:** Verify current plan limits and card requirements directly in each provider's dashboard before provisioning. Never enable paid add-ons or autoscaling. Do not deploy until explicitly authorized.

---

## 1. Environment Variables

Configure secrets in Render's Environment dashboard (never commit `.env` files).

| Variable | Dev | Staging / Production | Notes |
|---|---|---|---|
| `APP_ENV` | `development` | `production` (or `staging`) | Gates strict validation, HSTS, docs disabling |
| `APP_NAME` | `PGConnect API` | `PGConnect API` | FastAPI OpenAPI title |
| `DEBUG` | `false` | **Must be `false`** | Strict envs reject `true` |
| `DATABASE_URL` | Local PG or test URL | **Required PostgreSQL URL** | SQLite and non-PostgreSQL schemes rejected in strict envs |
| `DB_POOL_SIZE` | `5` | `5` | Keep small for Neon Free |
| `DB_MAX_OVERFLOW` | `5` | `5` | Burst connections above `DB_POOL_SIZE` |
| `DB_POOL_TIMEOUT_SECONDS` | `30` | `30` | Max wait for a pooled connection |
| `DB_POOL_RECYCLE_SECONDS` | `1800` | `1800` | Recycles idle connections (avoids Neon stale TCP drops) |
| `DB_CONNECT_TIMEOUT_SECONDS` | `10` | `10` | TCP/connect timeout |
| `JWT_SECRET_KEY` | Optional for `/health`; required for auth | **Required (≥32 random chars)** | Generate via `python -c "import secrets; print(secrets.token_urlsafe(48))"` |
| `JWT_ALGORITHM` | `HS256` | `HS256` (or `HS384`/`HS512`) | Explicit server allowlist |
| `JWT_ISSUER` | `pgconnect-api` | `pgconnect-api` | Validated on every access token |
| `JWT_AUDIENCE` | `pgconnect-web` | `pgconnect-web` | Validated on every access token |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | `15` | `15` | Short-lived access token (`1–120`) |
| `REFRESH_TOKEN_EXPIRE_DAYS` | `7` | `7` | Persistent session lifetime (`1–90`) |
| `REFRESH_TOKEN_COOKIE_NAME` | `pgconnect_refresh_token` | `pgconnect_refresh_token` | Must differ from `CSRF_COOKIE_NAME` |
| `REFRESH_TOKEN_COOKIE_PATH` | `/api/v1/auth` | `/api/v1/auth` | Must start with `/` |
| `REFRESH_TOKEN_COOKIE_SAMESITE` | `lax` | `none` (cross-site) / `lax` (same-site) | See Section 6 |
| `REFRESH_TOKEN_COOKIE_SECURE` | `false` (default in dev) | **Must be `true`** | Enforced in strict envs and whenever `SameSite=none` |
| `CSRF_COOKIE_NAME` | `pgconnect_csrf_token` | `pgconnect_csrf_token` | Double-submit cookie |
| `CSRF_HEADER_NAME` | `X-CSRF-Token` | `X-CSRF-Token` | Must match `CORS_ALLOWED_HEADERS` |
| `ALLOWED_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | **Required explicit `https://` origins** | Wildcard `*` and `http://` rejected in strict envs |
| `MAX_REQUEST_BODY_BYTES` | `1048576` | `1048576` | 1 MiB cap (`HTTP 413`) |
| `TRUSTED_PROXY_COUNT` | `0` | `1` (verify exact hop count on host) | Never set blindly; prevents spoofed `X-Forwarded-For` |
| `RATE_LIMIT_ENABLED` | `true` | `true` | See Section 8 |
| `RATE_LIMIT_*_PER_MINUTE` | Defaults in `.env.example` | Tune as needed | Per-IP and `(IP, email)` login limits |

---

## 2. Backend Build & Start Commands

**Local Windows development (from repository root):**

```powershell
python -m pip install -r backend/requirements.txt
python -m uvicorn backend.app.main:app --reload --port 8001
```

**Render Free Web Service (repository root as working directory):**

- **Build command:**
  ```bash
  pip install -r backend/requirements.txt
  ```
- **Start command (single worker for Render Free memory & in-memory limiter):**
  ```bash
  uvicorn backend.app.main:app --host 0.0.0.0 --port $PORT --workers 1
  ```

> Do not run `backend/main.py` in production.

---

## 3. Database URL Format (Neon PostgreSQL Free)

Plain `postgres://` and `postgresql://` URLs are automatically normalized to `postgresql+psycopg://` (psycopg v3 driver).

- **Application runtime URL:** Use Neon's SSL connection string (`?sslmode=require`).
- **Alembic migration URL:** Use Neon's **direct (non-pooled)** endpoint (do **not** run DDL migrations through a `-pooler` PgBouncer URL).

Example format (placeholders only):

```text
postgresql+psycopg://USER:PASSWORD@ep-example.region.aws.neon.tech/neondb?sslmode=require
```

---

## 4. Safe Migration Procedure

Never auto-run migrations inside application startup. Run them explicitly against the target database:

```powershell
# 1. Inspect PostgreSQL DDL offline first (from backend/)
Push-Location backend
$env:DATABASE_URL="postgresql+psycopg://USER:PASSWORD@HOST:5432/DB?sslmode=require"
alembic upgrade head --sql
Pop-Location
Remove-Item Env:DATABASE_URL

# 2. Apply pending migrations intentionally against the direct PostgreSQL URL
Push-Location backend
alembic upgrade head
Pop-Location
```

After migrating, provision the first administrator interactively (never automated, never committed):

```powershell
python -m backend.scripts.create_admin
```

---

## 5. CORS Configuration

- Set `ALLOWED_ORIGINS` to the exact Cloudflare Pages HTTPS origin(s), comma-separated, with **no trailing slash** and **no wildcard `*`**:
  ```text
  ALLOWED_ORIGINS=https://your-project.pages.dev
  ```
- If you later attach a custom domain, add it explicitly:
  ```text
  ALLOWED_ORIGINS=https://pgconnect.yourdomain.com
  ```
- Credentials (`allow_credentials=True`) are enabled automatically whenever origins are explicit.

---

## 6. Proxy, Cookie & Domain Topology

- **Cookie Path design:**
  - `pgconnect_refresh_token` is `HttpOnly` with `Path=/api/v1/auth` (never accessible to JavaScript and sent only to auth endpoints).
  - `pgconnect_csrf_token` is non-`HttpOnly` with `Path=/` so same-origin frontend JavaScript at `/` can read it after a full browser reload and send `X-CSRF-Token`.
- **Three topology behaviors:**
  - **Same-origin local dev (Vite proxy at `http://localhost:5173`):** `SameSite=lax`, `Secure=false`. Cookies are first-party; `document.cookie` at `/` reads `pgconnect_csrf_token` on cold reload, enabling seamless session restoration.
  - **Same-site custom domain (e.g., `app.yourdomain.com` + `api.yourdomain.com`):** `SameSite=lax`, `Secure=true`. Note that `document.cookie` does not share cookies across subdomains without an explicit `Domain=.yourdomain.com` attribute — verify in real browsers before relying on cross-subdomain `document.cookie` reads.
  - **Cross-site default domains (`*.pages.dev` vs `*.onrender.com`):** Both sit on the Public Suffix List, so browsers treat them as separate sites (`SameSite=none; Secure=true` required). Cross-site frontend JS **cannot** read the API domain's `pgconnect_csrf_token` cookie via `document.cookie`, and Safari ITP/strict privacy browsers may block third-party cookies entirely. **Cross-site cookie compatibility has not been verified in real browsers.**
- **Reverse proxy headers:**
  - `get_client_ip()` ignores `X-Forwarded-For` when `TRUSTED_PROXY_COUNT=0`.
  - When `TRUSTED_PROXY_COUNT=N` (`N > 0`), it reads the `N`-th IP from the right; if fewer than `N` hops are present, it falls back to `request.client.host` rather than trusting an unverified header.
  - Security decisions never trust `X-Forwarded-Host` or `X-Forwarded-Proto`.

---

## 7. Health & Readiness Endpoints

| Endpoint | Purpose | DB Query | Status Codes |
|---|---|---|---|
| `GET /api/v1/health` | **Liveness** — confirms process is alive | None | `200 {"status": "ok"}` |
| `GET /api/v1/ready` | **Readiness** — confirms DB connectivity | `SELECT 1` | `200 {"status": "ready"}` or `503 {"status": "unavailable"}` |

- Neither endpoint returns hostnames, credentials, URLs, or exception text.
- Configure Render's **Health Check Path** to `/api/v1/health` so a transient Neon wake-up/outage does not trigger infinite restart loops.

---

## 8. Rate-Limiting Deployment Strategy

The current `InMemorySlidingWindowRateLimiter` requires **zero external cost** and works well for:
- Local development and automated tests.
- A single-process Render Free instance (`--workers 1`).

**Known limitations:**
- Resets whenever the process restarts or Render Free spins down.
- Not shared across multiple workers or horizontally scaled instances.

**Zero-cost scaling path (via existing `RateLimiterBackend` protocol):**
1. **Recommended first step (edge, ₹0):** Enable Cloudflare's free WAF/rate-limiting rules in front of auth routes when using a custom domain.
2. **If multi-worker backend scaling is later needed:** Implement a small PostgreSQL-backed `RateLimiterBackend` using fixed-window atomic `INSERT ... ON CONFLICT DO UPDATE` counters (with periodic cleanup and fail-open/bounded timeout on transient DB blips). Keep in mind that DB-backed rate limiting adds write overhead and Neon compute wake-ups, so it is **intentionally not enabled** for the single-process free tier.
3. **Paid alternative (only if budget changes):** Managed Redis / Upstash behind `RateLimiterBackend`.

---

## 9. Deployment Verification Checklist

1. `APP_ENV=production`, `DEBUG=false`, strong `JWT_SECRET_KEY` (≥32 chars), PostgreSQL `DATABASE_URL` with SSL, explicit `https://` `ALLOWED_ORIGINS`.
2. `alembic upgrade head` completed against Neon's direct URL.
3. `GET /api/v1/health` returns `200 {"status": "ok"}`.
4. `GET /api/v1/ready` returns `200 {"status": "ready"}`.
5. `/docs`, `/redoc`, and `/openapi.json` return `404` in production.
6. Responses include `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Cache-Control: no-store` on `/api/*`.
7. First admin provisioned via `python -m backend.scripts.create_admin` (if needed).
8. CORS accepts only the configured frontend origin and rejects unknown origins.
9. Login/refresh cookies have `HttpOnly`, `Secure`, and appropriate `SameSite` flags.
10. Rate limiting returns `429` with `Retry-After` on abusive bursts.
11. Remember: Render Free cold-starts and Neon Free suspend can cause the first request after idle to take several seconds.

