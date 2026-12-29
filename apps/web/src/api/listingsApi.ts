import { ApiError, apiRequest } from "./client";

/**
 * Exact public listing shape returned by Phase 4A FastAPI endpoints:
 * - GET /api/listings
 * - GET /api/listings/{pg_id}
 */
export interface BackendListing {
  id: number;
  title: string;
  city: string;
  price: number | null;
  rating: number | null;
  discount: number | null;
  type: string | null;
  amenities: string[];
  image: string | null;
  femaleOnly: boolean;
  vegOnly: boolean;
  minimum_stay: number | null;
  available_from: string | null;
  food_available: boolean | null;
  gender_preference: string | null;
  occupancy_limit: number | null;
}

export interface BackendListingsResponse {
  listings: BackendListing[];
  total: number;
  page: number;
  limit: number;
}

export interface BackendListingDetailResponse {
  listing: BackendListing;
}

/**
 * Strictly mirrors ONLY the query parameters currently supported by GET /api/listings.
 */
export interface BackendListingsQuery {
  search?: string;
  room_type?: "all" | "single" | "double" | "triple";
  wifi?: boolean;
  ac?: boolean;
  female_only?: boolean;
  veg_only?: boolean;
  sort?: "popular" | "price-asc" | "price-desc" | "rating";
  page?: number;
  limit?: number;
}

export interface ListingsApiOptions {
  baseUrl?: string;
  signal?: AbortSignal;
}

function buildListingsQueryString(query?: BackendListingsQuery): string {
  if (!query) return "";
  const params = new URLSearchParams();

  if (query.search !== undefined && query.search.trim() !== "") {
    params.set("search", query.search.trim());
  }
  if (query.room_type !== undefined && query.room_type !== "all") {
    params.set("room_type", query.room_type);
  }
  if (query.wifi === true) params.set("wifi", "true");
  if (query.ac === true) params.set("ac", "true");
  if (query.female_only === true) params.set("female_only", "true");
  if (query.veg_only === true) params.set("veg_only", "true");
  if (query.sort !== undefined) params.set("sort", query.sort);
  if (query.page !== undefined) params.set("page", String(query.page));
  if (query.limit !== undefined) params.set("limit", String(query.limit));

  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export async function fetchBackendListings(
  query?: BackendListingsQuery,
  options: ListingsApiOptions = {}
): Promise<BackendListingsResponse> {
  const qs = buildListingsQueryString(query);
  return apiRequest<BackendListingsResponse>(`/api/listings${qs}`, {
    baseUrl: options.baseUrl,
    signal: options.signal,
  });
}

/**
 * Dedicated error thrown locally when a listing ID is malformed before any
 * network request is sent. Uses `kind: "config"` (not `"http"`) so callers
 * can distinguish local ID rejection from a server-returned HTTP 422.
 */
export class InvalidListingIdError extends ApiError {
  readonly invalidId: string;

  constructor(invalidId: string) {
    super(
      "config",
      `Invalid listing ID "${invalidId}". Expected a positive integer.`,
      { status: null }
    );
    this.name = "InvalidListingIdError";
    this.invalidId = invalidId;
  }
}

export async function fetchBackendListingById(
  pgId: string | number,
  options: ListingsApiOptions = {}
): Promise<BackendListingDetailResponse> {
  const raw = String(pgId).trim();
  if (!/^[1-9]\d*$/.test(raw)) {
    throw new InvalidListingIdError(raw);
  }

  return apiRequest<BackendListingDetailResponse>(`/api/listings/${raw}`, {
    baseUrl: options.baseUrl,
    signal: options.signal,
  });
}

