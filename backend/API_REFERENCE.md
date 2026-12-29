# PGConnect 3.0 — Consolidated API Reference

**Base URL:** `/api/v1`  
**Local dev:** `http://127.0.0.1:8001/api/v1`  
**Interactive OpenAPI:** `/docs` and `/openapi.json` (disabled automatically when `APP_ENV=production`).

---

## 1. Roles

- **Student / User (`user`):** Browse active listings, manage own shortlist, submit/track/withdraw own consent-bound inquiries, update own `full_name` and optional `phone`. (Legacy booking-request routes remain available for backward compatibility.)
- **Property Provider / Contractor (`contractor` internally):** Publicly registered via `POST /api/v1/auth/register-provider` with no manual approval or KYC. Manages own listings (`pg_listings.owner_user_id`), listing images, and inquiries received on owned listings. Also retains legacy assigned-listing contractor routes.
- **Admin (`admin`):** Internal platform-wide user/contractor management, contractor assignments, listing CRUD, booking oversight, media management, and pending-deletion recovery. No public registration or graphical Admin Portal.

All roles and account statuses (`active` / `disabled`) are read from PostgreSQL on every protected request. JWTs carry **no role claim**.

---

## 2. Authentication, Cookies & CSRF Flow

1. **Student Register:** `POST /api/v1/auth/register` → always creates `role="user"`. Extra fields (`role`, `status`, `is_email_verified`, etc.) return `422`.
   - Body: `{ email: string, password: string (8–128 chars, letter + digit), full_name: string (1–120 chars) }`.
   - Response (`201`): `UserPublic` including nullable `phone`. Does **not** auto-login or issue cookies.
2. **Property Provider Register:** `POST /api/v1/auth/register-provider` → always creates `role="contractor"` (no manual approval or verification).
   - Body: identical strict schema (`extra="forbid"`) — client must never send `role`.
   - Shares IP rate-limit scope `auth_register_ip` with `/auth/register`.
   - Response (`201`): `UserPublic` with `role: "contractor"`, `status: "active"`, `phone: null`. Does **not** auto-login or issue cookies.
3. **Login:** `POST /api/v1/auth/login` with `credentials: "include"`:
   - Returns `{ access_token, token_type: "bearer", expires_in, csrf_token, user }`.
   - Sets `HttpOnly` cookie `pgconnect_refresh_token` (`Path=/api/v1/auth`, `Secure` in staging/production).
   - Sets double-submit cookie `pgconnect_csrf_token` (`Path=/`).
   - Hold `access_token` and `csrf_token` **in memory only** (never store refresh tokens in `localStorage`).
4. **Authenticated requests:** send `Authorization: Bearer <access_token>`.
5. **Refresh:** `POST /api/v1/auth/refresh` with `credentials: "include"` and header `X-CSRF-Token: <csrf_token>`. Rotates refresh cookie and returns a new access token + CSRF token. Replaying a rotated/revoked token revokes the entire token family (`401`).
6. **Logout:** `POST /api/v1/auth/logout` with `credentials: "include"` and header `X-CSRF-Token: <csrf_token>`. Revokes the session and clears auth cookies.

For cross-site Cloudflare Pages + Render HTTPS hosting, configure `REFRESH_TOKEN_COOKIE_SAMESITE=none`, `REFRESH_TOKEN_COOKIE_SECURE=true`, and read `csrf_token` from the JSON response body.

---

## 3. Authorization Matrix (Phase 8.1 Updated)

