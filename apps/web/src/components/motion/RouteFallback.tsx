export function RouteFallback() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading page"
      className="relative min-h-[60vh] bg-canvas"
    >
      <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
        <div className="skeleton-shimmer h-3 w-28 rounded-[4px]" />
        <div className="skeleton-shimmer mt-4 h-12 w-2/3 max-w-[520px] rounded-[8px]" />
        <div className="skeleton-shimmer mt-3 h-5 w-1/2 max-w-[380px] rounded-[4px]" />
        <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }, (_, idx) => (
            <div
              key={idx}
              className="skeleton-shimmer aspect-[4/3] w-full rounded-[12px] border border-line"
            />
          ))}
        </div>
      </div>
    </div>
  );
}

