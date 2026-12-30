import { ApiError } from "../api/client.ts";
import type { InquiryStatus } from "../api/inquiriesApi.ts";
import type { ProviderListing } from "../api/providerApi.ts";

export interface ProviderListingMetrics {
  activeListings: number | null;
  draftListings: number | null;
  inactiveListings: number | null;
}

/**
 * Returns the exact total listing count only when ALL three status queries
 * succeeded. Returns `null` if any query failed or is still loading, preventing
 * partial API failures from being misreported as zero listings.
 */
export function resolveTotalProviderListings(
  metrics: ProviderListingMetrics
): number | null {
  if (
    metrics.activeListings === null ||
    metrics.draftListings === null ||
    metrics.inactiveListings === null
  ) {
    return null;
  }
  return (
    metrics.activeListings + metrics.draftListings + metrics.inactiveListings
  );
}

/**
 * Clamp a provider pagination page number to the valid range for the given
 * `totalPages`. Returns `1` when there are zero pages.
 */
export function getClampedProviderPage(
  currentPage: number,
  totalPages: number
): number {
  if (!Number.isFinite(totalPages) || totalPages <= 0) {
    return 1;
  }
  const safeTotal = Math.floor(totalPages);
  if (!Number.isFinite(currentPage) || currentPage < 1) {
    return 1;
  }
  return Math.min(Math.floor(currentPage), safeTotal);
}

export type ProviderInquiryStatusFilter = InquiryStatus | "all";

const VALID_INQUIRY_STATUS_FILTERS = new Set<ProviderInquiryStatusFilter>([
  "all",
  "new",
  "contacted",
  "closed",
  "withdrawn",
]);

export interface ProviderInquiryQueryState {
  status: ProviderInquiryStatusFilter;
  listingId: string;
  page: number;
}

/**
 * Parse provider inquiry filter & pagination state from URL search params.
 */
export function parseProviderInquirySearchParams(
  params: URLSearchParams
): ProviderInquiryQueryState {
  const rawStatus = (params.get("status") ?? "all").trim().toLowerCase();
  const status: ProviderInquiryStatusFilter = VALID_INQUIRY_STATUS_FILTERS.has(
    rawStatus as ProviderInquiryStatusFilter
  )
    ? (rawStatus as ProviderInquiryStatusFilter)
    : "all";

  const listingId = (params.get("listing_id") ?? "").trim();

  const rawPage = params.get("page");
  const parsedPage = rawPage ? Number.parseInt(rawPage, 10) : 1;
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

  return { status, listingId, page };
}

/**
 * Build canonical URL search params for provider inquiries, omitting defaults.
 */
export function buildProviderInquirySearchParams(
  state: ProviderInquiryQueryState
): URLSearchParams {
  const params = new URLSearchParams();
  if (state.status !== "all") {
    params.set("status", state.status);
  }
  if (state.listingId.trim()) {
    params.set("listing_id", state.listingId.trim());
  }
  if (state.page > 1) {
    params.set("page", String(Math.floor(state.page)));
  }
  return params;
}

export interface ListingFilterOption {
  id: string;
  label: string;
  isFallback: boolean;
}

/**
 * Build dropdown options for provider inquiry filtering, preserving an active
 * `selectedListingId` even when it is outside the first fetched page of 50
 * listings (or when the listing options fetch failed).
 */
export function resolveListingFilterOptions(
  listings: readonly Pick<ProviderListing, "id" | "title" | "city">[],
  selectedListingId: string
): ListingFilterOption[] {
  const options: ListingFilterOption[] = listings.map((listing) => ({
    id: listing.id,
    label: `${listing.title} (${listing.city})`,
    isFallback: false,
  }));

  const trimmedSelected = selectedListingId.trim();
  if (
    trimmedSelected &&
    !options.some((opt) => opt.id === trimmedSelected)
  ) {
    const shortId =
      trimmedSelected.length > 12
        ? `${trimmedSelected.slice(0, 8)}...`
        : trimmedSelected;
    options.unshift({
      id: trimmedSelected,
      label: `Selected listing (${shortId})`,
      isFallback: true,
    });
  }

  return options;
}

