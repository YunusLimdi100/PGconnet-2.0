import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { ApiError } from "../src/api/client.ts";
import {
  MAX_LISTING_AMENITIES_COUNT,
  validateDecimalInput,
  validateProviderListingForm,
} from "../src/api/providerApi.ts";
import {
  CITIES,
  formatAmenitySlugLabel,
  MAX_LISTING_AMENITIES,
  mergeAmenities,
  splitAmenities,
} from "../src/data/listings.ts";
import {
  buildProviderInquirySearchParams,
  getClampedProviderPage,
  isConfirmedAuthFailure,
  parseProviderInquirySearchParams,
  resolveListingFilterOptions,
  resolveTotalProviderListings,
} from "../src/utils/providerState.ts";

const readSrc = (relPath: string): string =>
  readFileSync(path.resolve(process.cwd(), "src", relPath), "utf8");

describe("Phase 9.2 H2 — Unknown amenities preservation & max 20 limit", () => {
  it("partitions standard and additional amenities without dropping valid backend slugs", () => {
    const result = splitAmenities([
      "wifi",
      "power_backup",
      "AC",
      "cctv",
      "power_backup",
      "study-desk",
    ]);
    assert.deepEqual(result.standard, ["wifi", "ac"]);
    assert.deepEqual(result.additional, ["power_backup", "cctv", "study-desk"]);
  });

  it("preserves unknown amenities on edit save and omits explicitly removed ones", () => {
    const loaded = splitAmenities(["wifi", "power_backup", "cctv"]);
    // Toggle standard 'ac' on; keep all additional amenities intact.
    const saved = mergeAmenities([...loaded.standard, "ac"], loaded.additional);
    assert.deepEqual(saved, ["ac", "cctv", "power_backup", "wifi"]);

    // Explicitly remove 'power_backup'; only 'cctv' remains as additional.
    const afterRemove = mergeAmenities(
      loaded.standard,
      loaded.additional.filter((s) => s !== "power_backup")
    );
    assert.deepEqual(afterRemove, ["cctv", "wifi"]);
    assert.equal(afterRemove.includes("power_backup"), false);
  });

  it("formats arbitrary amenity slugs readably and enforces max 20 amenities", () => {
    assert.equal(formatAmenitySlugLabel("wifi"), "WiFi");
    assert.equal(formatAmenitySlugLabel("power_backup"), "Power Backup");
    assert.equal(formatAmenitySlugLabel("24x7-security"), "24x7 Security");
    assert.equal(MAX_LISTING_AMENITIES, 20);
    assert.equal(MAX_LISTING_AMENITIES_COUNT, 20);

    const tooMany = Array.from({ length: 21 }, (_, idx) => `amenity_${idx + 1}`);
    const invalid = validateProviderListingForm({
      title: "Large Residence",
      city: "Bengaluru",
      allowedCities: CITIES,
      description: "",
      price: "10000",
      discountPercent: "0",
      roomType: "single",
      amenities: tooMany,
      minimumStayMonths: "",
      occupancyLimit: "",
      imageUrl: "",
    });
    assert.ok(invalid.amenities);

    // Duplicates should not falsely trigger the 20-amenity cap.
    const withDupes = [...tooMany.slice(0, 20), "amenity_1", "AMENITY_2"];
    const valid = validateProviderListingForm({
      title: "Large Residence",
      city: "Bengaluru",
      allowedCities: CITIES,
      description: "",
      price: "10000",
      discountPercent: "0",
      roomType: "single",
      amenities: withDupes,
      minimumStayMonths: "",
      occupancyLimit: "",
      imageUrl: "",
    });
    assert.equal(valid.amenities, undefined);
  });
});

