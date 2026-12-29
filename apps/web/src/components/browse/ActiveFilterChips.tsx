import { AnimatePresence, motion } from "motion/react";
import { X } from "lucide-react";
import {
  AMENITY_LABELS,
  GENDER_POLICY_LABELS,
  ROOM_TYPE_LABELS,
  formatINR,
  type AmenityKey,
} from "../../data/listings";
import type { ListingQueryState } from "../../utils/listingQuery";

interface ActiveFilterChipsProps {
  state: ListingQueryState;
  onRemovePatch: (patch: Partial<ListingQueryState>) => void;
  onRemoveAmenity: (amenity: AmenityKey) => void;
  onClearAll: () => void;
}

interface FilterChip {
  key: string;
  label: string;
  onRemove: () => void;
}

export function ActiveFilterChips({
  state,
  onRemovePatch,
  onRemoveAmenity,
  onClearAll,
}: ActiveFilterChipsProps) {
  const chips: FilterChip[] = [];

  if (state.q.trim()) {
    chips.push({
      key: "q",
      label: `Search: "${state.q.trim()}"`,
      onRemove: () => onRemovePatch({ q: "" }),
    });
  }
  if (state.city) {
    chips.push({
      key: "city",
      label: state.city,
      onRemove: () => onRemovePatch({ city: "" }),
    });
  }
  if (state.type !== "all") {
    chips.push({
      key: "type",
      label: `${ROOM_TYPE_LABELS[state.type]} room`,
      onRemove: () => onRemovePatch({ type: "all" }),
    });
  }
  if (state.minRent !== null && state.minRent > 0) {
    chips.push({
      key: "minRent",
      label: `Min ${formatINR(state.minRent)}`,
      onRemove: () => onRemovePatch({ minRent: null }),
    });
  }
  if (state.maxRent !== null && state.maxRent > 0) {
    chips.push({
      key: "maxRent",
      label: `Max ${formatINR(state.maxRent)}`,
      onRemove: () => onRemovePatch({ maxRent: null }),
    });
  }
  if (state.gender !== "all") {
    chips.push({
      key: "gender",
      label: GENDER_POLICY_LABELS[state.gender],
      onRemove: () => onRemovePatch({ gender: "all" }),
    });
  }
  if (state.veg) {
    chips.push({
      key: "veg",
      label: "Vegetarian only",
      onRemove: () => onRemovePatch({ veg: false }),
    });
  }
  for (const amenity of state.amenities) {
    chips.push({
      key: `amenity-${amenity}`,
      label: AMENITY_LABELS[amenity],
      onRemove: () => onRemoveAmenity(amenity),
    });
  }

  if (chips.length === 0) return null;

  return (
    <div
      aria-label="Active filters"
      className="flex flex-wrap items-center gap-2"
    >
      <AnimatePresence initial={false}>
        {chips.map((chip) => (
          <motion.button
            key={chip.key}
            layout
            initial={{ opacity: 0, scale: 0.92, y: 3 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.92 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            type="button"
            onClick={chip.onRemove}
            aria-label={`Remove filter ${chip.label}`}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 border border-accent/35 bg-raised px-2.5 font-mono text-[12px] text-ink transition-colors duration-150 hover:border-accent hover:bg-card hover:text-accent active:scale-[0.97]"
          >
            <span>{chip.label}</span>
            <X size={12} strokeWidth={1.6} aria-hidden="true" />
          </motion.button>
        ))}
      </AnimatePresence>
      <button
        type="button"
        onClick={onClearAll}
        className="cursor-pointer px-2 font-mono text-[12px] tracking-[0.04em] text-accent uppercase underline decoration-accent/40 underline-offset-4 transition-colors duration-150 hover:text-accent-hover hover:decoration-accent"
      >
        Clear all
      </button>
    </div>
  );
}
