import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { ApiError } from "../src/api/client.ts";
import {
  createProviderListing,
  deactivateProviderListing,
  deleteProviderListingImage,
  fetchProviderInquiries,
  fetchProviderInquiryById,
  fetchProviderListingById,
  fetchProviderListingImages,
  fetchProviderListings,
  getAllowedProviderInquiryTransitions,
  MAX_IMAGE_UPLOAD_BYTES,
  resolveInquiryActorLabel,
  updateProviderInquiryStatus,
  updateProviderListing,
  updateProviderListingImage,
  uploadProviderListingImage,
  validateImageUploadFile,
  validateProviderListingForm,
  type ProviderListing,
} from "../src/api/providerApi.ts";
import { setAccessToken } from "../src/api/tokenStore.ts";
import { resetV1AuthCoordinator } from "../src/api/v1Client.ts";

const BASE = "http://localhost:8001/api/v1";
const LISTING_ID = "2c5f9b4a-9b36-4f6a-9c52-8e40b1d7f902";
const IMAGE_ID = "7f1c3a90-12b4-4e56-9a78-112233445566";
const INQUIRY_ID = "9b2f5c31-7a41-4d2b-8f11-3c6b9a1e4d05";
const PROVIDER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STUDENT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const sampleListing: ProviderListing = {
  id: LISTING_ID,
  title: "Sunlit Residency",
  city: "Bengaluru",
  description: "Bright rooms near metro.",
  price: 12000,
  rating: null,
  discount_percent: 5,
  room_type: "single",
  amenities: ["ac", "wifi"],
  gender_preference: "any",
  veg_only: false,
  food_available: true,
  minimum_stay_months: 3,
  available_from: "2027-01-01",
  occupancy_limit: 20,
  image_url: null,
  status: "active",
  owner_user_id: PROVIDER_ID,
  deactivated_at: null,
  created_at: "2026-12-29T10:00:00Z",
  updated_at: "2026-12-29T10:00:00Z",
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
  setAccessToken("provider-token");
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  resetV1AuthCoordinator();
});

describe("Provider listings CRUD API", () => {
  it("supports list query params, detail fetch, create/update field filtering, and soft deactivate DELETE", async () => {
    const calls: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer provider-token");
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ method, url, body });

      if (method === "GET" && url.includes("/provider/listings?")) {
        return jsonRes({ items: [sampleListing], total: 1, page: 2, limit: 10, total_pages: 2 });
      }
      if (method === "GET" && url.endsWith(`/provider/listings/${LISTING_ID}`)) {
        return jsonRes(sampleListing);
      }
      if (method === "POST" && url.endsWith("/provider/listings")) {
        return jsonRes(sampleListing, 201);
      }
      if (method === "PATCH" && url.endsWith(`/provider/listings/${LISTING_ID}`)) {
        return jsonRes({ ...sampleListing, price: 13000 });
      }
      if (method === "DELETE" && url.endsWith(`/provider/listings/${LISTING_ID}`)) {
        return jsonRes({ ...sampleListing, status: "inactive" });
      }
      throw new Error(`Unexpected: ${method} ${url}`);
    }) as typeof fetch;

    const list = await fetchProviderListings(
      { status: "active", page: 2, limit: 10 },
      { baseUrl: BASE }
    );
    assert.equal(list.total, 1);
    assert.ok(calls[0].url.includes("status=active"));
    assert.ok(calls[0].url.includes("page=2"));
    assert.ok(calls[0].url.includes("limit=10"));

    const detail = await fetchProviderListingById(LISTING_ID, { baseUrl: BASE });
    assert.equal(detail.id, LISTING_ID);

    // Inject forbidden fields at runtime to prove pickPermittedListingFields strips them.
    const dirtyCreate = {
      title: "Sunlit Residency",
      city: "Bengaluru",
      room_type: "single" as const,
      status: "draft" as const,
      owner_user_id: "should-strip",
      created_by_user_id: "should-strip",
      rating: 5,
      deactivated_at: "2026-01-01",
    };
    await createProviderListing(dirtyCreate, { baseUrl: BASE });
    assert.equal("owner_user_id" in (calls[2].body ?? {}), false);
    assert.equal("created_by_user_id" in (calls[2].body ?? {}), false);
    assert.equal("rating" in (calls[2].body ?? {}), false);
    assert.equal("deactivated_at" in (calls[2].body ?? {}), false);
    assert.equal(calls[2].body?.status, "draft");

    const updated = await updateProviderListing(
      LISTING_ID,
      { price: 13000, owner_user_id: "should-strip" } as Record<string, unknown>,
      { baseUrl: BASE }
    );
    assert.equal(updated.price, 13000);
    assert.equal("owner_user_id" in (calls[3].body ?? {}), false);

    const deactivated = await deactivateProviderListing(LISTING_ID, { baseUrl: BASE });
    assert.equal(calls[4].method, "DELETE");
    assert.equal(deactivated.status, "inactive");
  });
});

