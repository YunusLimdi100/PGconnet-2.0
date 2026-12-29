import type {
  InquiryDetail,
  InquiryListResponse,
  InquiryStatus,
} from "./inquiriesApi";
import type { V1GenderPreference, V1RoomType } from "./listingsV1Api";
import { v1Request } from "./v1Client";

export type ProviderListingStatus = "draft" | "active" | "inactive";
export type ProviderInquiryTargetStatus = "contacted" | "closed";

export const PROVIDER_LISTING_STATUS_LABELS: Record<
  ProviderListingStatus,
  string
> = {
  draft: "Draft",
  active: "Active",
  inactive: "Inactive",
};

export interface ProviderListing {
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
  status: ProviderListingStatus;
  owner_user_id: string | null;
  deactivated_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProviderListingListResponse {
  items: ProviderListing[];
  total: number;
  page: number;
  limit: number;
  total_pages: number;
}

export interface ProviderListingCreatePayload {
  title: string;
  city: string;
  description?: string | null;
  price?: number | null;
  discount_percent?: number;
  room_type: V1RoomType;
  amenities?: string[];
  gender_preference?: V1GenderPreference;
  veg_only?: boolean;
  food_available?: boolean | null;
  minimum_stay_months?: number | null;
  available_from?: string | null;
  occupancy_limit?: number | null;
  image_url?: string | null;
  status?: ProviderListingStatus;
}

export type ProviderListingUpdatePayload = Partial<ProviderListingCreatePayload>;

export interface ProviderListingImage {
  id: string;
  listing_id: string;
  url: string | null;
  content_type: string;
  file_size_bytes: number;
  display_order: number;
  is_primary: boolean;
  created_at: string;
  original_filename: string;
  pending_deletion: boolean;
  created_by_user_id: string | null;
}

export interface ProviderListingImageListResponse {
  items: ProviderListingImage[];
  total: number;
}

export interface ProviderListingImageUpdatePayload {
  display_order?: number;
  is_primary?: boolean;
}

export interface ProviderMessageResponse {
  detail: string;
}

export interface ProviderRequestOptions {
  baseUrl?: string;
  signal?: AbortSignal;
}

export const MAX_IMAGE_UPLOAD_BYTES = 5_242_880; // 5 MiB
export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

const ALLOWED_IMAGE_EXT_RE = /\.(jpe?g|png|webp)$/i;

/**
 * Mirrors backend state machine:
 * - Provider transitions: `new -> contacted`, `new -> closed`, `contacted -> closed`.
 * - Terminal states: `closed`, `withdrawn`.
 */
export function getAllowedProviderInquiryTransitions(
  status: InquiryStatus
): readonly ProviderInquiryTargetStatus[] {
  if (status === "new") return ["contacted", "closed"];
  if (status === "contacted") return ["closed"];
  return [];
}

/**
 * Map `changed_by_user_id` to a safe, human-readable label without exposing raw UUIDs.
 */
export function resolveInquiryActorLabel(
  changedByUserId: string | null,
  currentProviderId: string | null | undefined,
  inquiryStudentUserId: string
): "You" | "Student" | "System" {
  if (!changedByUserId) return "System";
  if (currentProviderId && changedByUserId === currentProviderId) return "You";
  if (changedByUserId === inquiryStudentUserId) return "Student";
  return "System";
}

export interface ProviderListingFormValidationInput {
  title: string;
  city: string;
  allowedCities: readonly string[];
  description: string;
  price: string;
  discountPercent: string;
  roomType: V1RoomType;
  minimumStayMonths: string;
  occupancyLimit: string;
  imageUrl: string;
}

export function validateProviderListingForm(
  input: ProviderListingFormValidationInput
): Record<string, string> {
  const errors: Record<string, string> = {};

  const title = input.title.trim();
  if (!title) {
    errors.title = "Title is required.";
  } else if (title.length > 160) {
    errors.title = "Title must not exceed 160 characters.";
  }

  const city = input.city.trim();
  if (!city) {
    errors.city = "Please select a city.";
  } else if (!input.allowedCities.includes(city)) {
    errors.city = "Please choose one of the supported cities.";
  }

  if (input.description.trim().length > 2000) {
    errors.description = "Description must not exceed 2,000 characters.";
  }

  if (input.price.trim()) {
    const num = Number(input.price);
    if (!Number.isFinite(num) || num < 0) {
      errors.price = "Price must be 0 or greater.";
    }
  }

  if (input.discountPercent.trim()) {
    const num = Number(input.discountPercent);
    if (!Number.isFinite(num) || num < 0 || num > 100) {
      errors.discount_percent = "Discount must be between 0 and 100.";
    }
  }

  if (input.minimumStayMonths.trim()) {
    const num = Number(input.minimumStayMonths);
    if (!Number.isInteger(num) || num < 1 || num > 60) {
      errors.minimum_stay_months = "Minimum stay must be a whole number between 1 and 60.";
    }
  }

  if (input.occupancyLimit.trim()) {
    const num = Number(input.occupancyLimit);
    if (!Number.isInteger(num) || num < 1 || num > 500) {
      errors.occupancy_limit = "Occupancy limit must be a whole number between 1 and 500.";
    }
  }

  const url = input.imageUrl.trim();
  if (url) {
    if (url.length > 500) {
      errors.image_url = "Image URL must not exceed 500 characters.";
    } else {
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          errors.image_url = "Image URL must start with http:// or https://.";
        }
      } catch {
        errors.image_url = "Enter a valid absolute http:// or https:// URL.";
      }
    }
  }

  return errors;
}