| Method | Endpoint | Auth / Role | Scope / Ownership | Rate-Limit Scope |
|---|---|---|---|---|
| `GET` | `/health` | Public | Liveness (DB-independent) | — |
| `GET` | `/ready` | Public | Readiness (`SELECT 1`) | — |
| `POST` | `/auth/register` | Public | Forces `role=user` | `auth_register_ip` |
| `POST` | `/auth/register-provider` | Public | Forces `role=contractor` | `auth_register_ip` |
| `POST` | `/auth/login` | Public | Timing-equalized check | `auth_login_ip`, `auth_login_account` |
| `POST` | `/auth/refresh` | Public + CSRF cookie | Rotates session family | `auth_refresh_ip` |
| `POST` | `/auth/logout` | Public + CSRF cookie | Revokes current session | — |
| `GET` | `/auth/me` | Active user (any role) | Own profile only (incl. `phone`) | — |
| `GET` | `/listings` | Public | `status='active'` only | — |
| `GET` | `/listings/{listing_id}` | Public | `status='active'` only | — |
| `GET` | `/listings/{listing_id}/images` | Public | Active listing, non-pending | — |
| `PATCH` | `/users/me` | Active user (any role) | Own `full_name` & optional `phone` | `user_profile_update` |
| `GET` | `/users/me/shortlist` | Active user (any role) | Own active shortlisted rows | — |
| `POST` | `/users/me/shortlist/{listing_id}` | Active user (any role) | Active listings, unique per user | `shortlist_write` |
| `DELETE` | `/users/me/shortlist/{listing_id}` | Active user (any role) | Own shortlist entry only | `shortlist_write` |
| `POST` | `/users/me/inquiries` | Active user (any role) | Consent-bound snapshot, active listing, non-owner | `inquiry_create` |
| `GET` | `/users/me/inquiries` | Active user (any role) | Own inquiries (`status` filter) | — |
| `GET` | `/users/me/inquiries/{inquiry_id}` | Active user (any role) | Own inquiry + `history` | — |
| `POST` | `/users/me/inquiries/{inquiry_id}/withdraw` | Active user (any role) | Own `new`/`contacted` inquiry | `inquiry_action` |
| `GET` | `/provider/listings` | `contractor` | Owned listings (`owner_user_id`) | — |
| `POST` | `/provider/listings` | `contractor` | Creates owned listing (defaults `active`) | `provider_listing_write` |
| `GET` | `/provider/listings/{listing_id}` | `contractor` | Owned listing only | — |
| `PATCH` | `/provider/listings/{listing_id}` | `contractor` | Owned listing, permitted fields & `status` | `provider_listing_write` |
| `DELETE` | `/provider/listings/{listing_id}` | `contractor` | Soft-deactivates (`status=inactive`) | `provider_listing_write` |
| `GET` | `/provider/listings/{listing_id}/images` | `contractor` | Owned listing only | — |
| `POST` | `/provider/listings/{listing_id}/images` | `contractor` | Owned listing only (5 MiB cap) | `media_upload` |
| `PATCH` | `/provider/listings/{listing_id}/images/{image_id}` | `contractor` | Owned listing only | — |
| `DELETE` | `/provider/listings/{listing_id}/images/{image_id}` | `contractor` | Owned listing only | `media_delete` |
| `GET` | `/provider/inquiries` | `contractor` | Owned listings (`listing_id`, `status`) | — |
| `GET` | `/provider/inquiries/{inquiry_id}` | `contractor` | Owned listing + `history` | — |
| `PATCH` | `/provider/inquiries/{inquiry_id}/status` | `contractor` | `new→contacted`, `new→closed`, `contacted→closed` | `inquiry_action` |
| `POST` | `/users/me/booking-requests` | Active user (any role) | Legacy booking flow (retained) | `booking_create` |
| `GET` | `/users/me/booking-requests` | Active user (any role) | Own requests only | — |
| `GET` | `/users/me/booking-requests/{booking_id}` | Active user (any role) | Own request + history | — |
| `POST` | `/users/me/booking-requests/{booking_id}/cancel` | Active user (any role) | Own pending / pre-move-in approved | `booking_action` |
| `GET` | `/contractor/listings` | `contractor` | Assigned listings only | — |
| `PATCH` | `/contractor/listings/{listing_id}` | `contractor` | Assigned listing, business fields only | `contractor_listing_write` |
| `GET` | `/contractor/listings/{listing_id}/images` | `contractor` | Assigned listing only | — |
| `POST` | `/contractor/listings/{listing_id}/images` | `contractor` | Assigned listing only | `media_upload` |
| `PATCH` | `/contractor/listings/{listing_id}/images/{image_id}` | `contractor` | Assigned listing only | — |
| `DELETE` | `/contractor/listings/{listing_id}/images/{image_id}` | `contractor` | Assigned listing only | `media_delete` |
| `GET` | `/contractor/booking-requests` | `contractor` | Assigned listings only | — |
| `GET` | `/contractor/booking-requests/{booking_id}` | `contractor` | Assigned listing + history | — |
| `POST` | `/contractor/booking-requests/{booking_id}/approve` | `contractor` | Assigned listing, `pending` only | `booking_action` |
| `POST` | `/contractor/booking-requests/{booking_id}/reject` | `contractor` | Assigned listing, `pending` + note | `booking_action` |
| `GET` | `/admin/users` | `admin` | Platform-wide | — |
| `GET` | `/admin/users/{user_id}` | `admin` | Platform-wide | — |
| `PATCH` | `/admin/users/{user_id}/role` | `admin` | `user` ↔ `contractor` only | `admin_write` |
| `PATCH` | `/admin/users/{user_id}/status` | `admin` | No self / last-admin disable | `admin_write` |
| `GET` | `/admin/contractors` | `admin` | Platform-wide | — |
| `GET` | `/admin/contractors/{user_id}` | `admin` | Platform-wide | — |
| `POST` | `/admin/contractors/{user_id}/promote` | `admin` | `user` → `contractor` | `admin_write` |
| `POST` | `/admin/contractors/{user_id}/revoke` | `admin` | `contractor` → `user` | `admin_write` |
| `GET` | `/admin/contractor-assignments` | `admin` | Platform-wide | — |
| `POST` | `/admin/contractor-assignments` | `admin` | Active contractor + listing | `admin_write` |
| `DELETE` | `/admin/contractor-assignments/{assignment_id}` | `admin` | Preserves listing & history | `admin_write` |
| `POST` | `/admin/listings` | `admin` | Platform-wide | `admin_listing_write` |
| `PATCH` | `/admin/listings/{listing_id}` | `admin` | Platform-wide | `admin_listing_write` |
| `DELETE` | `/admin/listings/{listing_id}` | `admin` | Soft delete (`status=inactive`) | `admin_listing_write` |
| `GET` | `/admin/listings/{listing_id}/images` | `admin` | Platform-wide (incl. pending) | — |
| `POST` | `/admin/listings/{listing_id}/images` | `admin` | Platform-wide | `media_upload` |
| `PATCH` | `/admin/listings/{listing_id}/images/{image_id}` | `admin` | Platform-wide | — |
| `DELETE` | `/admin/listings/{listing_id}/images/{image_id}` | `admin` | Two-phase safe delete | `media_delete` |
| `GET` | `/admin/media/pending-deletions` | `admin` | Stuck R2 deletion queue | — |
| `POST` | `/admin/media/pending-deletions/{image_id}/retry` | `admin` | Stored DB key only | `media_delete` |
| `GET` | `/admin/booking-requests` | `admin` | Platform-wide | — |
| `GET` | `/admin/booking-requests/{booking_id}` | `admin` | Platform-wide + history | — |
| `POST` | `/admin/booking-requests/{booking_id}/approve` | `admin` | Platform-wide, `pending` only | `booking_action` |
| `POST` | `/admin/booking-requests/{booking_id}/reject` | `admin` | Platform-wide, `pending` + note | `booking_action` |

