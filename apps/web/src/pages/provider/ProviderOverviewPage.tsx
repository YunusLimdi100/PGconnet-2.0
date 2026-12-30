import { useEffect, useState } from "react";
import { ArrowRight, Building2, MessageSquareText, PlusCircle } from "lucide-react";
import { Link } from "react-router-dom";
import { ApiError } from "../../api/client";
import {
  INQUIRY_STATUS_LABELS,
  type InquiryStatus,
} from "../../api/inquiriesApi";
import {
  getProviderSummary,
  type ProviderSummaryResponse,
} from "../../api/providerApi";
import { useAuth } from "../../context/AuthContext";
import { getReadableErrorMessage } from "../../context/ListingsContext";
import {
  getProviderKpiHref,
  resolveTotalProviderListings,
  type ProviderKpiKey,
} from "../../utils/providerState";
import { ProviderPortalLayout } from "./ProviderPortalLayout";

const STATUS_BADGE: Record<InquiryStatus, string> = {
  new: "border-accent/30 bg-accent/10 text-accent",
  contacted: "border-success/30 bg-success/10 text-success-text",
  closed: "border-line-strong bg-raised text-ink-secondary",
  withdrawn: "border-line-strong bg-raised text-ink-muted",
};

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function ProviderOverviewPage() {
  const { user } = useAuth();
  const [summary, setSummary] = useState<ProviderSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setErrorMessage(null);

    getProviderSummary({ signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        setSummary(data);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.kind === "aborted") return;
        setSummary(null);
        setErrorMessage(getReadableErrorMessage(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [reloadTick]);

  const metrics = {
    activeListings: summary ? summary.listings.active : null,
    draftListings: summary ? summary.listings.draft : null,
    inactiveListings: summary ? summary.listings.inactive : null,
    newInquiries: summary ? summary.inquiries.new : null,
    contactedInquiries: summary ? summary.inquiries.contacted : null,
  };
  const recentInquiries = summary?.recent_inquiries ?? [];
  const totalListingsExact = resolveTotalProviderListings(metrics);

  return (
    <ProviderPortalLayout
      title={user ? `Welcome, ${user.full_name}` : "Provider Overview"}
      subtitle="Publish your PG residences, keep details up to date, and respond directly to interested students."
    >
      {errorMessage && (
        <div
          role="alert"
          className="mb-6 flex flex-col gap-3 rounded-[8px] border border-warning/40 bg-warning/10 px-4 py-3 text-[13px] text-ink sm:flex-row sm:items-start sm:justify-between"
        >
          <div>
            <p className="font-medium">Unable to load dashboard summary:</p>
            <p className="mt-1 text-ink-secondary">{errorMessage}</p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => setReloadTick((t) => t + 1)}
            className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center justify-center self-start rounded-[6px] border border-line-strong bg-card px-3 text-[12px] font-medium text-ink transition-colors hover:bg-raised disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[32px]"
          >
            Retry
          </button>
        </div>
      )}

      {/* Primary KPI grid */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        {(
          [
            {
              key: "active_listings",
              label: "Active Listings",
              value: metrics.activeListings,
              valueClass: "text-success-text",
              colSpanClass: "",
            },
            {
              key: "draft_listings",
              label: "Draft Listings",
              value: metrics.draftListings,
              valueClass: "text-ink",
              colSpanClass: "",
            },
            {
              key: "inactive_listings",
              label: "Inactive Listings",
              value: metrics.inactiveListings,
              valueClass: "text-ink-muted",
              colSpanClass: "",
            },
            {
              key: "new_inquiries",
              label: "New Inquiries",
              value: metrics.newInquiries,
              valueClass: "text-accent",
              colSpanClass: "",
            },
            {
              key: "contacted_inquiries",
              label: "Contacted",
              value: metrics.contactedInquiries,
              valueClass: "text-ink",
              colSpanClass: "col-span-2 lg:col-span-1",
            },
          ] as Array<{
            key: ProviderKpiKey;
            label: string;
            value: number | null;
            valueClass: string;
            colSpanClass: string;
          }>
        ).map((card) => {
          const isInteractive = !loading && card.value !== null;
          const cardContent = (
            <>
              <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-muted">
                {card.label}
              </p>
              <p
                className={`mt-3 font-mono text-[30px] leading-none font-medium tabular-nums ${card.valueClass}`}
              >
                {loading ? "—" : card.value ?? "—"}
              </p>
            </>
          );

          if (!isInteractive) {
            return (
              <div
                key={card.key}
                className={`rounded-[12px] border border-line bg-card p-5 ${card.colSpanClass}`}
              >
                {cardContent}
              </div>
            );
          }

          return (
            <Link
              key={card.key}
              to={getProviderKpiHref(card.key)}
              aria-label={`${card.label}: ${card.value}. View filtered list`}
              className={`group rounded-[12px] border border-line bg-card p-5 transition-colors hover:border-accent hover:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 ${card.colSpanClass}`}
            >
              {cardContent}
            </Link>
          );
        })}
      </div>

      {/* Quick actions */}
      <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-3">
        <Link
          to="/provider/listings/new"
          className="group rounded-[12px] border border-accent/40 bg-accent p-6 text-card transition-colors hover:bg-accent-hover"
        >
          <PlusCircle size={20} strokeWidth={1.75} aria-hidden="true" />
          <h2 className="mt-3 font-serif text-[22px]">Add Listing</h2>
          <p className="mt-1 text-[13px] text-white/85">
            Publish a new PG residence immediately or save it as a draft.
          </p>
        </Link>

        <Link
          to="/provider/listings"
          className="group rounded-[12px] border border-line bg-card p-6 transition-colors hover:border-accent hover:bg-raised"
        >
          <Building2 size={20} strokeWidth={1.75} className="text-accent" aria-hidden="true" />
          <h2 className="mt-3 font-serif text-[22px] text-ink">View Listings</h2>
          <p className="mt-1 text-[13px] text-ink-secondary">
            {totalListingsExact === 0
              ? "No listings yet — start by publishing your first residence."
              : "Edit pricing, amenities, photos, and availability status."}
          </p>
        </Link>

        <Link
          to="/provider/inquiries"
          className="group rounded-[12px] border border-line bg-card p-6 transition-colors hover:border-accent hover:bg-raised"
        >
          <MessageSquareText size={20} strokeWidth={1.75} className="text-accent" aria-hidden="true" />
          <h2 className="mt-3 font-serif text-[22px] text-ink">View Inquiries</h2>
          <p className="mt-1 text-[13px] text-ink-secondary">
            Review consented student contact details and track follow-ups.
          </p>
        </Link>
      </div>

      {/* Recent inquiries */}
      <section className="mt-10">
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 className="font-serif text-[24px] text-ink">Recent inquiries</h2>
          <Link
            to="/provider/inquiries"
            className="inline-flex items-center gap-1 text-[13px] font-medium text-accent hover:underline"
          >
            <span>All inquiries</span>
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>

        {loading ? (
          <div className="space-y-3">
            {[1, 2].map((n) => (
              <div key={n} className="h-20 animate-pulse rounded-[12px] border border-line bg-raised" />
            ))}
          </div>
        ) : errorMessage ? (
          <div className="rounded-[12px] border border-line bg-card p-8 text-center">
            <p className="text-[14px] text-ink-secondary">
              Recent inquiries could not be loaded. Use Retry above to try again.
            </p>
          </div>
        ) : recentInquiries.length === 0 ? (
          <div className="rounded-[12px] border border-line bg-card p-8 text-center">
            <MessageSquareText
              size={24}
              className="mx-auto text-ink-muted"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <p className="mt-2 font-serif text-[20px] text-ink">
              No inquiries received yet
            </p>
            <p className="mt-1 text-[13px] text-ink-secondary">
              When students share interest in your active listings, their inquiries will appear here.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-line overflow-hidden rounded-[12px] border border-line bg-card">
            {recentInquiries.map((inq) => (
              <Link
                key={inq.id}
                to={`/provider/inquiries/${inq.id}`}
                className="flex flex-col gap-2 p-4 transition-colors hover:bg-raised sm:flex-row sm:items-center sm:justify-between sm:px-6"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-ink">{inq.contact_name}</span>
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] ${STATUS_BADGE[inq.status]}`}
                    >
                      {INQUIRY_STATUS_LABELS[inq.status]}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[13px] text-ink-secondary">
                    {inq.listing.title} · {inq.listing.city}
                  </p>
                </div>
                <span className="shrink-0 font-mono text-[12px] text-ink-muted tabular-nums">
                  {formatDate(inq.created_at)}
                </span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </ProviderPortalLayout>
  );
}
