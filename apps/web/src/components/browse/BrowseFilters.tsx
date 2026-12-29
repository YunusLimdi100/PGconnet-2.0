import {
  AMENITY_KEYS,
  AMENITY_LABELS,
  CITIES,
  GENDER_POLICY_LABELS,
  ROOM_TYPES,
  ROOM_TYPE_LABELS,
  type AmenityKey,
  type RoomType,
} from "../../data/listings";
import type { GenderFilter, ListingQueryState } from "../../utils/listingQuery";

interface BrowseFiltersProps {
  idPrefix: string;
  state: ListingQueryState;
  hasRentRangeError: boolean;
  activeFilterCount: number;
  onPatch: (patch: Partial<ListingQueryState>) => void;
  onToggleAmenity: (amenity: AmenityKey) => void;
  onClearAll: () => void;
  /** Compact horizontal multi-column layout used in the desktop expanded rail. */
  layout?: "stacked" | "horizontal";
}

const GENDER_OPTIONS: readonly { value: GenderFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "female", label: GENDER_POLICY_LABELS.female },
  { value: "male", label: GENDER_POLICY_LABELS.male },
  { value: "any", label: GENDER_POLICY_LABELS.any },
];

export function BrowseFilters({
  idPrefix,
  state,
  hasRentRangeError,
  activeFilterCount,
  onPatch,
  onToggleAmenity,
  onClearAll,
  layout = "stacked",
}: BrowseFiltersProps) {
  const parseRentInput = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(parsed) || parsed < 0) return null;
    return parsed;
  };

  if (layout === "horizontal") {
    return (
      <div className="grid grid-cols-1 gap-6 md:grid-cols-12">
        {/* Monthly rent range */}
        <fieldset className="md:col-span-3">
          <legend className="font-mono text-[11px] tracking-[0.06em] text-ink-muted uppercase">
            Monthly rent (₹)
          </legend>
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <div>
              <label
                htmlFor={`${idPrefix}-min-rent`}
                className="sr-only"
              >
                Minimum rent
              </label>
              <input
                id={`${idPrefix}-min-rent`}
                type="number"
                inputMode="numeric"
                min={0}
                step={500}
                placeholder="Min"
                value={state.minRent ?? ""}
                onChange={(e) =>
                  onPatch({ minRent: parseRentInput(e.target.value) })
                }
                aria-invalid={hasRentRangeError}
                className={`h-10 w-full border bg-raised px-3 font-mono text-[13px] text-ink tabular-nums placeholder:text-ink-muted transition-colors focus:bg-card focus:outline-none ${
                  hasRentRangeError
                    ? "border-danger focus:border-danger"
                    : "border-line focus:border-accent"
                }`}
              />
            </div>
            <div>
              <label
                htmlFor={`${idPrefix}-max-rent`}
                className="sr-only"
              >
                Maximum rent
              </label>
              <input
                id={`${idPrefix}-max-rent`}
                type="number"
                inputMode="numeric"
                min={0}
                step={500}
                placeholder="Max"
                value={state.maxRent ?? ""}
                onChange={(e) =>
                  onPatch({ maxRent: parseRentInput(e.target.value) })
                }
                aria-invalid={hasRentRangeError}
                className={`h-10 w-full border bg-raised px-3 font-mono text-[13px] text-ink tabular-nums placeholder:text-ink-muted transition-colors focus:bg-card focus:outline-none ${
                  hasRentRangeError
                    ? "border-danger focus:border-danger"
                    : "border-line focus:border-accent"
                }`}
              />
            </div>
          </div>
          {hasRentRangeError && (
            <p role="alert" className="mt-2 text-[12px] text-danger-text">
              Minimum rent must be ≤ maximum rent.
            </p>
          )}
        </fieldset>

        {/* Gender preference */}
        <fieldset className="md:col-span-4">
          <legend className="font-mono text-[11px] tracking-[0.06em] text-ink-muted uppercase">
            Gender policy
          </legend>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {GENDER_OPTIONS.map((option) => {
              const active = state.gender === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onPatch({ gender: option.value })}
                  className={`h-10 cursor-pointer border px-3 text-[13px] transition-colors duration-150 ${
                    active
                      ? "border-accent bg-accent font-medium text-card"
                      : "border-line bg-canvas text-ink-secondary hover:border-line-strong hover:bg-raised hover:text-ink"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </fieldset>

        {/* Amenities + Veg only */}
        <fieldset className="md:col-span-5">
          <legend className="font-mono text-[11px] tracking-[0.06em] text-ink-muted uppercase">
            Amenities & diet
          </legend>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {AMENITY_KEYS.map((amenity) => {
              const active = state.amenities.includes(amenity);
              return (
                <button
                  key={amenity}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onToggleAmenity(amenity)}
                  className={`h-10 cursor-pointer border px-3 text-[13px] transition-colors duration-150 ${
                    active
                      ? "border-accent bg-accent font-medium text-card"
                      : "border-line bg-canvas text-ink-secondary hover:border-line-strong hover:bg-raised hover:text-ink"
                  }`}
                >
                  {AMENITY_LABELS[amenity]}
                </button>
              );
            })}
            <button
              type="button"
              aria-pressed={state.veg}
              onClick={() => onPatch({ veg: !state.veg })}
              className={`h-10 cursor-pointer border px-3 text-[13px] transition-colors duration-150 ${
                state.veg
                  ? "border-success bg-success font-medium text-card"
                  : "border-line bg-canvas text-ink-secondary hover:border-line-strong hover:bg-raised hover:text-ink"
              }`}
            >
              Vegetarian only
            </button>
          </div>
        </fieldset>
      </div>
    );
  }

  /* ── STACKED (Mobile / Tablet Bottom Sheet / Drawer) ── */
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between border-b border-line pb-3">
        <h2 className="text-[15px] font-medium text-ink">
          Filters
          {activeFilterCount > 0 && (
            <span className="ml-2 font-mono text-[12px] font-normal text-ink-muted tabular-nums">
              ({activeFilterCount})
            </span>
          )}
        </h2>
        {activeFilterCount > 0 && (
          <button
            type="button"
            onClick={onClearAll}
            className="cursor-pointer font-mono text-[12px] text-accent uppercase transition-colors hover:text-accent-hover"
          >
            Reset all
          </button>
        )}
      </div>

      {/* City */}
      <div>
        <label
          htmlFor={`${idPrefix}-city`}
          className="block font-mono text-[11px] tracking-[0.06em] text-ink-muted uppercase"
        >
          City
        </label>
        <select
          id={`${idPrefix}-city`}
          value={state.city}
          onChange={(e) => onPatch({ city: e.target.value })}
          className="mt-2 h-11 w-full cursor-pointer border border-line bg-raised px-3 text-[14px] text-ink transition-colors focus:border-accent focus:bg-card focus:outline-none"
        >
          <option value="">All cities</option>
          {CITIES.map((city) => (
            <option key={city} value={city}>
              {city}
            </option>
          ))}
        </select>
      </div>

      {/* Room type */}
      <fieldset>
        <legend className="font-mono text-[11px] tracking-[0.06em] text-ink-muted uppercase">
          Room type
        </legend>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {(["all", ...ROOM_TYPES] as const).map((room) => {
            const active = state.type === room;
            const label = room === "all" ? "All" : ROOM_TYPE_LABELS[room];
            return (
              <button
                key={room}
                type="button"
                aria-pressed={active}
                onClick={() => onPatch({ type: room as RoomType | "all" })}
                className={`h-11 cursor-pointer border text-[13px] transition-colors duration-150 ${
                  active
                    ? "border-accent bg-accent font-medium text-card"
                    : "border-line bg-canvas text-ink-secondary hover:border-line-strong hover:bg-raised hover:text-ink"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </fieldset>

      {/* Monthly rent range */}
      <fieldset>
        <legend className="font-mono text-[11px] tracking-[0.06em] text-ink-muted uppercase">
          Monthly rent (₹)
        </legend>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <div>
            <label
              htmlFor={`${idPrefix}-min-rent`}
              className="mb-1 block text-[12px] text-ink-muted"
            >
              Min
            </label>
            <input
              id={`${idPrefix}-min-rent`}
              type="number"
              inputMode="numeric"
              min={0}
              step={500}
              placeholder="0"
              value={state.minRent ?? ""}
              onChange={(e) =>
                onPatch({ minRent: parseRentInput(e.target.value) })
              }
              aria-invalid={hasRentRangeError}
              className={`h-11 w-full border bg-raised px-3 font-mono text-[13px] text-ink tabular-nums placeholder:text-ink-muted transition-colors focus:bg-card focus:outline-none ${
                hasRentRangeError
                  ? "border-danger focus:border-danger"
                  : "border-line focus:border-accent"
              }`}
            />
          </div>
          <div>
            <label
              htmlFor={`${idPrefix}-max-rent`}
              className="mb-1 block text-[12px] text-ink-muted"
            >
              Max
            </label>
            <input
              id={`${idPrefix}-max-rent`}
              type="number"
              inputMode="numeric"
              min={0}
              step={500}
              placeholder="Any"
              value={state.maxRent ?? ""}
              onChange={(e) =>
                onPatch({ maxRent: parseRentInput(e.target.value) })
              }
              aria-invalid={hasRentRangeError}
              className={`h-11 w-full border bg-raised px-3 font-mono text-[13px] text-ink tabular-nums placeholder:text-ink-muted transition-colors focus:bg-card focus:outline-none ${
                hasRentRangeError
                  ? "border-danger focus:border-danger"
                  : "border-line focus:border-accent"
              }`}
            />
          </div>
        </div>
        {hasRentRangeError && (
          <p role="alert" className="mt-2 text-[12px] text-danger-text">
            Minimum rent must be lower than or equal to maximum rent.
          </p>
        )}
      </fieldset>

      {/* Gender preference */}
      <fieldset>
        <legend className="font-mono text-[11px] tracking-[0.06em] text-ink-muted uppercase">
          Gender preference
        </legend>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {GENDER_OPTIONS.map((option) => {
            const active = state.gender === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => onPatch({ gender: option.value })}
                className={`h-11 cursor-pointer border text-[13px] transition-colors duration-150 ${
                  active
                    ? "border-accent bg-accent font-medium text-card"
                    : "border-line bg-canvas text-ink-secondary hover:border-line-strong hover:bg-raised hover:text-ink"
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </fieldset>

      {/* Dietary rule */}
      <div className="border-t border-line pt-4">
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-[14px] text-ink-secondary">
          <input
            type="checkbox"
            checked={state.veg}
            onChange={(e) => onPatch({ veg: e.target.checked })}
            className="h-4 w-4 accent-accent"
          />
          <span>Vegetarian only</span>
        </label>
      </div>

      {/* Amenities */}
      <fieldset className="border-t border-line pt-4">
        <legend className="font-mono text-[11px] tracking-[0.06em] text-ink-muted uppercase">
          Amenities
        </legend>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {AMENITY_KEYS.map((amenity) => {
            const active = state.amenities.includes(amenity);
            return (
              <button
                key={amenity}
                type="button"
                aria-pressed={active}
                onClick={() => onToggleAmenity(amenity)}
                className={`h-11 cursor-pointer border px-3 text-[13px] transition-colors duration-150 ${
                  active
                    ? "border-accent bg-accent font-medium text-card"
                    : "border-line bg-canvas text-ink-secondary hover:border-line-strong hover:bg-raised hover:text-ink"
                }`}
              >
                {AMENITY_LABELS[amenity]}
              </button>
            );
          })}
        </div>
      </fieldset>
    </div>
  );
}
