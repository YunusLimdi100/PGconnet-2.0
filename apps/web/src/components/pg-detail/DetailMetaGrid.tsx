import {
  GENDER_POLICY_LABELS,
  ROOM_TYPE_LABELS,
  formatCalendarDate,
  getFoodPolicyLabel,
  type PgListing,
} from "../../data/listings";

interface DetailMetaGridProps {
  listing: PgListing;
}

interface SpecItem {
  label: string;
  value: string;
  mono?: boolean;
}

/**
 * Full-width horizontal architectural specification strip displaying only
 * real, verified property attributes.
 */
export function DetailMetaGrid({ listing }: DetailMetaGridProps) {
  const specs: SpecItem[] = [
    {
      label: "Room sharing",
      value: ROOM_TYPE_LABELS[listing.roomType],
    },
    {
      label: "Gender policy",
      value: GENDER_POLICY_LABELS[listing.genderPolicy],
    },
    {
      label: "Food policy",
      value: getFoodPolicyLabel(listing),
    },
    {
      label: "Availability",
      value: listing.availableFrom
        ? `${listing.availableLabel} · ${formatCalendarDate(listing.availableFrom, { includeYear: true })}`
        : listing.availableLabel,
    },
  ];

  if (listing.minimumStayMonths !== undefined) {
    specs.push({
      label: "Minimum stay",
      value: `${listing.minimumStayMonths} ${listing.minimumStayMonths === 1 ? "month" : "months"}`,
      mono: true,
    });
  }

  if (listing.occupancyLimit !== undefined) {
    specs.push({
      label: "Occupancy limit",
      value: `${listing.occupancyLimit} beds`,
      mono: true,
    });
  }

  if (listing.noticePeriodDays !== undefined) {
    specs.push({
      label: "Notice period",
      value: `${listing.noticePeriodDays} days`,
      mono: true,
    });
  }

  return (
    <section
      aria-label="Technical specifications"
      className="border-b border-line-strong bg-card"
    >
      <dl className="mx-auto grid max-w-[1440px] grid-cols-2 gap-px bg-line sm:grid-cols-3 lg:flex lg:gap-x-px lg:gap-y-0">
        {specs.map((spec) => (
          <div
            key={spec.label}
            className="flex min-w-0 flex-1 flex-col justify-between bg-card px-4 py-5 sm:px-6 lg:px-7 lg:py-6"
          >
            <dt className="font-mono text-[11px] tracking-[0.08em] text-ink-muted uppercase">
              {spec.label}
            </dt>
            <dd
              className={`mt-2 text-[15px] leading-[21px] font-medium text-ink sm:text-[16px] ${
                spec.mono ? "font-mono tabular-nums" : ""
              }`}
            >
              {spec.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
