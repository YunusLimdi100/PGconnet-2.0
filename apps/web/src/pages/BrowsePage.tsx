import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Building2, Info, SearchX, X } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { ActiveFilterChips } from "../components/browse/ActiveFilterChips";
import { BrowseFilters } from "../components/browse/BrowseFilters";
import { BrowseToolbar } from "../components/browse/BrowseToolbar";
import { PaginationBar } from "../components/browse/PaginationBar";
import { TiltPlate } from "../components/browse/TiltPlate";
import { DataErrorState, ListingGridSkeleton } from "../components/DataStates";
import { ListingCard } from "../components/ListingCard";
import { MOTION_MEDIA, ScrollTrigger, useGsapMatchMedia } from "../components/motion/gsapSetup";
import { getReadableErrorMessage, useListings } from "../context/ListingsContext";
import { useShortlist } from "../context/ShortlistContext";
import { getListings } from "../data/listingRepository";
import type { AmenityKey, PgListing } from "../data/listings";
import { useDialogA11y } from "../hooks/useDialogA11y";
import {
  DEFAULT_QUERY_STATE,
  PAGE_SIZE,
  buildListingSearchParams,
  countActiveFilters,
  filterSortPaginateListings,
  getClampedPage,
  parseListingQueryParams,
  resolveBrowsePaginationState,
  toV1ListingsQuery,
  type BrowseLoadStatus,
  type ListingQueryState,
  type PaginatedListingsResult,
} from "../utils/listingQuery";

const EMPTY_PAGINATED_RESULT: PaginatedListingsResult = {
  items: [],
  total: 0,
  page: 1,
  totalPages: 1,
  pageSize: PAGE_SIZE,
  startIndex: 0,
  endIndex: 0,
  hasRentRangeError: false,
};

const SEARCH_DEBOUNCE_MS = 250;

