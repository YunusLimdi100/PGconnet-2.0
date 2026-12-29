import type { MessageResponse } from "./authApi";
import type { V1ListingPublic } from "./listingsV1Api";
import { v1Request } from "./v1Client";

export interface V1ShortlistItem {
  listing_id: string;
  created_at: string;
  listing: V1ListingPublic;
}

export interface V1ShortlistResponse {
  items: V1ShortlistItem[];
  total: number;
  page: number;
  limit: number;
  total_pages: number;
}

export interface ShortlistRequestOptions {
  baseUrl?: string;
  signal?: AbortSignal;
}

export async function fetchMyShortlist(
  params: { page?: number; limit?: number } = {},
  options: ShortlistRequestOptions = {}
): Promise<V1ShortlistResponse> {
  const sp = new URLSearchParams();
  if (params.page !== undefined) sp.set("page", String(params.page));
  if (params.limit !== undefined) sp.set("limit", String(params.limit));
  const qs = sp.toString();

  return v1Request<V1ShortlistResponse>(
    `/users/me/shortlist${qs ? `?${qs}` : ""}`,
    {
      method: "GET",
      auth: true,
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

export async function addListingToShortlist(
  listingId: string,
  options: ShortlistRequestOptions = {}
): Promise<V1ShortlistItem> {
  return v1Request<V1ShortlistItem>(
    `/users/me/shortlist/${encodeURIComponent(listingId)}`,
    {
      method: "POST",
      auth: true,
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

export async function removeListingFromShortlist(
  listingId: string,
  options: ShortlistRequestOptions = {}
): Promise<MessageResponse> {
  return v1Request<MessageResponse>(
    `/users/me/shortlist/${encodeURIComponent(listingId)}`,
    {
      method: "DELETE",
      auth: true,
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

