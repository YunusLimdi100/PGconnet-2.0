import { useEffect, useMemo, useState } from "react";
import { ArrowRight, MessageSquareText } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError } from "../../api/client";
import {
  INQUIRY_STATUS_LABELS,
  type InquiryStatus,
  type InquirySummary,
} from "../../api/inquiriesApi";
import {
  fetchProviderInquiries,
  fetchProviderListings,
  type ProviderListing,
} from "../../api/providerApi";
import { DataErrorState } from "../../components/DataStates";
import { getReadableErrorMessage } from "../../context/ListingsContext";
import {
  buildProviderInquirySearchParams,
  getClampedProviderPage,
  parseProviderInquirySearchParams,
  resolveListingFilterOptions,
  type ProviderInquiryStatusFilter,
} from "../../utils/providerState";
import { ProviderPortalLayout } from "./ProviderPortalLayout";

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

export function ProviderInquiriesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryState = useMemo(
    () => parseProviderInquirySearchParams(searchParams),
    [searchParams]
  );
  const { status: statusFilter, listingId: listingFilter, page } = queryState;

  const [listings, setListings] = useState<ProviderListing[]>([]);
  const [listingsError, setListingsError] = useState<string | null>(null);
  const [listingsReloadTick, setListingsReloadTick] = useState(0);
  const [items, setItems] = useState<InquirySummary[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const updateQueryParams = (
    next: Partial<{
      status: ProviderInquiryStatusFilter;
      listingId: string;
      page: number;
    }>,
    options?: { replace?: boolean }
  ) => {
    const merged = {
      status: next.status ?? statusFilter,
      listingId: next.listingId ?? listingFilter,
      page: next.page ?? page,
    };
    setSearchParams(buildProviderInquirySearchParams(merged), {
      replace: options?.replace ?? false,
    });
  };

  // Populate listing filter dropdown with the provider's own listings.
  useEffect(() => {
    const controller = new AbortController();
    setListingsError(null);
    fetchProviderListings({ page: 1, limit: 50 }, { signal: controller.signal })
      .then((resp) => {
        if (!controller.signal.aborted) {
          setListings(resp.items);
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.kind === "aborted") return;
        setListingsError(getReadableErrorMessage(err));
      });
    return () => {
      controller.abort();
    };
  }, [listingsReloadTick]);

  const listingOptions = useMemo(
    () => resolveListingFilterOptions(listings, listingFilter),
    [listings, listingFilter]
  );

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchProviderInquiries(
      {
        listing_id: listingFilter || undefined,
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
          setSearchParams(
            buildProviderInquirySearchParams({
              status: statusFilter,
              listingId: listingFilter,
              page: clampedPage,
            }),
            { replace: true }
          );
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
  }, [listingFilter, statusFilter, page, reloadTick, setSearchParams]);

  const handleStatusChange = (value: ProviderInquiryStatusFilter) => {
    updateQueryParams({ status: value, page: 1 });
  };

  const handleListingChange = (value: string) => {
    updateQueryParams({ listingId: value, page: 1 });
  };

  return (
    <ProviderPortalLayout
      title="Inquiries"
      subtitle="View consented student contact details and track follow-ups for your PG listings."
    >
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter inquiries by status">
          {STATUS_FILTERS.map((opt) => {
            const isActive = statusFilter === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={isActive}
                onClick={() => handleStatusChange(opt.value)}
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

        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Filter by listing"
            value={listingFilter}
            onChange={(e) => handleListingChange(e.target.value)}
            className="h-9 rounded-[8px] border border-line bg-card px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
          >
            <option value="">All listings</option>
            {listingOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          <span className="font-mono text-[12px] text-ink-muted tabular-nums">
            {loading ? "—" : `${total} ${total === 1 ? "inquiry" : "inquiries"}`}
          </span>
        </div>
      </div>

      {listingsError && (
        <div
          role="alert"
          className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-warning/40 bg-warning/10 px-4 py-2.5 text-[12px] text-ink"
        >
          <span>Could not load listing filter options: {listingsError}</span>
          <button
            type="button"
            onClick={() => setListingsReloadTick((t) => t + 1)}
            className="cursor-pointer font-medium text-accent hover:underline"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-24 animate-pulse rounded-[12px] border border-line bg-raised" />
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
          <MessageSquareText size={28} className="mx-auto text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
          <h2 className="mt-3 font-serif text-[24px] text-ink">No inquiries found</h2>
          <p className="mt-1 text-[14px] text-ink-secondary">
            {statusFilter === "all" && !listingFilter
              ? "Student inquiries for your published listings will appear here."
              : "No inquiries match the selected filters."}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((inquiry) => (
            <article
              key={inquiry.id}
              className="rounded-[12px] border border-line bg-card p-5 sm:p-6"
            >
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] uppercase tracking-[0.06em] ${STATUS_BADGE[inquiry.status]}`}
                    >
                      {INQUIRY_STATUS_LABELS[inquiry.status]}
                    </span>
                    <span className="font-mono text-[12px] text-ink-muted tabular-nums">
                      {formatTimestamp(inquiry.created_at)}
                    </span>
                  </div>
                  <h2 className="mt-2 font-serif text-[22px] leading-[1.2] text-ink">
                    {inquiry.contact_name}
                  </h2>
                  <p className="mt-1 text-[13px] text-ink-secondary">
                    Listing: <span className="text-ink">{inquiry.listing.title}</span> ·{" "}
                    {inquiry.listing.city}
                  </p>
                </div>

                <Link
                  to={`/provider/inquiries/${inquiry.id}`}
                  className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-[8px] border border-line bg-card px-4 text-[13px] font-medium text-ink hover:bg-raised"
                >
                  <span>View &amp; respond</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div className="mt-6 flex items-center justify-between border-t border-line pt-4">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => updateQueryParams({ page: Math.max(1, page - 1) })}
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
            onClick={() => updateQueryParams({ page: Math.min(totalPages, page + 1) })}
            className="inline-flex h-9 cursor-pointer items-center rounded-[8px] border border-line bg-card px-4 text-[13px] text-ink hover:bg-raised disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}
    </ProviderPortalLayout>
  );
}