export function validateImageUploadFile(file: {
  name: string;
  type: string;
  size: number;
}): string | null {
  if (file.size <= 0) {
    return "The selected file is empty.";
  }
  if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
    return "Image must be 5 MiB or smaller.";
  }
  const typeOk = (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(
    file.type.toLowerCase()
  );
  const extOk = ALLOWED_IMAGE_EXT_RE.test(file.name);
  if (!typeOk && !extOk) {
    return "Only JPEG, PNG, and WebP images are supported.";
  }
  return null;
}

export function validateMultipleImageFiles(
  files: readonly { name: string; type: string; size: number }[]
): { validIndices: number[]; errors: string[] } {
  const validIndices: number[] = [];
  const errors: string[] = [];
  files.forEach((file, index) => {
    const err = validateImageUploadFile(file);
    if (err) {
      errors.push(`${file.name}: ${err}`);
    } else {
      validIndices.push(index);
    }
  });
  return { validIndices, errors };
}

export type PendingPhotoStatus = "pending" | "uploading" | "uploaded" | "failed";

export interface PendingPhotoItem {
  id: string;
  file: File;
  status: PendingPhotoStatus;
  error: string | null;
  uploadedImage?: ProviderListingImage;
}

export interface BatchUploadSummary {
  items: PendingPhotoItem[];
  succeeded: PendingPhotoItem[];
  failed: PendingPhotoItem[];
  storageUnavailable: boolean;
}

/**
 * Upload selected listing photos sequentially so progress and partial failures
 * are tracked predictably.
 * - Skips items already marked `"uploaded"` (safe retry without duplicates).
 * - On HTTP `503` (R2 unconfigured), marks current and remaining pending items
 *   as failed immediately without sending unnecessary follow-up requests.
 * - On other errors (e.g. 415/413/502/network), marks only that item failed and
 *   continues uploading remaining photos.
 */
