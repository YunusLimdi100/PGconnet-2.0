import { useRef } from "react";
import { Heart, RotateCcw, Trash2, X } from "lucide-react";
import { Link } from "react-router-dom";
import type { FailedShortlistItem } from "../context/ShortlistContext";
import {
  ROOM_TYPE_LABELS,
  formatMonthlyRent,
  type PgListing,
} from "../data/listings";
import { useDialogA11y } from "../hooks/useDialogA11y";
import { usePresence } from "../hooks/usePresence";
import { ListingImage } from "./ListingImage";

interface ShortlistDrawerProps {
  isOpen: boolean;
  items: PgListing[];
  totalCount?: number;
  missingIds?: string[];
  failedItems?: FailedShortlistItem[];
  onClose: () => void;
  onRemove: (id: string) => void;
  onRetryFailed?: (id: string) => void;
}

export function ShortlistDrawer({
  isOpen,
  items,
  totalCount,
  missingIds = [],
  failedItems = [],
  onClose,
  onRemove,
  onRetryFailed,
}: ShortlistDrawerProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useDialogA11y(isOpen, onClose, dialogRef, closeBtnRef);
  const { shouldRender, isClosing } = usePresence(isOpen, 230);

  if (!shouldRender) return null;

  const displayCount =
    totalCount ?? items.length + missingIds.length + failedItems.length;
  const isEmpty =
    items.length === 0 && missingIds.length === 0 && failedItems.length === 0;

  return (
    <div
      className={`fixed inset-0 z-50 flex justify-end bg-ink/35 backdrop-blur-[3px] ${
        isClosing
          ? "overlay-backdrop-out pointer-events-none"
          : "overlay-backdrop-in"
      }`}
      onClick={isClosing ? undefined : onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortlist-drawer-title"
        onClick={(e) => e.stopPropagation()}
        className={`flex h-full w-full max-w-[420px] flex-col border-l border-line-strong bg-card outline-none ${
          isClosing ? "drawer-panel-out" : "drawer-panel-in"
        }`}
        style={{ boxShadow: "0 16px 40px rgba(23, 32, 51, 0.16)" }}
      >
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-line px-6">
          <h2
            id="shortlist-drawer-title"
            className="text-[16px] font-medium text-ink"
          >
            Shortlist{" "}
            <span className="ml-1 font-mono text-[13px] font-normal text-ink-muted tabular-nums">
              ({displayCount})
            </span>
          </h2>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close shortlist"
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[6px] border border-line text-ink-secondary transition-[color,background-color,transform] duration-150 hover:bg-raised hover:text-ink active:scale-95 motion-reduce:transform-none motion-reduce:transition-none"
          >
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        <div className="drawer-content-in flex-1 overflow-y-auto overscroll-contain p-6">
          {isEmpty ? (
            <div className="rounded-[12px] border border-line bg-canvas p-8 text-center">
              <div className="mx-auto inline-flex h-10 w-10 items-center justify-center rounded-[8px] border border-line bg-raised text-ink-muted">
                <Heart size={18} strokeWidth={1.5} aria-hidden="true" />
              </div>
              <p className="mt-4 text-[15px] font-medium text-ink">
                No saved rooms yet
              </p>
              <p className="mt-2 text-[13px] leading-[19px] text-ink-secondary">
                Select the heart icon on any residence to compare rent and
                distance here.
              </p>
              <Link
                to="/browse"
                onClick={onClose}
                className="mt-5 inline-flex h-9 cursor-pointer items-center justify-center rounded-[8px] bg-accent px-4 text-[13px] font-medium text-card transition-[background-color,transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:bg-accent-hover hover:shadow-[0_6px_14px_-5px_rgba(24,72,216,0.45)] active:translate-y-0 active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none"
              >
                Browse listings
              </Link>
            </div>
          ) : (
            <ul className="space-y-3">
              {items.map((item, idx) => (
                <li
                  key={item.id}
                  style={{ ["--stagger-index" as string]: Math.min(idx, 6) }}
                  className="drawer-item-in group flex items-center gap-3 rounded-[10px] border border-line bg-canvas p-2 transition-[border-color,background-color,transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:border-line-strong hover:bg-card hover:shadow-[0_8px_18px_-10px_rgba(23,32,51,0.14)] motion-reduce:transform-none motion-reduce:transition-none"
                >
                  <ListingImage
                    src={item.image}
                    alt={item.imageAlt}
                    className="h-16 w-20 shrink-0 rounded-[6px] object-cover"
                    fallbackClassName="flex h-16 w-20 shrink-0 items-center justify-center rounded-[6px] bg-raised text-[11px] text-ink-muted"
                    fallbackText="No photo"
                  />
                  <div className="min-w-0 flex-1">
                    <Link
                      to={`/pg/${encodeURIComponent(item.id)}`}
                      onClick={onClose}
                      className="block truncate text-left text-[14px] font-medium text-ink transition-colors hover:text-accent"
                    >
                      {item.title}
                    </Link>
                    <p className="mt-0.5 truncate text-[12px] text-ink-secondary">
                      {item.city} · {ROOM_TYPE_LABELS[item.roomType]}
                    </p>
                    <p className="mt-1 font-mono text-[12px] text-success-text tabular-nums">
                      {formatMonthlyRent(item.monthlyRent)}
                      {item.monthlyRent !== null ? "/mo" : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemove(item.id)}
                    aria-label={`Remove ${item.title} from shortlist`}
                    className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-ink-muted transition-[color,background-color,transform] duration-150 hover:bg-raised hover:text-danger-text active:scale-90 motion-reduce:transform-none motion-reduce:transition-none"
                  >
                    <Trash2 size={15} strokeWidth={1.5} />
                  </button>
                </li>
              ))}

              {failedItems.map((failed, idx) => (
                <li
                  key={`failed-${failed.id}`}
                  style={{
                    ["--stagger-index" as string]: Math.min(items.length + idx, 6),
                  }}
                  className="drawer-item-in flex items-start justify-between gap-3 rounded-[10px] border border-line-strong bg-raised p-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-medium text-ink">
                      Could not load listing
                    </p>
                    <p className="mt-0.5 text-[12px] leading-[17px] text-ink-secondary">
                      {failed.message}
                    </p>
                    <p className="mt-1 font-mono text-[11px] text-ink-muted">
                      ID: {failed.id}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {onRetryFailed && (
                      <button
                        type="button"
                        onClick={() => onRetryFailed(failed.id)}
                        aria-label={`Retry loading listing ${failed.id}`}
                        className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-[6px] border border-line-strong bg-card px-2.5 text-[12px] font-medium text-ink transition-[background-color,border-color,transform] duration-150 hover:border-accent hover:bg-canvas active:scale-95 motion-reduce:transform-none motion-reduce:transition-none"
                      >
                        <RotateCcw size={12} strokeWidth={1.5} />
                        <span>Retry</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemove(failed.id)}
                      aria-label={`Remove listing ${failed.id} from shortlist`}
                      className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-ink-muted transition-[color,background-color,transform] duration-150 hover:bg-card hover:text-danger-text active:scale-90 motion-reduce:transform-none motion-reduce:transition-none"
                    >
                      <Trash2 size={15} strokeWidth={1.5} />
                    </button>
                  </div>
                </li>
              ))}

              {missingIds.map((missingId, idx) => (
                <li
                  key={missingId}
                  style={{
                    ["--stagger-index" as string]: Math.min(
                      items.length + failedItems.length + idx,
                      6
                    ),
                  }}
                  className="drawer-item-in flex items-center justify-between gap-3 rounded-[10px] border border-line bg-canvas p-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium text-ink">
                      Listing unavailable
                    </p>
                    <p className="font-mono text-[12px] text-ink-muted">
                      ID: {missingId}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemove(missingId)}
                    aria-label={`Remove unavailable listing ${missingId}`}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] text-ink-muted transition-colors hover:bg-raised hover:text-danger-text"
                  >
                    <Trash2 size={15} strokeWidth={1.5} />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <p className="mt-6 text-[12px] leading-[18px] text-ink-muted">
            Saved in this browser. Account sync will be available when
            authentication is implemented.
          </p>
        </div>
      </div>
    </div>
  );
}
