import type { V1ListingPublic } from "../api/listingsV1Api";

export type RoomType = "single" | "double" | "triple";

export type AvailabilityStatus = "available" | "upcoming" | "waitlist" | "unknown";

export type GenderPolicy = "any" | "female" | "male";

export type AmenityKey =
  | "wifi"
  | "ac"
  | "food"
  | "laundry"
  | "parking"
  | "gym";

export interface PgGalleryImage {
  src: string;
  alt: string;
  caption?: string;
}

export interface PgListing {
  id: string;
  code: string;
  title: string;
  city: string;
  neighborhood?: string;
  landmark?: string;
  distanceKm?: number;
  address?: string;
  roomType: RoomType;
  /** Nullable so missing backend prices are never fabricated as ₹0. */
  monthlyRent: number | null;
  /** Optional so missing maintenance is never fabricated as a confirmed ₹500 charge. */
  maintenanceMonthly?: number;
  /** Optional so missing deposit terms are never fabricated as a confirmed deposit. */
  depositMonths?: number;
  rating?: number;
  discountPct?: number;
  minimumStayMonths?: number;
  noticePeriodDays?: number;
  availableFrom?: string;
  foodAvailable?: boolean;
  /** Optional: true only when meals are explicitly known to be included in rent. */
  foodIncluded?: boolean;
  vegOnly: boolean;
  mealSchedule?: string;
  genderPolicy: GenderPolicy;
  houseRules?: string[];
  occupancyLimit?: number;
  availability: AvailabilityStatus;
  availableLabel: string;
  image: string;
  imageAlt: string;
  gallery?: PgGalleryImage[];
  amenities: AmenityKey[];
  summary: string;
  featuredInHero?: boolean;
  isFixture?: boolean;
}

export interface MoveInBreakdown {
  monthlyRent: number | null;
  maintenanceMonthly: number | null;
  depositMonths: number | null;
  depositAmount: number | null;
  /** Null whenever rent, maintenance, or deposit is not provided by the listing. */
  estimatedMoveIn: number | null;
  isComplete: boolean;
  missingFields: string[];
}

export const CITIES = [
  "Mumbai",
  "Pune",
  "Bengaluru",
  "Hyderabad",
  "New Delhi",
  "Chennai",
  "Vadodara",
  "Ahmedabad",
  "Anand",
  "Surat",
] as const;

export const ROOM_TYPES: readonly RoomType[] = ["single", "double", "triple"];

export const ROOM_TYPE_LABELS: Record<RoomType, string> = {
  single: "Single",
  double: "Double",
  triple: "Triple",
};

export const GENDER_POLICY_LABELS: Record<GenderPolicy, string> = {
  any: "Any",
  female: "Women only",
  male: "Men only",
};

export const AMENITY_KEYS: readonly AmenityKey[] = [
  "wifi",
  "ac",
  "food",
  "laundry",
  "parking",
  "gym",
];

export const AMENITY_LABELS: Record<AmenityKey, string> = {
  wifi: "WiFi",
  ac: "AC",
  food: "Food",
  laundry: "Laundry",
  parking: "Parking",
  gym: "Gym",
};

/** Mirrors backend `_MAX_AMENITIES = 20` in `backend/app/schemas/listing.py`. */
export const MAX_LISTING_AMENITIES = 20;

const AMENITY_KEY_SET = new Set<string>(AMENITY_KEYS);

/**
 * Partition listing amenities into the 6 standard frontend checkbox keys and
 * any additional valid backend amenity slugs so editing never drops them.
 */
export function splitAmenities(rawAmenities: readonly string[]): {
  standard: AmenityKey[];
  additional: string[];
} {
  const seen = new Set<string>();
  const standard: AmenityKey[] = [];
  const additional: string[] = [];

  for (const raw of rawAmenities) {
    const cleaned = raw.trim().toLowerCase();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    if (AMENITY_KEY_SET.has(cleaned)) {
      standard.push(cleaned as AmenityKey);
    } else {
      additional.push(cleaned);
    }
  }

  return { standard, additional };
}

