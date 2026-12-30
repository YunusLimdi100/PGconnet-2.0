import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, CheckCircle2, Mail, Phone } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { ApiError } from "../../api/client";
import {
  INQUIRY_STATUS_LABELS,
  type InquiryDetail,
  type InquiryStatus,
} from "../../api/inquiriesApi";
import {
  fetchProviderInquiryById,
  getAllowedProviderInquiryTransitions,
  resolveInquiryActorLabel,
  updateProviderInquiryStatus,
  type ProviderInquiryTargetStatus,
} from "../../api/providerApi";
import { DataErrorState } from "../../components/DataStates";
import { useAuth } from "../../context/AuthContext";
import { getReadableErrorMessage } from "../../context/ListingsContext";
import { ROOM_TYPE_LABELS } from "../../data/listings";
import { normalizeTelUri } from "../../utils/providerState";
import { ProviderPortalLayout } from "./ProviderPortalLayout";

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

export function ProviderInquiryDetailPage() {
  const { inquiryId } = useParams<{ inquiryId: string }>();
  const { user } = useAuth();

  const [inquiry, setInquiry] = useState<InquiryDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  const [note, setNote] = useState("");
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState<ProviderInquiryTargetStatus | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const confirmCloseBtnRef = useRef<HTMLButtonElement>(null);
  const closeTriggerBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (confirmCloseOpen) {
      confirmCloseBtnRef.current?.focus();
    }
  }, [confirmCloseOpen]);

  const loadInquiry = useCallback(
    async (signal?: AbortSignal) => {
      if (!inquiryId || !inquiryId.trim()) {
        setNotFound(true);
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      setNotFound(false);
      try {
        const detail = await fetchProviderInquiryById(inquiryId, { signal });
        if (signal?.aborted) return;
        setInquiry(detail);
      } catch (err) {
        if (signal?.aborted) return;
        if (err instanceof ApiError && err.kind === "aborted") return;
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
          return;
        }
        setError(getReadableErrorMessage(err));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [inquiryId]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadInquiry(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadInquiry]);

  const handleTransition = async (target: ProviderInquiryTargetStatus) => {
    if (!inquiry || updatingStatus) return;
    setActionError(null);
    setActionSuccess(null);
    setUpdatingStatus(target);
    try {
      const updated = await updateProviderInquiryStatus(inquiry.id, {
        status: target,
        note: note.trim() || undefined,
      });
      setInquiry(updated);
      setNote("");
      setConfirmCloseOpen(false);
      setActionSuccess(
        `Inquiry marked as ${INQUIRY_STATUS_LABELS[target]}.`
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setConfirmCloseOpen(false);
        setActionError(
          "This inquiry's status changed before your update. Refreshed with the latest state."
        );
        await loadInquiry();
      } else {
        setActionError(getReadableErrorMessage(err));
      }
    } finally {
      setUpdatingStatus(null);
    }
  };

  const handleCancelClose = () => {
    setConfirmCloseOpen(false);
    closeTriggerBtnRef.current?.focus();
  };

  const telHref = inquiry ? normalizeTelUri(inquiry.contact_phone) : "";

  const allowedTransitions = inquiry
    ? getAllowedProviderInquiryTransitions(inquiry.status)
    : [];

  return (
    <ProviderPortalLayout
      title={inquiry ? inquiry.contact_name : "Inquiry Details"}
      subtitle="Contact details explicitly shared by the student with consent for this listing."
    >
      <div className="mb-6">
        <Link
          to="/provider/inquiries"
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-accent hover:underline"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Back to Inquiries</span>
        </Link>
      </div>

      {actionSuccess && (
        <div
          role="status"
          aria-live="polite"
          className="mb-5 flex items-center gap-2 rounded-[8px] border border-success/30 bg-success/10 px-4 py-3 text-[13px] text-success-text"
        >
          <CheckCircle2 size={16} aria-hidden="true" />
          <span>{actionSuccess}</span>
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
            This inquiry does not exist or does not belong to one of your listings.
          </p>
          <Link
            to="/provider/inquiries"
            className="mt-5 inline-flex h-10 items-center justify-center rounded-[8px] bg-accent px-5 text-[14px] font-medium text-card hover:bg-accent-hover"
          >
            Back to Inquiries
          </Link>
        </div>
      ) : error ? (
        <DataErrorState
          title="Unable to load inquiry"
          message={error}
          onRetry={() => loadInquiry()}
        />
      ) : inquiry ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-7">
            {/* Inquiry summary & status actions */}
            <section className="rounded-[12px] border border-line bg-card p-6">
              <div className="flex flex-wrap items-center gap-2.5">
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] uppercase tracking-[0.06em] ${STATUS_BADGE[inquiry.status]}`}
                >
                  {INQUIRY_STATUS_LABELS[inquiry.status]}
                </span>
                <span className="font-mono text-[12px] text-ink-muted">
                  {inquiry.listing.title} · {inquiry.listing.city} ·{" "}
                  {ROOM_TYPE_LABELS[inquiry.listing.room_type]}
                </span>
              </div>

              <div className="mt-5 border-t border-line pt-5">
                <h2 className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">
                  Student message
                </h2>
                <p className="mt-2 whitespace-pre-wrap text-[14px] leading-[1.6] text-ink">
                  {inquiry.message ?? "No message provided."}
                </p>
              </div>

              {allowedTransitions.length > 0 && (
                <div className="mt-6 border-t border-line pt-5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="provider-inquiry-note"
                      className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
                    >
                      Optional status note
                    </label>
                    <span
                      aria-live="polite"
                      className="font-mono text-[11px] text-ink-muted tabular-nums"
                    >
                      {note.length}/1000
                    </span>
                  </div>
                  <textarea
                    id="provider-inquiry-note"
                    rows={3}
                    maxLength={1000}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="e.g., Called student to schedule a visit"
                    className="mt-1.5 w-full resize-y rounded-[8px] border border-line bg-raised px-3 py-2.5 text-[13px] leading-[1.5] text-ink focus:border-accent focus:outline-none"
                  />

                  <div className="mt-3 flex flex-wrap gap-2.5">
                    {allowedTransitions.includes("contacted") && (
                      <button
                        type="button"
                        disabled={updatingStatus !== null}
                        onClick={() => handleTransition("contacted")}
                        className="inline-flex min-h-[44px] cursor-pointer items-center rounded-[8px] bg-accent px-4 text-[13px] font-medium text-card hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[40px]"
                      >
                        {updatingStatus === "contacted"
                          ? "Updating..."
                          : "Mark Contacted"}
                      </button>
                    )}
                    {allowedTransitions.includes("closed") && !confirmCloseOpen && (
                      <button
                        ref={closeTriggerBtnRef}
                        type="button"
                        disabled={updatingStatus !== null}
                        onClick={() => {
                          setActionError(null);
                          setConfirmCloseOpen(true);
                        }}
                        className="inline-flex min-h-[44px] cursor-pointer items-center rounded-[8px] border border-danger/35 bg-card px-4 text-[13px] font-medium text-danger-text hover:bg-danger/5 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[40px]"
                      >
                        Close Inquiry
                      </button>
                    )}
                  </div>

                  {allowedTransitions.includes("closed") && confirmCloseOpen && (
                    <div
                      role="alertdialog"
                      aria-labelledby="confirm-close-inquiry-title"
                      aria-describedby="confirm-close-inquiry-desc"
                      onKeyDown={(e) => {
                        if (e.key === "Escape" && updatingStatus === null) {
                          e.preventDefault();
                          handleCancelClose();
                        }
                      }}
                      className="mt-4 rounded-[8px] border border-danger/35 bg-danger/5 p-4"
                    >
                      <p
                        id="confirm-close-inquiry-title"
                        className="text-[13px] font-medium text-danger-text"
                      >
                        Close this inquiry permanently?
                      </p>
                      <p
                        id="confirm-close-inquiry-desc"
                        className="mt-1 text-[12px] leading-[1.5] text-ink-secondary"
                      >
                        Closing an inquiry cannot be undone. You will still be able to view this record and its status history, but no further status updates will be allowed.
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          ref={confirmCloseBtnRef}
                          type="button"
                          disabled={updatingStatus !== null}
                          onClick={() => handleTransition("closed")}
                          className="inline-flex min-h-[44px] cursor-pointer items-center rounded-[6px] bg-danger px-4 text-[13px] font-medium text-card hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[36px]"
                        >
                          {updatingStatus === "closed"
                            ? "Closing..."
                            : "Yes, close inquiry"}
                        </button>
                        <button
                          type="button"
                          disabled={updatingStatus !== null}
                          onClick={handleCancelClose}
                          className="inline-flex min-h-[44px] cursor-pointer items-center rounded-[6px] border border-line-strong bg-card px-4 text-[13px] font-medium text-ink hover:bg-raised disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[36px]"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Status history */}
            <section className="rounded-[12px] border border-line bg-card p-6">
              <h2 className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">
                Status history
              </h2>
              {inquiry.history.length === 0 ? (
                <p className="mt-3 text-[13px] text-ink-muted">
                  No transitions recorded yet.
                </p>
              ) : (
                <ol className="mt-4 space-y-2.5">
                  {inquiry.history.map((entry) => {
                    const actor = resolveInquiryActorLabel(
                      entry.changed_by_user_id,
                      user?.id,
                      inquiry.user_id
                    );
                    return (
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
                        <p className="mt-0.5 text-[12px] text-ink-muted">
                          Updated by <span className="text-ink-secondary">{actor}</span>
                        </p>
                        {entry.note && (
                          <p className="mt-1 text-ink-secondary">{entry.note}</p>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          </div>

          {/* Consented contact snapshot + direct contact actions */}
          <aside className="rounded-[12px] border border-line bg-card p-6 lg:col-span-5 lg:self-start">
            <h2 className="font-serif text-[22px] text-ink">
              Consented contact details
            </h2>
            <p className="mt-1 text-[13px] text-ink-secondary">
              Explicitly shared by the student when submitting this inquiry.
            </p>

            <div className="mt-4 flex flex-wrap gap-2">
              {telHref && (
                <a
                  href={telHref}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[8px] bg-accent px-4 text-[13px] font-medium text-card hover:bg-accent-hover sm:min-h-[40px]"
                >
                  <Phone size={15} aria-hidden="true" />
                  <span>Call</span>
                </a>
              )}
              <a
                href={`mailto:${inquiry.contact_email}`}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[8px] border border-line-strong bg-card px-4 text-[13px] font-medium text-ink hover:bg-raised sm:min-h-[40px]"
              >
                <Mail size={15} aria-hidden="true" />
                <span>Email</span>
              </a>
            </div>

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
            </dl>
          </aside>
        </div>
      ) : null}
    </ProviderPortalLayout>
  );
}

