import { useEffect, useState } from "react";
import { ArrowRight, MessageSquareText, Search, UserCircle } from "lucide-react";
import { Link } from "react-router-dom";
import { fetchMyInquiries } from "../../api/inquiriesApi";
import { fetchMyShortlist } from "../../api/shortlistApi";
import { useAuth } from "../../context/AuthContext";
import { getReadableErrorMessage } from "../../context/ListingsContext";
import { UserPortalLayout } from "./UserPortalLayout";

interface DashboardCounts {
  shortlistTotal: number;
  inquiriesTotal: number;
  activeInquiriesTotal: number;
}

export function UserDashboardPage() {
  const { user } = useAuth();
  const [counts, setCounts] = useState<DashboardCounts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    Promise.all([
      fetchMyShortlist({ page: 1, limit: 1 }, { signal: controller.signal }),
      fetchMyInquiries({ page: 1, limit: 1 }, { signal: controller.signal }),
      fetchMyInquiries(
        { status: "new", page: 1, limit: 1 },
        { signal: controller.signal }
      ),
      fetchMyInquiries(
        { status: "contacted", page: 1, limit: 1 },
        { signal: controller.signal }
      ),
    ])
      .then(([shortlist, allInquiries, newInquiries, contactedInquiries]) => {
        if (controller.signal.aborted) return;
        setCounts({
          shortlistTotal: shortlist.total,
          inquiriesTotal: allInquiries.total,
          activeInquiriesTotal: newInquiries.total + contactedInquiries.total,
        });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (
          err &&
          typeof err === "object" &&
          "kind" in err &&
          err.kind === "aborted"
        ) {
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
  }, []);

  return (
    <UserPortalLayout
      title={user ? `Welcome, ${user.full_name}` : "Student Overview"}
      subtitle="Track your saved PG residences, submitted inquiries, and contact profile."
    >
      {error && (
        <div
          role="alert"
          className="mb-6 rounded-[8px] border border-danger/30 bg-danger/5 px-4 py-3 text-[13px] text-danger-text"
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-[12px] border border-line bg-card p-6">
          <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">
            Saved Shortlist
          </p>
          <p className="mt-3 font-mono text-[34px] leading-none font-medium text-ink tabular-nums">
            {loading ? "—" : counts?.shortlistTotal ?? 0}
          </p>
          <Link
            to="/account/shortlist"
            className="mt-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-accent hover:underline"
          >
            <span>Open shortlist</span>
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>

        <div className="rounded-[12px] border border-line bg-card p-6">
          <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">
            My Inquiries
          </p>
          <p className="mt-3 font-mono text-[34px] leading-none font-medium text-ink tabular-nums">
            {loading ? "—" : counts?.inquiriesTotal ?? 0}
          </p>
          <Link
            to="/account/inquiries"
            className="mt-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-accent hover:underline"
          >
            <span>View all inquiries</span>
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>

        <div className="rounded-[12px] border border-line bg-card p-6">
          <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">
            Active Inquiries
          </p>
          <p className="mt-3 font-mono text-[34px] leading-none font-medium text-accent tabular-nums">
            {loading ? "—" : counts?.activeInquiriesTotal ?? 0}
          </p>
          <p className="mt-4 text-[13px] text-ink-secondary">
            Inquiries currently marked New or Contacted.
          </p>
        </div>
      </div>

      <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-3">
        <Link
          to="/browse"
          className="group rounded-[12px] border border-line bg-card p-6 transition-colors hover:border-accent hover:bg-raised"
        >
          <Search size={18} className="text-accent" aria-hidden="true" />
          <h2 className="mt-3 font-serif text-[22px] text-ink">Browse residences</h2>
          <p className="mt-1 text-[13px] text-ink-secondary">
            Filter active listings by city, room type, budget, and amenities.
          </p>
        </Link>

        <Link
          to="/account/inquiries"
          className="group rounded-[12px] border border-line bg-card p-6 transition-colors hover:border-accent hover:bg-raised"
        >
          <MessageSquareText size={18} className="text-accent" aria-hidden="true" />
          <h2 className="mt-3 font-serif text-[22px] text-ink">My Inquiries</h2>
          <p className="mt-1 text-[13px] text-ink-secondary">
            Track inquiry status updates, review history, and withdraw active inquiries.
          </p>
        </Link>

        <Link
          to="/account/profile"
          className="group rounded-[12px] border border-line bg-card p-6 transition-colors hover:border-accent hover:bg-raised"
        >
          <UserCircle size={18} className="text-accent" aria-hidden="true" />
          <h2 className="mt-3 font-serif text-[22px] text-ink">Account profile</h2>
          <p className="mt-1 text-[13px] text-ink-secondary">
            Manage your display name and contact phone number.
          </p>
        </Link>
      </div>
    </UserPortalLayout>
  );
}
