import { useState, type ComponentType } from "react";
import {
  ArrowUpRight,
  Car,
  Dumbbell,
  Heart,
  MapPin,
  Snowflake,
  Star,
  Utensils,
  WashingMachine,
  Wifi,
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import {
  AMENITY_LABELS,
  GENDER_POLICY_LABELS,
  ROOM_TYPE_LABELS,
  formatMonthlyRent,
  getFoodPolicyLabel,
  type AmenityKey,
  type AvailabilityStatus,
  type PgListing,
} from "../data/listings";
import { ListingImage } from "./ListingImage";

export type ListingCardVariant = "vertical" | "anchor" | "spread" | "ledger";

interface ListingCardProps {
  listing: PgListing;
  isShortlisted: boolean;
  onToggleShortlist: (id: string) => void;
  variant?: ListingCardVariant;
}

const MAX_VISIBLE_AMENITIES = 3;

const AVAILABILITY_DOT: Record<AvailabilityStatus, string> = {
  available: "bg-success",
  upcoming: "bg-warning",
  waitlist: "bg-ink-muted",
  unknown: "bg-ink-muted",
};

const AMENITY_ICONS: Record<
  AmenityKey,
  ComponentType<{ size?: number; strokeWidth?: number; className?: string }>
> = {
  wifi: Wifi,
  ac: Snowflake,
  food: Utensils,
  laundry: WashingMachine,
  parking: Car,
  gym: Dumbbell,
};

export function ListingCard({
  listing,
  isShortlisted,
  onToggleShortlist,
  variant = "vertical",
}: ListingCardProps) {
  const location = useLocation();
  const [popKey, setPopKey] = useState(0);

  const detailHref = `/pg/${encodeURIComponent(listing.id)}`;
  const linkState =
    location.pathname === "/browse"
      ? { from: `${location.pathname}${location.search}` }
      : undefined;

  const locationMeta = [
    listing.neighborhood,
    listing.landmark && listing.distanceKm !== undefined
      ? `${listing.distanceKm} km from ${listing.landmark}`
      : listing.landmark,
  ]
    .filter(Boolean)
    .join(" · ");

  const visibleAmenities = listing.amenities.slice(0, MAX_VISIBLE_AMENITIES);
  const remainingAmenities = listing.amenities.slice(MAX_VISIBLE_AMENITIES);

  const handleHeartClick = () => {
    if (!isShortlisted) {
      setPopKey((k) => k + 1);
    }
    onToggleShortlist(listing.id);
  };

  const renderHeartButton = () => (
    <button
      type="button"
      onClick={handleHeartClick}
      aria-label={
        isShortlisted
          ? `Remove ${listing.title} from shortlist`
          : `Save ${listing.title} to shortlist`
      }
      aria-pressed={isShortlisted}
      className={`relative inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border transition-[color,background-color,border-color,transform,box-shadow] duration-200 active:scale-[0.86] motion-reduce:transform-none motion-reduce:transition-none ${
        isShortlisted
          ? "border-accent bg-accent text-card shadow-[0_4px_12px_-3px_rgba(24,72,216,0.45)] hover:bg-accent-hover"
          : "border-line bg-canvas text-ink-muted hover:border-accent/40 hover:text-accent"
      }`}
    >
      {popKey > 0 && isShortlisted && (
        <span
          key={`ring-${popKey}`}
          aria-hidden="true"
          className="heart-ring-burst"
        />
      )}
      <Heart
        key={popKey}
        size={16}
        strokeWidth={1.5}
        fill={isShortlisted ? "currentColor" : "none"}
        className={popKey > 0 ? "heart-pop" : undefined}
        aria-hidden="true"
      />
    </button>
  );

  const renderAmenities = () =>
    visibleAmenities.length > 0 ? (
      <ul
        aria-label="Key amenities"
        className="flex flex-wrap items-center gap-1.5"
      >
        {visibleAmenities.map((amenity) => {
          const Icon = AMENITY_ICONS[amenity];
          return (
            <li
              key={amenity}
              className="inline-flex items-center gap-1 rounded-[5px] border border-line bg-canvas px-2 py-0.5 text-[12px] leading-4 text-ink-secondary"
            >
              <Icon
                size={12}
                strokeWidth={1.5}
                className="shrink-0 text-ink-muted"
                aria-hidden="true"
              />
              <span>{AMENITY_LABELS[amenity]}</span>
            </li>
          );
        })}
        {remainingAmenities.length > 0 && (
          <li
            title={remainingAmenities.map((a) => AMENITY_LABELS[a]).join(", ")}
            aria-label={`${remainingAmenities.length} more amenities: ${remainingAmenities.map((a) => AMENITY_LABELS[a]).join(", ")}`}
            className="inline-flex items-center rounded-[5px] border border-line bg-raised px-1.5 py-0.5 font-mono text-[11px] leading-4 text-ink-muted tabular-nums"
          >
            +{remainingAmenities.length}
          </li>
        )}
      </ul>
    ) : null;

  /* ── ANCHOR: Oversized Editorial Monograph Showcase ── */
  if (variant === "anchor") {
    return (
      <article className="group flex h-full flex-col border border-line-strong bg-card transition-[border-color,transform,box-shadow] duration-300 ease-[var(--ease-spring)] hover:-translate-y-1 hover:border-accent/40 hover:shadow-[0_24px_48px_-18px_rgba(23,32,51,0.16)] motion-reduce:transform-none motion-reduce:transition-none">
        <Link
          to={detailHref}
          state={linkState}
          className="editorial-mask relative block overflow-hidden bg-raised"
          aria-label={`View details for ${listing.title}`}
        >
          <ListingImage
            src={listing.image}
            alt={listing.imageAlt}
            loading="lazy"
            decoding="async"
            className="aspect-[4/3] w-full object-cover transition-transform duration-700 ease-[var(--ease-editorial)] group-hover:scale-[1.05] motion-reduce:transform-none motion-reduce:transition-none lg:aspect-[16/10]"
            fallbackClassName="flex aspect-[4/3] w-full items-center justify-center text-[14px] text-ink-muted lg:aspect-[16/10]"
          />
          <span className="pointer-events-none absolute top-4 left-4 inline-flex items-center gap-2 border border-line bg-card/95 px-2.5 py-1 font-mono text-[11px] tracking-[0.04em] text-ink tabular-nums backdrop-blur-sm">
            <span
              className={`h-1.5 w-1.5 rounded-full ${AVAILABILITY_DOT[listing.availability]}`}
              aria-hidden="true"
            />
            {listing.code} · {listing.availableLabel}
          </span>
        </Link>

        <div className="flex flex-1 flex-col p-5 sm:p-6 lg:p-7">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="font-mono text-[12px] tracking-[0.04em] text-ink-muted uppercase tabular-nums">
                {listing.city} · {ROOM_TYPE_LABELS[listing.roomType]} ·{" "}
                {GENDER_POLICY_LABELS[listing.genderPolicy]}
              </p>
              <h3 className="mt-2 font-serif text-[clamp(1.65rem,2.6vw,2.35rem)] leading-[1.08] font-normal tracking-[-0.025em] text-ink">
                <Link
                  to={detailHref}
                  state={linkState}
                  className="transition-colors duration-150 hover:text-accent"
                >
                  {listing.title}
                </Link>
              </h3>
              {locationMeta && (
                <p className="mt-2 inline-flex items-center gap-1.5 text-[14px] text-ink-secondary">
                  <MapPin
                    size={14}
                    strokeWidth={1.5}
                    className="shrink-0 text-ink-muted"
                    aria-hidden="true"
                  />
                  <span className="truncate">{locationMeta}</span>
                </p>
              )}
            </div>
            {renderHeartButton()}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-muted">
            <span>{getFoodPolicyLabel(listing)}</span>
            {listing.minimumStayMonths !== undefined && (
              <>
                <span aria-hidden="true">·</span>
                <span>{listing.minimumStayMonths} mo min</span>
              </>
            )}
            {listing.rating !== undefined && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 font-mono text-[12px] text-ink-secondary tabular-nums">
                  <Star size={12} strokeWidth={1.5} aria-hidden="true" />
                  {listing.rating.toFixed(1)}
                </span>
              </>
            )}
          </div>

          {visibleAmenities.length > 0 && (
            <div className="mt-4">{renderAmenities()}</div>
          )}

          <div className="mt-auto pt-6">
            <div className="flex flex-wrap items-end justify-between gap-4 border-t border-line pt-4">
              <div>
                <div className="flex flex-wrap items-baseline gap-2.5">
                  <span className="font-mono text-[24px] leading-none font-medium text-success-text tabular-nums">
                    {formatMonthlyRent(listing.monthlyRent)}
                    {listing.monthlyRent !== null && (
                      <span className="ml-1 font-sans text-[13px] font-normal text-ink-muted">
                        /mo
                      </span>
                    )}
                  </span>
                  {listing.discountPct !== undefined &&
                    listing.discountPct > 0 && (
                      <span className="font-mono text-[12px] text-indigo-text tabular-nums">
                        {listing.discountPct}% off
                      </span>
                    )}
                </div>
                <p className="mt-1.5 font-mono text-[12px] text-ink-muted tabular-nums">
                  {listing.depositMonths !== undefined
                    ? `${listing.depositMonths} mo deposit`
                    : "Deposit not specified"}
                </p>
              </div>

              <Link
                to={detailHref}
                state={linkState}
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 bg-ink px-4 text-[13px] font-medium text-card transition-[background-color,transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:bg-accent hover:shadow-[0_8px_18px_-6px_rgba(24,72,216,0.45)] active:translate-y-0 active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none"
              >
                <span>Open dossier</span>
                <ArrowUpRight size={15} strokeWidth={1.6} aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </article>
    );
  }

  /* ── SPREAD: Horizontal Architectural Index Row ── */
  if (variant === "spread" || variant === "ledger") {
    const isLedger = variant === "ledger";
    return (
      <article className="group grid h-full grid-cols-1 border border-line bg-card transition-[border-color,transform,box-shadow] duration-300 ease-[var(--ease-spring)] hover:-translate-y-1 hover:border-accent/40 hover:shadow-[0_16px_36px_-14px_rgba(23,32,51,0.12)] motion-reduce:transform-none motion-reduce:transition-none sm:grid-cols-12">
        <Link
          to={detailHref}
          state={linkState}
          className={`editorial-mask block overflow-hidden bg-raised ${
            isLedger ? "sm:col-span-5" : "sm:col-span-5"
          }`}
          aria-label={`View details for ${listing.title}`}
        >
          <ListingImage
            src={listing.image}
            alt={listing.imageAlt}
            loading="lazy"
            decoding="async"
            className="aspect-[4/3] h-full w-full object-cover transition-transform duration-500 ease-[var(--ease-editorial)] group-hover:scale-[1.06] motion-reduce:transform-none motion-reduce:transition-none"
            fallbackClassName="flex aspect-[4/3] h-full min-h-[160px] w-full items-center justify-center text-[13px] text-ink-muted"
          />
        </Link>

        <div className="flex flex-col p-4 sm:col-span-7 sm:p-5">
          <div className="flex items-center justify-between gap-2 border-b border-line pb-2">
            <span className="truncate font-mono text-[11px] text-ink-muted tabular-nums">
              {listing.code} · {listing.city} · {ROOM_TYPE_LABELS[listing.roomType]}
            </span>
            <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] text-ink-secondary">
              <span
                className={`h-1.5 w-1.5 rounded-full ${AVAILABILITY_DOT[listing.availability]}`}
                aria-hidden="true"
              />
              {listing.availableLabel}
            </span>
          </div>

          <div className="mt-3 flex items-start justify-between gap-3">
            <h3 className="line-clamp-2 font-serif text-[21px] leading-[1.15] font-normal tracking-[-0.02em] text-ink sm:text-[23px]">
              <Link
                to={detailHref}
                state={linkState}
                className="transition-colors duration-150 hover:text-accent"
              >
                {listing.title}
              </Link>
            </h3>
            {renderHeartButton()}
          </div>

          <p className="mt-1.5 text-[13px] text-ink-muted">
            {GENDER_POLICY_LABELS[listing.genderPolicy]} ·{" "}
            {getFoodPolicyLabel(listing)}
            {listing.rating !== undefined && (
              <span className="ml-2 inline-flex items-center gap-1 font-mono text-[12px] text-ink-secondary tabular-nums">
                <Star size={11} strokeWidth={1.5} aria-hidden="true" />
                {listing.rating.toFixed(1)}
              </span>
            )}
          </p>

          {visibleAmenities.length > 0 && (
            <div className="mt-3">{renderAmenities()}</div>
          )}

          <div className="mt-auto pt-4">
            <div className="flex items-end justify-between gap-2 border-t border-line pt-3">
              <div className="min-w-0">
                <span className="font-mono text-[18px] leading-none font-medium text-success-text tabular-nums">
                  {formatMonthlyRent(listing.monthlyRent)}
                  {listing.monthlyRent !== null && (
                    <span className="ml-1 font-sans text-[12px] font-normal text-ink-muted">
                      /mo
                    </span>
                  )}
                </span>
                {listing.discountPct !== undefined && listing.discountPct > 0 && (
                  <span className="ml-2 font-mono text-[12px] text-indigo-text tabular-nums">
                    {listing.discountPct}% off
                  </span>
                )}
              </div>

              <Link
                to={detailHref}
                state={linkState}
                className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 text-[13px] font-medium text-accent transition-colors hover:text-accent-hover"
              >
                <span>Details</span>
                <ArrowUpRight size={14} strokeWidth={1.6} aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </article>
    );
  }

  /* ── VERTICAL (default — preserved for BrowsePage & PgDetailPage) ── */
  return (
    <article className="group flex h-full flex-col rounded-[12px] border border-line bg-card p-2 transition-[border-color,transform,box-shadow] duration-300 ease-[var(--ease-spring)] hover:-translate-y-1.5 hover:border-accent/35 hover:shadow-[0_16px_36px_-10px_rgba(23,32,51,0.12),0_4px_12px_-4px_rgba(24,72,216,0.08)] motion-reduce:transform-none motion-reduce:transition-none">
      <Link
        to={detailHref}
        state={linkState}
        className="editorial-mask block overflow-hidden rounded-[8px] bg-raised"
        aria-label={`View details for ${listing.title}`}
      >
        <ListingImage
          src={listing.image}
          alt={listing.imageAlt}
          loading="lazy"
          decoding="async"
          className="aspect-[4/3] w-full object-cover transition-transform duration-500 ease-[var(--ease-editorial)] group-hover:-translate-y-0.5 group-hover:scale-[1.06] motion-reduce:transform-none motion-reduce:transition-none"
          fallbackClassName="flex aspect-[4/3] w-full items-center justify-center text-[13px] text-ink-muted"
        />
      </Link>

      <div className="flex flex-1 flex-col p-3">
        <div className="flex items-center justify-between gap-2 border-b border-line pb-2">
          <span className="truncate font-mono text-[12px] leading-4 text-ink-muted tabular-nums">
            {listing.city} · {ROOM_TYPE_LABELS[listing.roomType]}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5 text-[12px] leading-4 text-ink-secondary">
            <span
              className={`h-1.5 w-1.5 rounded-full ${AVAILABILITY_DOT[listing.availability]}`}
              aria-hidden="true"
            />
            {listing.availableLabel}
          </span>
        </div>

        <div className="mt-3 flex items-start justify-between gap-2">
          <h3 className="line-clamp-2 text-[16px] leading-[22px] font-medium text-ink">
            <Link
              to={detailHref}
              state={linkState}
              className="transition-colors duration-150 hover:text-accent"
            >
              {listing.title}
            </Link>
          </h3>
          {renderHeartButton()}
        </div>

        {locationMeta && (
          <p className="mt-1 inline-flex items-center gap-1.5 text-[13px] leading-[20px] text-ink-secondary">
            <MapPin
              size={14}
              strokeWidth={1.5}
              className="shrink-0 text-ink-muted"
              aria-hidden="true"
            />
            <span className="truncate">{locationMeta}</span>
          </p>
        )}

        <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-[20px] text-ink-muted">
          <span>{GENDER_POLICY_LABELS[listing.genderPolicy]}</span>
          <span aria-hidden="true">·</span>
          <span>{getFoodPolicyLabel(listing)}</span>
          {listing.minimumStayMonths !== undefined && (
            <>
              <span aria-hidden="true">·</span>
              <span>{listing.minimumStayMonths} mo min</span>
            </>
          )}
          {listing.rating !== undefined && (
            <>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 font-mono text-[12px] text-ink-secondary tabular-nums">
                <Star size={12} strokeWidth={1.5} aria-hidden="true" />
                {listing.rating.toFixed(1)}
              </span>
            </>
          )}
        </div>

        {visibleAmenities.length > 0 && (
          <div className="mt-3">{renderAmenities()}</div>
        )}

        <div className="mt-auto pt-4">
          <div className="flex items-end justify-between gap-2 border-t border-line pt-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="font-mono text-[18px] leading-none font-medium text-success-text tabular-nums">
                  {formatMonthlyRent(listing.monthlyRent)}
                  {listing.monthlyRent !== null && (
                    <span className="ml-1 font-sans text-[12px] font-normal text-ink-muted">
                      /mo
                    </span>
                  )}
                </span>
                {listing.discountPct !== undefined && listing.discountPct > 0 && (
                  <span className="font-mono text-[12px] text-indigo-text tabular-nums">
                    {listing.discountPct}% off
                  </span>
                )}
              </div>
              <div className="mt-1 truncate font-mono text-[12px] leading-4 text-ink-muted tabular-nums">
                {listing.depositMonths !== undefined
                  ? `${listing.depositMonths} mo deposit`
                  : "Deposit not specified"}
              </div>
            </div>

            <Link
              to={detailHref}
              state={linkState}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border border-line-strong bg-canvas px-3 text-[13px] font-medium text-ink transition-[color,background-color,border-color,transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:border-accent hover:bg-accent hover:text-card hover:shadow-[0_6px_14px_-5px_rgba(24,72,216,0.4)] active:translate-y-0 active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none"
            >
              View details
            </Link>
          </div>
        </div>
      </div>
    </article>
  );
}