describe("Phase 9.2 H3 — Existing non-standard city preservation", () => {
  it("allows editing a listing whose existing city is outside the predefined list", () => {
    const valid = validateProviderListingForm({
      title: "Salt Lake PG",
      city: "Kolkata",
      allowedCities: CITIES,
      preservedCity: "Kolkata",
      description: "Quiet lane.",
      price: "9500",
      discountPercent: "0",
      roomType: "single",
      minimumStayMonths: "",
      occupancyLimit: "",
      imageUrl: "",
    });
    assert.deepEqual(valid, {});
  });

  it("rejects arbitrary unsupported cities when creating or changing away from preserved city", () => {
    const onCreate = validateProviderListingForm({
      title: "New PG",
      city: "Atlantis",
      allowedCities: CITIES,
      description: "",
      price: "9500",
      discountPercent: "0",
      roomType: "single",
      minimumStayMonths: "",
      occupancyLimit: "",
      imageUrl: "",
    });
    assert.ok(onCreate.city);

    const onChange = validateProviderListingForm({
      title: "Salt Lake PG",
      city: "Atlantis",
      allowedCities: CITIES,
      preservedCity: "Kolkata",
      description: "",
      price: "9500",
      discountPercent: "0",
      roomType: "single",
      minimumStayMonths: "",
      occupancyLimit: "",
      imageUrl: "",
    });
    assert.ok(onChange.city);

    const tooLong = validateProviderListingForm({
      title: "Long City PG",
      city: "x".repeat(81),
      allowedCities: CITIES,
      preservedCity: "x".repeat(81),
      description: "",
      price: "",
      discountPercent: "0",
      roomType: "single",
      minimumStayMonths: "",
      occupancyLimit: "",
      imageUrl: "",
    });
    assert.ok(tooLong.city);
  });
});

describe("Phase 9.2 M5 — Price and discount Decimal bounds & precision", () => {
  it("validates price with exact Numeric(10, 2) precision and bounds", () => {
    const priceOpts = {
      maxWhole: 99_999_999,
      maxCents: 99,
      maxLabel: "99,999,999.99",
      fieldLabel: "Price",
    };

    assert.equal(validateDecimalInput("", priceOpts), null);
    assert.equal(validateDecimalInput("0", priceOpts), null);
    assert.equal(validateDecimalInput("0.00", priceOpts), null);
    assert.equal(validateDecimalInput("12000.5", priceOpts), null);
    assert.equal(validateDecimalInput("99999999.99", priceOpts), null);

    assert.ok(validateDecimalInput("-0.01", priceOpts));
    assert.ok(validateDecimalInput("100000000", priceOpts));
    assert.ok(validateDecimalInput("99999999.991", priceOpts));
    assert.ok(validateDecimalInput("12000.123", priceOpts));
    assert.ok(validateDecimalInput("1e5", priceOpts));
    assert.ok(validateDecimalInput("abc", priceOpts));
  });

  it("validates discount_percent with exact Numeric(5, 2) precision and bounds", () => {
    const discountOpts = {
      maxWhole: 100,
      maxCents: 0,
      maxLabel: "100",
      fieldLabel: "Discount",
    };

    assert.equal(validateDecimalInput("", discountOpts), null);
    assert.equal(validateDecimalInput("0", discountOpts), null);
    assert.equal(validateDecimalInput("12.5", discountOpts), null);
    assert.equal(validateDecimalInput("12.75", discountOpts), null);
    assert.equal(validateDecimalInput("100", discountOpts), null);
    assert.equal(validateDecimalInput("100.00", discountOpts), null);

    assert.ok(validateDecimalInput("-1", discountOpts));
    assert.ok(validateDecimalInput("100.01", discountOpts));
    assert.ok(validateDecimalInput("10.999", discountOpts));
    assert.ok(validateDecimalInput("1e2", discountOpts));
  });

  it("surfaces price and discount precision errors in validateProviderListingForm", () => {
    const res = validateProviderListingForm({
      title: "Valid Title",
      city: "Mumbai",
      allowedCities: CITIES,
      description: "",
      price: "15000.555",
      discountPercent: "100.01",
      roomType: "double",
      minimumStayMonths: "",
      occupancyLimit: "",
      imageUrl: "",
    });
    assert.ok(res.price?.includes("2 decimal places"));
    assert.ok(res.discount_percent?.includes("100"));
  });
});

