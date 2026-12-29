import { useEffect, useState } from "react";
import { ArrowRight, Building2, MessageSquareText, PlusCircle } from "lucide-react";
import { Link } from "react-router-dom";
import { ApiError } from "../../api/client";
import {
  INQUIRY_STATUS_LABELS,
  type InquiryStatus,
  type InquirySummary,
} from "../../api/inquiriesApi";
import {
  fetchProviderInquiries,
  fetchProviderListings,
} from "../../api/providerApi";
import { useAuth } from "../../context/AuthContext";
import { getReadableErrorMessage } from "../../context/ListingsContext";
import { ProviderPortalLayout } from "./ProviderPortalLayout";

interface MetricState {
  activeListings: number | null;
  draftListings: number | null;
  inactiveListings: number | null;
  newInquiries: number | null;
  contactedInquiries: number | null;
}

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
  const [metrics, setMetrics] = useState<MetricState>({
    activeListings: null,
    draftListings: null,
    inactiveListings: null,
    newInquiries: null,
    contactedInquiries: null,
  });
  const [recentInquiries, setRecentInquiries] = useState<InquirySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [warnings, setWarnings] = useState<string[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setWarnings([]);

    Promise.allSettled([
      fetchProviderListings({ status: "active", page: 1, limit: 1 }, { signal: controller.signal }),
      fetchProviderListings({ status: "draft", page: 1, limit: 1 }, { signal: controller.signal }),
      fetchProviderListings({ status: "inactive", page: 1, limit: 1 }, { signal: controller.signal }),
      fetchProviderInquiries({ status: "new", page: 1, limit: 1 }, { signal: controller.signal }),
      fetchProviderInquiries({ status: "contacted", page: 1, limit: 1 }, { signal: controller.signal }),
      fetchProviderInquiries({ page: 1, limit: 5 }, { signal: controller.signal }),
    ]).then((results) => {
      if (controller.signal.aborted) return;

      const failedMessages: string[] = [];
      const readTotal = (idx: number, label: string): number | null => {
        const res = results[idx];
        if (res.status === "fulfilled") {
          return res.value.total;
        }
        if (!(res.reason instanceof ApiError && res.reason.kind === "aborted")) {
          failedMessages.push(`${label}: ${getReadableErrorMessage(res.reason)}`);
        }
        return null;
      };

      setMetrics({
        activeListings: readTotal(0, "Active listings"),
        draftListings: readTotal(1, "Draft listings"),
        inactiveListings: readTotal(2, "Inactive listings"),
        newInquiries: readTotal(3, "New inquiries"),
        contactedInquiries: readTotal(4, "Contacted inquiries"),
      });

      const recentRes = results[5];
      if (recentRes.status === "fulfilled") {
        setRecentInquiries(recentRes.value.items);
      } else if (!(recentRes.reason instanceof ApiError && recentRes.reason.kind === "aborted")) {
        failedMessages.push(`Recent inquiries: ${getReadableErrorMessage(recentRes.reason)}`);
      }

      setWarnings(failedMessages);
      setLoading(false);
    });

    return () => {
      controller.abort();
    };
  }, []);

  const totalListingsKnown =
    metrics.activeListings !== null ||
    metrics.draftListings !== null ||
    metrics.inactiveListings !== null
      ? (metrics.activeListings ?? 0) +
        (metrics.draftListings ?? 0) +
        (metrics.inactiveListings ?? 0)
      : null;

  return (
    <ProviderPortalLayout
      title={user ? `Welcome, ${user.full_name}` : "Provider Overview"}
      subtitle="Publish your PG residences, keep details up to date, and respond directly to interested students."
    >
      {warnings.length > 0 && (
        <div
          role="alert"
          className="mb-6 rounded-[8px] border border-warning/40 bg-warning/10 px-4 py-3 text-[13px] text-ink"
        >
          <p className="font-medium">Some dashboard metrics could not be loaded:</p>
          <ul className="mt-1 list-disc pl-5 text-ink-secondary">
            {warnings.map((msg) => (
              <li key={msg}>{msg}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Primary KPI grid */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <div className="rounded-[12px] border border-line bg-card p-5">
          <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-muted">
            Active Listings
          </p>
          <p className="mt-3 font-mono text-[30px] leading-none font-medium text-success-text tabular-nums">
            {loading ? "—" : metrics.activeListings ?? "—"}
          </p>
        </div>

        <div className="rounded-[12px] border border-line bg-card p-5">
          <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-muted">
            Draft Listings
          </p>
          <p className="mt-3 font-mono text-[30px] leading-none font-medium text-ink tabular-nums">
            {loading ? "—" : metrics.draftListings ?? "—"}
          </p>
        </div>

        <div className="rounded-[12px] border border-line bg-card p-5">
          <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-muted">
            Inactive Listings
          </p>
          <p className="mt-3 font-mono text-[30px] leading-none font-medium text-ink-muted tabular-nums">
            {loading ? "—" : metrics.inactiveListings ?? "—"}
          </p>
        </div>

        <div className="rounded-[12px] border border-line bg-card p-5">
          <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-muted">
            New Inquiries
          </p>
          <p className="mt-3 font-mono text-[30px] leading-none font-medium text-accent tabular-nums">
            {loading ? "—" : metrics.newInquiries ?? "—"}
          </p>
        </div>

        <div className="col-span-2 rounded-[12px] border border-line bg-card p-5 lg:col-span-1">
          <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-muted">
            Contacted
          </p>
          <p className="mt-3 font-mono text-[30px] leading-none font-medium text-ink tabular-nums">
            {loading ? "—" : metrics.contactedInquiries ?? "—"}
          </p>
        </div>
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
            {totalListingsKnown === 0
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

