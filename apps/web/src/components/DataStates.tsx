import { AlertCircle, Info, RotateCw } from "lucide-react";

interface DataErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}

export function DataErrorState({
  title = "Unable to load listings",
  message,
  onRetry,
  retryLabel = "Retry",
}: DataErrorStateProps) {
  return (
    <div
      role="alert"
      className="rounded-[12px] border border-line-strong bg-card px-6 py-10 text-center"
    >
      <div className="mx-auto inline-flex h-10 w-10 items-center justify-center rounded-[8px] border border-line bg-raised text-danger-text">
        <AlertCircle size={18} strokeWidth={1.5} aria-hidden="true" />
      </div>
      <h3 className="mt-4 text-[16px] font-medium text-ink">{title}</h3>
      <p className="mx-auto mt-2 max-w-[30rem] text-[14px] leading-[21px] text-ink-secondary">
        {message}
      </p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-5 inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-[8px] bg-accent px-5 text-[14px] font-medium text-card transition-[background-color,transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:bg-accent-hover hover:shadow-[0_8px_18px_-6px_rgba(24,72,216,0.45)] active:translate-y-0 active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none"
        >
          <RotateCw size={15} strokeWidth={1.5} aria-hidden="true" />
          <span>{retryLabel}</span>
        </button>
      )}
    </div>
  );
}

export function FixtureModeBanner() {
  return (
    <div
      role="status"
      className="border-b border-line bg-raised px-4 py-2 text-center text-[13px] text-ink-secondary"
    >
      <span className="inline-flex items-center justify-center gap-2">
        <Info
          size={14}
          strokeWidth={1.5}
          className="shrink-0 text-indigo-text"
          aria-hidden="true"
        />
        <span>
          Development fixture mode (<code className="font-mono text-[12px]">VITE_DATA_SOURCE=fixtures</code>) — showing synthetic sample data, not live backend records.
        </span>
      </span>
    </div>
  );
}

export function ListingGridSkeleton({
  count = 6,
  columnsClass = "grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3",
}: {
  count?: number;
  columnsClass?: string;
}) {
  return (
    <div
      aria-busy="true"
      aria-label="Loading listings"
      className={`grid ${columnsClass}`}
    >
      {Array.from({ length: count }, (_, idx) => (
        <div
          key={idx}
          className="flex flex-col rounded-[12px] border border-line bg-card p-2"
        >
          <div className="skeleton-shimmer aspect-[4/3] w-full rounded-[8px]" />
          <div className="space-y-3 p-3">
            <div className="flex justify-between border-b border-line pb-2">
              <div className="skeleton-shimmer h-3.5 w-24 rounded-[4px]" />
              <div className="skeleton-shimmer h-3.5 w-20 rounded-[4px]" />
            </div>
            <div className="skeleton-shimmer h-5 w-3/4 rounded-[4px]" />
            <div className="skeleton-shimmer h-4 w-1/2 rounded-[4px]" />
            <div className="skeleton-shimmer h-4 w-2/3 rounded-[4px]" />
            <div className="flex gap-1.5 pt-1">
              <div className="skeleton-shimmer h-5 w-14 rounded-[5px]" />
              <div className="skeleton-shimmer h-5 w-12 rounded-[5px]" />
              <div className="skeleton-shimmer h-5 w-14 rounded-[5px]" />
            </div>
            <div className="flex items-end justify-between border-t border-line pt-3">
              <div className="space-y-1.5">
                <div className="skeleton-shimmer h-5 w-24 rounded-[4px]" />
                <div className="skeleton-shimmer h-3 w-16 rounded-[4px]" />
              </div>
              <div className="skeleton-shimmer h-8 w-24 rounded-[6px]" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function HeroCardSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading featured residence"
      className="rounded-[16px] border border-line-strong bg-card p-2"
    >
      <div className="skeleton-shimmer aspect-[4/3] w-full rounded-[8px]" />
      <div className="space-y-3 p-4">
        <div className="flex justify-between border-b border-line pb-3">
          <div className="skeleton-shimmer h-3.5 w-36 rounded-[4px]" />
          <div className="skeleton-shimmer h-3.5 w-20 rounded-[4px]" />
        </div>
        <div className="skeleton-shimmer h-5 w-2/3 rounded-[4px]" />
        <div className="skeleton-shimmer h-4 w-1/2 rounded-[4px]" />
        <div className="space-y-2 border-t border-line pt-4">
          <div className="skeleton-shimmer h-4 w-full rounded-[4px]" />
          <div className="skeleton-shimmer h-4 w-full rounded-[4px]" />
          <div className="skeleton-shimmer h-4 w-full rounded-[4px]" />
        </div>
      </div>
    </div>
  );
}

export function DetailPageSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading residence details"
      className="mx-auto max-w-[1280px] px-4 py-8 sm:px-6 lg:px-8 lg:py-12"
    >
      <div className="skeleton-shimmer h-4 w-56 rounded-[4px]" />
      <div className="mt-6 border-b border-line pb-6">
        <div className="skeleton-shimmer h-4 w-32 rounded-[4px]" />
        <div className="skeleton-shimmer mt-3 h-10 w-2/3 max-w-[420px] rounded-[6px]" />
        <div className="skeleton-shimmer mt-3 h-4 w-48 rounded-[4px]" />
      </div>
      <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-8">
          <div className="skeleton-shimmer aspect-[4/3] w-full rounded-[12px] border border-line" />
          <div className="skeleton-shimmer h-32 w-full rounded-[12px] border border-line" />
        </div>
        <div className="lg:col-span-4">
          <div className="skeleton-shimmer h-72 w-full rounded-[12px] border border-line" />
        </div>
      </div>
    </div>
  );
}

