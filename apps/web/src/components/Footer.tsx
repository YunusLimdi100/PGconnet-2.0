import { Link } from "react-router-dom";
import { useInView } from "../hooks/useInView";
import { BrandSymbol } from "./BrandMark";

interface FooterProps {
  onSelectQuickCity: (city: string) => void;
}

const FOOTER_CITIES = ["Mumbai", "Pune", "Bengaluru", "Hyderabad", "New Delhi"];

export function Footer({ onSelectQuickCity }: FooterProps) {
  const { ref: footerRef, isVisible } = useInView<HTMLElement>({
    threshold: 0.05,
    rootMargin: "0px 0px -10px 0px",
  });

  return (
    <footer
      ref={footerRef}
      className="border-t border-white/10 bg-ink py-14 text-card lg:py-20"
    >
      <div
        className={`reveal-section mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8 ${isVisible ? "is-visible" : ""
          }`}
      >
        {/* Editorial closing statement grounded in existing tagline */}
        <div className="border-b border-white/10 pb-10 lg:pb-14">
          <Link
            to="/"
            aria-label="PGConnect home"
            className="inline-flex items-center gap-2.5 text-card transition-opacity duration-150 hover:opacity-80"
          >
            <BrandSymbol variant="white" size={28} />
            <span className="text-[18px] leading-none font-semibold tracking-[-0.025em]">
              PGConnect
            </span>
          </Link>
          <p className="mt-6 max-w-[18ch] font-serif text-[32px] leading-[1.08] font-normal tracking-[-0.025em] text-card sm:text-[42px] lg:text-[52px]">
            Rooms listed plainly across Indian cities.
          </p>
        </div>

        {/* Hairline 3-column navigation foundation */}
        <div className="mt-10 grid grid-cols-1 gap-10 md:grid-cols-12">
          <div className="md:col-span-5">
            <p className="max-w-[24rem] text-[14px] leading-[22px] text-white/75">
              Paying-guest discovery built around plain pricing, neighborhood
              context, and calm comparison.
            </p>
          </div>

          <div className="md:col-span-3">
            <h3 className="font-mono text-[12px] tracking-[0.06em] text-white/65 uppercase">
              Explore
            </h3>
            <ul className="mt-4 space-y-2.5 text-[14px] text-white/80">
              <li>
                <Link
                  to="/browse"
                  className="transition-colors hover:text-card"
                >
                  Browse listings
                </Link>
              </li>
              <li>
                <a
                  href="/#how-it-works"
                  className="transition-colors hover:text-card"
                >
                  How it works
                </a>
              </li>
              <li>
                <a href="/#search" className="transition-colors hover:text-card">
                  Search rooms
                </a>
              </li>
              <li>
                <Link
                  to="/register?type=provider"
                  className="transition-colors hover:text-card"
                >
                  List your PG
                </Link>
              </li>
            </ul>
          </div>

          <div className="md:col-span-4">
            <h3 className="font-mono text-[12px] tracking-[0.06em] text-white/65 uppercase">
              Cities
            </h3>
            <ul className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2.5 text-[14px] text-white/80">
              {FOOTER_CITIES.map((city) => (
                <li key={city}>
                  <button
                    type="button"
                    onClick={() => onSelectQuickCity(city)}
                    className="cursor-pointer transition-colors hover:text-card"
                  >
                    {city}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-col gap-2 border-t border-white/10 pt-6 text-[13px] text-white/65 sm:flex-row sm:items-center sm:justify-between">
          <span>© 2026 PGConnect</span>
          <span className="font-mono text-[12px]">PGConnect 2.0</span>
        </div>
      </div>
    </footer>
  );
}