describe("Provider media API & file validation", () => {
  it("sends multipart FormData with key 'file' and omits manual Content-Type, plus surfaces 503", async () => {
    let uploadHeaders: Record<string, string> = {};
    let uploadedField: FormDataEntryValue | null = null;
    let shouldFail503 = false;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (method === "GET" && url.endsWith(`/provider/listings/${LISTING_ID}/images`)) {
        return jsonRes({ items: [], total: 0 });
      }
      if (method === "POST" && url.endsWith(`/provider/listings/${LISTING_ID}/images`)) {
        if (shouldFail503) {
          return jsonRes({ detail: "Media storage is not configured." }, 503);
        }
        uploadHeaders = (init?.headers ?? {}) as Record<string, string>;
        const fd = init?.body as FormData;
        uploadedField = fd.get("file");
        return jsonRes(
          {
            id: IMAGE_ID,
            listing_id: LISTING_ID,
            url: "https://media.example.com/1.png",
            content_type: "image/png",
            file_size_bytes: 123,
            display_order: 0,
            is_primary: true,
            created_at: "2026-12-29T10:00:00Z",
            original_filename: "room.png",
            pending_deletion: false,
            created_by_user_id: PROVIDER_ID,
          },
          201
        );
      }
      if (method === "PATCH" && url.endsWith(`/provider/listings/${LISTING_ID}/images/${IMAGE_ID}`)) {
        return jsonRes({
          id: IMAGE_ID,
          listing_id: LISTING_ID,
          url: "https://media.example.com/1.png",
          content_type: "image/png",
          file_size_bytes: 123,
          display_order: 2,
          is_primary: true,
          created_at: "2026-12-29T10:00:00Z",
          original_filename: "room.png",
          pending_deletion: false,
          created_by_user_id: PROVIDER_ID,
        });
      }
      if (method === "DELETE" && url.endsWith(`/provider/listings/${LISTING_ID}/images/${IMAGE_ID}`)) {
        return jsonRes({ detail: "Listing image deleted." });
      }
      throw new Error(`Unexpected: ${method} ${url}`);
    }) as typeof fetch;

    const list = await fetchProviderListingImages(LISTING_ID, { baseUrl: BASE });
    assert.equal(list.total, 0);

    const file = new File([new Uint8Array([1, 2, 3])], "room.png", { type: "image/png" });
    const uploaded = await uploadProviderListingImage(LISTING_ID, file, { baseUrl: BASE });
    assert.equal(uploaded.id, IMAGE_ID);
    assert.equal(uploadHeaders["Content-Type"], undefined);
    assert.ok(uploadedField instanceof File);

    const patched = await updateProviderListingImage(
      LISTING_ID,
      IMAGE_ID,
      { display_order: 2, is_primary: true },
      { baseUrl: BASE }
    );
    assert.equal(patched.display_order, 2);

    const deleted = await deleteProviderListingImage(LISTING_ID, IMAGE_ID, { baseUrl: BASE });
    assert.ok(deleted.detail.includes("deleted"));

    shouldFail503 = true;
    await assert.rejects(
      () => uploadProviderListingImage(LISTING_ID, file, { baseUrl: BASE }),
      (err: unknown) => err instanceof ApiError && err.status === 503
    );
  });

  it("validates image format and 5 MiB limit", () => {
    assert.equal(validateImageUploadFile({ name: "a.jpg", type: "image/jpeg", size: 1024 }), null);
    assert.equal(validateImageUploadFile({ name: "b.png", type: "image/png", size: 1024 }), null);
    assert.equal(validateImageUploadFile({ name: "c.webp", type: "image/webp", size: 1024 }), null);
    assert.ok(validateImageUploadFile({ name: "empty.png", type: "image/png", size: 0 }));
    assert.ok(
      validateImageUploadFile({
        name: "huge.png",
        type: "image/png",
        size: MAX_IMAGE_UPLOAD_BYTES + 1,
      })
    );
    assert.ok(validateImageUploadFile({ name: "bad.svg", type: "image/svg+xml", size: 100 }));
  });
});

