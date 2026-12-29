import { useEffect, useRef } from "react";
import { ArrowRight, Building2, RotateCcw, SearchX } from "lucide-react";
import { Link } from "react-router-dom";
import type { DataSource } from "../config/env";
import { CITIES, type PgListing, type RoomType } from "../data/listings";
import { DataErrorState, ListingGridSkeleton } from "./DataStates";
import { ListingCard } from "./ListingCard";
import { MOTION_MEDIA, ScrollTrigger, useGsapMatchMedia } from "./motion/gsapSetup";

interface ListingsSectionProps {
  listings: PgListing[];
  totalCatalogCount: number;
  dataSource: DataSource;
  isLoading: boolean;
  errorMessage: string | null;
  onRetry: () => void;
  shortlistIds: string[];
  selectedCity: string;
  selectedRoomType: RoomType | "all";
  vegOnly: boolean;
  hasActiveFilters: boolean;
  onCityChange: (city: string) => void;
  onVegOnlyChange: (veg: boolean) => void;
  onResetFilters: () => void;
  onToggleShortlist: (id: string) => void;
}

export function ListingsSection({
  listings,
  totalCatalogCount,
  dataSource,
  isLoading,
  errorMessage,
  onRetry,
  shortlistIds,
  selectedCity,
  selectedRoomType,
  vegOnly,
  hasActiveFilters,
  onCityChange,
  onVegOnlyChange,
  onResetFilters,
  onToggleShortlist,
}: ListingsSectionProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const cityOptions = ["All cities", ...CITIES];

  useGsapMatchMedia(
    sectionRef,
    (mm, gsap) => {
      if (isLoading || errorMessage || listings.length === 0) return;

      mm.add(MOTION_MEDIA.anyMotion, () => {
        const masks = gsap.utils.toArray<HTMLElement>(".editorial-mask");
        for (const mask of masks) {
          gsap.fromTo(
            mask,
            { clipPath: "inset(10% 0% 0% 0%)" },
            {
              clipPath: "inset(0% 0% 0% 0%)",
              duration: 0.75,
              ease: "power3.out",
              scrollTrigger: {
                trigger: mask,
                start: "top 88%",
                once: true,
              },
            }
          );
        }

        gsap.from(".showcase-plate", {
          opacity: 0,
          y: 26,
          duration: 0.65,
          stagger: 0.08,
          ease: "power3.out",
          scrollTrigger: {
            trigger: ".showcase-stage",
            start: "top 84%",
            once: true,
          },
        });
      });
    },
    [listings.length, isLoading, errorMessage, selectedCity, vegOnly]
  );

  // Keep ScrollTrigger positions aligned after async catalog/filter changes and PageTransition settle.
  useEffect(() => {
    if (!isLoading) {
      const timer = window.setTimeout(() => {
        ScrollTrigger.refresh();
      }, 320);
      return () => window.clearTimeout(timer);
    }
  }, [isLoading, listings.length, selectedCity, vegOnly]);

  const firstBand = listings.slice(0, 3);
  const secondBand = listings.slice(3, 6);

  return (
    <section
      ref={sectionRef}
      id="listings"
      className="border-b border-line bg-card py-20 lg:py-28"
    >
      <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10 xl:px-14">
        {/* Editorial Chapter Header */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-7">
            <p className="font-mono text-[12px] tracking-[0.08em] text-ink-muted uppercase tabular-nums">
              03 — Selected Residences
            </p>
            <h2 className="mt-3 font-serif text-[clamp(2.25rem,4.6vw,3.85rem)] leading-[1.04] font-normal tracking-[-0.03em] text-ink">
              Featured monograph
            </h2>
            <p className="mt-3 max-w-[36rem] text-[15px] leading-[23px] text-ink-secondary">
              {dataSource === "fixtures"
                ? "Showing synthetic development fixtures. Use Browse all for sorting, rent range, gender, and amenity filters."
                : "Use Browse all for sorting, rent range, gender, and amenity filters."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-5 lg:col-span-5 lg:justify-end">
            {!isLoading && !errorMessage && (
              <span className="font-mono text-[12px] tracking-[0.04em] text-ink-muted uppercase tabular-nums">
                {listings.length} {listings.length === 1 ? "home" : "homes"} shown
                {selectedRoomType !== "all" ? ` · ${selectedRoomType}` : ""}
              </span>
            )}
            <Link
              to="/browse"
              className="group inline-flex h-10 cursor-pointer items-center gap-2 border border-line-strong bg-canvas px-4 text-[13px] font-medium text-ink transition-[background-color,border-color,color,transform] duration-200 hover:-translate-y-0.5 hover:border-accent hover:bg-accent hover:text-card active:translate-y-0 active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none"
            >
              <span>Browse full index</span>
              <ArrowRight
                size={14}
                strokeWidth={1.6}
                className="transition-transform duration-200 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </Link>
          </div>
        </div>

        {/* Hairline Filter Rail */}
        <div className="mt-10 flex flex-col gap-3 border-y border-line py-3.5 lg:flex-row lg:items-center lg:justify-between">
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Filter by city"
          >
            {cityOptions.map((city) => {
              const active = selectedCity === city;
              return (
                <button
                  key={city}
                  type="button"
                  onClick={() => onCityChange(city)}
                  aria-pressed={active}
                  className={`h-8 cursor-pointer border px-3 text-[13px] transition-colors duration-150 ${
                    active
                      ? "border-accent bg-accent font-medium text-card"
                      : "border-transparent bg-transparent text-ink-secondary hover:bg-raised hover:text-ink"
                  }`}
                >
                  {city}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-ink-secondary">
              <input
                type="checkbox"
                checked={vegOnly}
                onChange={(e) => onVegOnlyChange(e.target.checked)}
                className="h-4 w-4 accent-accent"
              />
              <span>Vegetarian meals only</span>
            </label>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={onResetFilters}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 px-2 text-[13px] text-ink-secondary transition-colors hover:bg-raised hover:text-ink"
              >
                <RotateCcw size={14} strokeWidth={1.5} aria-hidden="true" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        {/* Asymmetric Monograph Showcase */}
        <div className="showcase-stage mt-10">
          {isLoading ? (
            <ListingGridSkeleton count={6} />
          ) : errorMessage ? (
            <DataErrorState
              title="Unable to load residences"
              message={errorMessage}
              onRetry={onRetry}
            />
          ) : listings.length > 0 ? (
            <div className="space-y-8 lg:space-y-12">
              {/* Row 1: Oversized Anchor + 2 Stacked Horizontal Spreads */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                {firstBand[0] && (
                  <div
                    className={`showcase-plate ${
                      firstBand.length === 1 ? "lg:col-span-9" : "lg:col-span-7"
                    }`}
                  >
                    <ListingCard
                      variant="anchor"
                      listing={firstBand[0]}
                      isShortlisted={shortlistIds.includes(firstBand[0].id)}
                      onToggleShortlist={onToggleShortlist}
                    />
                  </div>
                )}

                {firstBand.length > 1 && (
                  <div className="flex flex-col gap-6 lg:col-span-5">
                    {firstBand.slice(1).map((listing) => (
                      <div key={listing.id} className="showcase-plate flex-1">
                        <ListingCard
                          variant="spread"
                          listing={listing}
                          isShortlisted={shortlistIds.includes(listing.id)}
                          onToggleShortlist={onToggleShortlist}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Row 2: Reversed Composition (Spread Stack Left + Anchor Right) */}
              {secondBand.length > 0 && (
                <div className="grid grid-cols-1 gap-6 border-t border-line pt-8 lg:grid-cols-12 lg:pt-12">
                  {secondBand.length >= 2 && (
                    <div className="flex flex-col gap-6 lg:col-span-6">
                      {secondBand.slice(0, 2).map((listing) => (
                        <div key={listing.id} className="showcase-plate flex-1">
                          <ListingCard
                            variant="ledger"
                            listing={listing}
                            isShortlisted={shortlistIds.includes(listing.id)}
                            onToggleShortlist={onToggleShortlist}
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  {secondBand[2] ? (
                    <div className="showcase-plate lg:col-span-6">
                      <ListingCard
                        variant="anchor"
                        listing={secondBand[2]}
                        isShortlisted={shortlistIds.includes(secondBand[2].id)}
                        onToggleShortlist={onToggleShortlist}
                      />
                    </div>
                  ) : (
                    secondBand.length === 1 && (
                      <div className="showcase-plate lg:col-span-8">
                        <ListingCard
                          variant="spread"
                          listing={secondBand[0]}
                          isShortlisted={shortlistIds.includes(secondBand[0].id)}
                          onToggleShortlist={onToggleShortlist}
                        />
                      </div>
                    )
                  )}
                </div>
              )}
            </div>
          ) : totalCatalogCount === 0 ? (
            <div className="border border-line bg-canvas px-6 py-16 text-center">
              <div className="mx-auto inline-flex h-11 w-11 items-center justify-center border border-line bg-raised text-ink-muted">
                <Building2 size={20} strokeWidth={1.5} aria-hidden="true" />
              </div>
              <p className="mt-4 text-[16px] font-medium text-ink">
                No residences listed yet
              </p>
              <p className="mt-2 text-[14px] text-ink-secondary">
                Once PG listings are added to the backend, they will appear
                here.
              </p>
            </div>
          ) : (
            <div className="border border-line bg-canvas px-6 py-16 text-center">
              <div className="mx-auto inline-flex h-11 w-11 items-center justify-center border border-line bg-raised text-ink-muted">
                <SearchX size={20} strokeWidth={1.5} aria-hidden="true" />
              </div>
              <p className="mt-4 text-[16px] font-medium text-ink">
                No residences match these filters
              </p>
              <p className="mt-2 text-[14px] text-ink-secondary">
                Try raising the monthly budget or selecting all cities.
              </p>
              <button
                type="button"
                onClick={onResetFilters}
                className="mt-5 inline-flex h-10 cursor-pointer items-center justify-center border border-line-strong bg-card px-5 text-[14px] font-medium text-ink transition-[background-color,transform] duration-150 hover:bg-raised active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none"
              >
                Clear filters
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