/**
 * Returns true only for confirmed authentication/authorization failures
 * (HTTP 401/403). Transient network, timeout, abort, or 5xx errors must NOT
 * wipe an already valid session.
 */
export function isConfirmedAuthFailure(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 401 || err.status === 403);
}

// ---------------------------------------------------------------------------
// Phase 9.3 — Provider UX, Confirmations & Accessibility helpers
// ---------------------------------------------------------------------------

export type RegistrationAccountType = "student" | "provider";

/**
 * Parse `?type=provider` on `/register` to preselect Property Provider signup.
 * Any missing or invalid value safely falls back to `"student"`.
 */
export function parseRegistrationAccountType(
  params: URLSearchParams
): RegistrationAccountType {
  const raw = (params.get("type") ?? "").trim().toLowerCase();
  return raw === "provider" ? "provider" : "student";
}

export type ProviderListingStatusFilter = "all" | "active" | "draft" | "inactive";

const VALID_LISTING_STATUS_FILTERS = new Set<ProviderListingStatusFilter>([
  "all",
  "active",
  "draft",
  "inactive",
]);

export function parseProviderListingStatusFilter(
  params: URLSearchParams
): ProviderListingStatusFilter {
  const raw = (params.get("status") ?? "all").trim().toLowerCase();
  return VALID_LISTING_STATUS_FILTERS.has(raw as ProviderListingStatusFilter)
    ? (raw as ProviderListingStatusFilter)
    : "all";
}

export function buildProviderListingSearchParams(
  status: ProviderListingStatusFilter
): URLSearchParams {
  const params = new URLSearchParams();
  if (status !== "all") {
    params.set("status", status);
  }
  return params;
}

export type ProviderKpiKey =
  | "active_listings"
  | "draft_listings"
  | "inactive_listings"
  | "new_inquiries"
  | "contacted_inquiries";

const PROVIDER_KPI_HREFS: Record<ProviderKpiKey, string> = {
  active_listings: "/provider/listings?status=active",
  draft_listings: "/provider/listings?status=draft",
  inactive_listings: "/provider/listings?status=inactive",
  new_inquiries: "/provider/inquiries?status=new",
  contacted_inquiries: "/provider/inquiries?status=contacted",
};

export function getProviderKpiHref(key: ProviderKpiKey): string {
  return PROVIDER_KPI_HREFS[key];
}

/**
 * Require explicit confirmation strictly when changing an existing `active`
 * listing to `inactive` via the edit form.
 */
export function shouldConfirmDeactivation(
  isEdit: boolean,
  initialStatus: "draft" | "active" | "inactive",
  nextStatus: "draft" | "active" | "inactive"
): boolean {
  return isEdit && initialStatus === "active" && nextStatus === "inactive";
}

/**
 * Build public preview path strictly for an existing `active` listing.
 */
export function getPreviewListingPath(
  isEdit: boolean,
  listingId: string | undefined,
  status: "draft" | "active" | "inactive"
): string | null {
  const cleaned = listingId?.trim() ?? "";
  if (!isEdit || !cleaned || status !== "active") {
    return null;
  }
  return `/pg/${encodeURIComponent(cleaned)}`;
}

/**
 * Validate an external image URL before binding it to `<img src>` preview.
 */
export function resolveExternalPreviewUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

/**
 * Normalize a display phone number to `[+0-9]` characters for `tel:` links
 * (retaining only a leading `+` when present and ASCII digits).
 */
export function normalizeTelUri(phone: string): string {
  const trimmed = phone.trim();
  const hasLeadingPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return "";
  return `tel:${hasLeadingPlus ? "+" : ""}${digits}`;
}