/**
 * Merge standard checkbox selections with preserved additional amenity slugs,
 * normalized, deduplicated, and sorted.
 */
export function mergeAmenities(
  standard: readonly AmenityKey[],
  additional: readonly string[]
): string[] {
  const seen = new Set<string>();
  for (const entry of [...standard, ...additional]) {
    const cleaned = entry.trim().toLowerCase();
    if (cleaned) seen.add(cleaned);
  }
  return Array.from(seen).sort();
}

/**
 * Format an arbitrary backend amenity slug (e.g. `power_backup`) for display.
 */
export function formatAmenitySlugLabel(slug: string): string {
  const cleaned = slug.trim().toLowerCase();
  if (AMENITY_KEY_SET.has(cleaned)) {
    return AMENITY_LABELS[cleaned as AmenityKey];
  }
  return cleaned
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

// Normalize ONLY the legacy backend spellings agreed in Phase 2/4 discovery.
const LEGACY_CITY_MAP: Record<string, string> = {
  bangalore: "Bengaluru",
  delhi: "New Delhi",
};

export interface LegacyApiListing {
  id: number | string;
  title: string;
  city: string;
  price?: number | null;
  rating?: number | null;
  discount?: number | null;
  type?: string | null;
  amenities?: string[] | string | null;
  image?: string | null;
  femaleOnly?: boolean | number | null;
  vegOnly?: boolean | number | null;
  minimum_stay?: number | null;
  available_from?: string | null;
  food_available?: boolean | number | null;
  gender_preference?: string | null;
  occupancy_limit?: number | null;
}

export interface NormalizeListingOptions {
  /** Optional hosted media origin (e.g. Cloudflare R2 custom domain). */
  mediaBaseUrl?: string;
  /** Deterministic ISO date override (YYYY-MM-DD) for pure unit testing. */
  todayIso?: string;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseIsoCalendarDate(value: string): {
  year: number;
  month: number;
  day: number;
  utcDate: Date;
} | null {
  if (!ISO_DATE_RE.test(value)) return null;
  const year = Number.parseInt(value.slice(0, 4), 10);
  const month = Number.parseInt(value.slice(5, 7), 10);
  const day = Number.parseInt(value.slice(8, 10), 10);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(utcDate.getTime())) return null;
  // Reject calendar rollovers such as 2026-02-31.
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() + 1 !== month ||
    utcDate.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day, utcDate };
}

function toIsoDateOnly(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const candidate = value.trim().slice(0, 10);
  return parseIsoCalendarDate(candidate) ? candidate : undefined;
}

/**
 * Returns today's calendar date (YYYY-MM-DD) in the viewer's local timezone
 * so availability checks match the local date around midnight (e.g. IST).
 */
