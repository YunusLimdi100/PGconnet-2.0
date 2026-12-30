import { useEffect, useMemo, useState } from "react";
import {
  Building2,
  CheckCircle2,
  ExternalLink,
  Image as ImageIcon,
  MessageSquareText,
  Pencil,
  PlusCircle,
} from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError } from "../../api/client";
import {
  deactivateProviderListing,
  fetchProviderListings,
  PROVIDER_LISTING_STATUS_LABELS,
  type ProviderListing,
  type ProviderListingStatus,
} from "../../api/providerApi";
import { DataErrorState } from "../../components/DataStates";
import { getReadableErrorMessage, useListings } from "../../context/ListingsContext";
import { formatMonthlyRent, ROOM_TYPE_LABELS } from "../../data/listings";
import {
  buildProviderListingSearchParams,
  getClampedProviderPage,
  parseProviderListingStatusFilter,
  type ProviderListingStatusFilter,
} from "../../utils/providerState";
import { ProviderPortalLayout } from "./ProviderPortalLayout";

const STATUS_FILTERS: readonly { value: ProviderListingStatus | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "draft", label: "Draft" },
  { value: "inactive", label: "Inactive" },
];

const STATUS_BADGE: Record<ProviderListingStatus, string> = {
  active: "border-success/30 bg-success/10 text-success-text",
  draft: "border-warning/30 bg-warning/10 text-ink",
  inactive: "border-line-strong bg-raised text-ink-muted",
};

const PAGE_LIMIT = 10;

