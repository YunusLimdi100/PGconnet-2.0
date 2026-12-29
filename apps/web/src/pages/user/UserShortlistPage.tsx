import { useEffect, useState } from "react";
import { Heart, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import { ApiError } from "../../api/client";
import {
  fetchMyShortlist,
  removeListingFromShortlist,
  type V1ShortlistItem,
} from "../../api/shortlistApi";
import { DataErrorState } from "../../components/DataStates";
import { ListingImage } from "../../components/ListingImage";
import { getReadableErrorMessage } from "../../context/ListingsContext";
import { useShortlist } from "../../context/ShortlistContext";
import {
  formatMonthlyRent,
  normalizeV1Listing,
  ROOM_TYPE_LABELS,
} from "../../data/listings";
import { UserPortalLayout } from "./UserPortalLayout";

const PAGE_LIMIT = 12;

export function UserShortlistPage() {
  const { refreshShortlist } = useShortlist();
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<V1ShortlistItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchMyShortlist({ page, limit: PAGE_LIMIT }, { signal: controller.signal })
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
  }, [page, reloadTick]);

  const handleRemove = async (listingId: string) => {
    setActionError(null);
    setRemovingId(listingId);
    try {
      await removeListingFromShortlist(listingId);
      setItems((prev) => prev.filter((item) => item.listing_id !== listingId));
      setTotal((t) => Math.max(0, t - 1));
      await refreshShortlist();
    } catch (err) {
      setActionError(getReadableErrorMessage(err));
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <UserPortalLayout
      title="Saved Shortlist"
      subtitle="Backed by your PGConnect account. Only currently active listings are displayed."
    >
      {actionError && (
        <div
          role="alert"
          className="mb-5 rounded-[8px] border border-danger/30 bg-danger/5 px-4 py-3 text-[13px] text-danger-text"
        >
          {actionError}
        </div>
      )}

      <div className="mb-4 flex items-center justify-end">
        <span className="font-mono text-[12px] text-ink-muted tabular-nums">
          {loading ? "—" : `${total} saved`}
        </span>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-72 animate-pulse rounded-[12px] border border-line bg-raised"
            />
          ))}
        </div>
      ) : error ? (
        <DataErrorState
          title="Unable to load shortlist"
          message={error}
          onRetry={() => setReloadTick((t) => t + 1)}
        />
      ) : items.length === 0 ? (
        <div className="rounded-[12px] border border-line bg-card p-10 text-center">
          <Heart
            size={28}
            className="mx-auto text-ink-muted"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <h2 className="mt-3 font-serif text-[24px] text-ink">
            Your shortlist is empty
          </h2>
          <p className="mt-1 text-[14px] text-ink-secondary">
            Save active residences while browsing to compare and request later.
          </p>
          <Link
            to="/browse"
            className="mt-5 inline-flex h-10 items-center justify-center rounded-[8px] bg-accent px-5 text-[14px] font-medium text-card hover:bg-accent-hover"
          >
            Browse listings
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((entry) => {
            const listing = normalizeV1Listing(entry.listing);
            return (
              <article
                key={entry.listing_id}
                className="flex flex-col overflow-hidden rounded-[12px] border border-line bg-card"
              >
                <Link to={`/pg/${listing.id}`} className="block aspect-[16/10] bg-raised">
                  <ListingImage
                    src={listing.image}
                    alt={listing.imageAlt}
                    className="h-full w-full object-cover"
                    fallbackClassName="h-full w-full"
                  />
                </Link>
                <div className="flex flex-1 flex-col p-4">
                  <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-ink-muted">
                    {listing.city} · {ROOM_TYPE_LABELS[listing.roomType]}
                  </p>
                  <Link
                    to={`/pg/${listing.id}`}
                    className="mt-1 font-serif text-[20px] leading-[1.2] text-ink hover:text-accent"
                  >
                    {listing.title}
                  </Link>
                  <p className="mt-2 font-mono text-[15px] font-medium text-success-text tabular-nums">
                    {formatMonthlyRent(listing.monthlyRent)}
                    {listing.monthlyRent !== null && (
                      <span className="ml-1 font-sans text-[12px] font-normal text-ink-muted">
                        /mo
                      </span>
                    )}
                  </p>
                  <div className="mt-4 flex items-center justify-between border-t border-line pt-3">
                    <Link
                      to={`/pg/${listing.id}`}
                      className="text-[13px] font-medium text-accent hover:underline"
                    >
                      View details
                    </Link>
                    <button
                      type="button"
                      disabled={removingId === entry.listing_id}
                      onClick={() => handleRemove(entry.listing_id)}
                      className="inline-flex cursor-pointer items-center gap-1 text-[13px] text-danger-text hover:underline disabled:opacity-50"
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      <span>
                        {removingId === entry.listing_id ? "Removing..." : "Remove"}
                      </span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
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
    </UserPortalLayout>
  );
}
