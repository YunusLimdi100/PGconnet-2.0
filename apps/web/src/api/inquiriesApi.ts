import { ApiError } from "./client";
import type { V1RoomType } from "./listingsV1Api";
import { v1Request } from "./v1Client";

export type InquiryStatus = "new" | "contacted" | "closed" | "withdrawn";
export type InquiryListingStatus = "draft" | "active" | "inactive";

export const INQUIRY_STATUS_LABELS: Record<InquiryStatus, string> = {
  new: "New",
  contacted: "Contacted",
  closed: "Closed",
  withdrawn: "Withdrawn",
};

export interface InquiryListingSummary {
  id: string;
  title: string;
  city: string;
  room_type: V1RoomType;
  status: InquiryListingStatus;
  image_url: string | null;
}

export interface InquiryStatusHistoryItem {
  id: string;
  previous_status: InquiryStatus | null;
  new_status: InquiryStatus;
  changed_by_user_id: string | null;
  note: string | null;
  created_at: string;
}

export interface InquirySummary {
  id: string;
  listing_id: string;
  user_id: string;
  status: InquiryStatus;
  contact_name: string;
  contact_phone: string;
  contact_email: string;
  message: string | null;
  contact_shared_at: string;
  created_at: string;
  updated_at: string;
  listing: InquiryListingSummary;
}

export interface InquiryDetail extends InquirySummary {
  history: InquiryStatusHistoryItem[];
}

export interface InquiryListResponse {
  items: InquirySummary[];
  total: number;
  page: number;
  limit: number;
  total_pages: number;
}

export interface CreateInquiryPayload {
  listing_id: string;
  confirm_contact_share: true;
  contact_name: string;
  contact_phone: string;
  contact_email: string;
  message?: string | null;
}

export interface InquiryRequestOptions {
  baseUrl?: string;
  signal?: AbortSignal;
}

export const DUPLICATE_INQUIRY_ERROR_DETAIL =
  "You already have an active inquiry for this listing.";

export const DUPLICATE_INQUIRY_DISPLAY_MESSAGE =
  "You already have an active inquiry for this listing. View or manage it in My Inquiries.";

export interface InquirySubmitErrorClassification {
  message: string;
  isDuplicateConflict: boolean;
}

/**
 * Classifies errors returned by `POST /api/v1/users/me/inquiries`.
 *
 * The backend currently returns HTTP 409 for distinct conflicts (duplicate
 * active inquiry vs. ownerless listing) without a machine error code. Only an
 * explicit match against the duplicate-inquiry detail triggers the duplicate
 * conflict UI; all other HTTP 409 responses surface the backend message as-is
 * without showing a "Go to My Inquiries" link.
 */
export function classifyInquirySubmitError(
  err: unknown
): InquirySubmitErrorClassification {
  if (err instanceof ApiError) {
    if (err.kind === "http" && err.status === 409) {
      const detail = (err.detail ?? err.message).trim();
      const normalized = detail.toLowerCase();
      if (
        normalized === DUPLICATE_INQUIRY_ERROR_DETAIL.toLowerCase() ||
        normalized.includes("already have an active inquiry for this listing")
      ) {
        return {
          message: DUPLICATE_INQUIRY_DISPLAY_MESSAGE,
          isDuplicateConflict: true,
        };
      }
      return {
        message: detail || err.message,
        isDuplicateConflict: false,
      };
    }

    return {
      message: err.message,
      isDuplicateConflict: false,
    };
  }

  return {
    message: "Unable to send inquiry. Please try again.",
    isDuplicateConflict: false,
  };
}

/**
 * Mirrors backend state machine:
 * - Students may withdraw only while inquiry is `new` or `contacted`.
 * - `closed` and `withdrawn` are terminal states.
 */
export function canStudentWithdrawInquiry(
  inquiry: Pick<InquirySummary, "status">
): boolean {
  return inquiry.status === "new" || inquiry.status === "contacted";
}

export async function createInquiry(
  payload: CreateInquiryPayload,
  options: InquiryRequestOptions = {}
): Promise<InquiryDetail> {
  const trimmedMessage = payload.message?.trim();
  const body: Record<string, unknown> = {
    listing_id: payload.listing_id,
    confirm_contact_share: payload.confirm_contact_share,
    contact_name: payload.contact_name.trim(),
    contact_phone: payload.contact_phone.trim(),
    contact_email: payload.contact_email.trim(),
  };
  if (trimmedMessage) {
    body.message = trimmedMessage;
  }

  return v1Request<InquiryDetail>("/users/me/inquiries", {
    method: "POST",
    auth: true,
    body,
    baseUrl: options.baseUrl,
    signal: options.signal,
  });
}

export async function fetchMyInquiries(
  params: { status?: InquiryStatus; page?: number; limit?: number } = {},
  options: InquiryRequestOptions = {}
): Promise<InquiryListResponse> {
  const sp = new URLSearchParams();
  if (params.status) sp.set("status", params.status);
  if (params.page !== undefined) sp.set("page", String(params.page));
  if (params.limit !== undefined) sp.set("limit", String(params.limit));
  const qs = sp.toString();

  return v1Request<InquiryListResponse>(
    `/users/me/inquiries${qs ? `?${qs}` : ""}`,
    {
      method: "GET",
      auth: true,
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

export async function fetchMyInquiryById(
  inquiryId: string,
  options: InquiryRequestOptions = {}
): Promise<InquiryDetail> {
  return v1Request<InquiryDetail>(
    `/users/me/inquiries/${encodeURIComponent(inquiryId)}`,
    {
      method: "GET",
      auth: true,
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

export async function withdrawMyInquiry(
  inquiryId: string,
  note?: string,
  options: InquiryRequestOptions = {}
): Promise<InquiryDetail> {
  const trimmed = note?.trim();
  return v1Request<InquiryDetail>(
    `/users/me/inquiries/${encodeURIComponent(inquiryId)}/withdraw`,
    {
      method: "POST",
      auth: true,
      body: trimmed ? { note: trimmed } : {},
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

