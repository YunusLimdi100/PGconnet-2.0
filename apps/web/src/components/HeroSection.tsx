import { useRef } from "react";
import { ArrowRight, ArrowUpRight, MapPin, Search } from "lucide-react";
import { Link } from "react-router-dom";
import {
  CITIES,
  ROOM_TYPE_LABELS,
  formatMonthlyRent,
  type AvailabilityStatus,
  type PgListing,
  type RoomType,
} from "../data/listings";
import { DataErrorState, HeroCardSkeleton } from "./DataStates";
import { ListingImage } from "./ListingImage";
import { MOTION_MEDIA, useGsapMatchMedia } from "./motion/gsapSetup";

interface HeroSectionProps {
  heroListing: PgListing | null;
  totalCatalogCount: number;
  isLoading: boolean;
  errorMessage: string | null;
  onRetry: () => void;
  selectedCity: string;
  selectedRoomType: RoomType | "all";
  maxBudget: number;
  searchQuery: string;
  onCityChange: (city: string) => void;
  onRoomTypeChange: (type: RoomType | "all") => void;
  onMaxBudgetChange: (budget: number) => void;
  onSearchQueryChange: (q: string) => void;
  onSelectQuickCity: (city: string) => void;
  onSubmitSearch: () => void;
}

const QUICK_CITIES = ["Mumbai", "Pune", "Bengaluru", "Hyderabad", "New Delhi"];

const AVAILABILITY_DOT: Record<AvailabilityStatus, string> = {
  available: "bg-success",
  upcoming: "bg-warning",
  waitlist: "bg-ink-muted",
  unknown: "bg-ink-muted",
};

