import type { V1ListingSort, V1ListingsQuery } from "../api/listingsV1Api";
import {
  AMENITY_KEYS,
  CITIES,
  ROOM_TYPES,
  type AmenityKey,
  type GenderPolicy,
  type PgListing,
  type RoomType,
} from "../data/listings";

export type SortOption = "rating" | "price-asc" | "price-desc" | "newest";
export type GenderFilter = "all" | GenderPolicy;

export interface ListingQueryState {
  q: string;
  city: string;
  type: RoomType | "all";
  minRent: number | null;
  maxRent: number | null;
  amenities: AmenityKey[];
  veg: boolean;
  gender: GenderFilter;
  sort: SortOption;
  page: number;
}

export interface PaginatedListingsResult {
  items: PgListing[];
  total: number;
  page: number;
  totalPages: number;
  pageSize: number;
  startIndex: number;
  endIndex: number;
  hasRentRangeError: boolean;
}

export const PAGE_SIZE = 6;

export type BrowseLoadStatus = "loading" | "success" | "error";

/**
 * Clamp a requested 1-based page number into `[1, totalPages]`.
 * Returns `1` when there are zero results or invalid input.
 */
export function getClampedPage(
  requestedPage: number,
  total: number,
  pageSize: number = PAGE_SIZE
): number {
  const safeSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(Math.max(0, total) / safeSize));
  if (!Number.isFinite(requestedPage) || requestedPage < 1) return 1;
  return Math.min(Math.trunc(requestedPage), totalPages);
}

/**
 * Determine whether the currently stored API result belongs to the active URL
 * query key. Prevents the page-normalization effect from snapping a newly
 * clicked `page=2` back to stale `page=1` before the fetch effect re-renders.
 */
export function resolveBrowsePaginationState(args: {
  dataSource: "api" | "fixtures";
  queryKey: string;
  apiStateKey: string | null;
  apiStatus: BrowseLoadStatus;
  fixtureStatus: BrowseLoadStatus;
  requestedPage: number;
  total: number;
  pageSize?: number;
}): {
  status: BrowseLoadStatus;
  isStale: boolean;
  shouldNormalizePage: boolean;
  clampedPage: number;
} {
  const pageSize = args.pageSize ?? PAGE_SIZE;
  const isStale =
    args.dataSource === "api" && args.apiStateKey !== args.queryKey;
  const status: BrowseLoadStatus =
    args.dataSource === "api"
      ? isStale
        ? "loading"
        : args.apiStatus
      : args.fixtureStatus;
  const clampedPage = getClampedPage(args.requestedPage, args.total, pageSize);
  const shouldNormalizePage =
    status === "success" &&
    !isStale &&
    args.requestedPage !== clampedPage;

  return { status, isStale, shouldNormalizePage, clampedPage };
}

export const SORT_OPTIONS: readonly { value: SortOption; label: string }[] = [
  { value: "rating", label: "Top rated" },
  { value: "price-asc", label: "Price: Low to High" },
  { value: "price-desc", label: "Price: High to Low" },
  { value: "newest", label: "Newest" },
];

export const DEFAULT_QUERY_STATE: ListingQueryState = {
  q: "",
  city: "",
  type: "all",
  minRent: null,
  maxRent: null,
  amenities: [],
  veg: false,
  gender: "all",
  sort: "rating",
  page: 1,
};

const VALID_CITIES = new Set<string>(CITIES);
const VALID_ROOM_TYPES = new Set<string>(ROOM_TYPES);
const VALID_AMENITIES = new Set<string>(AMENITY_KEYS);
const VALID_GENDERS = new Set<string>(["all", "female", "male", "any"]);
const VALID_SORTS = new Set<string>(["rating", "price-asc", "price-desc", "newest"]);

export function toV1Sort(sort: SortOption): V1ListingSort {
  switch (sort) {
    case "price-asc":
      return "price_asc";
    case "price-desc":
      return "price_desc";
    case "newest":
      return "newest";
    default:
      return "rating_desc";
  }
}

export function toV1ListingsQuery(
  state: ListingQueryState,
  pageSize: number = PAGE_SIZE
): V1ListingsQuery {
  return {
    search: state.q.trim() || undefined,
    city: state.city || undefined,
    room_type: state.type !== "all" ? state.type : undefined,
    min_rent: state.minRent !== null && state.minRent > 0 ? state.minRent : undefined,
    max_rent: state.maxRent !== null && state.maxRent > 0 ? state.maxRent : undefined,
    amenities: state.amenities.length > 0 ? state.amenities : undefined,
    gender_preference: state.gender !== "all" ? state.gender : undefined,
    veg_only: state.veg ? true : undefined,
    sort: toV1Sort(state.sort),
    page: Math.max(1, state.page),
    limit: pageSize,
  };
}

function parsePositiveInt(raw: string | null): number | null {
  if (!raw || !/^\d+$/.test(raw.trim())) return null;
  const num = Number.parseInt(raw.trim(), 10);
  if (!Number.isSafeInteger(num) || num < 0) return null;
  return num;
}