export function getLocalTodayIso(now: Date = new Date()): string {
  const year = String(now.getFullYear()).padStart(4, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Formats an ISO date-only string as a calendar date without shifting days
 * across timezones.
 */
export function formatCalendarDate(
  isoDate: string,
  options?: { includeYear?: boolean }
): string {
  const parsed = parseIsoCalendarDate(isoDate.trim().slice(0, 10));
  if (!parsed) return isoDate;
  return parsed.utcDate.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    ...(options?.includeYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });
}

export function deriveAvailability(
  availableFrom: string | undefined,
  todayIso?: string
): { availability: AvailabilityStatus; availableLabel: string } {
  if (!availableFrom) {
    return {
      availability: "unknown",
      availableLabel: "Not specified",
    };
  }

  const normalizedFrom = toIsoDateOnly(availableFrom);
  if (!normalizedFrom) {
    return {
      availability: "unknown",
      availableLabel: "Not specified",
    };
  }

  const today = toIsoDateOnly(todayIso) ?? getLocalTodayIso();

  if (normalizedFrom <= today) {
    return {
      availability: "available",
      availableLabel: "Available now",
    };
  }

  return {
    availability: "upcoming",
    availableLabel: `Opens ${formatCalendarDate(normalizedFrom)}`,
  };
}

/**
 * Formats meal availability and vegetarian policy separately so `vegOnly`
 * never implies meals are included or available when `foodAvailable` is
 * false or unspecified.
 */
export function getFoodPolicyLabel(
  listing: Pick<PgListing, "foodIncluded" | "foodAvailable" | "vegOnly">
): string {
  if (listing.foodIncluded === true) {
    return listing.vegOnly ? "Meals included · Veg only" : "Meals included";
  }
  if (listing.foodAvailable === true) {
    return listing.vegOnly ? "Food available · Veg only" : "Food available";
  }
  if (listing.foodAvailable === false || listing.foodIncluded === false) {
    return listing.vegOnly ? "No meals · Veg-only property" : "No meals";
  }
  return listing.vegOnly
    ? "Meals not specified · Veg only"
    : "Meals not specified";
}

export function normalizeImagePath(
  rawImage: string | null | undefined,
  mediaBaseUrl?: string
): string {
  if (!rawImage) return "";
  const trimmed = rawImage.trim();
  if (!trimmed) return "";

  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  const cleanRel = trimmed.replace(/^\/+/, "");
  const cleanBase = (mediaBaseUrl ?? "").trim().replace(/\/+$/, "");
  if (cleanBase) {
    return `${cleanBase}/${cleanRel}`;
  }

  return `/${cleanRel}`;
}

function toOptionalBool(value: boolean | number | null | undefined): boolean | undefined {
  if (value === null || value === undefined) return undefined;
  return Boolean(value);
}

export function normalizeLegacyListing(
  raw: LegacyApiListing,
  options: NormalizeListingOptions = {}
): PgListing {
  const trimmedCity = raw.city.trim();
  const normalizedCity =
    LEGACY_CITY_MAP[trimmedCity.toLowerCase()] ?? trimmedCity;

  const normalizedType = (raw.type ?? "").trim().toLowerCase();
  const roomType: RoomType =
    normalizedType === "single" ||
    normalizedType === "double" ||
    normalizedType === "triple"
      ? normalizedType
      : "single";

  const rawAmenities = Array.isArray(raw.amenities)
    ? raw.amenities
    : typeof raw.amenities === "string"
      ? raw.amenities.split(",")
      : [];

  const seenAmenities = new Set<AmenityKey>();
  for (const entry of rawAmenities) {
    const cleaned = entry.trim().toLowerCase();
    if ((AMENITY_KEYS as readonly string[]).includes(cleaned)) {
      seenAmenities.add(cleaned as AmenityKey);
    }
  }
  const amenities = AMENITY_KEYS.filter((key) => seenAmenities.has(key));

  const pref = (raw.gender_preference ?? "").trim().toLowerCase();
  const genderPolicy: GenderPolicy =
    pref === "female"
      ? "female"
      : pref === "male"
        ? "male"
        : pref === "any"
          ? "any"
          : Boolean(raw.femaleOnly)
            ? "female"
            : "any";

  const monthlyRent =
    typeof raw.price === "number" && Number.isFinite(raw.price) && raw.price >= 0
      ? raw.price
      : null;

  const rating =
    typeof raw.rating === "number" && Number.isFinite(raw.rating) && raw.rating > 0
      ? raw.rating
      : undefined;

  const discountPct =
    typeof raw.discount === "number" &&
    Number.isFinite(raw.discount) &&
    raw.discount > 0
      ? raw.discount
      : undefined;

  const minimumStayMonths =
    typeof raw.minimum_stay === "number" &&
    Number.isFinite(raw.minimum_stay) &&
    raw.minimum_stay > 0
      ? raw.minimum_stay
      : undefined;

  const occupancyLimit =
    typeof raw.occupancy_limit === "number" &&
    Number.isFinite(raw.occupancy_limit) &&
    raw.occupancy_limit > 0
      ? raw.occupancy_limit
      : undefined;

  const availableFrom = toIsoDateOnly(raw.available_from);
  const { availability, availableLabel } = deriveAvailability(
    availableFrom,
    options.todayIso
  );

  // food_available tells us whether food is available, NOT whether it is included in rent.
  const foodAvailable = toOptionalBool(raw.food_available);

  const id = String(raw.id).trim();

  // Do NOT fabricate missing maintenance, deposit, neighborhood, landmark, distance,
  // description, reviews, or meal-inclusion claims. Real API records omit `isFixture`.
  return {
    id,
    code: `PG-${id.padStart(3, "0")}`,
    title: raw.title.trim(),
    city: normalizedCity,
    roomType,
    monthlyRent,
    rating,
    discountPct,
    minimumStayMonths,
    availableFrom,
    foodAvailable,
    vegOnly: Boolean(raw.vegOnly),
    genderPolicy,
    occupancyLimit,
    availability,
    availableLabel,
    image: normalizeImagePath(raw.image, options.mediaBaseUrl),
    imageAlt: raw.title.trim(),
    amenities,
    summary: "",
  };
}

// Primary sample catalog shown on the landing page (Phase 1 baseline).
// Values below are explicit sample entries — not live backend records.
export const FEATURED_LISTINGS: PgListing[] = [
  {
    id: "pg-blr-014",
    code: "BLR-014",
    title: "Indiranagar Courtyard House",
    city: "Bengaluru",
    neighborhood: "Indiranagar 12th Main",
    landmark: "100 ft Road",
    distanceKm: 0.8,
    roomType: "single",
    monthlyRent: 11500,
    maintenanceMonthly: 500,
    depositMonths: 2,
    rating: 4.8,
    discountPct: 5,
    minimumStayMonths: 3,
    availableFrom: "2026-12-26",
    foodAvailable: true,
    foodIncluded: true,
    vegOnly: false,
    genderPolicy: "any",
    occupancyLimit: 14,
    availability: "available",
    availableLabel: "Available now",
    image: "/images/pgs/p5.jpeg",
    imageAlt: "Sunlit single bedroom with timber floor and window seating area",
    amenities: ["wifi", "ac", "food", "laundry"],
    summary:
      "Corner residence on a quiet lane off 12th Main with natural daylight, dedicated study tables, and home-style breakfast and dinner served daily.",
    featuredInHero: true,
  },
  {
    id: "pg-bom-008",
    code: "BOM-008",
    title: "Hiranandani North Wing",
    city: "Mumbai",
    neighborhood: "Powai",
    landmark: "IIT Bombay Main Gate",
    distanceKm: 1.1,
    roomType: "single",
    monthlyRent: 12800,
    maintenanceMonthly: 600,
    depositMonths: 2,
    rating: 4.7,
    minimumStayMonths: 6,
    availableFrom: "2026-12-26",
    foodAvailable: true,
    foodIncluded: true,
    vegOnly: true,
    genderPolicy: "any",
    occupancyLimit: 16,
    availability: "available",
    availableLabel: "Available now",
    image: "/images/pgs/p4.jpeg",
    imageAlt: "Minimal single room with wooden wardrobe and neutral grey headboard wall",
    amenities: ["wifi", "food", "laundry", "gym"],
    summary:
      "Quiet vegetarian residence suited to postgraduate students and analysts working near Powai Lake. Electricity billed on individual room sub-meters.",
  },
  {
    id: "pg-pun-021",
    code: "PUN-021",
    title: "Bhandarkar Lane Residence",
    city: "Pune",
    neighborhood: "Deccan Gymkhana",
    landmark: "Fergusson College",
    distanceKm: 0.9,
    roomType: "double",
    monthlyRent: 7600,
    maintenanceMonthly: 400,
    depositMonths: 1,
    rating: 4.5,
    discountPct: 10,
    minimumStayMonths: 3,
    availableFrom: "2026-12-26",
    foodAvailable: true,
    foodIncluded: true,
    vegOnly: true,
    genderPolicy: "female",
    occupancyLimit: 12,
    availability: "available",
    availableLabel: "Available now",
    image: "/images/pgs/p6.jpeg",
    imageAlt: "Corner bedroom with natural light, linen curtains, and armchair seating",
    amenities: ["wifi", "ac", "food", "parking"],
    summary:
      "Tree-lined residential street within walking distance of FC Road and bus stops. Keycard entry at the main door with no arbitrary morning curfew.",
  },
  {
    id: "pg-hyd-005",
    code: "HYD-005",
    title: "Gachibowli Timber Suites",
    city: "Hyderabad",
    neighborhood: "Gachibowli",
    landmark: "Financial District",
    distanceKm: 1.8,
    roomType: "double",
    monthlyRent: 8400,
    maintenanceMonthly: 500,
    depositMonths: 2,
    rating: 4.6,
    minimumStayMonths: 3,
    availableFrom: "2027-01-10",
    foodAvailable: true,
    foodIncluded: true,
    vegOnly: false,
    genderPolicy: "any",
    occupancyLimit: 20,
    availability: "upcoming",
    availableLabel: "Opens 10 Jan",
    image: "/images/pgs/p7.jpeg",
    imageAlt: "Double sharing room with twin beds, sofa, and bright window",
    amenities: ["wifi", "ac", "food", "laundry", "parking"],
    summary:
      "Spacious twin-sharing rooms with separate wardrobes, a shared lounge sofa, and easy auto access toward HITEC City and ISB Road.",
  },
  {
    id: "pg-del-019",
    code: "DEL-019",
    title: "Hudson Lane Study Home",
    city: "New Delhi",
    neighborhood: "GTB Nagar",
    landmark: "North Campus Metro",
    distanceKm: 0.6,
    roomType: "triple",
    monthlyRent: 6800,
    maintenanceMonthly: 400,
    depositMonths: 1,
    rating: 4.2,
    minimumStayMonths: 6,
    availableFrom: "2026-12-26",
    foodAvailable: true,
    foodIncluded: true,
    vegOnly: true,
    genderPolicy: "male",
    occupancyLimit: 18,
    availability: "available",
    availableLabel: "Available now",
    image: "/images/pgs/pg1.jpeg",
    imageAlt: "Compact air-conditioned bedroom with curtains and tiled flooring",
    amenities: ["wifi", "ac", "food"],
    summary:
      "Practical student stay five minutes from the yellow line metro. Includes three daily meals, evening tea, and weekly linen changes.",
  },
  {
    id: "pg-maa-011",
    code: "MAA-011",
    title: "Adyar Garden Annex",
    city: "Chennai",
    neighborhood: "Adyar",
    landmark: "IIT Madras Gate",
    distanceKm: 1.4,
    roomType: "single",
    monthlyRent: 9200,
    maintenanceMonthly: 450,
    depositMonths: 2,
    rating: 4.4,
    minimumStayMonths: 3,
    availableFrom: "2027-02-01",
    foodAvailable: true,
    foodIncluded: true,
    vegOnly: true,
    genderPolicy: "female",
    occupancyLimit: 10,
    availability: "waitlist",
    availableLabel: "Waitlist",
    image: "/images/pgs/p2.jpeg",
    imageAlt: "Quiet sunlit bedroom with timber headboard and desk mirror",
    amenities: ["wifi", "food", "laundry"],
    summary:
      "Small six-room women's residence tucked off Sardar Patel Road with cross-ventilation, South Indian breakfast, and a calm study terrace.",
  },
];

export function normalizeV1Listing(
  raw: V1ListingPublic,
  options: NormalizeListingOptions = {}
): PgListing {
  const seenAmenities = new Set<AmenityKey>();
  for (const entry of raw.amenities ?? []) {
    const cleaned = entry.trim().toLowerCase();
    if ((AMENITY_KEYS as readonly string[]).includes(cleaned)) {
      seenAmenities.add(cleaned as AmenityKey);
    }
  }
  const amenities = AMENITY_KEYS.filter((key) => seenAmenities.has(key));
  const availableFrom = toIsoDateOnly(raw.available_from);
  const { availability, availableLabel } = deriveAvailability(
    availableFrom,
    options.todayIso
  );

  const monthlyRent =
    typeof raw.price === "number" && Number.isFinite(raw.price) && raw.price >= 0
      ? raw.price
      : null;
  const rating =
    typeof raw.rating === "number" && Number.isFinite(raw.rating) && raw.rating > 0
      ? raw.rating
      : undefined;
  const discountPct =
    typeof raw.discount_percent === "number" &&
    Number.isFinite(raw.discount_percent) &&
    raw.discount_percent > 0
      ? raw.discount_percent
      : undefined;
  const minimumStayMonths =
    typeof raw.minimum_stay_months === "number" &&
    Number.isFinite(raw.minimum_stay_months) &&
    raw.minimum_stay_months > 0
      ? raw.minimum_stay_months
      : undefined;
  const occupancyLimit =
    typeof raw.occupancy_limit === "number" &&
    Number.isFinite(raw.occupancy_limit) &&
    raw.occupancy_limit > 0
      ? raw.occupancy_limit
      : undefined;

  const shortId = raw.id.replace(/-/g, "").slice(0, 6).toUpperCase();
  const title = raw.title.trim();
  const city = raw.city.trim();

  return {
    id: raw.id,
    code: `PG-${shortId}`,
    title,
    city,
    roomType: raw.room_type,
    monthlyRent,
    rating,
    discountPct,
    minimumStayMonths,
    availableFrom,
    foodAvailable: raw.food_available ?? undefined,
    vegOnly: raw.veg_only,
    genderPolicy: raw.gender_preference,
    occupancyLimit,
    availability,
    availableLabel,
    image: normalizeImagePath(raw.image_url, options.mediaBaseUrl),
    imageAlt: `${title} in ${city}`,
    amenities,
    summary: raw.description?.trim() ?? "",
  };
}

export function formatINR(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatMonthlyRent(amount: number | null): string {
  return amount !== null ? formatINR(amount) : "Price not specified";
}

export function getMoveInBreakdown(listing: PgListing): MoveInBreakdown {
  const missingFields: string[] = [];

  const hasRent =
    typeof listing.monthlyRent === "number" &&
    Number.isFinite(listing.monthlyRent) &&
    listing.monthlyRent >= 0;
  const hasMaintenance =
    typeof listing.maintenanceMonthly === "number" &&
    Number.isFinite(listing.maintenanceMonthly) &&
    listing.maintenanceMonthly >= 0;
  const hasDeposit =
    typeof listing.depositMonths === "number" &&
    Number.isFinite(listing.depositMonths) &&
    listing.depositMonths >= 0;

  if (!hasRent) missingFields.push("monthly rent");
  if (!hasMaintenance) missingFields.push("maintenance");
  if (!hasDeposit) missingFields.push("deposit");

  const monthlyRent = hasRent ? listing.monthlyRent : null;
  const maintenanceMonthly = hasMaintenance ? listing.maintenanceMonthly! : null;
  const depositMonths = hasDeposit ? listing.depositMonths! : null;
  const depositAmount =
    monthlyRent !== null && depositMonths !== null
      ? monthlyRent * depositMonths
      : null;
  const isComplete =
    monthlyRent !== null && maintenanceMonthly !== null && depositAmount !== null;

  return {
    monthlyRent,
    maintenanceMonthly,
    depositMonths,
    depositAmount,
    estimatedMoveIn: isComplete
      ? monthlyRent + maintenanceMonthly + depositAmount
      : null,
    isComplete,
    missingFields,
  };
}

export function getMoveInEstimate(listing: PgListing): number | null {
  return getMoveInBreakdown(listing).estimatedMoveIn;
}
