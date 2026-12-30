import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CITIES, type PgListing } from "../src/data/listings";
import {
  DEFAULT_QUERY_STATE,
  buildListingSearchParams,
  countActiveFilters,
  filterSortPaginateListings,
  parseListingQueryParams,
  toV1ListingsQuery,
} from "../src/utils/listingQuery";

const PREVIOUS_CITIES = [
  "Mumbai",
  "Pune",
  "Bengaluru",
  "Hyderabad",
  "New Delhi",
  "Chennai",
] as const;

const GUJARAT_CITIES = ["Vadodara", "Ahmedabad", "Anand", "Surat"] as const;

function makeListing(id: string, city: string, title: string, monthlyRent: number): PgListing {
  return {
    id,
    code: `PG-${id}`,
    title,
    city,
    roomType: "double",
    monthlyRent,
    genderPolicy: "any",
    vegOnly: true,
    foodAvailable: true,
    availability: "available",
    availableLabel: "Available now",
    image: "https://example.com/room.webp",
    imageAlt: title,
    amenities: ["wifi", "food"],
    summary: `Demo PG in ${city}`,
  };
}

describe("Phase 4.3 — Gujarat demo city compatibility", () => {
  it("includes all six existing cities and all four Gujarat cities in CITIES", () => {
    for (const city of PREVIOUS_CITIES) {
      assert.ok((CITIES as readonly string[]).includes(city), `Missing existing city: ${city}`);
    }
    for (const city of GUJARAT_CITIES) {
      assert.ok((CITIES as readonly string[]).includes(city), `Missing Gujarat city: ${city}`);
    }
    assert.equal(CITIES.length, 10);
  });

  it("parses direct /browse?city=... URLs for all four Gujarat cities", () => {
    for (const city of GUJARAT_CITIES) {
      const state = parseListingQueryParams(new URLSearchParams(`city=${encodeURIComponent(city)}`));
      assert.equal(state.city, city);
      assert.equal(buildListingSearchParams(state).get("city"), city);
      assert.equal(toV1ListingsQuery(state).city, city);
      assert.equal(countActiveFilters(state), 1);
    }
  });

  it("preserves parsing and serialization for all six previously supported cities", () => {
    for (const city of PREVIOUS_CITIES) {
      const state = parseListingQueryParams(new URLSearchParams(`city=${encodeURIComponent(city)}`));
      assert.equal(state.city, city);
      assert.equal(buildListingSearchParams(state).get("city"), city);
      assert.equal(toV1ListingsQuery(state).city, city);
    }
  });

  it("rejects invalid or unsupported city values and omits them from URL params", () => {
    for (const invalid of ["Rajkot", "UnknownCity", "vadodara", "   ", "Mumbai;DROP TABLE"]) {
      const parsed = parseListingQueryParams(
        new URLSearchParams(`city=${encodeURIComponent(invalid)}`)
      );
      assert.equal(parsed.city, "", `Expected invalid city '${invalid}' to parse as empty`);

      const rebuilt = buildListingSearchParams({ ...DEFAULT_QUERY_STATE, city: invalid });
      assert.equal(rebuilt.has("city"), false);
      assert.equal(toV1ListingsQuery(parsed).city, undefined);
    }
  });

  it("filters listings by Gujarat city and restores all listings when cleared", () => {
    const sampleListings: PgListing[] = [
      makeListing("1", "Vadodara", "Sayaji Suites", 10500),
      makeListing("2", "Vadodara", "Alkapuri Twin", 7800),
      makeListing("3", "Ahmedabad", "Navrangpura Studio", 12800),
      makeListing("4", "Anand", "Vidyanagar Oak", 8200),
      makeListing("5", "Surat", "Vesu Breeze", 9400),
      makeListing("6", "Mumbai", "Bandra Stay", 18000),
    ];

    const selected = { ...DEFAULT_QUERY_STATE, city: "Vadodara" };
    const filtered = filterSortPaginateListings(sampleListings, selected, 6);
    assert.equal(filtered.total, 2);
    assert.deepEqual(
      filtered.items.map((item) => item.city),
      ["Vadodara", "Vadodara"]
    );
    assert.equal(buildListingSearchParams(selected).toString(), "city=Vadodara");

    // Clearing the city filter removes `city` from the URL and restores all listings.
    const cleared = { ...selected, city: "" };
    const clearedParams = buildListingSearchParams(cleared);
    assert.equal(clearedParams.has("city"), false);
    assert.equal(clearedParams.toString(), "");
    assert.equal(toV1ListingsQuery(cleared).city, undefined);
    assert.equal(filterSortPaginateListings(sampleListings, cleared, 6).total, 6);
  });

  it("combines Gujarat city filters cleanly with other browse query parameters", () => {
    const params = new URLSearchParams(
      "city=Ahmedabad&type=double&minRent=6000&maxRent=12000&amenities=wifi,food&veg=true&gender=female&sort=price-asc&page=2&q=Vastrapur"
    );
    const state = parseListingQueryParams(params);
    assert.equal(state.city, "Ahmedabad");
    assert.equal(state.type, "double");
    assert.equal(state.minRent, 6000);
    assert.equal(state.maxRent, 12000);
    assert.deepEqual(state.amenities, ["wifi", "food"]);
    assert.equal(state.veg, true);
    assert.equal(state.gender, "female");
    assert.equal(state.sort, "price-asc");
    assert.equal(state.page, 2);
    assert.equal(state.q, "Vastrapur");

    const v1 = toV1ListingsQuery(state, 6);
    assert.equal(v1.city, "Ahmedabad");
    assert.equal(v1.room_type, "double");
    assert.equal(v1.min_rent, 6000);
    assert.equal(v1.max_rent, 12000);
    assert.deepEqual(v1.amenities, ["wifi", "food"]);
    assert.equal(v1.veg_only, true);
    assert.equal(v1.gender_preference, "female");
    assert.equal(v1.sort, "price_asc");
    assert.equal(v1.page, 2);
    assert.equal(v1.search, "Vastrapur");

    const roundTrip = buildListingSearchParams(state);
    assert.equal(roundTrip.get("city"), "Ahmedabad");
    assert.equal(roundTrip.get("type"), "double");
    assert.equal(roundTrip.get("veg"), "true");
    assert.equal(roundTrip.get("sort"), "price-asc");
    assert.equal(roundTrip.get("page"), "2");

    // Clearing city preserves all other active filters in the URL.
    const withoutCity = buildListingSearchParams({ ...state, city: "" });
    assert.equal(withoutCity.has("city"), false);
    assert.equal(withoutCity.get("type"), "double");
    assert.equal(withoutCity.get("gender"), "female");
    assert.equal(withoutCity.get("q"), "Vastrapur");
  });
});

