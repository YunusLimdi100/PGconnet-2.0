import { motion } from "motion/react";
import { ArrowLeft, ArrowRight } from "lucide-react";

interface PaginationBarProps {
  page: number;
  totalPages: number;
  total: number;
  startIndex: number;
  endIndex: number;
  onPageChange: (page: number) => void;
}

export function PaginationBar({
  page,
  totalPages,
  total,
  startIndex,
  endIndex,
  onPageChange,
}: PaginationBarProps) {
  if (total === 0) return null;

  const pages = Array.from({ length: totalPages }, (_, idx) => idx + 1);
  const canPrev = page > 1;
  const canNext = page < totalPages;

  return (
    <div className="mt-14 border-t border-line-strong pt-8 lg:mt-20">
      <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[11px] tracking-[0.08em] text-ink-muted uppercase tabular-nums">
            Index Pagination
          </p>
          <p className="mt-1 font-mono text-[13px] text-ink-secondary tabular-nums">
            Showing {startIndex}–{endIndex} of {total}
          </p>
        </div>

        <nav
          aria-label="Pagination"
          className="flex flex-wrap items-center gap-4 sm:gap-6"
        >
          <button
            type="button"
            onClick={() => onPageChange(page - 1)}
            disabled={!canPrev}
            aria-label="Previous page"
            className="inline-flex h-10 cursor-pointer items-center gap-2 border border-line-strong bg-card px-3.5 text-[13px] font-medium text-ink transition-[color,background-color,border-color,transform] duration-150 hover:border-accent hover:text-accent active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-line-strong disabled:hover:text-ink disabled:active:scale-100 motion-reduce:transform-none motion-reduce:transition-none"
          >
            <ArrowLeft size={14} strokeWidth={1.6} aria-hidden="true" />
            <span>Prev</span>
          </button>

          <div className="flex items-center gap-1 sm:gap-2">
            {pages.map((num) => {
              const active = num === page;
              return (
                <button
                  key={num}
                  type="button"
                  onClick={() => onPageChange(num)}
                  aria-current={active ? "page" : undefined}
                  aria-label={`Page ${num}`}
                  className={`relative inline-flex h-11 min-w-10 cursor-pointer items-center justify-center px-2 font-serif text-[26px] leading-none tabular-nums transition-colors duration-150 sm:text-[32px] ${
                    active
                      ? "text-accent"
                      : "text-ink-muted hover:text-ink"
                  }`}
                >
                  <span>{String(num).padStart(2, "0")}</span>
                  {active && (
                    <motion.span
                      layoutId="browse-page-indicator"
                      transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
                      aria-hidden="true"
                      className="absolute right-1 bottom-0 left-1 h-[2px] bg-accent"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => onPageChange(page + 1)}
            disabled={!canNext}
            aria-label="Next page"
            className="inline-flex h-10 cursor-pointer items-center gap-2 border border-line-strong bg-card px-3.5 text-[13px] font-medium text-ink transition-[color,background-color,border-color,transform] duration-150 hover:border-accent hover:text-accent active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-line-strong disabled:hover:text-ink disabled:active:scale-100 motion-reduce:transform-none motion-reduce:transition-none"
          >
            <span>Next</span>
            <ArrowRight size={14} strokeWidth={1.6} aria-hidden="true" />
          </button>
        </nav>
      </div>
    </div>
  );
}