export function ProviderListingsPage() {
  const { retry: refreshPublicListings } = useListings();
  const [searchParams, setSearchParams] = useSearchParams();
  const statusFilter = useMemo(
    () => parseProviderListingStatusFilter(searchParams),
    [searchParams]
  );
  const [page, setPage] = useState(1);

  const handleStatusFilterChange = (nextStatus: ProviderListingStatusFilter) => {
    setSearchParams(buildProviderListingSearchParams(nextStatus));
    setPage(1);
    setSuccessMessage(null);
  };
  const [items, setItems] = useState<ProviderListing[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [confirmDeactivateId, setConfirmDeactivateId] = useState<string | null>(null);
  const [deactivatingId, setDeactivatingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchProviderListings(
      {
        status: statusFilter === "all" ? undefined : statusFilter,
        page,
        limit: PAGE_LIMIT,
      },
      { signal: controller.signal }
    )
      .then((resp) => {
        if (controller.signal.aborted) return;
        const clampedPage = getClampedProviderPage(page, resp.total_pages);
        if (clampedPage !== page) {
          setTotal(resp.total);
          setTotalPages(resp.total_pages);
          setPage(clampedPage);
          return;
        }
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

  const handleDeactivate = async (listing: ProviderListing) => {
    if (deactivatingId) return;
    setActionError(null);
    setSuccessMessage(null);
    setDeactivatingId(listing.id);
    try {
      await deactivateProviderListing(listing.id);
      setConfirmDeactivateId(null);
      setSuccessMessage(`"${listing.title}" has been deactivated. Existing inquiries are preserved.`);
      refreshPublicListings();
      setReloadTick((t) => t + 1);
    } catch (err) {
      setActionError(getReadableErrorMessage(err));
    } finally {
      setDeactivatingId(null);
    }
  };

  return (
    <ProviderPortalLayout
      title="My Listings"
      subtitle="Manage your PG residences. Deactivating a listing hides it publicly while preserving inquiry history."
    >
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter listings by status">
          {STATUS_FILTERS.map((opt) => {
            const isActive = statusFilter === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={isActive}
                onClick={() => handleStatusFilterChange(opt.value)}
                className={`inline-flex min-h-[44px] cursor-pointer items-center rounded-[8px] px-3.5 text-[13px] font-medium transition-colors sm:min-h-[36px] ${
                  isActive
                    ? "bg-accent text-card"
                    : "border border-line bg-card text-ink-secondary hover:bg-raised hover:text-ink"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-4">
          <span className="font-mono text-[12px] text-ink-muted tabular-nums">
            {loading ? "—" : `${total} ${total === 1 ? "listing" : "listings"}`}
          </span>
          <Link
            to="/provider/listings/new"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] bg-accent px-3.5 text-[13px] font-medium text-card transition-colors hover:bg-accent-hover sm:min-h-[36px]"
          >
            <PlusCircle size={14} aria-hidden="true" />
            <span>Add Listing</span>
          </Link>
        </div>
      </div>

      {successMessage && (
        <div
          role="status"
          aria-live="polite"
          className="mb-5 flex items-center gap-2 rounded-[8px] border border-success/30 bg-success/10 px-4 py-3 text-[13px] text-success-text"
        >
          <CheckCircle2 size={16} aria-hidden="true" />
          <span>{successMessage}</span>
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
        <div className="space-y-4">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-28 animate-pulse rounded-[12px] border border-line bg-raised" />
          ))}
        </div>
      ) : error ? (
        <DataErrorState
          title="Unable to load your listings"
          message={error}
          onRetry={() => setReloadTick((t) => t + 1)}
        />
      ) : items.length === 0 ? (
        <div className="rounded-[12px] border border-line bg-card p-10 text-center">
          <Building2 size={28} className="mx-auto text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
          <h2 className="mt-3 font-serif text-[24px] text-ink">No listings found</h2>
          <p className="mt-1 text-[14px] text-ink-secondary">
            {statusFilter === "all"
              ? "Add your first PG residence to start receiving inquiries from students."
              : `You have no ${PROVIDER_LISTING_STATUS_LABELS[statusFilter].toLowerCase()} listings.`}
          </p>
          <Link
            to="/provider/listings/new"
            className="mt-5 inline-flex h-10 items-center justify-center gap-2 rounded-[8px] bg-accent px-5 text-[14px] font-medium text-card hover:bg-accent-hover"
          >
            <PlusCircle size={15} aria-hidden="true" />
            <span>Add Listing</span>
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((listing) => (
            <article
              key={listing.id}
              className="rounded-[12px] border border-line bg-card p-5 sm:p-6"
            >
              <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] uppercase tracking-[0.06em] ${STATUS_BADGE[listing.status]}`}
                    >
                      {PROVIDER_LISTING_STATUS_LABELS[listing.status]}
                    </span>
                    <span className="font-mono text-[12px] text-ink-muted">
                      {listing.city} · {ROOM_TYPE_LABELS[listing.room_type]}
                    </span>
                  </div>
                  <h2 className="mt-2 font-serif text-[22px] leading-[1.2] text-ink">
                    {listing.title}
                  </h2>
                  <p className="mt-1 font-mono text-[14px] font-medium text-success-text tabular-nums">
                    {formatMonthlyRent(listing.price)}
                    {listing.price !== null && (
                      <span className="ml-1 font-sans text-[12px] font-normal text-ink-muted">
                        /mo
                      </span>
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    to={`/provider/listings/${listing.id}/edit`}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] border border-line bg-card px-3.5 text-[13px] font-medium text-ink hover:bg-raised sm:min-h-[36px] sm:px-3"
                  >
                    <Pencil size={13} aria-hidden="true" />
                    <span>Edit</span>
                  </Link>
                  <Link
                    to={`/provider/listings/${listing.id}/edit#images`}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] border border-line bg-card px-3.5 text-[13px] text-ink-secondary hover:bg-raised hover:text-ink sm:min-h-[36px] sm:px-3"
                  >
                    <ImageIcon size={13} aria-hidden="true" />
                    <span>Images</span>
                  </Link>
                  <Link
                    to={`/provider/inquiries?listing_id=${encodeURIComponent(listing.id)}`}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] border border-line bg-card px-3.5 text-[13px] text-ink-secondary hover:bg-raised hover:text-ink sm:min-h-[36px] sm:px-3"
                  >
                    <MessageSquareText size={13} aria-hidden="true" />
                    <span>Inquiries</span>
                  </Link>
                  {listing.status === "active" && (
                    <Link
                      to={`/pg/${listing.id}`}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] border border-line bg-card px-3.5 text-[13px] text-ink-secondary hover:bg-raised hover:text-ink sm:min-h-[36px] sm:px-3"
                    >
                      <span>Preview</span>
                      <ExternalLink size={13} aria-hidden="true" />
                    </Link>
                  )}
                  {listing.status !== "inactive" && confirmDeactivateId !== listing.id && (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeactivateId(listing.id);
                        setActionError(null);
                      }}
                      className="inline-flex min-h-[44px] cursor-pointer items-center rounded-[8px] border border-danger/30 bg-card px-3.5 text-[13px] font-medium text-danger-text hover:bg-danger/5 sm:min-h-[36px] sm:px-3"
                    >
                      Deactivate
                    </button>
                  )}
                </div>
              </div>

              {listing.status !== "inactive" && confirmDeactivateId === listing.id && (
                <div
                  role="alertdialog"
                  aria-label={`Confirm deactivation of ${listing.title}`}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && deactivatingId !== listing.id) {
                      e.preventDefault();
                      setConfirmDeactivateId(null);
                    }
                  }}
                  className="mt-4 rounded-[8px] border border-danger/30 bg-danger/5 p-4"
                >
                  <p className="text-[13px] font-medium text-danger-text">
                    Deactivate &ldquo;{listing.title}&rdquo;? It will be hidden from students, while past inquiries remain accessible.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={deactivatingId === listing.id}
                      onClick={() => handleDeactivate(listing)}
                      className="inline-flex min-h-[44px] cursor-pointer items-center rounded-[6px] bg-danger px-4 text-[13px] font-medium text-card hover:opacity-90 disabled:opacity-60 sm:min-h-[36px] sm:px-3.5"
                    >
                      {deactivatingId === listing.id ? "Deactivating..." : "Yes, deactivate"}
                    </button>
                    <button
                      type="button"
                      disabled={deactivatingId === listing.id}
                      onClick={() => setConfirmDeactivateId(null)}
                      className="inline-flex min-h-[44px] cursor-pointer items-center rounded-[6px] border border-line-strong bg-card px-4 text-[13px] text-ink hover:bg-raised disabled:opacity-60 sm:min-h-[36px] sm:px-3.5"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </article>
          ))}
        </div>
      )}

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
    </ProviderPortalLayout>
  );
}

