import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach } from "node:test";
import {
  canUserCancelBooking,
  cancelMyBookingRequest,
  createBookingRequest,
  fetchMyBookingById,
  fetchMyBookings,
  getMaxMoveInDateString,
  getTodayUtcDateString,
} from "../src/api/bookingsApi.ts";
import { ApiError } from "../src/api/client.ts";
import {
  InvalidV1ListingIdError,
  buildV1ListingsQueryString,
  fetchV1ListingById,
  fetchV1ListingImages,
  fetchV1Listings,
  type V1ListingPublic,
} from "../src/api/listingsV1Api.ts";
import { updateMyProfile } from "../src/api/profileApi.ts";
import {
  addListingToShortlist,
  fetchMyShortlist,
  removeListingFromShortlist,
} from "../src/api/shortlistApi.ts";
import { setAccessToken } from "../src/api/tokenStore.ts";
import { resetV1AuthCoordinator } from "../src/api/v1Client.ts";
import { normalizeV1Listing } from "../src/data/listings.ts";
import { DEFAULT_QUERY_STATE, toV1ListingsQuery } from "../src/utils/listingQuery.ts";

const LISTING_ID = "2c5f9b4a-9b36-4f6a-9c52-8e40b1d7f902";
const BOOKING_ID = "a7f3c8e2-2b1a-4d7c-9c12-1b9c8a7e5f01";
const BASE = "http://localhost:8001/api/v1";

const sampleV1Listing: V1ListingPublic = {
  id: LISTING_ID,
  title: "Maple Residency",
  city: "Bengaluru",
  description: "Furnished stay near metro.",
  price: 12000,
  rating: 4.5,
  discount_percent: 5,
  room_type: "double",
  amenities: ["ac", "wifi"],
  gender_preference: "any",
  veg_only: false,
  food_available: null,
  minimum_stay_months: 3,
  available_from: null,
  occupancy_limit: 20,
  image_url: "https://media.example.com/listings/maple.jpg",
};

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const originalFetch = globalThis.fetch;

beforeEach(() => {
  resetV1AuthCoordinator();
  setAccessToken("test-access-token");
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  resetV1AuthCoordinator();
});

describe("Listings v1 API & normalization", () => {
  it("builds exact /api/v1/listings query params including newest sort and repeatable amenities", () => {
    const query = toV1ListingsQuery(
      {
        ...DEFAULT_QUERY_STATE,
        q: "maple",
        city: "Bengaluru",
        type: "double",
        minRent: 8000,
        maxRent: 16000,
        amenities: ["wifi", "ac"],
        veg: true,
        gender: "female",
        sort: "newest",
        page: 2,
      },
      6
    );
    const qs = buildV1ListingsQueryString(query);
    assert.ok(qs.includes("search=maple"));
    assert.ok(qs.includes("city=Bengaluru"));
    assert.ok(qs.includes("room_type=double"));
    assert.ok(qs.includes("min_rent=8000"));
    assert.ok(qs.includes("max_rent=16000"));
    assert.ok(qs.includes("amenities=wifi"));
    assert.ok(qs.includes("amenities=ac"));
    assert.ok(qs.includes("veg_only=true"));
    assert.ok(qs.includes("gender_preference=female"));
    assert.ok(qs.includes("sort=newest"));
    assert.ok(qs.includes("page=2"));
    assert.ok(qs.includes("limit=6"));
  });

  it("normalizes V1 listings without fabricating null fields", () => {
    const normalized = normalizeV1Listing({
      ...sampleV1Listing,
      price: null,
      rating: null,
      discount_percent: 0,
      food_available: null,
      available_from: null,
    });
    assert.equal(normalized.monthlyRent, null);
    assert.equal(normalized.rating, undefined);
    assert.equal(normalized.discountPct, undefined);
    assert.equal(normalized.foodAvailable, undefined);
    assert.equal(normalized.availability, "unknown");
    assert.equal(normalized.maintenanceMonthly, undefined);
    assert.equal(normalized.depositMonths, undefined);
  });

  it("validates UUIDs locally before calling detail/images endpoints", async () => {
    await assert.rejects(
      () => fetchV1ListingById("not-a-uuid", { baseUrl: BASE }),
      (err: unknown) => err instanceof InvalidV1ListingIdError
    );

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith(`/listings/${LISTING_ID}/images`)) {
        return jsonRes({ items: [], total: 0 });
      }
      if (url.endsWith(`/listings/${LISTING_ID}`)) {
        return jsonRes(sampleV1Listing);
      }
      return jsonRes({ items: [sampleV1Listing], total: 1, page: 1, limit: 6, total_pages: 1 });
    }) as typeof fetch;

    const list = await fetchV1Listings({ page: 1, limit: 6 }, { baseUrl: BASE });
    assert.equal(list.items.length, 1);
    const detail = await fetchV1ListingById(LISTING_ID, { baseUrl: BASE });
    assert.equal(detail.id, LISTING_ID);
    const images = await fetchV1ListingImages(LISTING_ID, { baseUrl: BASE });
    assert.equal(images.total, 0);
  });
});

