import type { V1ListingImagePublic } from "../api/listingsV1Api.ts";
import type { PgGalleryImage } from "../data/listings.ts";

/**
 * Resolve the cover image and ordered gallery list for a PG detail page.
 * Precedence:
 * 1. Uploaded gallery image explicitly marked `is_primary === true` (with non-empty URL).
 * 2. First valid uploaded gallery image (with non-empty URL).
 * 3. Listing's existing `image_url` fallback ONLY when no valid gallery image exists.
 */
export function resolveListingCoverImage(
  fallbackImageUrl: string,
  galleryImages: readonly V1ListingImagePublic[],
  title: string
): {
  primarySrc: string;
  gallery: PgGalleryImage[];
} {
  const validRows = galleryImages.filter(
    (img): img is V1ListingImagePublic & { url: string } =>
      typeof img.url === "string" && img.url.trim().length > 0
  );

  if (validRows.length === 0) {
    return {
      primarySrc: fallbackImageUrl.trim(),
      gallery: [],
    };
  }

  const primaryIndex = validRows.findIndex((img) => img.is_primary === true);
  const orderedRows =
    primaryIndex > 0
      ? [
          validRows[primaryIndex],
          ...validRows.slice(0, primaryIndex),
          ...validRows.slice(primaryIndex + 1),
        ]
      : validRows;

  const gallery: PgGalleryImage[] = orderedRows.map((img, idx) => ({
    src: img.url.trim(),
    alt: `${title} photo ${idx + 1}`,
  }));

  return {
    primarySrc: gallery[0].src,
    gallery,
  };
}

