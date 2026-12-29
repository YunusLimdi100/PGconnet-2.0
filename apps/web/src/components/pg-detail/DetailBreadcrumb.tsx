import { ArrowLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";

interface DetailBreadcrumbProps {
  city: string;
  title: string;
  backTo: string;
  variant?: "light" | "overlay";
}

export function DetailBreadcrumb({
  city,
  title,
  backTo,
  variant = "light",
}: DetailBreadcrumbProps) {
  const cityHref = `/browse?city=${encodeURIComponent(city)}`;
  const isOverlay = variant === "overlay";

  const mutedText = isOverlay ? "text-white/75" : "text-ink-muted";
  const linkHover = isOverlay ? "hover:text-card" : "hover:text-ink";
  const currentText = isOverlay ? "text-card" : "text-ink";
  const backLinkClass = isOverlay
    ? "inline-flex w-fit cursor-pointer items-center gap-1.5 border border-white/25 bg-ink/55 px-3 py-1.5 font-mono text-[11px] tracking-[0.06em] text-card uppercase backdrop-blur-sm transition-colors hover:border-white/60 hover:bg-ink/75"
    : "inline-flex w-fit cursor-pointer items-center gap-1.5 text-[13px] font-medium text-accent transition-colors hover:text-accent-hover";

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <nav aria-label="Breadcrumb">
        <ol className={`flex flex-wrap items-center gap-1.5 font-mono text-[11px] tracking-[0.04em] uppercase ${mutedText}`}>
          <li>
            <Link to="/" className={`transition-colors ${linkHover}`}>
              Home
            </Link>
          </li>
          <li aria-hidden="true">
            <ChevronRight size={12} strokeWidth={1.5} />
          </li>
          <li>
            <Link to={backTo} className={`transition-colors ${linkHover}`}>
              Index
            </Link>
          </li>
          <li aria-hidden="true">
            <ChevronRight size={12} strokeWidth={1.5} />
          </li>
          <li>
            <Link to={cityHref} className={`transition-colors ${linkHover}`}>
              {city}
            </Link>
          </li>
          <li aria-hidden="true">
            <ChevronRight size={12} strokeWidth={1.5} />
          </li>
          <li
            aria-current="page"
            title={title}
            className={`min-w-0 max-w-[13rem] truncate font-medium sm:max-w-[22rem] md:max-w-[30rem] ${currentText}`}
          >
            {title}
          </li>
        </ol>
      </nav>

      <Link to={backTo} className={backLinkClass}>
        <ArrowLeft size={13} strokeWidth={1.6} aria-hidden="true" />
        <span>Back to index</span>
      </Link>
    </div>
  );
}
