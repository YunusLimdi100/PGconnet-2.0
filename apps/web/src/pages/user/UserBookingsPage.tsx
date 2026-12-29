import { useCallback, useEffect, useState } from "react";
import { CalendarCheck, ChevronDown, ChevronUp, ExternalLink } from "lucide-react";
import { Link } from "react-router-dom";
import {
  canUserCancelBooking,
  cancelMyBookingRequest,
  fetchMyBookingById,
  fetchMyBookings,
  type BookingRequestDetail,
  type BookingRequestSummary,
  type BookingStatus,
} from "../../api/bookingsApi";
import { ApiError } from "../../api/client";
import { DataErrorState } from "../../components/DataStates";
import { getReadableErrorMessage } from "../../context/ListingsContext";
import { formatCalendarDate, ROOM_TYPE_LABELS } from "../../data/listings";
import { UserPortalLayout } from "./UserPortalLayout";

const STATUS_FILTERS: readonly { value: BookingStatus | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "cancelled", label: "Cancelled" },
];

const STATUS_BADGE: Record<BookingStatus, string> = {
  pending: "border-warning/30 bg-warning/10 text-ink",
  approved: "border-success/30 bg-success/10 text-success-text",
  rejected: "border-danger/30 bg-danger/10 text-danger-text",
  cancelled: "border-line-strong bg-raised text-ink-muted",
};

