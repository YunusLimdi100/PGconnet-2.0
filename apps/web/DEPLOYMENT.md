# PGConnect 3.0 — Frontend & Same-Origin Proxy Deployment Guide

This guide covers the repository-side deployment foundation for **Cloudflare Pages (Static SPA + Pages Function Proxy)** → **Render Free (FastAPI)** → **Neon Free (PostgreSQL)** under a strict **₹0 / no-card** budget.

> No resources are deployed automatically by these files.

---

## 1. Request Flow & Same-Origin Architecture

```text
Browser -> https://<project>.pages.dev/api/v1/*
        -> Cloudflare Pages Function (functions/api/[[path]].ts)
        -> https://<service>.onrender.com/api/v1/*
```

- `*.pages.dev` and `*.onrender.com` are cross-site (both sit on the Public Suffix List).
- Routing `/api/*` through a Cloudflare Pages Function makes both cookies first-party host-only cookies on `https://<project>.pages.dev`:
  - `pgconnect_refresh_token` (`HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/api/v1/auth`)
  - `pgconnect_csrf_token` (JS-readable, `Secure`, `SameSite=Lax`, `Path=/`)
- The proxy uses `response.headers.getSetCookie()` (with `getAll("Set-Cookie")` fallback) and `headers.append("Set-Cookie", ...)` so both cookies survive intact without overwriting or comma-folding.

---

## 2. Routing & SPA Fallback

- **`apps/web/public/_routes.json`** restricts Pages Function invocations strictly to `/api/*`:
  ```json
  {
    "version": 1,
    "include": ["/api/*"],
    "exclude": []
  }
  ```
  Static files (`/assets/*`, `/images/pgs/*`, `/favicon.svg`) and SPA routes bypass Functions and do **not** consume the 100,000 requests/day free quota.
- **No `_redirects` `/* /index.html 200` rule is needed:** Cloudflare Pages enables native SPA fallback automatically when no `404.html` exists in `dist/`, serving `/index.html` (`200`) for `/`, `/browse`, `/pg/:id`, `/login`, `/register`, `/account/*`, and `/provider/*` without triggering infinite-loop warnings.

---

## 3. Environment Variables

### Cloudflare Pages — Build-Time (`VITE_*`, public in bundle)

| Variable | Production Value | Notes |
|---|---|---|
| `VITE_DATA_SOURCE` | `api` | Disables local fixtures |
| `VITE_API_BASE_URL` | *(empty string)* | Resolves API calls to same-origin `/api/v1` |
| `VITE_MEDIA_BASE_URL` | *(empty string)* | Optional future R2 public URL |

> Never put a Render URL or secret in any `VITE_*` variable.

### Cloudflare Pages — Runtime Secret / Env Binding (server-side only)

| Variable | Production Value | Notes |
|---|---|---|
| `BACKEND_ORIGIN` | `https://<your-service>.onrender.com` | **Required.** Must be a clean `https://` origin (no trailing path, query, or credentials) |
| `ALLOW_INSECURE_BACKEND` | *(unset in prod)* | Local dev only: set `"true"` to allow `http://127.0.0.1:8001` |

### Local Development (unchanged)

- `apps/web/vite.config.ts` continues proxying `/api` and `/pgs` to `http://127.0.0.1:8001`.
- Leave `VITE_API_BASE_URL=` empty (or use `http://localhost:8001/api/v1` as before — leaving it empty matches production same-origin behavior best).

---

## 4. Cloudflare Pages Build Configuration

- **Framework preset:** Vite (or None)
- **Root directory:** `apps/web`
- **Build command:** `npm run build`
- **Build output directory:** `dist`
- **Functions directory:** `apps/web/functions` (auto-detected under root `apps/web`)

---

## 5. Render Free Backend Configuration

A minimal zero-secret Blueprint is provided at repo root in `render.yaml` (`autoDeploy: false`):

- **Runtime:** Python `3.13.1` (`PYTHON_VERSION=3.13.1`)
- **Plan:** `free`
- **Build command:** `pip install -r backend/requirements.txt`
- **Start command:** `uvicorn backend.app.main:app --host 0.0.0.0 --port $PORT --workers 1`
- **Health check path:** `/api/v1/health` (no DB query, avoids wasting Neon compute hours)
- **Secrets to enter manually in Render Dashboard (`sync: false`):**
  - `DATABASE_URL` (Neon PostgreSQL URL with `?sslmode=require`)
  - `JWT_SECRET_KEY` (new ≥32-char random value; never reuse local `.env`)
  - `ALLOWED_ORIGINS` (`https://<your-project>.pages.dev`, no trailing slash)
- Leave all `R2_*` variables unset for a no-card launch (media uploads return HTTP `503`, handled gracefully in the UI).
- Do **not** auto-run migrations or seeding during startup.

---

## 6. Local Proxy Testing

- **Unit tests (Node 22, zero extra installs):** bundled via Vite's `esbuild` and executed with `node --test` (`apps/web/tests/apiProxy.test.ts`).
- **Full local Cloudflare runtime emulation:** Requires Cloudflare's **`wrangler`** CLI (`wrangler pages dev`), which is **not** currently installed in this environment. Install it only when you want to emulate `workerd` locally:
  ```powershell
  npm install -D wrangler   # optional, not required for build or unit tests
  ```

---

## 7. Known Cloudflare & Render Limitations

- **Cloudflare Pages Functions Free:** 100,000 requests/day account-wide, 10 ms CPU time per request (waiting on upstream I/O does not count against CPU time), 50 subrequests/invocation, 128 MB isolate memory, 100 MB zone request body cap.
- **Render Free:** 0.1 CPU / 512 MB RAM, 5 GB/mo outbound bandwidth, spins down after 15 minutes idle (~50–60s cold start). Verify cold-start wake-up behavior through Pages Functions after the first deployment.
- **No automatic retries:** Proxy never retries failed requests so non-idempotent `POST`/`PATCH` actions are not duplicated.
- **Client IP forwarding (`TRUSTED_PROXY_COUNT`):** Keep at `0` until you inspect actual `X-Forwarded-For` hops in a live Cloudflare → Render request, then configure accurately so users do not share a single rate-limit bucket.
- **R2 deferred:** Cloudflare R2 requires a payment method on file even on its Free tier. The 8 existing legacy images in `apps/web/public/images/pgs/` serve free from Cloudflare Pages.

