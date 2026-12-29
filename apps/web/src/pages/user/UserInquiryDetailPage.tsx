import { useEffect, useState } from "react";
import { ArrowLeft, CheckCircle2, ExternalLink } from "lucide-react";
import { Link, useLocation, useParams } from "react-router-dom";
import { ApiError } from "../../api/client";
import {
  canStudentWithdrawInquiry,
  fetchMyInquiryById,
  INQUIRY_STATUS_LABELS,
  withdrawMyInquiry,
  type InquiryDetail,
  type InquiryStatus,
} from "../../api/inquiriesApi";
import { DataErrorState } from "../../components/DataStates";
import { getReadableErrorMessage } from "../../context/ListingsContext";
import { ROOM_TYPE_LABELS } from "../../data/listings";
import { UserPortalLayout } from "./UserPortalLayout";

const STATUS_BADGE: Record<InquiryStatus, string> = {
  new: "border-accent/30 bg-accent/10 text-accent",
  contacted: "border-success/30 bg-success/10 text-success-text",
  closed: "border-line-strong bg-raised text-ink-secondary",
  withdrawn: "border-line-strong bg-raised text-ink-muted",
};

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

export function UserInquiryDetailPage() {
  const { inquiryId } = useParams<{ inquiryId: string }>();
  const location = useLocation();
  const justSubmitted = Boolean(
    (location.state as { justSubmitted?: boolean } | null)?.justSubmitted
  );

  const [inquiry, setInquiry] = useState<InquiryDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const [withdrawNote, setWithdrawNote] = useState("");
  const [withdrawing, setWithdrawing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!inquiryId || !inquiryId.trim()) {
      setNotFound(true);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setNotFound(false);

    fetchMyInquiryById(inquiryId, { signal: controller.signal })
      .then((detail) => {
        if (controller.signal.aborted) return;
        setInquiry(detail);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.kind === "aborted") return;
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
          return;
        }
        setError(getReadableErrorMessage(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [inquiryId, reloadTick]);

  const handleWithdraw = async () => {
    if (!inquiry || withdrawing) return;
    setActionError(null);
    setWithdrawing(true);
    try {
      const updated = await withdrawMyInquiry(inquiry.id, withdrawNote);
      setInquiry(updated);
      setConfirmWithdraw(false);
      setWithdrawNote("");
    } catch (err) {
      setActionError(getReadableErrorMessage(err));
    } finally {
      setWithdrawing(false);
    }
  };

  return (
    <UserPortalLayout
      title={inquiry ? inquiry.listing.title : "Inquiry Details"}
      subtitle="Review your submitted inquiry, shared contact snapshot, and status history."
    >
      <div className="mb-6">
        <Link
          to="/account/inquiries"
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-accent hover:underline"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Back to My Inquiries</span>
        </Link>
      </div>

      {justSubmitted && (
        <div
          role="status"
          aria-live="polite"
          className="mb-6 flex items-start gap-2.5 rounded-[10px] border border-success/30 bg-success/10 px-4 py-3.5 text-[14px] text-success-text"
        >
          <CheckCircle2 size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-medium">Inquiry sent to the property provider.</p>
            <p className="mt-0.5 text-[13px] text-ink-secondary">
              Your shared contact details are recorded below. This is not a
              booking or confirmed room reservation.
            </p>
          </div>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="mb-5 rounded-[8px] border border-danger/30 bg-danger/5 px-4 py-3 text-[13px] text-danger-text"
        >
          {actionError}
        </div>
      )}

      {loading ? (
        <div className="h-64 animate-pulse rounded-[12px] border border-line bg-raised" />
      ) : notFound ? (
        <div className="rounded-[12px] border border-line bg-card p-10 text-center">
          <h2 className="font-serif text-[24px] text-ink">Inquiry not found</h2>
          <p className="mt-2 text-[14px] text-ink-secondary">
            This inquiry does not exist or is not associated with your account.
          </p>
          <Link
            to="/account/inquiries"
            className="mt-5 inline-flex h-10 items-center justify-center rounded-[8px] bg-accent px-5 text-[14px] font-medium text-card hover:bg-accent-hover"
          >
            View My Inquiries
          </Link>
        </div>
      ) : error ? (
        <DataErrorState
          title="Unable to load inquiry details"
          message={error}
          onRetry={() => setReloadTick((t) => t + 1)}
        />
      ) : inquiry ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-7">
            <section className="rounded-[12px] border border-line bg-card p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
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
                  </div>
                  <p className="mt-3 text-[14px] text-ink-secondary">
                    {inquiry.listing.city} ·{" "}
                    {ROOM_TYPE_LABELS[inquiry.listing.room_type]}
                  </p>
                </div>

                {inquiry.listing.status === "active" && (
                  <Link
                    to={`/pg/${inquiry.listing_id}`}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-line bg-card px-3 text-[13px] font-medium text-ink hover:bg-raised"
                  >
                    <span>Open listing</span>
                    <ExternalLink size={13} aria-hidden="true" />
                  </Link>
                )}
              </div>

              <div className="mt-5 border-t border-line pt-5">
                <h2 className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">
                  Your message
                </h2>
                <p className="mt-2 whitespace-pre-wrap text-[14px] leading-[1.6] text-ink">
                  {inquiry.message ?? "No message included."}
                </p>
              </div>

              {canStudentWithdrawInquiry(inquiry) && (
                <div className="mt-6 border-t border-line pt-5">
                  {!confirmWithdraw ? (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmWithdraw(true);
                        setActionError(null);
                      }}
                      className="inline-flex h-10 cursor-pointer items-center rounded-[8px] border border-danger/30 bg-card px-4 text-[13px] font-medium text-danger-text hover:bg-danger/5"
                    >
                      Withdraw inquiry
                    </button>
                  ) : (
                    <div className="rounded-[8px] border border-danger/30 bg-danger/5 p-4">
                      <p className="text-[13px] font-medium text-danger-text">
                        Withdraw this inquiry?
                      </p>
                      <input
                        type="text"
                        maxLength={1000}
                        value={withdrawNote}
                        onChange={(e) => setWithdrawNote(e.target.value)}
                        placeholder="Optional withdrawal note"
                        aria-label="Withdrawal note"
                        className="mt-2 h-9 w-full rounded-[6px] border border-line-strong bg-card px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
                      />
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={withdrawing}
                          onClick={handleWithdraw}
                          className="inline-flex h-9 cursor-pointer items-center rounded-[6px] bg-danger px-3.5 text-[13px] font-medium text-card hover:opacity-90 disabled:opacity-60"
                        >
                          {withdrawing ? "Withdrawing..." : "Yes, withdraw"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmWithdraw(false)}
                          className="inline-flex h-9 cursor-pointer items-center rounded-[6px] border border-line-strong bg-card px-3.5 text-[13px] text-ink hover:bg-raised"
                        >
                          Keep inquiry
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Chronological status history */}
            <section className="rounded-[12px] border border-line bg-card p-6">
              <h2 className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">
                Status history
              </h2>
              {inquiry.history.length === 0 ? (
                <p className="mt-3 text-[13px] text-ink-muted">
                  No status transitions recorded yet.
                </p>
              ) : (
                <ol className="mt-4 space-y-2.5">
                  {inquiry.history.map((entry) => (
                    <li
                      key={entry.id}
                      className="rounded-[8px] border border-line bg-raised/60 px-4 py-3 text-[13px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-[12px] text-ink">
                          {entry.previous_status
                            ? `${INQUIRY_STATUS_LABELS[entry.previous_status]} → ${INQUIRY_STATUS_LABELS[entry.new_status]}`
                            : `Created (${INQUIRY_STATUS_LABELS[entry.new_status]})`}
                        </span>
                        <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                          {formatTimestamp(entry.created_at)}
                        </span>
                      </div>
                      {entry.note && (
                        <p className="mt-1 text-ink-secondary">{entry.note}</p>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>

          {/* Consented contact snapshot */}
          <aside className="rounded-[12px] border border-line bg-card p-6 lg:col-span-5 lg:self-start">
            <h2 className="font-serif text-[22px] text-ink">
              Shared contact details
            </h2>
            <p className="mt-1 text-[13px] text-ink-secondary">
              Snapshot shared with consent when this inquiry was submitted.
            </p>
            <dl className="mt-5 divide-y divide-line text-[14px]">
              <div className="flex items-center justify-between gap-4 py-3">
                <dt className="text-ink-secondary">Name</dt>
                <dd className="font-medium text-ink">{inquiry.contact_name}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-3">
                <dt className="text-ink-secondary">Phone</dt>
                <dd className="font-mono text-[13px] text-ink tabular-nums">
                  {inquiry.contact_phone}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-3">
                <dt className="text-ink-secondary">Email</dt>
                <dd className="truncate font-mono text-[13px] text-ink">
                  {inquiry.contact_email}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-3">
                <dt className="text-ink-secondary">Consent recorded</dt>
                <dd className="font-mono text-[12px] text-ink tabular-nums">
                  {formatTimestamp(inquiry.contact_shared_at)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-3">
                <dt className="text-ink-secondary">Submitted</dt>
                <dd className="font-mono text-[12px] text-ink tabular-nums">
                  {formatTimestamp(inquiry.created_at)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-3">
                <dt className="text-ink-secondary">Last updated</dt>
                <dd className="font-mono text-[12px] text-ink tabular-nums">
                  {formatTimestamp(inquiry.updated_at)}
                </dd>
              </div>
            </dl>
          </aside>
        </div>
      ) : null}
    </UserPortalLayout>
  );
}

