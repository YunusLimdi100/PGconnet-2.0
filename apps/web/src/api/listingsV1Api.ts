import { ApiError } from "./client";
import { v1Request } from "./v1Client";

export type V1RoomType = "single" | "double" | "triple";
export type V1GenderPreference = "any" | "female" | "male";
export type V1ListingSort = "rating_desc" | "price_asc" | "price_desc" | "newest";

/**
 * Exact public listing response returned by `GET /api/v1/listings`
 * and `GET /api/v1/listings/{listing_id}`.
 */
export interface V1ListingPublic {
  id: string;
  title: string;
  city: string;
  description: string | null;
  price: number | null;
  rating: number | null;
  discount_percent: number;
  room_type: V1RoomType;
  amenities: string[];
  gender_preference: V1GenderPreference;
  veg_only: boolean;
  food_available: boolean | null;
  minimum_stay_months: number | null;
  available_from: string | null;
  occupancy_limit: number | null;
  image_url: string | null;
}

export interface V1ListingsResponse {
  items: V1ListingPublic[];
  total: number;
  page: number;
  limit: number;
  total_pages: number;
}

export interface V1ListingImagePublic {
  id: string;
  listing_id: string;
  url: string | null;
  content_type: string;
  file_size_bytes: number;
  display_order: number;
  is_primary: boolean;
  created_at: string;
}

export interface V1ListingImagesResponse {
  items: V1ListingImagePublic[];
  total: number;
}

export interface V1ListingsQuery {
  search?: string;
  city?: string;
  room_type?: V1RoomType;
  min_rent?: number;
  max_rent?: number;
  amenities?: string[];
  gender_preference?: V1GenderPreference;
  veg_only?: boolean;
  sort?: V1ListingSort;
  page?: number;
  limit?: number;
}

export interface V1ListingsRequestOptions {
  baseUrl?: string;
  signal?: AbortSignal;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class InvalidV1ListingIdError extends ApiError {
  readonly invalidId: string;

  constructor(invalidId: string) {
    super(
      "config",
      `Invalid listing ID "${invalidId}". Expected a UUID.`,
      { status: null }
    );
    this.name = "InvalidV1ListingIdError";
    this.invalidId = invalidId;
  }
}

export function isValidUuid(value: string): boolean {
  return UUID_PATTERN.test(value.trim());
}

export function buildV1ListingsQueryString(query?: V1ListingsQuery): string {
  if (!query) return "";
  const params = new URLSearchParams();

  if (query.search && query.search.trim()) {
    params.set("search", query.search.trim());
  }
  if (query.city && query.city.trim()) {
    params.set("city", query.city.trim());
  }
  if (query.room_type) {
    params.set("room_type", query.room_type);
  }
  if (query.min_rent !== undefined && query.min_rent !== null) {
    params.set("min_rent", String(query.min_rent));
  }
  if (query.max_rent !== undefined && query.max_rent !== null) {
    params.set("max_rent", String(query.max_rent));
  }
  if (query.amenities && query.amenities.length > 0) {
    for (const amenity of query.amenities) {
      const cleaned = amenity.trim().toLowerCase();
      if (cleaned) params.append("amenities", cleaned);
    }
  }
  if (query.gender_preference) {
    params.set("gender_preference", query.gender_preference);
  }
  if (query.veg_only === true) {
    params.set("veg_only", "true");
  }
  if (query.sort) {
    params.set("sort", query.sort);
  }
  if (query.page !== undefined) {
    params.set("page", String(query.page));
  }
  if (query.limit !== undefined) {
    params.set("limit", String(Math.min(50, Math.max(1, query.limit))));
  }

  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export async function fetchV1Listings(
  query?: V1ListingsQuery,
  options: V1ListingsRequestOptions = {}
): Promise<V1ListingsResponse> {
  const qs = buildV1ListingsQueryString(query);
  return v1Request<V1ListingsResponse>(`/listings${qs}`, {
    method: "GET",
    baseUrl: options.baseUrl,
    signal: options.signal,
  });
}

export async function fetchV1ListingById(
  listingId: string,
  options: V1ListingsRequestOptions = {}
): Promise<V1ListingPublic> {
  const cleaned = listingId.trim();
  if (!isValidUuid(cleaned)) {
    throw new InvalidV1ListingIdError(cleaned);
  }
  return v1Request<V1ListingPublic>(`/listings/${cleaned}`, {
    method: "GET",
    baseUrl: options.baseUrl,
    signal: options.signal,
  });
}

export async function fetchV1ListingImages(
  listingId: string,
  options: V1ListingsRequestOptions = {}
): Promise<V1ListingImagesResponse> {
  const cleaned = listingId.trim();
  if (!isValidUuid(cleaned)) {
    throw new InvalidV1ListingIdError(cleaned);
  }
  return v1Request<V1ListingImagesResponse>(`/listings/${cleaned}/images`, {
    method: "GET",
    baseUrl: options.baseUrl,
    signal: options.signal,
  });
}

