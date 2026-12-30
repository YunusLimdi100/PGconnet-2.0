import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { V1ListingImagePublic } from "../src/api/listingsV1Api.ts";
import {
  evaluateImageDimensions,
  MAX_IMAGE_UPLOAD_BYTES,
  MIN_IMAGE_HEIGHT,
  MIN_IMAGE_WIDTH,
  RECOMMENDED_IMAGE_HEIGHT,
  RECOMMENDED_IMAGE_WIDTH,
  validateImageFilesWithDimensions,
  validateImageUploadFile,
} from "../src/api/providerApi.ts";
import { resolveListingCoverImage } from "../src/utils/imageQuality.ts";

const readSrc = (relPath: string): string =>
  readFileSync(path.resolve(process.cwd(), "src", relPath), "utf8");

function makeGalleryImg(
  id: string,
  url: string | null,
  isPrimary = false,
  displayOrder = 0
): V1ListingImagePublic {
  return {
    id,
    listing_id: "listing-1",
    url,
    content_type: "image/jpeg",
    file_size_bytes: 100_000,
    display_order: displayOrder,
    is_primary: isPrimary,
    created_at: "2026-12-30T10:00:00Z",
  };
}

describe("Phase 9.4.3A — Primary image precedence & fallback", () => {
  it("prefers is_primary gallery image over stale legacy image_url and puts it first", () => {
    const res = resolveListingCoverImage(
      "/images/pgs/p2.jpeg",
      [
        makeGalleryImg("1", "https://cdn.example.com/secondary.webp", false, 1),
        makeGalleryImg("2", "https://cdn.example.com/primary.webp", true, 0),
        makeGalleryImg("3", "https://cdn.example.com/third.webp", false, 2),
      ],
      "Sunlit PG"
    );
    assert.equal(res.primarySrc, "https://cdn.example.com/primary.webp");
    assert.equal(res.gallery.length, 3);
    assert.equal(res.gallery[0].src, "https://cdn.example.com/primary.webp");
    assert.equal(res.gallery[0].alt, "Sunlit PG photo 1");
    assert.equal(res.gallery[1].alt, "Sunlit PG photo 2");
  });

  it("falls back to first valid gallery image when none is marked primary", () => {
    const res = resolveListingCoverImage(
      "/images/pgs/p2.jpeg",
      [
        makeGalleryImg("1", null, true, 0),
        makeGalleryImg("2", "   ", false, 1),
        makeGalleryImg("3", "https://cdn.example.com/first-valid.webp", false, 2),
      ],
      "Garden PG"
    );
    assert.equal(res.primarySrc, "https://cdn.example.com/first-valid.webp");
    assert.equal(res.gallery.length, 1);
  });

  it("falls back to listing.image_url only when no valid gallery image exists", () => {
    const empty = resolveListingCoverImage("/images/pgs/p5.jpeg", [], "Corner PG");
    assert.equal(empty.primarySrc, "/images/pgs/p5.jpeg");
    assert.deepEqual(empty.gallery, []);

    const nullUrls = resolveListingCoverImage(
      "/images/pgs/p5.jpeg",
      [makeGalleryImg("1", null, true, 0)],
      "Corner PG"
    );
    assert.equal(nullUrls.primarySrc, "/images/pgs/p5.jpeg");
    assert.deepEqual(nullUrls.gallery, []);
  });

  it("wires HeroSection landscape aspect ratio, gallery lazy thumbs, and broken-image fallback", () => {
    const heroSrc = readSrc("components/HeroSection.tsx");
    assert.equal(heroSrc.includes("lg:aspect-[5/5.4]"), false);
    assert.ok(heroSrc.includes('aspect-[4/3]'));
    assert.ok(heroSrc.includes('fetchPriority="high"'));
    assert.ok(heroSrc.includes('decoding="async"'));

    const gallerySrc = readSrc("components/pg-detail/DetailGallery.tsx");
    assert.ok(gallerySrc.includes('loading="lazy"'));
    assert.ok(gallerySrc.includes('decoding="async"'));

    const listingImageSrc = readSrc("components/ListingImage.tsx");
    assert.ok(listingImageSrc.includes("onError={() => setFailedSrc(cleanSrc)}"));
    assert.ok(listingImageSrc.includes("width={width}"));
    assert.ok(listingImageSrc.includes("height={height}"));
  });
});

