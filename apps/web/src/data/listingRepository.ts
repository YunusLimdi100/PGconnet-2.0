import { ApiError } from "../api/client";
import {
  fetchV1ListingById,
  fetchV1ListingImages,
  fetchV1Listings,
  type V1ListingImagePublic,
  type V1ListingsQuery,
} from "../api/listingsV1Api";
import { getAppConfig, type AppConfig, type DataSource } from "../config/env";
import { ALL_BROWSE_LISTINGS } from "./devFixtures";
import { normalizeV1Listing, type PgListing } from "./listings";

export interface ListingsPageResult {
  listings: PgListing[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  source: DataSource;
}

export interface RepositoryOptions {
  signal?: AbortSignal;
  config?: AppConfig;
}

function getValidatedConfig(override?: AppConfig): AppConfig {
  try {
    return override ?? getAppConfig();
  } catch (err) {
    throw new ApiError(
      "config",
      err instanceof Error ? err.message : "Invalid frontend configuration.",
      { cause: err }
    );
  }
}

function selectSimilar(
  pool: PgListing[],
  listing: PgListing,
  limit: number
): PgListing[] {
  if (limit <= 0) return [];
  const sameCity = pool.filter(
    (item) => item.id !== listing.id && item.city === listing.city
  );
  const sameRoomTypeFallback = pool.filter(
    (item) =>
      item.id !== listing.id &&
      item.city !== listing.city &&
      item.roomType === listing.roomType
  );
  return [...sameCity, ...sameRoomTypeFallback].slice(0, limit);
}

/**
 * Fetch active listings from `/api/v1/listings` (or explicit local fixtures).
 * Never falls back to fixtures when an API call fails.
 */
export async function getListings(
  query: V1ListingsQuery = {},
  options: RepositoryOptions = {}
): Promise<ListingsPageResult> {
  const config = getValidatedConfig(options.config);

  if (config.dataSource === "fixtures") {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(50, Math.max(1, query.limit ?? ALL_BROWSE_LISTINGS.length));
    const offset = (page - 1) * limit;
    return {
      listings: ALL_BROWSE_LISTINGS.slice(offset, offset + limit),
      total: ALL_BROWSE_LISTINGS.length,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(ALL_BROWSE_LISTINGS.length / limit)),
      source: "fixtures",
    };
  }

  const response = await fetchV1Listings(query, {
    baseUrl: config.apiV1BaseUrl,
    signal: options.signal,
  });

  const listings = response.items.map((raw) =>
    normalizeV1Listing(raw, { mediaBaseUrl: config.mediaBaseUrl })
  );

  return {
    listings,
    total: response.total,
    page: response.page,
    limit: response.limit,
    totalPages: response.total_pages,
    source: "api",
  };
}

/**
 * Single-listing lookup against `/api/v1/listings/{listing_id}`.
 * Returns null only on HTTP 404 (or missing fixture ID); propagates all other errors.
 */
export async function getListingByIdAsync(
  id: string | undefined,
  options: RepositoryOptions = {}
): Promise<PgListing | null> {
  if (!id || !id.trim()) return null;
  const cleaned = id.trim();
  const config = getValidatedConfig(options.config);

  if (config.dataSource === "fixtures") {
    return ALL_BROWSE_LISTINGS.find((item) => item.id === cleaned) ?? null;
  }

  try {
    const raw = await fetchV1ListingById(cleaned, {
      baseUrl: config.apiV1BaseUrl,
      signal: options.signal,
    });
    return normalizeV1Listing(raw, { mediaBaseUrl: config.mediaBaseUrl });
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}

export async function getListingImagesAsync(
  listingId: string,
  options: RepositoryOptions = {}
): Promise<V1ListingImagePublic[]> {
  const config = getValidatedConfig(options.config);
  if (config.dataSource === "fixtures") {
    return [];
  }
  const response = await fetchV1ListingImages(listingId, {
    baseUrl: config.apiV1BaseUrl,
    signal: options.signal,
  });
  return response.items;
}

export async function getSimilarListingsAsync(
  listing: PgListing,
  limit: number = 3,
  options: RepositoryOptions = {}
): Promise<PgListing[]> {
  if (limit <= 0) return [];
  const config = getValidatedConfig(options.config);

  if (config.dataSource === "fixtures") {
    return selectSimilar(ALL_BROWSE_LISTINGS, listing, limit);
  }

  const result = await getListings(
    { city: listing.city, page: 1, limit: 12 },
    { signal: options.signal, config }
  );
  const similar = selectSimilar(result.listings, listing, limit);
  if (similar.length >= limit) return similar;

  const broader = await getListings(
    { page: 1, limit: 20 },
    { signal: options.signal, config }
  );
  return selectSimilar(broader.listings, listing, limit);
}

export function getListingById(id: string | undefined): PgListing | null {
  if (!id) return null;
  const cleaned = id.trim();
  if (!cleaned) return null;
  return ALL_BROWSE_LISTINGS.find((item) => item.id === cleaned) ?? null;
}

export function getSimilarListings(
  listing: PgListing,
  limit: number = 3
): PgListing[] {
  return selectSimilar(ALL_BROWSE_LISTINGS, listing, limit);
}