describe("Provider inquiries API, transitions, actors & form validation", () => {
  it("enforces exact provider state machine and safe actor labels", () => {
    assert.deepEqual(getAllowedProviderInquiryTransitions("new"), ["contacted", "closed"]);
    assert.deepEqual(getAllowedProviderInquiryTransitions("contacted"), ["closed"]);
    assert.deepEqual(getAllowedProviderInquiryTransitions("closed"), []);
    assert.deepEqual(getAllowedProviderInquiryTransitions("withdrawn"), []);

    assert.equal(resolveInquiryActorLabel(PROVIDER_ID, PROVIDER_ID, STUDENT_ID), "You");
    assert.equal(resolveInquiryActorLabel(STUDENT_ID, PROVIDER_ID, STUDENT_ID), "Student");
    assert.equal(resolveInquiryActorLabel(null, PROVIDER_ID, STUDENT_ID), "System");
    assert.equal(resolveInquiryActorLabel("other-uuid", PROVIDER_ID, STUDENT_ID), "System");
  });

  it("filters inquiries, loads details, and transitions status cleanly", async () => {
    let listUrl = "";
    let statusBody: Record<string, unknown> | undefined;
    const inquiryDetail = {
      id: INQUIRY_ID,
      listing_id: LISTING_ID,
      user_id: STUDENT_ID,
      status: "new",
      contact_name: "Alice",
      contact_phone: "+919876543210",
      contact_email: "alice@example.com",
      message: "Hello!",
      contact_shared_at: "2026-12-29T10:00:00Z",
      created_at: "2026-12-29T10:00:00Z",
      updated_at: "2026-12-29T10:00:00Z",
      listing: {
        id: LISTING_ID,
        title: "Sunlit Residency",
        city: "Bengaluru",
        room_type: "single",
        status: "active",
        image_url: null,
      },
      history: [],
    };

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method === "GET" && url.includes("/provider/inquiries?")) {
        listUrl = url;
        return jsonRes({ items: [inquiryDetail], total: 1, page: 1, limit: 10, total_pages: 1 });
      }
      if (method === "GET" && url.endsWith(`/provider/inquiries/${INQUIRY_ID}`)) {
        return jsonRes(inquiryDetail);
      }
      if (method === "PATCH" && url.endsWith(`/provider/inquiries/${INQUIRY_ID}/status`)) {
        statusBody = JSON.parse(String(init?.body ?? "{}"));
        return jsonRes({ ...inquiryDetail, status: "contacted" });
      }
      throw new Error(`Unexpected: ${method} ${url}`);
    }) as typeof fetch;

    await fetchProviderInquiries(
      { listing_id: LISTING_ID, status: "new", page: 1, limit: 10 },
      { baseUrl: BASE }
    );
    assert.ok(listUrl.includes(`listing_id=${LISTING_ID}`));
    assert.ok(listUrl.includes("status=new"));

    const detail = await fetchProviderInquiryById(INQUIRY_ID, { baseUrl: BASE });
    assert.equal(detail.contact_email, "alice@example.com");

    const updated = await updateProviderInquiryStatus(
      INQUIRY_ID,
      { status: "contacted", note: "   " },
      { baseUrl: BASE }
    );
    assert.equal(updated.status, "contacted");
    assert.deepEqual(statusBody, { status: "contacted" });
  });

  it("validates provider listing form fields consistently with backend constraints", () => {
    const cities = ["Mumbai", "Pune", "Bengaluru", "Hyderabad", "New Delhi", "Chennai"];
    const valid = validateProviderListingForm({
      title: "Calm PG",
      city: "Bengaluru",
      allowedCities: cities,
      description: "Nice stay.",
      price: "12000",
      discountPercent: "10",
      roomType: "single",
      minimumStayMonths: "3",
      occupancyLimit: "20",
      imageUrl: "https://example.com/pg.jpg",
    });
    assert.deepEqual(valid, {});

    const invalid = validateProviderListingForm({
      title: "   ",
      city: "Unknown City",
      allowedCities: cities,
      description: "x".repeat(2001),
      price: "-5",
      discountPercent: "150",
      roomType: "single",
      minimumStayMonths: "0",
      occupancyLimit: "600",
      imageUrl: "/relative/path.jpg",
    });
    assert.ok(invalid.title);
    assert.ok(invalid.city);
    assert.ok(invalid.description);
    assert.ok(invalid.price);
    assert.ok(invalid.discount_percent);
    assert.ok(invalid.minimum_stay_months);
    assert.ok(invalid.occupancy_limit);
    assert.ok(invalid.image_url);
  });
});

