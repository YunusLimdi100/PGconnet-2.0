import { useMemo, useRef } from "react";
import { formatINR, type PgListing } from "../../data/listings";
import { MOTION_MEDIA, useGsapMatchMedia } from "../motion/gsapSetup";

interface ManifestoBandProps {
  listings: PgListing[];
  totalCatalogCount: number;
  isLoading: boolean;
}

/**
 * Full-bleed Deep Navy (#172033) editorial chapter between the Hero and the
 * Featured Residence Showcase. Displays only real statistics derived from the
 * currently loaded catalog — never fabricated numbers.
 */
export function ManifestoBand({
  listings,
  totalCatalogCount,
  isLoading,
}: ManifestoBandProps) {
  const sectionRef = useRef<HTMLElement>(null);

  const stats = useMemo(() => {
    const cityCount = new Set(listings.map((item) => item.city)).size;
    const validRents = listings
      .map((item) => item.monthlyRent)
      .filter((rent): rent is number => rent !== null && Number.isFinite(rent));
    const minRent = validRents.length > 0 ? Math.min(...validRents) : null;
    return {
      totalCount: totalCatalogCount > 0 ? totalCatalogCount : listings.length,
      cityCount,
      minRent,
    };
  }, [listings, totalCatalogCount]);

  useGsapMatchMedia(sectionRef, (mm, gsap) => {
    mm.add(MOTION_MEDIA.anyMotion, () => {
      gsap.from(".manifesto-word", {
        opacity: 0.2,
        y: 18,
        stagger: 0.06,
        duration: 0.7,
        ease: "power3.out",
        scrollTrigger: {
          trigger: ".manifesto-quote",
          start: "top 82%",
          end: "bottom 58%",
          scrub: 0.6,
        },
      });

      gsap.from(".manifesto-stat", {
        opacity: 0,
        y: 22,
        stagger: 0.1,
        duration: 0.65,
        ease: "power3.out",
        scrollTrigger: {
          trigger: ".manifesto-stats-row",
          start: "top 88%",
          once: true,
        },
      });
    });
  }, []);

  const words = [
    "Every",
    "paying-guest",
    "home",
    "should",
    "state",
    "its",
    "rent,",
    "rules,",
    "and",
    "limits",
    "before",
    "you",
    "ever",
    "book",
    "a",
    "visit.",
  ];

  return (
    <section
      ref={sectionRef}
      aria-labelledby="manifesto-heading"
      className="relative overflow-hidden bg-ink py-20 text-card sm:py-24 lg:py-32"
    >
      {/* Subtle architectural hairline background grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 mx-auto max-w-[1440px] border-x border-white/[0.06]"
      />

      <div className="relative mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10 xl:px-14">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-8">
          <div className="lg:col-span-3">
            <p className="font-mono text-[12px] tracking-[0.08em] text-white/65 uppercase tabular-nums">
              02 — Manifesto
            </p>
            <p className="mt-4 max-w-[20rem] text-[14px] leading-[22px] text-white/70">
              No buried maintenance fees, no unstated deposits, and no vague
              meal claims. Missing terms stay visibly marked as unspecified.
            </p>
          </div>

          <div className="lg:col-span-9">
            <h2
              id="manifesto-heading"
              className="manifesto-quote font-serif text-[clamp(2.15rem,5.2vw,4.5rem)] leading-[1.06] font-normal tracking-[-0.03em] text-card"
            >
              {words.map((word, idx) => (
                <span
                  key={`${word}-${idx}`}
                  className="manifesto-word mr-[0.24em] inline-block"
                >
                  {word}
                </span>
              ))}
            </h2>

            {/* Real catalog metrics strip — hidden values never fabricated */}
            <dl className="manifesto-stats-row mt-14 grid grid-cols-1 gap-8 border-t border-white/15 pt-8 sm:grid-cols-3">
              <div className="manifesto-stat">
                <dt className="font-mono text-[12px] tracking-[0.06em] text-white/65 uppercase">
                  Listed homes
                </dt>
                <dd className="mt-2 font-mono text-[32px] leading-none font-normal text-card tabular-nums sm:text-[40px]">
                  {isLoading ? "—" : stats.totalCount}
                </dd>
              </div>

              <div className="manifesto-stat">
                <dt className="font-mono text-[12px] tracking-[0.06em] text-white/65 uppercase">
                  Active cities
                </dt>
                <dd className="mt-2 font-mono text-[32px] leading-none font-normal text-card tabular-nums sm:text-[40px]">
                  {isLoading ? "—" : stats.cityCount}
                </dd>
              </div>

              <div className="manifesto-stat">
                <dt className="font-mono text-[12px] tracking-[0.06em] text-white/65 uppercase">
                  Lowest listed rent
                </dt>
                <dd className="mt-2 font-mono text-[32px] leading-none font-normal text-[#6ee7b7] tabular-nums sm:text-[40px]">
                  {isLoading || stats.minRent === null
                    ? "—"
                    : formatINR(stats.minRent)}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </div>
    </section>
  );
}

