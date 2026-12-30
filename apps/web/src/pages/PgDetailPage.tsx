import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import {
  Car,
  Dumbbell,
  Heart,
  Info,
  MapPin,
  Snowflake,
  Star,
  Utensils,
  WashingMachine,
  Wifi,
} from "lucide-react";
import { useLocation, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { InvalidV1ListingIdError } from "../api/listingsV1Api";
import { DataErrorState, DetailPageSkeleton } from "../components/DataStates";
import { ListingCard } from "../components/ListingCard";
import { ListingImage } from "../components/ListingImage";
import { MOTION_MEDIA, ScrollTrigger, useGsapMatchMedia } from "../components/motion/gsapSetup";
import { DetailBreadcrumb } from "../components/pg-detail/DetailBreadcrumb";
import { DetailCostCard } from "../components/pg-detail/DetailCostCard";
import { DetailGallery } from "../components/pg-detail/DetailGallery";
import { DetailMetaGrid } from "../components/pg-detail/DetailMetaGrid";
import { DetailNotFound } from "../components/pg-detail/DetailNotFound";
import {
  getReadableErrorMessage,
  useListings,
} from "../context/ListingsContext";
import { useShortlist } from "../context/ShortlistContext";
import {
  getListingByIdAsync,
  getListingImagesAsync,
} from "../data/listingRepository";
import {
  AMENITY_LABELS,
  ROOM_TYPE_LABELS,
  formatMonthlyRent,
  type AmenityKey,
  type AvailabilityStatus,
  type PgListing,
} from "../data/listings";
import { resolveListingCoverImage } from "../utils/imageQuality";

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

type DetailLoadState = "loading" | "success" | "not-found" | "error";

function resolveBackTo(state: unknown): string {
  if (
    state &&
    typeof state === "object" &&
    "from" in state &&
    typeof (state as { from: unknown }).from === "string"
  ) {
    const candidate = (state as { from: string }).from;
    if (candidate === "/browse" || candidate.startsWith("/browse?")) {
      return candidate;
    }
  }
  return "/browse";
}

export function PgDetailPage() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const { listings: catalog, registerListing } = useListings();
  const { shortlistIds, isShortlisted, toggleShortlist } = useShortlist();
  const pageRef = useRef<HTMLDivElement>(null);

  const [detailState, setDetailState] = useState<DetailLoadState>("loading");
  const [listing, setListing] = useState<PgListing | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [reservationNoticeOpen, setReservationNoticeOpen] = useState(false);

  const backTo = resolveBackTo(location.state);

  const retry = useCallback(() => {
    setReloadTick((tick) => tick + 1);
  }, []);

  useEffect(() => {
    setReservationNoticeOpen(false);
  }, [id]);

  // Fetch listing asynchronously by ID via repository (handles 404, 422, and recoverable errors separately).
  useEffect(() => {
    if (!id || !id.trim()) {
      setListing(null);
      setDetailState("not-found");
      setErrorMessage(null);
      return;
    }

    const controller = new AbortController();
    setDetailState("loading");
    setErrorMessage(null);

    getListingByIdAsync(id, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        if (!result) {
          setListing(null);
          setDetailState("not-found");
          return;
        }
        setListing(result);
        registerListing(result);
        setDetailState("success");

        // Hydrate multi-image gallery from `/api/v1/listings/{id}/images` without
        // failing the detail page if no R2 images exist or media is unconfigured.
        getListingImagesAsync(result.id, { signal: controller.signal })
          .then((images) => {
            if (controller.signal.aborted) return;
            const resolved = resolveListingCoverImage(
              result.image,
              images,
              result.title
            );
            if (resolved.gallery.length > 0) {
              setListing((prev) =>
                prev && prev.id === result.id
                  ? {
                      ...prev,
                      image: resolved.primarySrc,
                      gallery: resolved.gallery,
                    }
                  : prev
              );
            }
          })
          .catch(() => {
            // Gracefully keep listing.image_url or empty placeholder when image list unavailable.
          });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.kind === "aborted") return;
        // Only locally rejected malformed IDs render as Not Found; server HTTP
        // 422 responses remain recoverable API errors with Retry.
        if (err instanceof InvalidV1ListingIdError) {
          setListing(null);
          setDetailState("not-found");
          return;
        }
        setListing(null);
        setErrorMessage(getReadableErrorMessage(err));
        setDetailState("error");
      });

    return () => {
      controller.abort();
    };
  }, [id, reloadTick, registerListing]);

  // Compute similar residences from shared catalog cache (avoids extra network request).
  const similar = useMemo(() => {
    if (!listing || catalog.length === 0) return [];
    const sameCity = catalog.filter(
      (item) => item.id !== listing.id && item.city === listing.city
    );
    const sameRoomType = catalog.filter(
      (item) =>
        item.id !== listing.id &&
        item.city !== listing.city &&
        item.roomType === listing.roomType
    );
    return [...sameCity, ...sameRoomType].slice(0, 3);
  }, [listing, catalog]);

  // Update document title dynamically and restore on unmount.
  useEffect(() => {
    const previous = document.title;
    if (detailState === "success" && listing) {
      document.title = `${listing.title} — PGConnect`;
    } else if (detailState === "not-found") {
      document.title = "Residence not found — PGConnect";
    } else {
      document.title = "Loading residence — PGConnect";
    }
    return () => {
      document.title = previous;
    };
  }, [detailState, listing]);

  // GSAP cover aperture reveal, scroll parallax/scale-down, and dossier reveals.
  useGsapMatchMedia(
    pageRef,
    (mm, gsap) => {
      if (detailState !== "success" || !listing) return;

      mm.add(MOTION_MEDIA.anyMotion, () => {
        gsap.fromTo(
          ".case-cover-frame",
          { clipPath: "inset(6% 0% 0% 0%)" },
          {
            clipPath: "inset(0% 0% 0% 0%)",
            duration: 0.9,
            ease: "power3.out",
          }
        );

        gsap.from(".case-cover-copy", {
          y: 30,
          opacity: 0,
          duration: 0.75,
          stagger: 0.08,
          delay: 0.15,
          ease: "power4.out",
        });

        const blocks = gsap.utils.toArray<HTMLElement>(".dossier-reveal");
        for (const block of blocks) {
          gsap.from(block, {
            opacity: 0,
            y: 24,
            duration: 0.6,
            ease: "power3.out",
            scrollTrigger: {
              trigger: block,
              start: "top 86%",
              once: true,
            },
          });
        }
      });

      mm.add(MOTION_MEDIA.desktopMotion, () => {
        gsap.fromTo(
          ".case-cover-media",
          { scale: 1.07, yPercent: 0 },
          {
            scale: 1.0,
            yPercent: 12,
            ease: "none",
            scrollTrigger: {
              trigger: ".case-cover-section",
              start: "top top",
              end: "bottom top",
              scrub: 0.5,
            },
          }
        );
      });
    },
    [detailState, listing?.id]
  );

  useEffect(() => {
    if (detailState === "success") {
      // Wait for PageTransition enter (~280 ms) before recalculating triggers.
      const timer = window.setTimeout(() => {
        ScrollTrigger.refresh();
      }, 320);
      return () => window.clearTimeout(timer);
    }
  }, [detailState, listing?.id, similar.length]);

  if (detailState === "loading") {
    return (
      <div className="bg-canvas">
        <DetailPageSkeleton />
      </div>
    );
  }

  if (detailState === "error") {
    return (
      <div className="bg-canvas py-16 lg:py-24">
        <div className="mx-auto max-w-[640px] px-4 sm:px-6">
          <DataErrorState
            title="Unable to load residence details"
            message={
              errorMessage ??
              "Could not reach the backend API. Please try again."
            }
            onRetry={retry}
          />
        </div>
      </div>
    );
  }

  if (detailState === "not-found" || !listing) {
    return <DetailNotFound id={id} />;
  }

  const saved = isShortlisted(listing.id);
  const locationLine = [
    listing.neighborhood,
    listing.landmark && listing.distanceKm !== undefined
      ? `${listing.distanceKm} km from ${listing.landmark}`
      : listing.landmark,
  ]
    .filter(Boolean)
    .join(" · ");

  // Track numbered dossier sections dynamically based on genuinely available data.
  let sectionNo = 0;
  const nextSectionLabel = () => {
    sectionNo += 1;
    return String(sectionNo).padStart(2, "0");
  };

  const overviewNo = listing.summary ? nextSectionLabel() : null;
  const galleryNo = nextSectionLabel();
  const amenitiesNo = nextSectionLabel();
  const mealsNo = listing.mealSchedule ? nextSectionLabel() : null;
  const rulesNo =
    listing.houseRules && listing.houseRules.length > 0
      ? nextSectionLabel()
      : null;
  const locationNo = nextSectionLabel();

  return (
    <div
      ref={pageRef}
      className={`bg-canvas lg:pb-0 ${
        reservationNoticeOpen ? "pb-44" : "pb-24"
      }`}
    >
      {/* ── 1. Full-Bleed Architectural Property Cover ── */}
      <section className="case-cover-section case-cover-frame relative flex min-h-[54svh] flex-col justify-between overflow-hidden bg-ink text-card lg:h-[78svh] lg:min-h-[560px] lg:max-h-[820px]">
        <div className="absolute inset-0">
          <ListingImage
            src={listing.image}
            alt={listing.imageAlt}
            loading="eager"
            decoding="async"
            fetchPriority="high"
            className="case-cover-media h-full w-full object-cover object-center"
            fallbackClassName="flex h-full w-full items-center justify-center bg-ink text-[14px] text-white/60"
          />
          {/* Top readability scrim for overlay breadcrumb */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-ink/65 to-transparent"
          />
          {/* Bottom deep-navy scrim for oversized title legibility */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[62%] bg-gradient-to-t from-ink via-ink/60 to-transparent"
          />
        </div>

        {/* Overlay breadcrumb */}
        <div className="relative z-10 mx-auto w-full max-w-[1440px] px-4 pt-6 sm:px-6 lg:px-10 lg:pt-8 xl:px-14">
          <DetailBreadcrumb
            variant="overlay"
            city={listing.city}
            title={listing.title}
            backTo={backTo}
          />
        </div>

        {/* Lower overlapping title & metadata */}
        <div className="relative z-10 mx-auto w-full max-w-[1440px] px-4 pt-16 pb-8 sm:px-6 sm:pb-10 lg:px-10 lg:pb-14 xl:px-14">
          <div className="case-cover-copy flex flex-wrap items-center gap-x-4 gap-y-2 font-mono text-[12px] tracking-[0.06em] text-white/85 uppercase tabular-nums">
            <span className="border border-white/25 bg-ink/55 px-2.5 py-0.5 backdrop-blur-sm">
              {listing.code}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`h-2 w-2 rounded-full ${AVAILABILITY_DOT[listing.availability]}`}
                aria-hidden="true"
              />
              {listing.availableLabel}
            </span>
            <span>{ROOM_TYPE_LABELS[listing.roomType]}</span>
            {listing.rating !== undefined && (
              <span className="inline-flex items-center gap-1">
                <Star size={12} strokeWidth={1.6} aria-hidden="true" />
                {listing.rating.toFixed(1)}
              </span>
            )}
          </div>

          <h1 className="case-cover-copy mt-4 max-w-[18ch] font-serif text-[clamp(2.4rem,6vw,5.25rem)] leading-[0.96] font-normal tracking-[-0.035em] text-card">
            {listing.title}
          </h1>

          <p className="case-cover-copy mt-4 inline-flex items-center gap-2 text-[15px] text-white/85 sm:text-[16px]">
            <MapPin
              size={16}
              strokeWidth={1.5}
              className="shrink-0 text-white/70"
              aria-hidden="true"
            />
            <span>
              {listing.city}
              {locationLine ? ` · ${locationLine}` : ""}
            </span>
          </p>
        </div>
      </section>

      {/* ── 2. Full-Width Horizontal Specification Strip ── */}
      <DetailMetaGrid listing={listing} />

      {/* ── 3. Asymmetric 12-Column Architectural Dossier ── */}
      <div className="mx-auto max-w-[1440px] px-4 py-12 sm:px-6 lg:px-10 lg:py-20 xl:px-14">
        {listing.isFixture && (
          <div className="mb-10 flex items-center gap-2.5 border border-line-strong bg-raised px-4 py-3 text-[13px] text-ink-secondary">
            <Info
              size={15}
              strokeWidth={1.5}
              className="shrink-0 text-indigo-text"
              aria-hidden="true"
            />
            <span>
              Synthetic development fixture ({listing.code}) — included solely
              to test pagination, filtering, and details routing in fixture mode.
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:gap-8">
          {/* Left dossier column (7 cols) */}
          <div className="space-y-14 lg:col-span-7">
            {/* Optional Overview */}
            {listing.summary && overviewNo && (
              <section
                aria-labelledby="overview-heading"
                className="dossier-reveal border-b border-line pb-12"
              >
                <p className="font-mono text-[11px] tracking-[0.08em] text-ink-muted uppercase tabular-nums">
                  {overviewNo} — Overview
                </p>
                <h2
                  id="overview-heading"
                  className="mt-2 font-serif text-[clamp(1.75rem,3vw,2.4rem)] leading-[1.1] font-normal tracking-[-0.025em] text-ink"
                >
                  About this residence
                </h2>
                <p className="mt-4 max-w-[44rem] text-[16px] leading-[27px] text-ink-secondary">
                  {listing.summary}
                </p>
              </section>
            )}

            {/* Gallery Plate & Immersive Lightbox */}
            <section
              aria-labelledby="gallery-heading"
              className="dossier-reveal border-b border-line pb-12"
            >
              <p className="font-mono text-[11px] tracking-[0.08em] text-ink-muted uppercase tabular-nums">
                {galleryNo} — Photography
              </p>
              <h2
                id="gallery-heading"
                className="mt-2 mb-5 font-serif text-[clamp(1.75rem,3vw,2.4rem)] leading-[1.1] font-normal tracking-[-0.025em] text-ink"
              >
                Residence plates
              </h2>
              <DetailGallery
                primaryImage={listing.image}
                primaryAlt={listing.imageAlt}
                gallery={listing.gallery}
                title={listing.title}
              />
            </section>

            {/* Amenities hairline spec grid */}
            <section
              aria-labelledby="amenities-heading"
              className="dossier-reveal border-b border-line pb-12"
            >
              <p className="font-mono text-[11px] tracking-[0.08em] text-ink-muted uppercase tabular-nums">
                {amenitiesNo} — Facilities
              </p>
              <h2
                id="amenities-heading"
                className="mt-2 font-serif text-[clamp(1.75rem,3vw,2.4rem)] leading-[1.1] font-normal tracking-[-0.025em] text-ink"
              >
                Amenities
              </h2>
              {listing.amenities.length > 0 ? (
                <ul className="mt-5 grid grid-cols-1 gap-px border border-line bg-line sm:grid-cols-2">
                  {listing.amenities.map((amenity) => {
                    const Icon = AMENITY_ICONS[amenity];
                    return (
                      <li
                        key={amenity}
                        className="flex items-center gap-3 bg-card px-4 py-4 text-[15px] text-ink"
                      >
                        <Icon
                          size={18}
                          strokeWidth={1.5}
                          className="shrink-0 text-accent"
                          aria-hidden="true"
                        />
                        <span>{AMENITY_LABELS[amenity]}</span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mt-3 text-[14px] text-ink-muted">
                  No amenities listed by this property yet.
                </p>
              )}
            </section>

            {/* Optional Meal Schedule */}
            {listing.mealSchedule && mealsNo && (
              <section
                aria-labelledby="meals-heading"
                className="dossier-reveal border-b border-line pb-12"
              >
                <p className="font-mono text-[11px] tracking-[0.08em] text-ink-muted uppercase tabular-nums">
                  {mealsNo} — Dining
                </p>
                <h2
                  id="meals-heading"
                  className="mt-2 font-serif text-[clamp(1.75rem,3vw,2.4rem)] leading-[1.1] font-normal tracking-[-0.025em] text-ink"
                >
                  Meal schedule
                </h2>
                <p className="mt-3 text-[15px] leading-[24px] text-ink-secondary">
                  {listing.mealSchedule}
                </p>
              </section>
            )}

            {/* Optional House Rules */}
            {listing.houseRules && listing.houseRules.length > 0 && rulesNo && (
              <section
                aria-labelledby="rules-heading"
                className="dossier-reveal border-b border-line pb-12"
              >
                <p className="font-mono text-[11px] tracking-[0.08em] text-ink-muted uppercase tabular-nums">
                  {rulesNo} — Policy
                </p>
                <h2
                  id="rules-heading"
                  className="mt-2 font-serif text-[clamp(1.75rem,3vw,2.4rem)] leading-[1.1] font-normal tracking-[-0.025em] text-ink"
                >
                  House rules
                </h2>
                <ul className="mt-4 divide-y divide-line border-y border-line text-[15px] leading-[23px] text-ink-secondary">
                  {listing.houseRules.map((rule, idx) => (
                    <li key={rule} className="flex gap-4 py-3.5">
                      <span className="shrink-0 font-mono text-[12px] text-ink-muted tabular-nums">
                        {String(idx + 1).padStart(2, "0")}
                      </span>
                      <span>{rule}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Location */}
            <section aria-labelledby="location-heading" className="dossier-reveal">
              <p className="font-mono text-[11px] tracking-[0.08em] text-ink-muted uppercase tabular-nums">
                {locationNo} — Context
              </p>
              <h2
                id="location-heading"
                className="mt-2 font-serif text-[clamp(1.75rem,3vw,2.4rem)] leading-[1.1] font-normal tracking-[-0.025em] text-ink"
              >
                Location
              </h2>
              <p className="mt-3 text-[16px] leading-[25px] text-ink">
                {listing.address ??
                  `${listing.city}${locationLine ? ` · ${locationLine}` : ""}`}
              </p>
              {!listing.address && (
                <p className="mt-1.5 text-[13px] text-ink-muted">
                  Full street address is not provided in the current catalog.
                </p>
              )}
            </section>
          </div>

          {/* Right sticky cost schedule (4 cols with deliberate 1-col gutter) */}
          <div className="lg:col-span-4 lg:col-start-9">
            <DetailCostCard
              listing={listing}
              isShortlisted={saved}
              inquiryOpen={reservationNoticeOpen}
              onToggleShortlist={() => toggleShortlist(listing.id)}
              onToggleInquiry={() => setReservationNoticeOpen((v) => !v)}
            />
          </div>
        </div>
      </div>

      {/* ── 4. Similar Residences — Asymmetric Editorial Chapter ── */}
      {similar.length > 0 && (
        <section
          aria-labelledby="similar-heading"
          className="border-t border-line-strong bg-raised py-16 lg:py-24"
        >
          <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10 xl:px-14">
            <div className="dossier-reveal pb-8 lg:pb-12">
              <p className="font-mono text-[11px] tracking-[0.08em] text-ink-muted uppercase tabular-nums">
                Continue Exploring
              </p>
              <h2
                id="similar-heading"
                className="mt-2 font-serif text-[clamp(2rem,4vw,3.25rem)] leading-[1.06] font-normal tracking-[-0.03em] text-ink"
              >
                Similar residences
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {similar[0] && (
                <div
                  className={
                    similar.length === 1 ? "lg:col-span-8" : "lg:col-span-7"
                  }
                >
                  <ListingCard
                    variant="anchor"
                    listing={similar[0]}
                    isShortlisted={shortlistIds.includes(similar[0].id)}
                    onToggleShortlist={toggleShortlist}
                  />
                </div>
              )}

              {similar.length > 1 && (
                <div className="flex flex-col gap-6 lg:col-span-5">
                  {similar.slice(1).map((item) => (
                    <div key={item.id} className="flex-1">
                      <ListingCard
                        variant="spread"
                        listing={item}
                        isShortlisted={shortlistIds.includes(item.id)}
                        onToggleShortlist={toggleShortlist}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* ── Mobile Sticky Action Bar ── */}
      <div
        className="fixed right-0 bottom-0 left-0 z-30 border-t border-line-strong bg-card/95 px-4 py-3 backdrop-blur-md lg:hidden"
        style={{ boxShadow: "0 -8px 24px rgba(23, 32, 51, 0.08)" }}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-mono text-[17px] leading-none font-medium text-success-text tabular-nums">
              {formatMonthlyRent(listing.monthlyRent)}
              {listing.monthlyRent !== null && (
                <span className="ml-1 font-sans text-[12px] font-normal text-ink-muted">
                  /mo
                </span>
              )}
            </div>
            <div className="mt-1 text-[12px] text-ink-muted">
              {listing.availableLabel}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => toggleShortlist(listing.id)}
              aria-label={saved ? "Remove from shortlist" : "Save to shortlist"}
              aria-pressed={saved}
              className={`inline-flex h-11 w-11 cursor-pointer items-center justify-center border transition-colors active:scale-90 ${
                saved
                  ? "border-accent bg-raised text-accent"
                  : "border-line-strong bg-canvas text-ink"
              }`}
            >
              <Heart
                size={16}
                strokeWidth={1.5}
                fill={saved ? "currentColor" : "none"}
              />
            </button>
            <button
              type="button"
              onClick={() => {
                setReservationNoticeOpen(true);
                window.requestAnimationFrame(() => {
                  document
                    .getElementById("inquiry-card")
                    ?.scrollIntoView({ behavior: "smooth", block: "start" });
                });
              }}
              className="inline-flex h-11 cursor-pointer items-center justify-center bg-accent px-4 text-[14px] font-medium text-card transition-colors hover:bg-accent-hover active:scale-[0.97]"
            >
              I&apos;m Interested
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