export function BrowsePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    listings,
    total: catalogTotal,
    dataSource,
    status: fixtureStatus,
    errorMessage: fixtureErrorMessage,
    retry: retryFixtures,
  } = useListings();
  const { shortlistIds, toggleShortlist } = useShortlist();
  const stageRef = useRef<HTMLDivElement>(null);

  const queryState = useMemo(
    () => parseListingQueryParams(searchParams),
    [searchParams]
  );
  const queryKey = useMemo(
    () => buildListingSearchParams(queryState).toString(),
    [queryState]
  );

  // Server-backed pagination/filter state tagged with the exact URL `queryKey`
  // that produced it so stale page-1 state can never bounce page=2 back to 1.
  const [apiState, setApiState] = useState<{
    key: string | null;
    status: BrowseLoadStatus;
    error: string | null;
    result: PaginatedListingsResult;
  }>({
    key: null,
    status: "loading",
    error: null,
    result: EMPTY_PAGINATED_RESULT,
  });
  const [apiReloadTick, setApiReloadTick] = useState(0);

  const hasRentRangeError =
    queryState.minRent !== null &&
    queryState.maxRent !== null &&
    queryState.minRent > queryState.maxRent;

  useEffect(() => {
    if (dataSource !== "api") return;
    if (hasRentRangeError) {
      setApiState({
        key: queryKey,
        status: "success",
        error: null,
        result: { ...EMPTY_PAGINATED_RESULT, hasRentRangeError: true },
      });
      return;
    }

    const controller = new AbortController();
    setApiState((prev) =>
      prev.key === queryKey && prev.status === "loading"
        ? prev
        : {
            key: queryKey,
            status: "loading",
            error: null,
            result: prev.result,
          }
    );

    getListings(toV1ListingsQuery(queryState, PAGE_SIZE), {
      signal: controller.signal,
    })
      .then((resp) => {
        if (controller.signal.aborted) return;
        const total = resp.total;
        const totalPages = Math.max(
          1,
          resp.totalPages || Math.ceil(total / PAGE_SIZE)
        );
        const startIndex = total === 0 ? 0 : (resp.page - 1) * PAGE_SIZE + 1;
        const endIndex =
          total === 0
            ? 0
            : Math.min(startIndex + resp.listings.length - 1, total);
        setApiState({
          key: queryKey,
          status: "success",
          error: null,
          result: {
            items: resp.listings,
            total,
            page: resp.page,
            totalPages,
            pageSize: PAGE_SIZE,
            startIndex,
            endIndex,
            hasRentRangeError: false,
          },
        });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err && typeof err === "object" && "kind" in err && err.kind === "aborted") {
          return;
        }
        setApiState({
          key: queryKey,
          status: "error",
          error: getReadableErrorMessage(err),
          result: EMPTY_PAGINATED_RESULT,
        });
      });

    return () => {
      controller.abort();
    };
  }, [dataSource, queryKey, queryState, hasRentRangeError, apiReloadTick]);

  const result = useMemo(
    () =>
      dataSource === "api"
        ? apiState.result
        : filterSortPaginateListings(listings, queryState, PAGE_SIZE),
    [dataSource, apiState.result, listings, queryState]
  );

  const paginationState = useMemo(
    () =>
      resolveBrowsePaginationState({
        dataSource,
        queryKey,
        apiStateKey: apiState.key,
        apiStatus: apiState.status,
        fixtureStatus,
        requestedPage: queryState.page,
        total: result.total,
        pageSize: PAGE_SIZE,
      }),
    [
      dataSource,
      queryKey,
      apiState.key,
      apiState.status,
      fixtureStatus,
      queryState.page,
      result.total,
    ]
  );

  const status = paginationState.status;
  const errorMessage =
    dataSource === "api"
      ? paginationState.isStale
        ? null
        : apiState.error
      : fixtureErrorMessage;
  const retry = useCallback(() => {
    if (dataSource === "api") {
      setApiState((prev) => ({
        key: queryKey,
        status: "loading",
        error: null,
        result: prev.result,
      }));
      setApiReloadTick((t) => t + 1);
    } else {
      retryFixtures();
    }
  }, [dataSource, queryKey, retryFixtures]);

  const isCatalogTruncated =
    dataSource === "fixtures" &&
    status === "success" &&
    catalogTotal > listings.length;

  // Local input mirrors URL `q` so typing feels instant while URL updates debounce.
  const [searchInput, setSearchInput] = useState(queryState.q);
  const [desktopFiltersOpen, setDesktopFiltersOpen] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const filterDrawerRef = useRef<HTMLDivElement>(null);
  const filterCloseRef = useRef<HTMLButtonElement>(null);

  useDialogA11y(
    mobileFiltersOpen,
    () => setMobileFiltersOpen(false),
    filterDrawerRef,
    filterCloseRef
  );

  // Sync local search input whenever URL `q` changes externally (Back/Forward/Clear all).
  useEffect(() => {
    setSearchInput(queryState.q);
  }, [queryState.q]);

  const applyState = useCallback(
    (next: ListingQueryState, options?: { replace?: boolean }) => {
      const params = buildListingSearchParams(next);
      setSearchParams(params, { replace: options?.replace ?? false });
    },
    [setSearchParams]
  );

  // Debounce search text writes to the URL (resetting to page 1).
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === queryState.q) return;

    const timer = window.setTimeout(() => {
      applyState({ ...queryState, q: trimmed, page: 1 }, { replace: true });
    }, SEARCH_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [searchInput, queryState, applyState]);

  const handleFilterPatch = useCallback(
    (patch: Partial<ListingQueryState>) => {
      applyState({ ...queryState, ...patch, page: 1 });
    },
    [queryState, applyState]
  );

  const handleToggleAmenity = useCallback(
    (amenity: AmenityKey) => {
      const exists = queryState.amenities.includes(amenity);
      const nextAmenities = exists
        ? queryState.amenities.filter((a) => a !== amenity)
        : [...queryState.amenities, amenity];
      applyState({ ...queryState, amenities: nextAmenities, page: 1 });
    },
    [queryState, applyState]
  );

  const handleClearAll = useCallback(() => {
    setSearchInput("");
    applyState({ ...DEFAULT_QUERY_STATE });
  }, [applyState]);

  const handlePageChange = useCallback(
    (nextPage: number) => {
      const clamped = getClampedPage(nextPage, result.total, PAGE_SIZE);
      if (clamped === queryState.page) return;
      applyState({ ...queryState, page: clamped });
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    [queryState, result.total, applyState]
  );

  const activeFilterCount = useMemo(
    () => countActiveFilters(queryState),
    [queryState]
  );

  const expandedFilterCount = useMemo(() => {
    let count = 0;
    if (queryState.minRent !== null && queryState.minRent > 0) count += 1;
    if (queryState.maxRent !== null && queryState.maxRent > 0) count += 1;
    if (queryState.gender !== "all") count += 1;
    if (queryState.veg) count += 1;
    count += queryState.amenities.length;
    return count;
  }, [queryState]);

  // Only normalize out-of-range page URLs AFTER the active query finishes
  // loading so clicking Next (page 2) never snaps back to stale page 1 state.
  useEffect(() => {
    if (paginationState.shouldNormalizePage) {
      applyState(
        { ...queryState, page: paginationState.clampedPage },
        { replace: true }
      );
    }
  }, [
    paginationState.shouldNormalizePage,
    paginationState.clampedPage,
    queryState,
    applyState,
  ]);

  // Subtle GSAP aperture reveal on index plates when page/sort/results change.
  useGsapMatchMedia(
    stageRef,
    (mm, gsap) => {
      if (status !== "success" || result.items.length === 0) return;

      mm.add(MOTION_MEDIA.anyMotion, () => {
        const masks = gsap.utils.toArray<HTMLElement>(".editorial-mask");
        for (const mask of masks) {
          gsap.fromTo(
            mask,
            { clipPath: "inset(8% 0% 0% 0%)" },
            {
              clipPath: "inset(0% 0% 0% 0%)",
              duration: 0.65,
              ease: "power3.out",
              scrollTrigger: {
                trigger: mask,
                start: "top 92%",
                once: true,
              },
            }
          );
        }
      });
    },
    [status, result.page, queryState.sort, result.items.length]
  );

  useEffect(() => {
    if (status === "success") {
      // Wait for Motion grid transition (~340 ms) before recalculating ScrollTrigger offsets.
      const timer = window.setTimeout(() => {
        ScrollTrigger.refresh();
      }, 360);
      return () => window.clearTimeout(timer);
    }
  }, [status, result.page, queryState.sort, result.items.length, desktopFiltersOpen]);

  const isLoading = status === "loading";
  const countLabel =
    isLoading || status === "error"
      ? "—"
      : result.total === 0
        ? "0 RESIDENCES"
        : `${result.startIndex}–${result.endIndex} OF ${result.total} ${result.total === 1 ? "RESIDENCE" : "RESIDENCES"}`;

  const renderCard = (
    item: PgListing,
    variant: "anchor" | "vertical" | "ledger",
    tilt: boolean
  ) => {
    const card = (
      <ListingCard
        variant={variant}
        listing={item}
        isShortlisted={shortlistIds.includes(item.id)}
        onToggleShortlist={toggleShortlist}
      />
    );
    return tilt ? <TiltPlate>{card}</TiltPlate> : card;
  };

  const row1 = result.items.slice(0, 2);
  const row2 = result.items.slice(2, 4);
  const row3 = result.items.slice(4, 6);

  return (
    <div className="bg-canvas">
      <div
        inert={mobileFiltersOpen}
        aria-hidden={mobileFiltersOpen || undefined}
      >
        {/* ── Architectural Index Header ── */}
        <section className="mx-auto max-w-[1440px] px-4 pt-10 pb-8 sm:px-6 lg:px-10 lg:pt-14 lg:pb-10 xl:px-14">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-end">
            <div className="lg:col-span-7">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] tracking-[0.1em] text-ink-muted uppercase tabular-nums">
                <span>Index · 01 — Directory</span>
                <span aria-hidden="true">/</span>
                <span>
                  {dataSource === "fixtures"
                    ? "Development fixtures"
                    : "Live API data"}
                </span>
                {queryState.city && (
                  <>
                    <span aria-hidden="true">/</span>
                    <span className="text-accent">{queryState.city}</span>
                  </>
                )}
              </div>

              <h1 className="mt-3 font-serif text-[clamp(3.25rem,8vw,6.75rem)] leading-[0.92] font-normal tracking-[-0.04em] text-ink">
                Index
              </h1>
            </div>

            <div className="flex flex-col gap-3 lg:col-span-5 lg:items-end lg:text-right">
              <p
                aria-live="polite"
                className="font-mono text-[13px] font-medium tracking-[0.06em] text-ink tabular-nums"
              >
                {countLabel}
              </p>
              <p className="max-w-[28rem] text-[15px] leading-[22px] text-ink-secondary">
                {queryState.q
                  ? `Showing matching residences for "${queryState.q}". Refine by room sharing, rent range, gender policy, or amenities.`
                  : "Browse every listed PG residence with transparent rent terms, dietary policy, and instant URL-synced filtering."}
              </p>
            </div>
          </div>
        </section>

        {/* ── Sticky Horizontal Editorial Filter Rail ── */}
        <BrowseToolbar
          searchInput={searchInput}
          state={queryState}
          hasRentRangeError={result.hasRentRangeError}
          activeFilterCount={activeFilterCount}
          expandedFilterCount={expandedFilterCount}
          desktopFiltersOpen={desktopFiltersOpen}
          onSearchChange={setSearchInput}
          onSearchClear={() => {
            setSearchInput("");
            handleFilterPatch({ q: "" });
          }}
          onPatch={handleFilterPatch}
          onToggleAmenity={handleToggleAmenity}
          onClearAll={handleClearAll}
          onToggleDesktopFilters={() => setDesktopFiltersOpen((v) => !v)}
          onOpenMobileFilters={() => setMobileFiltersOpen(true)}
        />

        {/* ── Main Magazine Spread Area ── */}
        <section
          ref={stageRef}
          aria-label="PG listings"
          className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-10 lg:py-12 xl:px-14"
        >
          <ActiveFilterChips
            state={queryState}
            onRemovePatch={(patch) => {
              if (patch.q !== undefined) setSearchInput(patch.q);
              handleFilterPatch(patch);
            }}
            onRemoveAmenity={handleToggleAmenity}
            onClearAll={handleClearAll}
          />

          {isCatalogTruncated && (
            <div
              role="status"
              aria-live="polite"
              className="mt-4 flex items-start gap-2 border border-line-strong bg-raised px-3.5 py-2.5 text-[13px] leading-[19px] text-ink-secondary"
            >
              <Info
                size={15}
                strokeWidth={1.5}
                className="mt-0.5 shrink-0 text-ink-muted"
                aria-hidden="true"
              />
              <span>
                Showing filters and results from the first {listings.length} of{" "}
                {catalogTotal} listings loaded. Listings beyond the current
                100-record limit are not included yet.
              </span>
            </div>
          )}

          {isLoading ? (
            <div className="mt-8">
              <ListingGridSkeleton
                count={PAGE_SIZE}
                columnsClass="grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3"
              />
            </div>
          ) : status === "error" ? (
            <div className="mt-10">
              <DataErrorState
                title="Unable to load listings"
                message={
                  errorMessage ??
                  "Could not reach the backend API. Please try again."
                }
                onRetry={retry}
              />
            </div>
          ) : result.items.length > 0 ? (
            <>
              <motion.div
                key={`${result.page}-${queryState.sort}-${queryState.city}-${queryState.type}`}
                initial={{ opacity: 0, y: 12 }}
                animate={{
                  opacity: 1,
                  y: 0,
                  transition: { duration: 0.34, ease: [0.16, 1, 0.3, 1] },
                }}
                className="mt-8 space-y-8 lg:space-y-12"
              >
                {/* Row 1: Wide Lead Spread + Tall Vertical Listing */}
                {row1.length > 0 && (
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                    <div
                      className={
                        row1.length === 1 ? "lg:col-span-9" : "lg:col-span-8"
                      }
                    >
                      {renderCard(row1[0], "anchor", true)}
                    </div>
                    {row1[1] && (
                      <div className="lg:col-span-4">
                        {renderCard(row1[1], "vertical", true)}
                      </div>
                    )}
                  </div>
                )}

                {/* Row 2: Two Asymmetric Image-Led Plates */}
                {row2.length > 0 && (
                  <div className="grid grid-cols-1 gap-6 border-t border-line pt-8 lg:grid-cols-12 lg:pt-12">
                    <div
                      className={
                        row2.length === 1 ? "lg:col-span-7" : "lg:col-span-5"
                      }
                    >
                      {renderCard(row2[0], "vertical", true)}
                    </div>
                    {row2[1] && (
                      <div className="lg:col-span-7">
                        {renderCard(row2[1], "anchor", true)}
                      </div>
                    )}
                  </div>
                )}

                {/* Row 3: Two Horizontal Architectural Ledger Strips */}
                {row3.length > 0 && (
                  <div className="grid grid-cols-1 gap-6 border-t border-line pt-8 lg:grid-cols-12 lg:pt-12">
                    {row3.map((item) => (
                      <div
                        key={item.id}
                        className={
                          row3.length === 1 ? "lg:col-span-8" : "lg:col-span-6"
                        }
                      >
                        {renderCard(item, "ledger", false)}
                      </div>
                    ))}
                  </div>
                )}
              </motion.div>

              <PaginationBar
                page={result.page}
                totalPages={result.totalPages}
                total={result.total}
                startIndex={result.startIndex}
                endIndex={result.endIndex}
                onPageChange={handlePageChange}
              />
            </>
          ) : (
            <div className="mt-10 border border-line bg-card px-6 py-20 text-center">
              <div className="mx-auto inline-flex h-11 w-11 items-center justify-center border border-line bg-raised text-ink-muted">
                {listings.length === 0 ? (
                  <Building2 size={20} strokeWidth={1.5} aria-hidden="true" />
                ) : (
                  <SearchX size={20} strokeWidth={1.5} aria-hidden="true" />
                )}
              </div>
              <p className="mt-4 font-serif text-[24px] text-ink">
                {listings.length === 0
                  ? "No residences available yet"
                  : "No residences match these filters"}
              </p>
              <p className="mx-auto mt-2 max-w-[28rem] text-[14px] leading-[22px] text-ink-secondary">
                {listings.length === 0
                  ? "Once listings are added to the backend catalog, they will appear here."
                  : "Try removing one or more amenities, widening your rent range, or clearing your search query."}
              </p>
              {listings.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="mt-6 inline-flex h-11 cursor-pointer items-center justify-center bg-accent px-6 text-[14px] font-medium text-card transition-[background-color,transform] duration-150 hover:bg-accent-hover active:scale-[0.97]"
                >
                  Clear all filters
                </button>
              )}
            </div>
          )}
        </section>
      </div>

      {/* ── Mobile / Tablet Filters Bottom-Sheet / Drawer ── */}
      <AnimatePresence>
        {mobileFiltersOpen && (
          <div className="fixed inset-0 z-50 flex items-end justify-end sm:items-stretch lg:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: { duration: 0.22 } }}
              exit={{
                opacity: 0,
                pointerEvents: "none",
                transition: { duration: 0.18 },
              }}
              onClick={() => setMobileFiltersOpen(false)}
              aria-hidden="true"
              className="fixed inset-0 bg-ink/40 backdrop-blur-[3px]"
            />

            <motion.div
              ref={filterDrawerRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-labelledby="mobile-filters-title"
              onClick={(e) => e.stopPropagation()}
              initial={{ y: "100%", x: 0 }}
              animate={{
                y: 0,
                x: 0,
                transition: { duration: 0.32, ease: [0.16, 1, 0.3, 1] },
              }}
              exit={{
                y: "100%",
                pointerEvents: "none",
                transition: { duration: 0.22, ease: [0.4, 0, 1, 1] },
              }}
              className="relative z-10 flex max-h-[88svh] w-full flex-col border-t border-line-strong bg-card outline-none sm:h-full sm:max-h-none sm:max-w-[400px] sm:border-t-0 sm:border-l"
              style={{ boxShadow: "0 -12px 40px rgba(23, 32, 51, 0.18)" }}
            >
              <div className="flex h-16 shrink-0 items-center justify-between border-b border-line px-5">
                <h2
                  id="mobile-filters-title"
                  className="font-serif text-[22px] font-normal text-ink"
                >
                  Filters
                </h2>
                <button
                  ref={filterCloseRef}
                  type="button"
                  onClick={() => setMobileFiltersOpen(false)}
                  aria-label="Close filters"
                  className="inline-flex h-10 w-10 cursor-pointer items-center justify-center border border-line text-ink-secondary transition-colors hover:bg-raised hover:text-ink active:scale-95"
                >
                  <X size={18} strokeWidth={1.5} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto overscroll-contain p-5">
                <BrowseFilters
                  idPrefix="mobile"
                  state={queryState}
                  hasRentRangeError={result.hasRentRangeError}
                  activeFilterCount={activeFilterCount}
                  onPatch={handleFilterPatch}
                  onToggleAmenity={handleToggleAmenity}
                  onClearAll={handleClearAll}
                />
              </div>

              <div className="flex shrink-0 items-center gap-3 border-t border-line bg-canvas p-4">
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="inline-flex h-11 cursor-pointer items-center justify-center border border-line-strong bg-card px-4 text-[14px] font-medium text-ink transition-colors hover:bg-raised"
                >
                  Reset
                </button>
                <button
                  type="button"
                  onClick={() => setMobileFiltersOpen(false)}
                  className="inline-flex h-11 flex-1 cursor-pointer items-center justify-center bg-accent text-[14px] font-medium text-card transition-colors hover:bg-accent-hover active:scale-[0.98]"
                >
                  Show {result.total}{" "}
                  {result.total === 1 ? "residence" : "residences"}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
