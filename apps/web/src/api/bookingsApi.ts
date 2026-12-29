import type { V1RoomType } from "./listingsV1Api";
import { v1Request } from "./v1Client";

export type BookingStatus = "pending" | "approved" | "rejected" | "cancelled";

export interface BookingListingSummary {
  id: string;
  title: string;
  city: string;
  room_type: V1RoomType;
  image_url: string | null;
}

export interface BookingStatusHistoryItem {
  id: string;
  previous_status: BookingStatus | null;
  new_status: BookingStatus;
  changed_by_user_id: string | null;
  note: string | null;
  created_at: string;
}

export interface BookingRequestSummary {
  id: string;
  user_id: string;
  listing_id: string;
  move_in_date: string;
  status: BookingStatus;
  created_at: string;
  updated_at: string;
  reviewed_by_user_id: string | null;
  reviewed_at: string | null;
  decision_note: string | null;
  listing: BookingListingSummary;
}

export interface BookingRequestDetail extends BookingRequestSummary {
  history: BookingStatusHistoryItem[];
}

export interface BookingRequestListResponse {
  items: BookingRequestSummary[];
  total: number;
  page: number;
  limit: number;
  total_pages: number;
}

export interface CreateBookingPayload {
  listing_id: string;
  move_in_date: string;
}

export interface BookingRequestOptions {
  baseUrl?: string;
  signal?: AbortSignal;
}

export function getTodayUtcDateString(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function getMaxMoveInDateString(now: Date = new Date()): string {
  const max = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 365));
  return max.toISOString().slice(0, 10);
}

/**
 * Mirrors the backend cancellation policy for UI affordance:
 * - `pending`: cancellable by owner.
 * - `approved`: cancellable strictly before `move_in_date` (UTC).
 * - `rejected` / `cancelled`: terminal states.
 */
export function canUserCancelBooking(
  booking: Pick<BookingRequestSummary, "status" | "move_in_date">,
  now: Date = new Date()
): boolean {
  if (booking.status === "pending") return true;
  if (booking.status === "approved") {
    return getTodayUtcDateString(now) < booking.move_in_date;
  }
  return false;
}

export async function createBookingRequest(
  payload: CreateBookingPayload,
  options: BookingRequestOptions = {}
): Promise<BookingRequestDetail> {
  return v1Request<BookingRequestDetail>("/users/me/booking-requests", {
    method: "POST",
    auth: true,
    body: payload,
    baseUrl: options.baseUrl,
    signal: options.signal,
  });
}

export async function fetchMyBookings(
  params: { status?: BookingStatus; page?: number; limit?: number } = {},
  options: BookingRequestOptions = {}
): Promise<BookingRequestListResponse> {
  const sp = new URLSearchParams();
  if (params.status) sp.set("status", params.status);
  if (params.page !== undefined) sp.set("page", String(params.page));
  if (params.limit !== undefined) sp.set("limit", String(params.limit));
  const qs = sp.toString();

  return v1Request<BookingRequestListResponse>(
    `/users/me/booking-requests${qs ? `?${qs}` : ""}`,
    {
      method: "GET",
      auth: true,
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

export async function fetchMyBookingById(
  bookingId: string,
  options: BookingRequestOptions = {}
): Promise<BookingRequestDetail> {
  return v1Request<BookingRequestDetail>(
    `/users/me/booking-requests/${encodeURIComponent(bookingId)}`,
    {
      method: "GET",
      auth: true,
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

export async function cancelMyBookingRequest(
  bookingId: string,
  note?: string,
  options: BookingRequestOptions = {}
): Promise<BookingRequestDetail> {
  const trimmed = note?.trim();
  return v1Request<BookingRequestDetail>(
    `/users/me/booking-requests/${encodeURIComponent(bookingId)}/cancel`,
    {
      method: "POST",
      auth: true,
      body: trimmed ? { note: trimmed } : {},
      baseUrl: options.baseUrl,
      signal: options.signal,
    }
  );
}