const PAGE_LIMIT = 10;

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function UserBookingsPage() {
  const [statusFilter, setStatusFilter] = useState<BookingStatus | "all">("all");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<BookingRequestSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detailById, setDetailById] = useState<Record<string, BookingRequestDetail>>({});
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [cancelNote, setCancelNote] = useState("");
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchMyBookings(
      {
        status: statusFilter === "all" ? undefined : statusFilter,
        page,
        limit: PAGE_LIMIT,
      },
      { signal: controller.signal }
    )
      .then((resp) => {
        if (controller.signal.aborted) return;
        setItems(resp.items);
        setTotal(resp.total);
        setTotalPages(resp.total_pages);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.kind === "aborted") return;
        setError(getReadableErrorMessage(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [statusFilter, page, reloadTick]);

  const toggleDetails = useCallback(
    async (bookingId: string) => {
      if (expandedId === bookingId) {
        setExpandedId(null);
        return;
      }
      setExpandedId(bookingId);
      setActionError(null);
      setDetailLoadingId(bookingId);
      try {
        const detail = await fetchMyBookingById(bookingId);
        setDetailById((prev) => ({ ...prev, [bookingId]: detail }));
      } catch (err) {
        setActionError(getReadableErrorMessage(err));
      } finally {
        setDetailLoadingId(null);
      }
    },
    [expandedId]
  );

  const handleConfirmCancel = async (bookingId: string) => {
    setActionError(null);
    setCancellingId(bookingId);
    try {
      const updated = await cancelMyBookingRequest(bookingId, cancelNote);
      setItems((prev) =>
        prev.map((item) => (item.id === bookingId ? updated : item))
      );
      setDetailById((prev) => ({ ...prev, [bookingId]: updated }));
      setConfirmCancelId(null);
      setCancelNote("");
      setExpandedId(bookingId);
    } catch (err) {
      setActionError(getReadableErrorMessage(err));
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <UserPortalLayout
      title="Booking Requests"
      subtitle="Each request undergoes review by a contractor or administrator. Approval does not guarantee a specific room or bed."
    >
      {/* Status filter pills */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by status">
          {STATUS_FILTERS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => {
                setStatusFilter(opt.value);
                setPage(1);
              }}
              className={`inline-flex h-9 cursor-pointer items-center rounded-[8px] px-3.5 text-[13px] font-medium transition-colors ${
                statusFilter === opt.value
                  ? "bg-accent text-card"
                  : "border border-line bg-card text-ink-secondary hover:bg-raised hover:text-ink"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <span className="font-mono text-[12px] text-ink-muted tabular-nums">
          {loading ? "—" : `${total} ${total === 1 ? "request" : "requests"}`}
        </span>
      </div>

      {actionError && (
        <div
          role="alert"
          className="mb-5 rounded-[8px] border border-danger/30 bg-danger/5 px-4 py-3 text-[13px] text-danger-text"
        >
          {actionError}
        </div>
      )}

      {loading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-28 animate-pulse rounded-[12px] border border-line bg-raised"
            />
          ))}
        </div>
      ) : error ? (
        <DataErrorState
          title="Unable to load booking requests"
          message={error}
          onRetry={() => setReloadTick((t) => t + 1)}
        />
      ) : items.length === 0 ? (
        <div className="rounded-[12px] border border-line bg-card p-10 text-center">
          <CalendarCheck
            size={28}
            className="mx-auto text-ink-muted"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <h2 className="mt-3 font-serif text-[24px] text-ink">
            No booking requests yet
          </h2>
          <p className="mt-1 text-[14px] text-ink-secondary">
            Browse active residences and submit a request with your preferred move-in date.
          </p>
          <Link
            to="/browse"
            className="mt-5 inline-flex h-10 items-center justify-center rounded-[8px] bg-accent px-5 text-[14px] font-medium text-card hover:bg-accent-hover"
          >
            Browse listings
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((booking) => {
            const expanded = expandedId === booking.id;
            const detail = detailById[booking.id];
            const cancellable = canUserCancelBooking(booking);

            return (
              <article
                key={booking.id}
                className="rounded-[12px] border border-line bg-card p-5 sm:p-6"
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] uppercase tracking-[0.06em] ${STATUS_BADGE[booking.status]}`}
                      >
                        {booking.status}
                      </span>
                      <span className="font-mono text-[12px] text-ink-muted tabular-nums">
                        Move-in: {formatCalendarDate(booking.move_in_date, { includeYear: true })}
                      </span>
                    </div>
                    <h2 className="mt-2 font-serif text-[22px] leading-[1.2] text-ink">
                      {booking.listing.title}
                    </h2>
                    <p className="mt-1 text-[13px] text-ink-secondary">
                      {booking.listing.city} · {ROOM_TYPE_LABELS[booking.listing.room_type]} ·
                      Submitted {formatTimestamp(booking.created_at)}
                    </p>
                    {booking.decision_note && (
                      <p className="mt-2 rounded-[6px] border border-line bg-raised px-3 py-2 text-[13px] text-ink-secondary">
                        <strong className="font-medium text-ink">Decision note:</strong>{" "}
                        {booking.decision_note}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/pg/${booking.listing_id}`}
                      className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-line bg-card px-3 text-[13px] text-ink-secondary hover:bg-raised hover:text-ink"
                    >
                      <span>Listing</span>
                      <ExternalLink size={13} aria-hidden="true" />
                    </Link>
                    <button
                      type="button"
                      onClick={() => toggleDetails(booking.id)}
                      className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[8px] border border-line bg-card px-3 text-[13px] font-medium text-ink hover:bg-raised"
                    >
                      <span>{expanded ? "Hide history" : "History"}</span>
                      {expanded ? (
                        <ChevronUp size={14} aria-hidden="true" />
                      ) : (
                        <ChevronDown size={14} aria-hidden="true" />
                      )}
                    </button>
                    {cancellable && confirmCancelId !== booking.id && (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmCancelId(booking.id);
                          setCancelNote("");
                        }}
                        className="inline-flex h-9 cursor-pointer items-center rounded-[8px] border border-danger/30 bg-card px-3 text-[13px] font-medium text-danger-text hover:bg-danger/5"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>

                {/* Inline cancel confirmation (no browser confirm/alert) */}
                {cancellable && confirmCancelId === booking.id && (
                  <div className="mt-4 rounded-[8px] border border-danger/30 bg-danger/5 p-4">
                    <p className="text-[13px] font-medium text-danger-text">
                      Confirm cancellation of this {booking.status} booking request?
                    </p>
                    <input
                      type="text"
                      maxLength={1000}
                      value={cancelNote}
                      onChange={(e) => setCancelNote(e.target.value)}
                      placeholder="Optional cancellation note"
                      aria-label="Cancellation note"
                      className="mt-2 h-9 w-full rounded-[6px] border border-line-strong bg-card px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
                    />
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={cancellingId === booking.id}
                        onClick={() => handleConfirmCancel(booking.id)}
                        className="inline-flex h-9 cursor-pointer items-center rounded-[6px] bg-danger px-3.5 text-[13px] font-medium text-card hover:opacity-90 disabled:opacity-60"
                      >
                        {cancellingId === booking.id
                          ? "Cancelling..."
                          : "Yes, cancel request"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmCancelId(null)}
                        className="inline-flex h-9 cursor-pointer items-center rounded-[6px] border border-line-strong bg-card px-3.5 text-[13px] text-ink hover:bg-raised"
                      >
                        Keep request
                      </button>
                    </div>
                  </div>
                )}

                {/* Status history timeline */}
                {expanded && (
                  <div className="mt-4 border-t border-line pt-4">
                    <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">
                      Status history
                    </p>
                    {detailLoadingId === booking.id ? (
                      <p className="mt-2 text-[13px] text-ink-muted">Loading history...</p>
                    ) : detail ? (
                      <ol className="mt-3 space-y-2.5">
                        {detail.history.map((entry) => (
                          <li
                            key={entry.id}
                            className="flex flex-col gap-0.5 rounded-[6px] border border-line bg-raised/60 px-3.5 py-2.5 text-[13px]"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono text-[12px] text-ink">
                                {entry.previous_status
                                  ? `${entry.previous_status} → ${entry.new_status}`
                                  : `created (${entry.new_status})`}
                              </span>
                              <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                                {formatTimestamp(entry.created_at)}
                              </span>
                            </div>
                            {entry.note && (
                              <p className="text-ink-secondary">{entry.note}</p>
                            )}
                          </li>
                        ))}
                      </ol>
                    ) : null}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="mt-6 flex items-center justify-between border-t border-line pt-4">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="inline-flex h-9 cursor-pointer items-center rounded-[8px] border border-line bg-card px-4 text-[13px] text-ink hover:bg-raised disabled:cursor-not-allowed disabled:opacity-40"
          >
            Previous
          </button>
          <span className="font-mono text-[12px] text-ink-muted tabular-nums">
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="inline-flex h-9 cursor-pointer items-center rounded-[8px] border border-line bg-card px-4 text-[13px] text-ink hover:bg-raised disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}
    </UserPortalLayout>
  );
}