---

## 4. Pagination, Filtering & Sorting

All paginated list endpoints return:

```json
{
  "items": [],
  "total": 0,
  "page": 1,
  "limit": 20,
  "total_pages": 0
}
```

- `page`: `1..10000` (default `1`); `limit`: `1..50` (default `20`).
- **Public listings (`GET /api/v1/listings`):**
  - Filters: `search`, `city`, `room_type` (`single|double|triple`), `min_rent`, `max_rent`, `amenities` (repeatable or comma-separated, AND semantics), `gender_preference` (`any|female|male`), `veg_only`.
  - Sorting: `rating_desc` (default), `price_asc`, `price_desc`, `newest` (all `NULLS LAST`).
- **Booking requests:** optional `status` (`pending|approved|rejected|cancelled`).
- **Users:** `search` (name/email), `role`, `status`.
- **Contractor assignments:** `contractor_id`, `listing_id`.

---

## 5. Phase 8.1 Inquiry & Profile Schemas

### User Profile Phone (`PATCH /api/v1/users/me`)
- **Request body** (`extra="forbid"`):
  - `full_name`: required string (`1..120` chars, non-blank after strip).
  - `phone`: optional nullable string (`max 20` chars). When provided and non-blank, must match `^[+]?[0-9][0-9\s\-()]{5,18}[0-9]$` and contain `7..15` digits. Passing `null` or whitespace clears `phone`; omitting `phone` preserves the existing value.
- **Response (`200`)**: `UserPublic` including `phone: string | null`.

### Student Inquiry Create (`POST /api/v1/users/me/inquiries`)
- **Request body** (`extra="forbid"`):
  - `listing_id`: UUID (must be an `active` listing not owned by the caller; `404` otherwise, `403` for self-inquiry).
  - `confirm_contact_share`: literal `true` (**required**; `false` or omitted returns `422`).
  - `contact_name`: required string (`1..120` chars, non-blank).
  - `contact_phone`: required string (validated with same phone rules as `users.phone`).
  - `contact_email`: required valid email (normalized lowercase).
  - `message`: optional nullable string (`max 1000` chars; blank converts to `null`).