export function HeroSection({
  heroListing,
  totalCatalogCount,
  isLoading,
  errorMessage,
  onRetry,
  selectedCity,
  selectedRoomType,
  maxBudget,
  searchQuery,
  onCityChange,
  onRoomTypeChange,
  onMaxBudgetChange,
  onSearchQueryChange,
  onSelectQuickCity,
  onSubmitSearch,
}: HeroSectionProps) {
  const sectionRef = useRef<HTMLElement>(null);

  // Mount-only entrance & scroll parallax for headline column (never replays on data load).
  useGsapMatchMedia(sectionRef, (mm, gsap) => {
    mm.add(MOTION_MEDIA.anyMotion, () => {
      const tl = gsap.timeline({ defaults: { ease: "power4.out" } });
      tl.from(".manifesto-hero-line", {
        y: 44,
        opacity: 0,
        duration: 0.85,
        stagger: 0.09,
      }).from(
        ".manifesto-hero-fade",
        {
          y: 22,
          opacity: 0,
          duration: 0.65,
          stagger: 0.08,
        },
        "-=0.48"
      );
    });

    mm.add(MOTION_MEDIA.desktopMotion, () => {
      gsap.to(".manifesto-hero-title-group", {
        y: -36,
        ease: "none",
        scrollTrigger: {
          trigger: sectionRef.current,
          start: "top top",
          end: "bottom top",
          scrub: 0.5,
        },
      });
    });
  }, []);

  // Image aperture reveal & scrubbed parallax run once the hero photo is mounted.
  useGsapMatchMedia(
    sectionRef,
    (mm, gsap) => {
      if (isLoading || !heroListing) return;

      mm.add(MOTION_MEDIA.anyMotion, () => {
        gsap.fromTo(
          ".manifesto-hero-frame",
          { clipPath: "inset(10% 0% 0% 0%)", opacity: 0.35 },
          {
            clipPath: "inset(0% 0% 0% 0%)",
            opacity: 1,
            duration: 0.95,
            ease: "power3.out",
          }
        );
        gsap.from(".manifesto-hero-media", {
          scale: 1.09,
          duration: 1.2,
          ease: "power3.out",
        });
      });

      mm.add(MOTION_MEDIA.desktopMotion, () => {
        gsap.to(".manifesto-hero-media", {
          yPercent: 10,
          ease: "none",
          scrollTrigger: {
            trigger: sectionRef.current,
            start: "top top",
            end: "bottom top",
            scrub: 0.5,
          },
        });
      });
    },
    [heroListing?.id, isLoading]
  );

  const heroLocation = heroListing
    ? [heroListing.city, heroListing.neighborhood].filter(Boolean).join(" · ")
    : "";

  return (
    <section
      ref={sectionRef}
      id="top"
      className="relative -mt-16 min-h-[calc(100svh)] overflow-x-clip border-b border-line bg-canvas pt-20 lg:flex lg:items-center lg:pt-24 lg:pb-12"
    >
      {/* Subtle architectural background frame rule */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 hidden w-14 border-r border-line xl:flex xl:flex-col xl:items-center xl:justify-between xl:py-24"
      >
        <span className="origin-center -rotate-90 font-mono text-[11px] tracking-[0.14em] whitespace-nowrap text-ink-muted uppercase tabular-nums">
          01 — Index
        </span>
        <span className="origin-center -rotate-90 font-mono text-[11px] tracking-[0.14em] whitespace-nowrap text-ink-muted uppercase tabular-nums">
          {isLoading
            ? "Loading"
            : totalCatalogCount > 0
              ? `${totalCatalogCount} Listed`
              : "Catalog"}
        </span>
      </div>

      <div className="relative mx-auto w-full max-w-[1440px] px-4 pb-12 sm:px-6 lg:px-10 lg:pb-0 xl:pr-14 xl:pl-24">
        <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-6">
          {/* Left: Oversized Newsreader Manifesto overlapping cleanly toward frame */}
          <div className="relative z-10 lg:col-span-6 xl:col-span-6">
            <div className="manifesto-hero-title-group">
              <p className="manifesto-hero-fade mb-5 inline-flex items-center gap-2 font-mono text-[12px] tracking-[0.08em] text-accent uppercase tabular-nums">
                <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
                <span>PGConnect · Indian Cities</span>
              </p>

              <h1 className="font-serif text-[clamp(2.9rem,7.2vw,6.25rem)] leading-[0.95] font-normal tracking-[-0.035em] text-ink">
                <span className="manifesto-hero-line block">Rooms near</span>
                <span className="manifesto-hero-line block italic text-accent">
                  campus,
                </span>
                <span className="manifesto-hero-line block">listed plainly.</span>
              </h1>

              <p className="manifesto-hero-fade mt-6 max-w-[33rem] text-[16px] leading-[26px] text-ink-secondary sm:text-[18px] sm:leading-[28px]">
                Discover and compare paying-guest homes across Indian cities
                with monthly rent, deposit terms, meal details, and house rules
                visible before you visit.
              </p>
            </div>

            {/* Floating Search Command Bar — exact existing controls only */}
            <form
              id="search"
              onSubmit={(e) => {
                e.preventDefault();
                onSubmitSearch();
              }}
              aria-label="Search PG accommodations"
              className="manifesto-hero-fade mt-8 border border-line-strong bg-card p-2 shadow-[0_18px_40px_-16px_rgba(23,32,51,0.14)] lg:-mr-24 xl:-mr-36"
            >
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                <div className="relative sm:col-span-6 lg:col-span-5">
                  <label htmlFor="hero-search-query" className="sr-only">
                    Neighborhood, college, or PG name
                  </label>
                  <Search
                    size={16}
                    strokeWidth={1.5}
                    className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-muted"
                    aria-hidden="true"
                  />
                  <input
                    id="hero-search-query"
                    type="text"
                    value={searchQuery}
                    onChange={(e) => onSearchQueryChange(e.target.value)}
                    placeholder="Area, college, or PG name"
                    className="h-11 w-full border border-line bg-raised pr-3 pl-9 text-[14px] text-ink placeholder:text-ink-muted transition-colors duration-150 focus:border-accent focus:bg-card focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label htmlFor="hero-city" className="sr-only">
                    City
                  </label>
                  <select
                    id="hero-city"
                    value={selectedCity}
                    onChange={(e) => onCityChange(e.target.value)}
                    className="h-11 w-full cursor-pointer border border-line bg-raised px-3 text-[14px] text-ink transition-colors duration-150 focus:border-accent focus:bg-card focus:outline-none"
                  >
                    <option value="All cities">All cities</option>
                    {CITIES.map((city) => (
                      <option key={city} value={city}>
                        {city}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3 lg:col-span-2">
                  <label htmlFor="hero-room-type" className="sr-only">
                    Room type
                  </label>
                  <select
                    id="hero-room-type"
                    value={selectedRoomType}
                    onChange={(e) =>
                      onRoomTypeChange(e.target.value as RoomType | "all")
                    }
                    className="h-11 w-full cursor-pointer border border-line bg-raised px-2.5 text-[14px] text-ink transition-colors duration-150 focus:border-accent focus:bg-card focus:outline-none"
                  >
                    <option value="all">All rooms</option>
                    <option value="single">Single</option>
                    <option value="double">Double</option>
                    <option value="triple">Triple</option>
                  </select>
                </div>

                <div className="sm:col-span-12 lg:col-span-2">
                  <button
                    type="submit"
                    className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap bg-accent px-4 text-[14px] font-medium text-card transition-[background-color,transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:bg-accent-hover hover:shadow-[0_10px_22px_-8px_rgba(24,72,216,0.5)] active:translate-y-0 active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none"
                  >
                    <span>Search</span>
                    <ArrowRight size={15} strokeWidth={1.6} aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line px-1 pt-2">
                <div className="flex items-center gap-2.5">
                  <label
                    htmlFor="hero-budget"
                    className="font-mono text-[11px] tracking-[0.04em] text-ink-muted uppercase"
                  >
                    Max rent
                  </label>
                  <select
                    id="hero-budget"
                    value={maxBudget}
                    onChange={(e) => onMaxBudgetChange(Number(e.target.value))}
                    className="h-8 cursor-pointer border border-line bg-canvas px-2 font-mono text-[12px] text-ink tabular-nums focus:border-accent focus:outline-none"
                  >
                    <option value={20000}>Any budget</option>
                    <option value={8000}>Up to ₹8,000</option>
                    <option value={10000}>Up to ₹10,000</option>
                    <option value={12000}>Up to ₹12,000</option>
                    <option value={15000}>Up to ₹15,000</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
                  {QUICK_CITIES.map((city) => (
                    <button
                      key={city}
                      type="button"
                      onClick={() => onSelectQuickCity(city)}
                      className="cursor-pointer text-ink-secondary underline decoration-line-strong underline-offset-4 transition-colors duration-150 hover:text-accent hover:decoration-accent"
                    >
                      {city}
                    </button>
                  ))}
                </div>
              </div>
            </form>
          </div>

          {/* Right: Large Offset Architectural Plate with Floating Dossier Plaque */}
          <div className="relative lg:col-span-6 xl:col-span-6">
            {isLoading ? (
              <HeroCardSkeleton />
            ) : errorMessage ? (
              <DataErrorState
                title="Featured listing unavailable"
                message={errorMessage}
                onRetry={onRetry}
              />
            ) : heroListing ? (
              <div className="manifesto-hero-frame relative border border-line-strong bg-card p-2 shadow-[0_24px_60px_-24px_rgba(23,32,51,0.22)]">
                <Link
                  to={`/pg/${encodeURIComponent(heroListing.id)}`}
                  aria-label={`View details for ${heroListing.title}`}
                  className="group relative block aspect-[4/3] overflow-hidden bg-raised"
                >
                  {/* Separate GSAP parallax wrapper from CSS hover-zoom to avoid transform conflicts */}
                  <div className="manifesto-hero-media h-full w-full will-change-transform">
                    <ListingImage
                      src={heroListing.image}
                      alt={heroListing.imageAlt}
                      width={800}
                      height={600}
                      loading="eager"
                      decoding="async"
                      fetchPriority="high"
                      className="h-full w-full object-cover object-center transition-transform duration-700 ease-[var(--ease-editorial)] group-hover:scale-[1.04] motion-reduce:transform-none motion-reduce:transition-none"
                      fallbackClassName="flex h-full w-full items-center justify-center text-[13px] text-ink-muted"
                    />
                  </div>
                  {/* Quiet subtle gradient for floating plaque legibility */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-ink/60 to-transparent"
                  />
                  <span className="absolute top-3 left-3 inline-flex items-center gap-2 border border-white/25 bg-ink/80 px-2.5 py-1 font-mono text-[11px] tracking-[0.05em] text-card uppercase tabular-nums backdrop-blur-sm">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${AVAILABILITY_DOT[heroListing.availability]}`}
                      aria-hidden="true"
                    />
                    {heroListing.code} · {heroListing.availableLabel}
                  </span>
                </Link>

                {/* Crisp floating ledger strip anchored below frame */}
                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line bg-card px-4 py-3.5 sm:px-5">
                  <div className="min-w-0">
                    <h2 className="truncate font-serif text-[20px] leading-[1.15] font-normal text-ink">
                      <Link
                        to={`/pg/${encodeURIComponent(heroListing.id)}`}
                        className="transition-colors hover:text-accent"
                      >
                        {heroListing.title}
                      </Link>
                    </h2>
                    <p className="mt-1 inline-flex items-center gap-1.5 text-[12px] text-ink-secondary">
                      <MapPin
                        size={12}
                        strokeWidth={1.5}
                        className="shrink-0 text-ink-muted"
                        aria-hidden="true"
                      />
                      <span className="truncate">
                        {heroLocation} · {ROOM_TYPE_LABELS[heroListing.roomType]}
                      </span>
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-4">
                    <div className="text-right">
                      <p className="font-mono text-[17px] leading-none font-medium text-success-text tabular-nums">
                        {formatMonthlyRent(heroListing.monthlyRent)}
                      </p>
                      <p className="mt-1 font-mono text-[11px] text-ink-muted">
                        {heroListing.isFixture ? "Dev fixture" : "Monthly rent"}
                      </p>
                    </div>
                    <Link
                      to={`/pg/${encodeURIComponent(heroListing.id)}`}
                      aria-label={`Open details for ${heroListing.title}`}
                      className="inline-flex h-10 w-10 items-center justify-center border border-line-strong bg-canvas text-ink transition-[background-color,border-color,color,transform] duration-200 hover:-translate-y-0.5 hover:border-accent hover:bg-accent hover:text-card active:translate-y-0 active:scale-95 motion-reduce:transform-none motion-reduce:transition-none"
                    >
                      <ArrowUpRight size={16} strokeWidth={1.6} aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              </div>
            ) : (
              <div className="border border-line bg-card px-6 py-16 text-center">
                <p className="font-serif text-[22px] text-ink">
                  No listings available yet
                </p>
                <p className="mt-2 text-[14px] text-ink-secondary">
                  Check back once PG residences are added to the catalog.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