export async function uploadProviderListingImagesSequentially(
  listingId: string,
  items: readonly PendingPhotoItem[],
  options: {
    baseUrl?: string;
    signal?: AbortSignal;
    uploadFn?: typeof uploadProviderListingImage;
    onItemUpdate?: (updated: PendingPhotoItem) => void;
  } = {}
): Promise<BatchUploadSummary> {
  const uploadFn = options.uploadFn ?? uploadProviderListingImage;
  const resultItems: PendingPhotoItem[] = items.map((item) => ({ ...item }));
  let storageUnavailable = false;

  for (let i = 0; i < resultItems.length; i += 1) {
    const current = resultItems[i];
    if (current.status === "uploaded") {
      continue;
    }

    if (storageUnavailable) {
      const blocked: PendingPhotoItem = {
        ...current,
        status: "failed",
        error: "Media storage is not configured in this environment.",
      };
      resultItems[i] = blocked;
      options.onItemUpdate?.(blocked);
      continue;
    }

    if (options.signal?.aborted) {
      break;
    }

    const uploading: PendingPhotoItem = {
      ...current,
      status: "uploading",
      error: null,
    };
    resultItems[i] = uploading;
    options.onItemUpdate?.(uploading);

    try {
      const uploaded = await uploadFn(listingId, current.file, {
        baseUrl: options.baseUrl,
        signal: options.signal,
      });
      const done: PendingPhotoItem = {
        ...uploading,
        status: "uploaded",
        error: null,
        uploadedImage: uploaded,
      };
      resultItems[i] = done;
      options.onItemUpdate?.(done);
    } catch (err) {
      const status =
        err && typeof err === "object" && "status" in err
          ? (err as { status?: number | null }).status
          : null;
      const message =
        err instanceof Error && err.message.trim()
          ? err.message
          : "Image upload failed.";

      if (status === 503) {
        storageUnavailable = true;
        const failed503: PendingPhotoItem = {
          ...uploading,
          status: "failed",
          error: "Media storage is not configured in this environment.",
        };
        resultItems[i] = failed503;
        options.onItemUpdate?.(failed503);
      } else {
        const failedOther: PendingPhotoItem = {
          ...uploading,
          status: "failed",
          error: message,
        };
        resultItems[i] = failedOther;
        options.onItemUpdate?.(failedOther);
      }
    }
  }

  return {
    items: resultItems,
    succeeded: resultItems.filter((item) => item.status === "uploaded"),
    failed: resultItems.filter((item) => item.status === "failed"),
    storageUnavailable,
  };
}

const PERMITTED_LISTING_KEYS = new Set<string>([
  "title",
  "city",
  "description",
  "price",
  "discount_percent",
  "room_type",
  "amenities",
  "gender_preference",
  "veg_only",
  "food_available",
  "minimum_stay_months",
  "available_from",
  "occupancy_limit",
  "image_url",
  "status",
]);