describe("Shortlist, bookings & profile v1 APIs", () => {
  it("handles shortlist list/add/remove and surfaces duplicate 409", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const url = String(input);
      const auth = (init?.headers as Record<string, string>)?.Authorization;
      assert.equal(auth, "Bearer test-access-token");

      if (method === "GET" && url.includes("/users/me/shortlist")) {
        return jsonRes({
          items: [{ listing_id: LISTING_ID, created_at: "2026-12-28T16:00:00Z", listing: sampleV1Listing }],
          total: 1,
          page: 1,
          limit: 50,
          total_pages: 1,
        });
      }
      if (method === "POST") {
        return jsonRes({ detail: "Listing is already in your shortlist." }, 409);
      }
      if (method === "DELETE") {
        return jsonRes({ detail: "Listing removed from shortlist." });
      }
      throw new Error(`Unexpected: ${method} ${url}`);
    }) as typeof fetch;

    const list = await fetchMyShortlist({ page: 1, limit: 50 }, { baseUrl: BASE });
    assert.equal(list.total, 1);

    await assert.rejects(
      () => addListingToShortlist(LISTING_ID, { baseUrl: BASE }),
      (err: unknown) => err instanceof ApiError && err.status === 409
    );

    const removed = await removeListingFromShortlist(LISTING_ID, { baseUrl: BASE });
    assert.ok(removed.detail.includes("removed"));
  });

  it("enforces booking cancellation policy accurately on UTC move-in dates", () => {
    const now = new Date("2026-12-28T12:00:00Z");
    assert.equal(getTodayUtcDateString(now), "2026-12-28");
    assert.equal(getMaxMoveInDateString(now), "2027-12-28");
    assert.equal(canUserCancelBooking({ status: "pending", move_in_date: "2026-12-28" }, now), true);
    assert.equal(canUserCancelBooking({ status: "approved", move_in_date: "2026-12-29" }, now), true);
    assert.equal(canUserCancelBooking({ status: "approved", move_in_date: "2026-12-28" }, now), false);
    assert.equal(canUserCancelBooking({ status: "rejected", move_in_date: "2027-01-10" }, now), false);
    assert.equal(canUserCancelBooking({ status: "cancelled", move_in_date: "2027-01-10" }, now), false);
  });

  it("calls booking create/list/detail/cancel and profile update endpoints cleanly", async () => {
    const detailPayload = {
      id: BOOKING_ID,
      user_id: "u1",
      listing_id: LISTING_ID,
      move_in_date: "2027-01-15",
      status: "pending",
      created_at: "2026-12-28T16:00:00Z",
      updated_at: "2026-12-28T16:00:00Z",
      reviewed_by_user_id: null,
      reviewed_at: null,
      decision_note: null,
      listing: {
        id: LISTING_ID,
        title: sampleV1Listing.title,
        city: sampleV1Listing.city,
        room_type: sampleV1Listing.room_type,
        image_url: sampleV1Listing.image_url,
      },
      history: [
        {
          id: "h1",
          previous_status: null,
          new_status: "pending",
          changed_by_user_id: "u1",
          note: null,
          created_at: "2026-12-28T16:00:00Z",
        },
      ],
    };

    let lastPatchBody: string | undefined;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (method === "POST" && url.endsWith("/users/me/booking-requests")) {
        return jsonRes(detailPayload, 201);
      }
      if (method === "GET" && url.includes("/users/me/booking-requests?")) {
        return jsonRes({ items: [detailPayload], total: 1, page: 1, limit: 10, total_pages: 1 });
      }
      if (method === "GET" && url.endsWith(`/users/me/booking-requests/${BOOKING_ID}`)) {
        return jsonRes(detailPayload);
      }
      if (method === "POST" && url.endsWith(`/users/me/booking-requests/${BOOKING_ID}/cancel`)) {
        return jsonRes({ ...detailPayload, status: "cancelled" });
      }
      if (method === "PATCH" && url.endsWith("/users/me")) {
        lastPatchBody = String(init?.body ?? "");
        return jsonRes({
          id: "u1",
          email: "alice@example.com",
          full_name: "Alice Updated",
          role: "user",
          status: "active",
          is_email_verified: false,
          created_at: "2026-12-28T16:00:00Z",
          updated_at: "2026-12-28T16:10:00Z",
          last_login_at: null,
        });
      }
      throw new Error(`Unexpected: ${method} ${url}`);
    }) as typeof fetch;

    const created = await createBookingRequest(
      { listing_id: LISTING_ID, move_in_date: "2027-01-15" },
      { baseUrl: BASE }
    );
    assert.equal(created.status, "pending");

    const list = await fetchMyBookings({ status: "pending", page: 1, limit: 10 }, { baseUrl: BASE });
    assert.equal(list.total, 1);

    const detail = await fetchMyBookingById(BOOKING_ID, { baseUrl: BASE });
    assert.equal(detail.history.length, 1);

    const cancelled = await cancelMyBookingRequest(BOOKING_ID, "Plans changed", { baseUrl: BASE });
    assert.equal(cancelled.status, "cancelled");

    const updatedUser = await updateMyProfile({ full_name: "  Alice Updated  " }, { baseUrl: BASE });
    assert.equal(updatedUser.full_name, "Alice Updated");
    assert.deepEqual(JSON.parse(lastPatchBody ?? "{}"), { full_name: "Alice Updated" });
  });
});