describe("Phase 9.2 H4 — Profile update auth safety", () => {
  it("only treats confirmed HTTP 401/403 as session-invalidating failures", () => {
    assert.equal(isConfirmedAuthFailure(new ApiError("http", "Unauthorized", { status: 401 })), true);
    assert.equal(isConfirmedAuthFailure(new ApiError("http", "Forbidden", { status: 403 })), true);

    assert.equal(isConfirmedAuthFailure(new ApiError("http", "Server error", { status: 500 })), false);
    assert.equal(isConfirmedAuthFailure(new ApiError("http", "Unavailable", { status: 503 })), false);
    assert.equal(isConfirmedAuthFailure(new ApiError("http", "Rate limit", { status: 429 })), false);
    assert.equal(isConfirmedAuthFailure(new ApiError("network", "Offline")), false);
    assert.equal(isConfirmedAuthFailure(new ApiError("aborted", "Cancelled")), false);
    assert.equal(isConfirmedAuthFailure(new Error("Transient")), false);
  });

  it("updates AuthContext directly from PATCH response without calling getCurrentUser", () => {
    const profileSrc = readSrc("pages/provider/ProviderProfilePage.tsx");
    assert.ok(profileSrc.includes("setAuthenticatedUser(updated)"));
    assert.equal(profileSrc.includes("getCurrentUser("), false);

    const authSrc = readSrc("context/AuthContext.tsx");
    assert.ok(authSrc.includes("setAuthenticatedUser"));
    assert.ok(authSrc.includes("isConfirmedAuthFailure(err)"));
  });
});

describe("Phase 9.2 M2 — Provider dashboard totals on partial failures", () => {
  it("returns exact zero only when all three status queries succeeded with 0", () => {
    assert.equal(
      resolveTotalProviderListings({
        activeListings: 0,
        draftListings: 0,
        inactiveListings: 0,
      }),
      0
    );
    assert.equal(
      resolveTotalProviderListings({
        activeListings: 2,
        draftListings: 1,
        inactiveListings: 3,
      }),
      6
    );
    assert.equal(
      resolveTotalProviderListings({
        activeListings: null,
        draftListings: 0,
        inactiveListings: 0,
      }),
      null
    );
    assert.equal(
      resolveTotalProviderListings({
        activeListings: 0,
        draftListings: null,
        inactiveListings: 0,
      }),
      null
    );
    assert.equal(
      resolveTotalProviderListings({
        activeListings: 0,
        draftListings: 0,
        inactiveListings: null,
      }),
      null
    );
  });

  it("renders Retry action on dashboard partial-failure alerts", () => {
    const src = readSrc("pages/provider/ProviderOverviewPage.tsx");
    assert.ok(src.includes("resolveTotalProviderListings(metrics)"));
    assert.ok(src.includes("setReloadTick"));
    assert.ok(src.includes("Retry"));
  });
});

describe("Phase 9.2 M3 — Provider listing pagination clamping", () => {
  it("clamps pages cleanly after deactivation shrinks totalPages or reaches 0", () => {
    assert.equal(getClampedProviderPage(2, 1), 1);
    assert.equal(getClampedProviderPage(3, 2), 2);
    assert.equal(getClampedProviderPage(2, 0), 1);
    assert.equal(getClampedProviderPage(0, 3), 1);
    assert.equal(getClampedProviderPage(2, 4), 2);
  });
});