export function parseListingQueryParams(
  params: URLSearchParams
): ListingQueryState {
  const q = (params.get("q") ?? "").trim();

  const rawCity = (params.get("city") ?? "").trim();
  const city = VALID_CITIES.has(rawCity) ? rawCity : "";

  const rawType = (params.get("type") ?? "").trim().toLowerCase();
  const type: RoomType | "all" = VALID_ROOM_TYPES.has(rawType)
    ? (rawType as RoomType)
    : "all";

  const minRent = parsePositiveInt(params.get("minRent"));
  const maxRent = parsePositiveInt(params.get("maxRent"));

  const rawAmenities = params.get("amenities") ?? "";
  const seen = new Set<AmenityKey>();
  for (const part of rawAmenities.split(",")) {
    const cleaned = part.trim().toLowerCase();
    if (VALID_AMENITIES.has(cleaned)) {
      seen.add(cleaned as AmenityKey);
    }
  }
  const amenities = AMENITY_KEYS.filter((key) => seen.has(key));

  const rawVeg = (params.get("veg") ?? "").trim().toLowerCase();
  const veg = rawVeg === "true" || rawVeg === "1";

  const rawGender = (params.get("gender") ?? "").trim().toLowerCase();
  const gender: GenderFilter = VALID_GENDERS.has(rawGender)
    ? (rawGender as GenderFilter)
    : "all";

  const rawSort = (params.get("sort") ?? "").trim().toLowerCase();
  const sort: SortOption = VALID_SORTS.has(rawSort)
    ? (rawSort as SortOption)
    : "rating";

  const parsedPage = parsePositiveInt(params.get("page"));
  const page = parsedPage && parsedPage >= 1 ? parsedPage : 1;

  return {
    q,
    city,
    type,
    minRent,
    maxRent,
    amenities,
    veg,
    gender,
    sort,
    page,
  };
}

export function buildListingSearchParams(
  state: ListingQueryState
): URLSearchParams {
  const params = new URLSearchParams();

  if (state.q.trim()) params.set("q", state.q.trim());
  if (state.city && VALID_CITIES.has(state.city)) params.set("city", state.city);
  if (state.type !== "all") params.set("type", state.type);
  if (state.minRent !== null && state.minRent > 0) {
    params.set("minRent", String(state.minRent));
  }
  if (state.maxRent !== null && state.maxRent > 0) {
    params.set("maxRent", String(state.maxRent));
  }
  if (state.amenities.length > 0) {
    const sorted = AMENITY_KEYS.filter((k) => state.amenities.includes(k));
    params.set("amenities", sorted.join(","));
  }
  if (state.veg) params.set("veg", "true");
  if (state.gender !== "all") params.set("gender", state.gender);
  if (state.sort !== "rating") params.set("sort", state.sort);
  if (state.page > 1) params.set("page", String(state.page));

  return params;
}

export function countActiveFilters(state: ListingQueryState): number {
  let count = 0;
  if (state.q.trim()) count += 1;
  if (state.city) count += 1;
  if (state.type !== "all") count += 1;
  if (state.minRent !== null && state.minRent > 0) count += 1;
  if (state.maxRent !== null && state.maxRent > 0) count += 1;
  if (state.gender !== "all") count += 1;
  if (state.veg) count += 1;
  count += state.amenities.length;
  return count;
}

export function filterSortPaginateListings(
  listings: PgListing[],
  state: ListingQueryState,
  pageSize: number = PAGE_SIZE
): PaginatedListingsResult {
  const hasRentRangeError =
    state.minRent !== null &&
    state.maxRent !== null &&
    state.minRent > state.maxRent;

  const query = state.q.trim().toLowerCase();

  const filtered = listings.filter((item) => {
    if (query) {
      const matches =
        item.title.toLowerCase().includes(query) ||
        item.city.toLowerCase().includes(query) ||
        (item.neighborhood?.toLowerCase().includes(query) ?? false) ||
        (item.landmark?.toLowerCase().includes(query) ?? false);
      if (!matches) return false;
    }

    if (state.city && item.city !== state.city) return false;
    if (state.type !== "all" && item.roomType !== state.type) return false;

    if (!hasRentRangeError) {
      if (state.minRent !== null) {
        if (item.monthlyRent === null || item.monthlyRent < state.minRent) {
          return false;
        }
      }
      if (state.maxRent !== null) {
        if (item.monthlyRent === null || item.monthlyRent > state.maxRent) {
          return false;
        }
      }
    }

    if (state.gender !== "all" && item.genderPolicy !== state.gender) {
      return false;
    }

    if (state.veg && !item.vegOnly) return false;

    if (state.amenities.length > 0) {
      const hasAll = state.amenities.every((req) =>
        item.amenities.includes(req)
      );
      if (!hasAll) return false;
    }

    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    if (state.sort === "price-asc") {
      if (a.monthlyRent === null && b.monthlyRent === null) return a.id.localeCompare(b.id);
      if (a.monthlyRent === null) return 1;
      if (b.monthlyRent === null) return -1;
      return a.monthlyRent - b.monthlyRent || a.id.localeCompare(b.id);
    }
    if (state.sort === "price-desc") {
      if (a.monthlyRent === null && b.monthlyRent === null) return a.id.localeCompare(b.id);
      if (a.monthlyRent === null) return 1;
      if (b.monthlyRent === null) return -1;
      return b.monthlyRent - a.monthlyRent || a.id.localeCompare(b.id);
    }
    // Default: "rating" (Top rated)
    return (b.rating ?? 0) - (a.rating ?? 0) || a.id.localeCompare(b.id);
  });

  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = getClampedPage(state.page, total, pageSize);

  const offset = (safePage - 1) * pageSize;
  const items = sorted.slice(offset, offset + pageSize);

  return {
    items,
    total,
    page: safePage,
    totalPages,
    pageSize,
    startIndex: total === 0 ? 0 : offset + 1,
    endIndex: total === 0 ? 0 : Math.min(offset + items.length, total),
    hasRentRangeError,
  };
}

