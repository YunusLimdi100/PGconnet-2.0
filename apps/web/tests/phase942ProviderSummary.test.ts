import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  getProviderSummary,
  type ProviderSummaryResponse,
} from "../src/api/providerApi.ts";
import { setAccessToken } from "../src/api/tokenStore.ts";
import { resetV1AuthCoordinator } from "../src/api/v1Client.ts";
import { getProviderKpiHref } from "../src/utils/providerState.ts";

const BASE = "http://localhost:8001/api/v1";
const originalFetch = globalThis.fetch;
const readSrc = (relPath: string): string =>
  readFileSync(path.resolve(process.cwd(), "src", relPath), "utf8");

const SAMPLE_SUMMARY: ProviderSummaryResponse = {
  listings: { active: 4, draft: 1, inactive: 2, total: 7 },
  inquiries: { new: 3, contacted: 5, closed: 2, withdrawn: 1, total: 11 },
  recent_inquiries: [
    {
      id: "9b2f5c31-7a41-4d2b-8f11-3c6b9a1e4d05",
      listing_id: "2c5f9b4a-9b36-4f6a-9c52-8e40b1d7f902",
      status: "new",
      contact_name: "Aarav Sharma",
      created_at: "2026-12-30T10:00:00Z",
      listing: {
        id: "2c5f9b4a-9b36-4f6a-9c52-8e40b1d7f902",
        title: "Example PG",
        city: "Vadodara",
        room_type: "single",
        status: "active",
        image_url: null,
      },
    },
  ],
};

beforeEach(() => {
  resetV1AuthCoordinator();
  setAccessToken("provider-token");
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  resetV1AuthCoordinator();
});

describe("Phase 9.4.2 — getProviderSummary API & Overview integration", () => {
  it("calls GET /api/v1/provider/summary with Bearer auth and returns typed counts and recent inquiries", async () => {
    const calls: Array<{ method: string; url: string; auth?: string }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({
        method: init?.method ?? "GET",
        url: String(input),
        auth: headers.Authorization,
      });
      return new Response(JSON.stringify(SAMPLE_SUMMARY), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const summary = await getProviderSummary({ baseUrl: BASE });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "GET");
    assert.equal(calls[0].url, `${BASE}/provider/summary`);
    assert.equal(calls[0].auth, "Bearer provider-token");
    assert.deepEqual(summary, SAMPLE_SUMMARY);
  });

  it("replaces the six dashboard requests with one getProviderSummary call and maps all KPIs and states", () => {
    const src = readSrc("pages/provider/ProviderOverviewPage.tsx");

    // Exactly one data call — old 6-request Promise.allSettled fan-out removed.
    assert.ok(src.includes("getProviderSummary({ signal: controller.signal })"));
    assert.equal(src.includes("Promise.allSettled"), false);
    assert.equal(src.includes("fetchProviderListings"), false);
    assert.equal(src.includes("fetchProviderInquiries"), false);

    // KPI mapping from summary response (no misleading zeros on failure).
    assert.ok(src.includes("activeListings: summary ? summary.listings.active : null"));
    assert.ok(src.includes("draftListings: summary ? summary.listings.draft : null"));
    assert.ok(src.includes("inactiveListings: summary ? summary.listings.inactive : null"));
    assert.ok(src.includes("newInquiries: summary ? summary.inquiries.new : null"));
    assert.ok(src.includes("contactedInquiries: summary ? summary.inquiries.contacted : null"));

    // Recent inquiry rendering, loading, empty, error & Retry states.
    assert.ok(src.includes("recentInquiries.map"));
    assert.ok(src.includes("inq.contact_name"));
    assert.ok(src.includes("inq.listing.title"));
    assert.ok(src.includes("No inquiries received yet"));
    assert.ok(src.includes("animate-pulse"));
    assert.ok(src.includes("Unable to load dashboard summary:"));
    assert.ok(src.includes("setSummary(null)"));
    assert.ok(src.includes("setReloadTick((t) => t + 1)"));
    assert.ok(src.includes("Retry"));
  });

  it("preserves all Phase 9.3 KPI navigation destinations", () => {
    assert.equal(getProviderKpiHref("active_listings"), "/provider/listings?status=active");
    assert.equal(getProviderKpiHref("draft_listings"), "/provider/listings?status=draft");
    assert.equal(getProviderKpiHref("inactive_listings"), "/provider/listings?status=inactive");
    assert.equal(getProviderKpiHref("new_inquiries"), "/provider/inquiries?status=new");
    assert.equal(getProviderKpiHref("contacted_inquiries"), "/provider/inquiries?status=contacted");
  });
});