describe("Phase 9.2 M4 — Provider inquiry URL filter & pagination sync", () => {
  it("round-trips status, listing_id, and page while omitting default values", () => {
    const defaults = parseProviderInquirySearchParams(new URLSearchParams(""));
    assert.deepEqual(defaults, { status: "all", listingId: "", page: 1 });
    assert.equal(buildProviderInquirySearchParams(defaults).toString(), "");

    const filtered = buildProviderInquirySearchParams({
      status: "contacted",
      listingId: "2c5f9b4a-9b36-4f6a-9c52-8e40b1d7f902",
      page: 3,
    });
    assert.equal(
      filtered.toString(),
      "status=contacted&listing_id=2c5f9b4a-9b36-4f6a-9c52-8e40b1d7f902&page=3"
    );
    assert.deepEqual(parseProviderInquirySearchParams(filtered), {
      status: "contacted",
      listingId: "2c5f9b4a-9b36-4f6a-9c52-8e40b1d7f902",
      page: 3,
    });

    const sanitized = parseProviderInquirySearchParams(
      new URLSearchParams("status=bogus&page=-5")
    );
    assert.deepEqual(sanitized, { status: "all", listingId: "", page: 1 });
  });

  it("preserves a selected listing_id missing from the first 50 options", () => {
    const fetched = [
      { id: "id-1", title: "Alpha PG", city: "Mumbai" },
      { id: "id-2", title: "Beta PG", city: "Pune" },
    ];
    const withExisting = resolveListingFilterOptions(fetched, "id-2");
    assert.equal(withExisting.length, 2);
    assert.equal(withExisting.every((opt) => !opt.isFallback), true);

    const missingId = "99999999-aaaa-4bbb-8ccc-1234567890ab";
    const withMissing = resolveListingFilterOptions(fetched, missingId);
    assert.equal(withMissing.length, 3);
    assert.equal(withMissing[0].id, missingId);
    assert.equal(withMissing[0].isFallback, true);
    assert.ok(withMissing[0].label.includes("99999999"));
  });

  it("wires filter changes to reset page to 1 and exposes listing-fetch errors", () => {
    const src = readSrc("pages/provider/ProviderInquiriesPage.tsx");
    assert.ok(src.includes("parseProviderInquirySearchParams(searchParams)"));
    assert.ok(src.includes("updateQueryParams({ status: value, page: 1 })"));
    assert.ok(src.includes("updateQueryParams({ listingId: value, page: 1 })"));
    assert.ok(src.includes("listingsError"));
    assert.ok(src.includes("resolveListingFilterOptions(listings, listingFilter)"));
  });
});

describe("Phase 9.2 H1 & M1 — Keyed form lifecycle & public cache refresh", () => {
  it("keys form instances across Create/Edit and different listing IDs, guards stale fetches, and cleans draft object URLs", () => {
    const appSrc = readSrc("App.tsx");
    assert.ok(appSrc.includes('key="provider-listing-new"'));
    assert.ok(appSrc.includes('key="provider-listing-edit"'));

    const formSrc = readSrc("pages/provider/ProviderListingFormPage.tsx");
    assert.ok(formSrc.includes('key={listingId ? `edit:${listingId}` : "new"}'));
    assert.ok(formSrc.includes("loadRequestIdRef"));
    assert.ok(formSrc.includes("Boolean(navState?.justCreated)"));
    assert.ok(formSrc.includes("URL.revokeObjectURL(item.previewUrl)"));
  });

  it("refreshes ListingsContext strictly inside successful create/update/deactivate paths", () => {
    const formSrc = readSrc("pages/provider/ProviderListingFormPage.tsx");
    assert.equal(
      (formSrc.match(/refreshPublicListings\(\)/g) ?? []).length,
      3
    );
    const formCatchBlock = formSrc.slice(formSrc.indexOf("} catch (err) {"));
    assert.equal(
      formCatchBlock.slice(0, 120).includes("refreshPublicListings"),
      false
    );

    const listSrc = readSrc("pages/provider/ProviderListingsPage.tsx");
    assert.equal(
      (listSrc.match(/refreshPublicListings\(\)/g) ?? []).length,
      1
    );
    const listCatchBlock = listSrc.slice(listSrc.indexOf("} catch (err) {"));
    assert.equal(
      listCatchBlock.slice(0, 120).includes("refreshPublicListings"),
      false
    );
  });
});