function pickPermittedListingFields(
  payload: ProviderListingCreatePayload | ProviderListingUpdatePayload
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (PERMITTED_LISTING_KEYS.has(key) && value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Provider Listings CRUD
// ---------------------------------------------------------------------------

export async function fetchProviderListings(
  params: { status?: ProviderListingStatus; page?: number; limit?: number } = {},
  options: ProviderRequestOptions = {}
): Promise<ProviderListingListResponse> {
  const sp = new URLSearchParams();
  if (params.status) sp.set("status", params.status);
  if (params.page !== undefined) sp.set("page", String(params.page));
  if (params.limit !== undefined) sp.set("limit", String(params.limit));
  const qs = sp.toString();

  return v1Request<ProviderListingListResponse>(
    `/provider/listings${qs ? `?${qs}` : ""}`,
    {
      method: "GET",
      auth: true,
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

export async function fetchProviderListingById(
  listingId: string,
  options: ProviderRequestOptions = {}
): Promise<ProviderListing> {
  return v1Request<ProviderListing>(
    `/provider/listings/${encodeURIComponent(listingId)}`,
    {
      method: "GET",
      auth: true,
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

export async function createProviderListing(
  payload: ProviderListingCreatePayload,
  options: ProviderRequestOptions = {}
): Promise<ProviderListing> {
  return v1Request<ProviderListing>("/provider/listings", {
    method: "POST",
    auth: true,
    body: pickPermittedListingFields(payload),
    baseUrl: options.baseUrl,
    signal: options.signal,
  });
}

export async function updateProviderListing(
  listingId: string,
  payload: ProviderListingUpdatePayload,
  options: ProviderRequestOptions = {}
): Promise<ProviderListing> {
  return v1Request<ProviderListing>(
    `/provider/listings/${encodeURIComponent(listingId)}`,
    {
      method: "PATCH",
      auth: true,
      body: pickPermittedListingFields(payload),
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

export async function deactivateProviderListing(
  listingId: string,
  options: ProviderRequestOptions = {}
): Promise<ProviderListing> {
  return v1Request<ProviderListing>(
    `/provider/listings/${encodeURIComponent(listingId)}`,
    {
      method: "DELETE",
      auth: true,
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

// ---------------------------------------------------------------------------
// Provider Listing Images (R2)
// ---------------------------------------------------------------------------

export async function fetchProviderListingImages(
  listingId: string,
  options: ProviderRequestOptions = {}
): Promise<ProviderListingImageListResponse> {
  return v1Request<ProviderListingImageListResponse>(
    `/provider/listings/${encodeURIComponent(listingId)}/images`,
    {
      method: "GET",
      auth: true,
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

export async function uploadProviderListingImage(
  listingId: string,
  file: File,
  options: ProviderRequestOptions = {}
): Promise<ProviderListingImage> {
  const formData = new FormData();
  formData.append("file", file);

  return v1Request<ProviderListingImage>(
    `/provider/listings/${encodeURIComponent(listingId)}/images`,
    {
      method: "POST",
      auth: true,
      formData,
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

export async function updateProviderListingImage(
  listingId: string,
  imageId: string,
  payload: ProviderListingImageUpdatePayload,
  options: ProviderRequestOptions = {}
): Promise<ProviderListingImage> {
  return v1Request<ProviderListingImage>(
    `/provider/listings/${encodeURIComponent(listingId)}/images/${encodeURIComponent(imageId)}`,
    {
      method: "PATCH",
      auth: true,
      body: payload,
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

export async function deleteProviderListingImage(
  listingId: string,
  imageId: string,
  options: ProviderRequestOptions = {}
): Promise<ProviderMessageResponse> {
  return v1Request<ProviderMessageResponse>(
    `/provider/listings/${encodeURIComponent(listingId)}/images/${encodeURIComponent(imageId)}`,
    {
      method: "DELETE",
      auth: true,
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

// ---------------------------------------------------------------------------
// Provider Inquiries
// ---------------------------------------------------------------------------

export async function fetchProviderInquiries(
  params: {
    listing_id?: string;
    status?: InquiryStatus;
    page?: number;
    limit?: number;
  } = {},
  options: ProviderRequestOptions = {}
): Promise<InquiryListResponse> {
  const sp = new URLSearchParams();
  if (params.listing_id) sp.set("listing_id", params.listing_id);
  if (params.status) sp.set("status", params.status);
  if (params.page !== undefined) sp.set("page", String(params.page));
  if (params.limit !== undefined) sp.set("limit", String(params.limit));
  const qs = sp.toString();

  return v1Request<InquiryListResponse>(
    `/provider/inquiries${qs ? `?${qs}` : ""}`,
    {
      method: "GET",
      auth: true,
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

export async function fetchProviderInquiryById(
  inquiryId: string,
  options: ProviderRequestOptions = {}
): Promise<InquiryDetail> {
  return v1Request<InquiryDetail>(
    `/provider/inquiries/${encodeURIComponent(inquiryId)}`,
    {
      method: "GET",
      auth: true,
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

export async function updateProviderInquiryStatus(
  inquiryId: string,
  payload: { status: ProviderInquiryTargetStatus; note?: string | null },
  options: ProviderRequestOptions = {}
): Promise<InquiryDetail> {
  const trimmedNote = payload.note?.trim();
  const body: { status: ProviderInquiryTargetStatus; note?: string } = {
    status: payload.status,
  };
  if (trimmedNote) {
    body.note = trimmedNote;
  }

  return v1Request<InquiryDetail>(
    `/provider/inquiries/${encodeURIComponent(inquiryId)}/status`,
    {
      method: "PATCH",
      auth: true,
      body,
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

