import { useMemo, useRef } from "react";
import { ArrowUpRight } from "lucide-react";
import { CITIES, type PgListing } from "../../data/listings";
import { MOTION_MEDIA, useGsapMatchMedia } from "../motion/gsapSetup";

interface CityAtlasSectionProps {
  listings: PgListing[];
  isLoading: boolean;
  onSelectQuickCity: (city: string) => void;
}

/**
 * Editorial City Atlas using only the existing supported `CITIES` list and
 * real per-city counts from the loaded catalog.
 */
export function CityAtlasSection({
  listings,
  isLoading,
  onSelectQuickCity,
}: CityAtlasSectionProps) {
  const sectionRef = useRef<HTMLElement>(null);

  const cityCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of listings) {
      counts.set(item.city, (counts.get(item.city) ?? 0) + 1);
    }
    return counts;
  }, [listings]);

  useGsapMatchMedia(sectionRef, (mm, gsap) => {
    mm.add(MOTION_MEDIA.anyMotion, () => {
      gsap.from(".city-atlas-row", {
        opacity: 0,
        y: 20,
        stagger: 0.06,
        duration: 0.55,
        ease: "power3.out",
        scrollTrigger: {
          trigger: ".city-atlas-list",
          start: "top 86%",
          once: true,
        },
      });
    });
  }, []);

  return (
    <section
      ref={sectionRef}
      aria-labelledby="city-atlas-heading"
      className="border-b border-line bg-canvas py-20 lg:py-28"
    >
      <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10 xl:px-14">
        <div className="grid grid-cols-1 gap-8 pb-10 lg:grid-cols-12 lg:items-end lg:pb-14">
          <div className="lg:col-span-4">
            <p className="font-mono text-[12px] tracking-[0.08em] text-ink-muted uppercase tabular-nums">
              05 — City Atlas
            </p>
            <h2
              id="city-atlas-heading"
              className="mt-3 font-serif text-[clamp(2.25rem,4.4vw,3.5rem)] leading-[1.06] font-normal tracking-[-0.025em] text-ink"
            >
              Jump directly by city
            </h2>
          </div>
          <p className="max-w-[30rem] text-[15px] leading-[23px] text-ink-secondary lg:col-span-5 lg:col-start-8">
            Select a city below to open the full filterable directory scoped to
            that location.
          </p>
        </div>

        <ul className="city-atlas-list border-t border-line-strong">
          {CITIES.map((city, idx) => {
            const count = cityCounts.get(city) ?? 0;
            return (
              <li
                key={city}
                className="city-atlas-row border-b border-line transition-colors duration-200 hover:border-accent/40"
              >
                <button
                  type="button"
                  onClick={() => onSelectQuickCity(city)}
                  className="group flex w-full cursor-pointer items-center justify-between gap-4 py-5 text-left transition-colors duration-200 sm:py-6 lg:py-7"
                >
                  <div className="flex min-w-0 items-baseline gap-4 sm:gap-8">
                    <span className="shrink-0 font-mono text-[12px] text-ink-muted tabular-nums">
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <span className="truncate font-serif text-[clamp(2rem,4.8vw,4rem)] leading-[1.05] font-normal tracking-[-0.03em] text-ink transition-[color,transform] duration-300 ease-[var(--ease-spring)] group-hover:translate-x-2 group-hover:text-accent motion-reduce:transform-none">
                      {city}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-4 sm:gap-6">
                    <span className="hidden font-mono text-[12px] text-ink-muted tabular-nums sm:inline">
                      {isLoading
                        ? "—"
                        : count > 0
                          ? `${count} ${count === 1 ? "home" : "homes"}`
                          : "Browse"}
                    </span>
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-line-strong text-ink transition-[background-color,border-color,color,transform] duration-200 group-hover:rotate-45 group-hover:border-accent group-hover:bg-accent group-hover:text-card motion-reduce:transform-none">
                      <ArrowUpRight size={18} strokeWidth={1.5} aria-hidden="true" />
                    </span>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

