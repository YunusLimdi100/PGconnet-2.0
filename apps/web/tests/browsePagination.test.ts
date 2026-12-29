import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PgListing } from "../src/data/listings.ts";
import {
  DEFAULT_QUERY_STATE,
  PAGE_SIZE,
  buildListingSearchParams,
  filterSortPaginateListings,
  getClampedPage,
  parseListingQueryParams,
  resolveBrowsePaginationState,
  toV1ListingsQuery,
} from "../src/utils/listingQuery.ts";

function makeListing(index: number, overrides: Partial<PgListing> = {}): PgListing {
  return {
    id: `pg-${String(index).padStart(2, "0")}`,
    code: `PG-${String(index).padStart(3, "0")}`,
    title: `Residence ${index}`,
    city: index <= 4 ? "Mumbai" : "Pune",
    roomType: index % 2 === 0 ? "double" : "single",
    genderPolicy: "any",
    monthlyRent: 8000 + index * 500,
    rating: 4.9 - index * 0.1,
    amenities: ["wifi"],
    vegOnly: index % 2 === 1,
    foodAvailable: true,
    imageUrl: `/images/pgs/p${index}.jpeg`,
    isFixture: false,
    ...overrides,
  };
}

const EIGHT_LISTINGS: PgListing[] = Array.from({ length: 8 }, (_, idx) =>
  makeListing(idx + 1)
);

describe("Browse pagination (8 listings, 6 per page)", () => {
  it("displays listings 1-6 on page 1 and listings 7-8 on page 2", () => {
    const page1 = filterSortPaginateListings(
      EIGHT_LISTINGS,
      { ...DEFAULT_QUERY_STATE, page: 1 },
      PAGE_SIZE
    );
    assert.equal(page1.total, 8);
    assert.equal(page1.totalPages, 2);
    assert.equal(page1.page, 1);
    assert.equal(page1.startIndex, 1);
    assert.equal(page1.endIndex, 6);
    assert.deepEqual(
      page1.items.map((x) => x.id),
      ["pg-01", "pg-02", "pg-03", "pg-04", "pg-05", "pg-06"]
    );
    // Prev disabled, Next enabled on page 1
    assert.equal(page1.page > 1, false);
    assert.equal(page1.page < page1.totalPages, true);

    // Clicking Next or page "02" -> URL ?page=2 -> API query page=2
    const params2 = buildListingSearchParams({ ...DEFAULT_QUERY_STATE, page: 2 });
    assert.equal(params2.toString(), "page=2");
    const parsed2 = parseListingQueryParams(params2);
    assert.equal(parsed2.page, 2);
    assert.equal(toV1ListingsQuery(parsed2, PAGE_SIZE).page, 2);

    const page2 = filterSortPaginateListings(EIGHT_LISTINGS, parsed2, PAGE_SIZE);
    assert.equal(page2.total, 8);
    assert.equal(page2.totalPages, 2);
    assert.equal(page2.page, 2);
    assert.equal(page2.startIndex, 7);
    assert.equal(page2.endIndex, 8);
    assert.deepEqual(
      page2.items.map((x) => x.id),
      ["pg-07", "pg-08"]
    );
    // Prev enabled, Next disabled on final page
    assert.equal(page2.page > 1, true);
    assert.equal(page2.page < page2.totalPages, false);

    // Clicking Previous returns to page 1 (omits ?page=1 from URL)
    const paramsBack = buildListingSearchParams({ ...parsed2, page: page2.page - 1 });
    assert.equal(paramsBack.toString(), "");
    assert.equal(parseListingQueryParams(paramsBack).page, 1);
  });

  it("prevents stale page-1 API state from snapping newly clicked page=2 back to page 1", () => {
    // Reproduces the exact production bug:
    // User is on page 1 (apiState.key === "", apiStatus === "success"),
    // clicks Next -> queryKey becomes "page=2" BEFORE fetch effect re-renders.
    const duringTransition = resolveBrowsePaginationState({
      dataSource: "api",
      queryKey: "page=2",
      apiStateKey: "",
      apiStatus: "success",
      fixtureStatus: "success",
      requestedPage: 2,
      total: 8,
      pageSize: PAGE_SIZE,
    });
    assert.equal(duringTransition.isStale, true);
    assert.equal(duringTransition.status, "loading");
    assert.equal(duringTransition.shouldNormalizePage, false);

    // Once page 2 resolves for queryKey="page=2", page stays on 2.
    const afterPage2Load = resolveBrowsePaginationState({
      dataSource: "api",
      queryKey: "page=2",
      apiStateKey: "page=2",
      apiStatus: "success",
      fixtureStatus: "success",
      requestedPage: 2,
      total: 8,
      pageSize: PAGE_SIZE,
    });
    assert.equal(afterPage2Load.isStale, false);
    assert.equal(afterPage2Load.status, "success");
    assert.equal(afterPage2Load.clampedPage, 2);
    assert.equal(afterPage2Load.shouldNormalizePage, false);

    // If URL explicitly requests out-of-range page=5 AFTER load completes, clamp to page 2.
    const outOfRange = resolveBrowsePaginationState({
      dataSource: "api",
      queryKey: "page=5",
      apiStateKey: "page=5",
      apiStatus: "success",
      fixtureStatus: "success",
      requestedPage: 5,
      total: 8,
      pageSize: PAGE_SIZE,
    });
    assert.equal(outOfRange.shouldNormalizePage, true);
    assert.equal(outOfRange.clampedPage, 2);
  });

  it("clamps pages when filters reduce page count and handles empty and single-page results", () => {
    assert.equal(getClampedPage(5, 8, 6), 2);
    assert.equal(getClampedPage(0, 8, 6), 1);
    assert.equal(getClampedPage(2, 0, 6), 1);

    // Filter to Mumbai (4 listings -> 1 page) while requesting page 2 clamps to page 1
    const mumbai = filterSortPaginateListings(
      EIGHT_LISTINGS,
      { ...DEFAULT_QUERY_STATE, city: "Mumbai", page: 2 },
      PAGE_SIZE
    );
    assert.equal(mumbai.total, 4);
    assert.equal(mumbai.totalPages, 1);
    assert.equal(mumbai.page, 1);
    assert.equal(mumbai.startIndex, 1);
    assert.equal(mumbai.endIndex, 4);
    assert.equal(mumbai.page > 1, false);
    assert.equal(mumbai.page < mumbai.totalPages, false);

    // Empty result (no matching city)
    const empty = filterSortPaginateListings(
      EIGHT_LISTINGS,
      { ...DEFAULT_QUERY_STATE, city: "Chennai", page: 2 },
      PAGE_SIZE
    );
    assert.equal(empty.total, 0);
    assert.equal(empty.totalPages, 1);
    assert.equal(empty.page, 1);
    assert.equal(empty.startIndex, 0);
    assert.equal(empty.endIndex, 0);
    assert.equal(empty.items.length, 0);
  });

  it("clamps page 3 to page 2 when total pages shrink from 3 to 2", () => {
    const fourteen = Array.from({ length: 14 }, (_, idx) => makeListing(idx + 1));
    const filteredToEight = fourteen.slice(0, 8);
    const res = filterSortPaginateListings(
      filteredToEight,
      { ...DEFAULT_QUERY_STATE, page: 3 },
      PAGE_SIZE
    );
    assert.equal(res.totalPages, 2);
    assert.equal(res.page, 2);
    assert.equal(res.startIndex, 7);
    assert.equal(res.endIndex, 8);
  });
});