describe("Phase 9.4.3A — Strict MIME/extension and image dimension validation", () => {
  it("accepts matching JPEG/PNG/WebP files and rejects unsupported types or MIME/extension mismatches", () => {
    assert.equal(validateImageUploadFile({ name: "room.jpg", type: "image/jpeg", size: 2048 }), null);
    assert.equal(validateImageUploadFile({ name: "room.JPEG", type: "image/jpeg", size: 2048 }), null);
    assert.equal(validateImageUploadFile({ name: "room.png", type: "image/png", size: 2048 }), null);
    assert.equal(validateImageUploadFile({ name: "room.webp", type: "image/webp", size: 2048 }), null);

    // Unsupported types & sizes
    assert.ok(validateImageUploadFile({ name: "icon.svg", type: "image/svg+xml", size: 512 }));
    assert.ok(validateImageUploadFile({ name: "doc.pdf", type: "application/pdf", size: 512 }));
    assert.ok(validateImageUploadFile({ name: "empty.png", type: "image/png", size: 0 }));
    assert.ok(
      validateImageUploadFile({
        name: "huge.jpg",
        type: "image/jpeg",
        size: MAX_IMAGE_UPLOAD_BYTES + 1,
      })
    );

    // Spoofed / mismatched MIME vs extension MUST be rejected
    const mimeMismatch = validateImageUploadFile({
      name: "room.png",
      type: "image/jpeg",
      size: 2048,
    });
    assert.ok(mimeMismatch?.includes("does not match"));

    assert.ok(
      validateImageUploadFile({
        name: "fake.jpg",
        type: "application/pdf",
        size: 2048,
      })
    );
    assert.ok(
      validateImageUploadFile({
        name: "fake.svg",
        type: "image/png",
        size: 2048,
      })
    );
    assert.ok(
      validateImageUploadFile({
        name: "noext",
        type: "",
        size: 2048,
      })
    );
  });

  it("rejects images below 600x400, warns below 800x533, and accepts >=800x533 cleanly", () => {
    assert.equal(MIN_IMAGE_WIDTH, 600);
    assert.equal(MIN_IMAGE_HEIGHT, 400);
    assert.equal(RECOMMENDED_IMAGE_WIDTH, 800);
    assert.equal(RECOMMENDED_IMAGE_HEIGHT, 533);

    const tooSmall = evaluateImageDimensions({ width: 259, height: 194 });
    assert.equal(tooSmall.status, "reject");
    assert.ok(tooSmall.message?.includes("600×400"));

    const edgeSmallH = evaluateImageDimensions({ width: 800, height: 399 });
    assert.equal(edgeSmallH.status, "reject");

    const warnRes = evaluateImageDimensions({ width: 640, height: 480 });
    assert.equal(warnRes.status, "warn");
    assert.ok(warnRes.message?.includes("800×533"));

    const exactRecommended = evaluateImageDimensions({ width: 800, height: 533 });
    assert.equal(exactRecommended.status, "ok");
    assert.equal(exactRecommended.message, null);

    const hiRes = evaluateImageDimensions({ width: 1600, height: 1200 });
    assert.equal(hiRes.status, "ok");
    assert.equal(hiRes.message, null);

    const invalid = evaluateImageDimensions({ width: 0, height: 400 });
    assert.equal(invalid.status, "reject");
  });

  it("validates multiple files with async dimension inspection and revokes object URLs in implementation", async () => {
    const files = [
      new File([new Uint8Array(100)], "tiny.jpg", { type: "image/jpeg" }),
      new File([new Uint8Array(100)], "warn.png", { type: "image/png" }),
      new File([new Uint8Array(100)], "sharp.webp", { type: "image/webp" }),
      new File([new Uint8Array(100)], "mismatch.png", { type: "image/jpeg" }),
      new File([new Uint8Array(100)], "corrupt.jpg", { type: "image/jpeg" }),
    ];

    const dimsByName: Record<string, { width: number; height: number } | null> = {
      "tiny.jpg": { width: 275, height: 183 },
      "warn.png": { width: 700, height: 460 },
      "sharp.webp": { width: 1200, height: 900 },
      "corrupt.jpg": null,
    };

    const result = await validateImageFilesWithDimensions(
      files,
      async (file) => dimsByName[file.name] ?? null
    );

    assert.deepEqual(result.validIndices, [1, 2]);
    assert.equal(result.warnings.length, 1);
    assert.ok(result.warnings[0].includes("warn.png"));
    assert.equal(result.errors.length, 3);
    assert.ok(result.errors[0].includes("tiny.jpg"));
    assert.ok(result.errors[1].includes("mismatch.png"));
    assert.ok(result.errors[2].includes("corrupt.jpg"));

    const apiSrc = readSrc("api/providerApi.ts");
    assert.ok(apiSrc.includes("URL.revokeObjectURL(objectUrl)"));
  });
});