- **Response (`201`)**: `InquiryDetailResponse` containing:
  - `id`, `listing_id`, `user_id`, `status` (`"new"`), `contact_name`, `contact_phone`, `contact_email`, `message`, `contact_shared_at`, `created_at`, `updated_at`
  - `listing`: `{ id, title, city, room_type, status, image_url }`
  - `history`: chronological list of `{ id, previous_status, new_status, changed_by_user_id, note, created_at }`
- Duplicate active inquiry (`new` or `contacted`) for the same `(user_id, listing_id)` returns **`409`**.

### Student Inquiry List / Detail / Withdraw
- **`GET /api/v1/users/me/inquiries`**: paginated `InquiryListResponse` (`items`, `total`, `page`, `limit`, `total_pages`). Supports optional `status` (`new|contacted|closed|withdrawn`), `page`, `limit`.
- **`GET /api/v1/users/me/inquiries/{inquiry_id}`**: returns `InquiryDetailResponse` with `history` (`404` if missing or belongs to another user).
- **`POST /api/v1/users/me/inquiries/{inquiry_id}/withdraw`**: optional body `{ note?: string | null (max 1000) }`. Allowed **only** when `status` is `new` or `contacted`; returns `409` for `closed` or `withdrawn`. Returns updated `InquiryDetailResponse`.

### Inquiry Status Lifecycle
- States: `new`, `contacted`, `closed`, `withdrawn` (terminal: `closed`, `withdrawn`).
- Student transitions: `new → withdrawn`, `contacted → withdrawn`.
- Provider transitions: `new → contacted`, `new → closed`, `contacted → closed`.
- Every transition appends a record to `inquiry_status_history` atomically.
- Inquiries are **not** bookings, reservations, or room guarantees; student contact details are never exposed on public listing endpoints.

---

## 5B. Legacy Booking Request Lifecycle (Retained)

Non-financial request workflow (no payments, refunds, or bed inventory):

- `pending` → `approved` (assigned contractor or admin; optional `decision_note`)
- `pending` → `rejected` (assigned contractor or admin; **required** non-blank `decision_note`)
- `pending` → `cancelled` (owning user; optional `note`)
- `approved` → `cancelled` (owning user **strictly before `move_in_date` (UTC)**)
- `rejected` and `cancelled` are **terminal**.
- At most one `pending` or `approved` request per `(user_id, listing_id)` is allowed (enforced by partial unique index).

---

## 6. Media Rules

- Accepted formats: **JPEG**, **PNG**, **WebP** (validated via magic bytes + Pillow decode). SVG, HTML, scripts, and executables are rejected (`415`).
- Default max size: `5 MiB` (`R2_MAX_UPLOAD_BYTES`).
- Client filenames are sanitized for metadata only; R2 keys are `listings/{listing_id}/{uuid4().hex}.{ext}`.
- Cannot unset the current primary image directly (`422`); promote another image with `{"is_primary": true}` instead.
- If storage deletion fails during `DELETE`, the image is hidden immediately with `pending_deletion=true` and retried via `POST /api/v1/admin/media/pending-deletions/{image_id}/retry`.

---

## 7. Standard Error Responses

All errors return JSON `{"detail": ...}` with zero SQL, credentials, or stack traces:

- `400`: Invalid business rule / role-change / self-deactivation / malformed `Content-Length`
- `401`: Missing, invalid, or expired authentication token / refresh reuse
- `403`: Insufficient role, disabled account, or invalid CSRF/Origin
- `404`: Missing, inactive (public), or out-of-scope resource
- `409`: Duplicate resource, invalid booking transition, or last active admin protection
- `413`: Request payload or upload exceeds size cap
- `415`: Unsupported or invalid image content
- `422`: Schema validation error (including rejected unexpected fields)
- `429`: Rate limit exceeded (includes `Retry-After` header)
- `502`: Upstream object storage error
- `503`: Database unavailable (`/ready`) or R2 storage not configured

---

## 8. Differences vs Legacy `/api/listings` (for Phase 7 Frontend Migration)

- IDs are `UUID` strings (not integers).
- List envelope uses `items` + `total_pages` (not `listings`).
- Field renames: `type` → `room_type`, `discount` → `discount_percent`, `vegOnly` → `veg_only`, `minimum_stay` → `minimum_stay_months`, `image` → `image_url`, redundant `femaleOnly` removed.
- `image_url` requires absolute `http://` or `https://` URLs.
- Sort value `popular` replaced by `rating_desc` / `newest`.

