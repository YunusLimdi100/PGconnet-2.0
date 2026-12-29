import { useEffect, useState } from "react";
import { ArrowRight, ExternalLink, MessageSquareText } from "lucide-react";
import { Link } from "react-router-dom";
import { ApiError } from "../../api/client";
import {
  canStudentWithdrawInquiry,
  fetchMyInquiries,
  INQUIRY_STATUS_LABELS,
  withdrawMyInquiry,
  type InquiryStatus,
  type InquirySummary,
} from "../../api/inquiriesApi";
import { DataErrorState } from "../../components/DataStates";
import { getReadableErrorMessage } from "../../context/ListingsContext";
import { ROOM_TYPE_LABELS } from "../../data/listings";
import { UserPortalLayout } from "./UserPortalLayout";

const STATUS_FILTERS: readonly { value: InquiryStatus | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "new", label: "New" },
  { value: "contacted", label: "Contacted" },
  { value: "closed", label: "Closed" },
  { value: "withdrawn", label: "Withdrawn" },
];

const STATUS_BADGE: Record<InquiryStatus, string> = {
  new: "border-accent/30 bg-accent/10 text-accent",
  contacted: "border-success/30 bg-success/10 text-success-text",
  closed: "border-line-strong bg-raised text-ink-secondary",
  withdrawn: "border-line-strong bg-raised text-ink-muted",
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

export function UserInquiriesPage() {
  const [statusFilter, setStatusFilter] = useState<InquiryStatus | "all">("all");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<InquirySummary[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmWithdrawId, setConfirmWithdrawId] = useState<string | null>(null);
  const [withdrawNote, setWithdrawNote] = useState("");
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchMyInquiries(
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

  const handleConfirmWithdraw = async (inquiryId: string) => {
    if (withdrawingId) return;
    setActionError(null);
    setWithdrawingId(inquiryId);
    try {
      const updated = await withdrawMyInquiry(inquiryId, withdrawNote);
      setItems((prev) =>
        prev.map((item) => (item.id === inquiryId ? updated : item))
      );
      setConfirmWithdrawId(null);
      setWithdrawNote("");
      setReloadTick((t) => t + 1);
    } catch (err) {
      setActionError(getReadableErrorMessage(err));
    } finally {
      setWithdrawingId(null);
    }
  };

  return (
    <UserPortalLayout
      title="My Inquiries"
      subtitle="Inquiries share your consented contact details directly with property providers. They do not represent confirmed bookings or reservations."
    >
      {/* Status filter pills */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label="Filter inquiries by status"
        >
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
          {loading ? "—" : `${total} ${total === 1 ? "inquiry" : "inquiries"}`}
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
          title="Unable to load inquiries"
          message={error}
          onRetry={() => setReloadTick((t) => t + 1)}
        />
      ) : items.length === 0 ? (
        <div className="rounded-[12px] border border-line bg-card p-10 text-center">
          <MessageSquareText
            size={28}
            className="mx-auto text-ink-muted"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <h2 className="mt-3 font-serif text-[24px] text-ink">
            No inquiries found
          </h2>
          <p className="mt-1 text-[14px] text-ink-secondary">
            {statusFilter === "all"
              ? "Browse active PG listings and select \"I'm Interested\" to connect with a property provider."
              : `You have no inquiries marked "${INQUIRY_STATUS_LABELS[statusFilter]}".`}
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
          {items.map((inquiry) => {
            const canWithdraw = canStudentWithdrawInquiry(inquiry);

            return (
              <article
                key={inquiry.id}
                className="rounded-[12px] border border-line bg-card p-5 sm:p-6"
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] uppercase tracking-[0.06em] ${STATUS_BADGE[inquiry.status]}`}
                      >
                        {INQUIRY_STATUS_LABELS[inquiry.status]}
                      </span>
                      {inquiry.listing.status !== "active" && (
                        <span className="inline-flex items-center rounded-full border border-line-strong bg-raised px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] text-ink-muted">
                          Listing {inquiry.listing.status}
                        </span>
                      )}
                      <span className="font-mono text-[12px] text-ink-muted tabular-nums">
                        Sent {formatTimestamp(inquiry.created_at)}
                      </span>
                    </div>

                    <h2 className="mt-2 font-serif text-[22px] leading-[1.2] text-ink">
                      {inquiry.listing.title}
                    </h2>
                    <p className="mt-1 text-[13px] text-ink-secondary">
                      {inquiry.listing.city} ·{" "}
                      {ROOM_TYPE_LABELS[inquiry.listing.room_type]} · Updated{" "}
                      {formatTimestamp(inquiry.updated_at)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/account/inquiries/${inquiry.id}`}
                      className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-line bg-card px-3 text-[13px] font-medium text-ink hover:bg-raised"
                    >
                      <span>View details</span>
                      <ArrowRight size={13} aria-hidden="true" />
                    </Link>
                    {inquiry.listing.status === "active" && (
                      <Link
                        to={`/pg/${inquiry.listing_id}`}
                        className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-line bg-card px-3 text-[13px] text-ink-secondary hover:bg-raised hover:text-ink"
                      >
                        <span>Listing</span>
                        <ExternalLink size={13} aria-hidden="true" />
                      </Link>
                    )}
                    {canWithdraw && confirmWithdrawId !== inquiry.id && (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmWithdrawId(inquiry.id);
                          setWithdrawNote("");
                          setActionError(null);
                        }}
                        className="inline-flex h-9 cursor-pointer items-center rounded-[8px] border border-danger/30 bg-card px-3 text-[13px] font-medium text-danger-text hover:bg-danger/5"
                      >
                        Withdraw
                      </button>
                    )}
                  </div>
                </div>

                {/* Inline withdraw confirmation */}
                {canWithdraw && confirmWithdrawId === inquiry.id && (
                  <div className="mt-4 rounded-[8px] border border-danger/30 bg-danger/5 p-4">
                    <p className="text-[13px] font-medium text-danger-text">
                      Confirm withdrawal of this inquiry?
                    </p>
                    <input
                      type="text"
                      maxLength={1000}
                      value={withdrawNote}
                      onChange={(e) => setWithdrawNote(e.target.value)}
                      placeholder="Optional note (e.g., found another PG)"
                      aria-label="Withdrawal note"
                      className="mt-2 h-9 w-full rounded-[6px] border border-line-strong bg-card px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
                    />
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={withdrawingId === inquiry.id}
                        onClick={() => handleConfirmWithdraw(inquiry.id)}
                        className="inline-flex h-9 cursor-pointer items-center rounded-[6px] bg-danger px-3.5 text-[13px] font-medium text-card hover:opacity-90 disabled:opacity-60"
                      >
                        {withdrawingId === inquiry.id
                          ? "Withdrawing..."
                          : "Yes, withdraw inquiry"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmWithdrawId(null)}
                        className="inline-flex h-9 cursor-pointer items-center rounded-[6px] border border-line-strong bg-card px-3.5 text-[13px] text-ink hover:bg-raised"
                      >
                        Keep inquiry
                      </button>
                    </div>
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

