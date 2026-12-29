import { AnimatePresence, motion } from "motion/react";
import { ChevronDown, Search, SlidersHorizontal, X } from "lucide-react";
import { CITIES, ROOM_TYPES, ROOM_TYPE_LABELS, type AmenityKey, type RoomType } from "../../data/listings";
import { SORT_OPTIONS, type ListingQueryState, type SortOption } from "../../utils/listingQuery";
import { BrowseFilters } from "./BrowseFilters";

interface BrowseToolbarProps {
  searchInput: string;
  state: ListingQueryState;
  hasRentRangeError: boolean;
  activeFilterCount: number;
  expandedFilterCount: number;
  desktopFiltersOpen: boolean;
  onSearchChange: (value: string) => void;
  onSearchClear: () => void;
  onPatch: (patch: Partial<ListingQueryState>) => void;
  onToggleAmenity: (amenity: AmenityKey) => void;
  onClearAll: () => void;
  onToggleDesktopFilters: () => void;
  onOpenMobileFilters: () => void;
}

export function BrowseToolbar({
  searchInput,
  state,
  hasRentRangeError,
  activeFilterCount,
  expandedFilterCount,
  desktopFiltersOpen,
  onSearchChange,
  onSearchClear,
  onPatch,
  onToggleAmenity,
  onClearAll,
  onToggleDesktopFilters,
  onOpenMobileFilters,
}: BrowseToolbarProps) {
  return (
    <div className="sticky top-16 z-20 border-y border-line-strong bg-canvas/90 backdrop-blur-md">
      <div className="mx-auto max-w-[1440px] px-4 py-3 sm:px-6 lg:px-10 xl:px-14">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:gap-3">
          {/* Search input */}
          <div className="relative flex-1 lg:max-w-[360px]">
            <label htmlFor="browse-search-input" className="sr-only">
              Search by PG name or city
            </label>
            <Search
              size={16}
              strokeWidth={1.5}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <input
              id="browse-search-input"
              type="text"
              value={searchInput}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search PG name or city"
              className="h-11 w-full border border-line-strong bg-card pr-9 pl-9 text-[14px] text-ink placeholder:text-ink-muted transition-colors duration-150 focus:border-accent focus:outline-none"
            />
            {searchInput && (
              <button
                type="button"
                onClick={onSearchClear}
                aria-label="Clear search"
                className="absolute top-1/2 right-2 inline-flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center text-ink-muted transition-colors hover:bg-raised hover:text-ink"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            )}
          </div>

          {/* Desktop inline rail selectors */}
          <div className="hidden items-center gap-2 lg:flex lg:flex-1">
            <div>
              <label htmlFor="rail-city" className="sr-only">
                City
              </label>
              <select
                id="rail-city"
                value={state.city}
                onChange={(e) => onPatch({ city: e.target.value })}
                className="h-11 cursor-pointer border border-line-strong bg-card px-3 text-[13px] text-ink transition-colors hover:border-ink focus:border-accent focus:outline-none"
              >
                <option value="">All cities</option>
                {CITIES.map((city) => (
                  <option key={city} value={city}>
                    {city}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="rail-room-type" className="sr-only">
                Room type
              </label>
              <select
                id="rail-room-type"
                value={state.type}
                onChange={(e) =>
                  onPatch({ type: e.target.value as RoomType | "all" })
                }
                className="h-11 cursor-pointer border border-line-strong bg-card px-3 text-[13px] text-ink transition-colors hover:border-ink focus:border-accent focus:outline-none"
              >
                <option value="all">All rooms</option>
                {ROOM_TYPES.map((room) => (
                  <option key={room} value={room}>
                    {ROOM_TYPE_LABELS[room]}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={onToggleDesktopFilters}
              aria-expanded={desktopFiltersOpen}
              aria-controls="desktop-expanded-filters"
              className={`inline-flex h-11 cursor-pointer items-center gap-2 border px-3.5 text-[13px] font-medium transition-colors duration-150 ${
                desktopFiltersOpen || expandedFilterCount > 0
                  ? "border-accent bg-raised text-accent"
                  : "border-line-strong bg-card text-ink hover:border-ink"
              }`}
            >
              <SlidersHorizontal size={15} strokeWidth={1.5} aria-hidden="true" />
              <span>More filters</span>
              {expandedFilterCount > 0 && (
                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 font-mono text-[11px] leading-none text-card tabular-nums">
                  {expandedFilterCount}
                </span>
              )}
              <ChevronDown
                size={14}
                strokeWidth={1.5}
                className={`transition-transform duration-200 ${
                  desktopFiltersOpen ? "rotate-180" : ""
                }`}
                aria-hidden="true"
              />
            </button>
          </div>

          {/* Sort + Mobile filter trigger */}
          <div className="flex items-center gap-2 lg:ml-auto">
            <button
              type="button"
              onClick={onOpenMobileFilters}
              className="inline-flex h-11 shrink-0 cursor-pointer items-center justify-center gap-2 border border-line-strong bg-card px-4 text-[13px] font-medium text-ink transition-colors hover:bg-raised lg:hidden"
            >
              <SlidersHorizontal size={15} strokeWidth={1.5} aria-hidden="true" />
              <span>Filters</span>
              {activeFilterCount > 0 && (
                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 font-mono text-[11px] leading-none text-card tabular-nums">
                  {activeFilterCount}
                </span>
              )}
            </button>

            <div className="flex flex-1 items-center gap-2 sm:flex-none">
              <label
                htmlFor="browse-sort-select"
                className="sr-only sm:not-sr-only sm:font-mono sm:text-[11px] sm:tracking-[0.06em] sm:text-ink-muted sm:uppercase"
              >
                Sort
              </label>
              <select
                id="browse-sort-select"
                value={state.sort}
                onChange={(e) => onPatch({ sort: e.target.value as SortOption })}
                className="h-11 w-full cursor-pointer border border-line-strong bg-card px-3 text-[13px] text-ink transition-colors hover:border-ink focus:border-accent focus:outline-none sm:w-auto"
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* Expandable Desktop Horizontal Filters Panel */}
      <AnimatePresence initial={false}>
        {desktopFiltersOpen && (
          <motion.div
            id="desktop-expanded-filters"
            initial={{ height: 0, opacity: 0 }}
            animate={{
              height: "auto",
              opacity: 1,
              transition: { duration: 0.28, ease: [0.16, 1, 0.3, 1] },
            }}
            exit={{
              height: 0,
              opacity: 0,
              transition: { duration: 0.2, ease: [0.4, 0, 1, 1] },
            }}
            className="hidden overflow-hidden border-t border-line bg-card lg:block"
          >
            <div className="mx-auto max-w-[1440px] px-10 py-5 xl:px-14">
              <BrowseFilters
                idPrefix="desktop"
                layout="horizontal"
                state={state}
                hasRentRangeError={hasRentRangeError}
                activeFilterCount={activeFilterCount}
                onPatch={onPatch}
                onToggleAmenity={onToggleAmenity}
                onClearAll={onClearAll}
              />
              <div className="mt-5 flex items-center justify-between border-t border-line pt-4">
                <button
                  type="button"
                  onClick={onClearAll}
                  className="cursor-pointer font-mono text-[12px] tracking-[0.04em] text-ink-secondary uppercase underline decoration-line-strong underline-offset-4 transition-colors hover:text-accent hover:decoration-accent"
                >
                  Reset all filters
                </button>
                <button
                  type="button"
                  onClick={onToggleDesktopFilters}
                  className="inline-flex h-9 cursor-pointer items-center justify-center bg-ink px-4 text-[13px] font-medium text-card transition-colors hover:bg-accent"
                >
                  Done
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
