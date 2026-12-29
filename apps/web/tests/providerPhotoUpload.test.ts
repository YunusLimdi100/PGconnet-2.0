import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApiError } from "../src/api/client.ts";
import {
  MAX_IMAGE_UPLOAD_BYTES,
  uploadProviderListingImagesSequentially,
  validateMultipleImageFiles,
  type PendingPhotoItem,
  type ProviderListingImage,
} from "../src/api/providerApi.ts";

const LISTING_ID = "2c5f9b4a-9b36-4f6a-9c52-8e40b1d7f902";

function makeFile(name: string, type = "image/jpeg", size = 1024): File {
  return new File([new Uint8Array(size)], name, { type });
}

function makeUploaded(id: string, filename: string): ProviderListingImage {
  return {
    id,
    listing_id: LISTING_ID,
    url: `https://media.example.com/${filename}`,
    content_type: "image/jpeg",
    file_size_bytes: 1024,
    display_order: 0,
    is_primary: true,
    created_at: "2026-12-29T14:00:00Z",
    original_filename: filename,
    pending_deletion: false,
    created_by_user_id: "u1",
  };
}

describe("Multiple photo selection validation", () => {
  it("separates valid JPEG/PNG/WebP files from invalid types and oversized files", () => {
    const result = validateMultipleImageFiles([
      { name: "room1.jpg", type: "image/jpeg", size: 2048 },
      { name: "icon.svg", type: "image/svg+xml", size: 512 },
      { name: "huge.png", type: "image/png", size: MAX_IMAGE_UPLOAD_BYTES + 1 },
      { name: "hall.webp", type: "image/webp", size: 4096 },
      { name: "empty.png", type: "image/png", size: 0 },
    ]);

    assert.deepEqual(result.validIndices, [0, 3]);
    assert.equal(result.errors.length, 3);
    assert.ok(result.errors[0].includes("icon.svg"));
    assert.ok(result.errors[1].includes("huge.png"));
    assert.ok(result.errors[2].includes("empty.png"));
  });
});

describe("Sequential listing photo upload queue", () => {
  it("uploads all pending photos sequentially and tracks status transitions", async () => {
    const order: string[] = [];
    const statesSeen: string[] = [];
    const items: PendingPhotoItem[] = [
      { id: "1", file: makeFile("one.jpg"), status: "pending", error: null },
      { id: "2", file: makeFile("two.png", "image/png"), status: "pending", error: null },
    ];

    const summary = await uploadProviderListingImagesSequentially(LISTING_ID, items, {
      uploadFn: async (lid, file) => {
        assert.equal(lid, LISTING_ID);
        order.push(file.name);
        return makeUploaded(file.name, file.name);
      },
      onItemUpdate: (item) => {
        statesSeen.push(`${item.id}:${item.status}`);
      },
    });

    assert.deepEqual(order, ["one.jpg", "two.png"]);
    assert.deepEqual(statesSeen, [
      "1:uploading",
      "1:uploaded",
      "2:uploading",
      "2:uploaded",
    ]);
    assert.equal(summary.succeeded.length, 2);
    assert.equal(summary.failed.length, 0);
    assert.equal(summary.storageUnavailable, false);
  });

  it("handles partial failures without losing successful uploads or re-uploading them on retry", async () => {
    const attempted: string[] = [];
    const items: PendingPhotoItem[] = [
      { id: "1", file: makeFile("first.jpg"), status: "pending", error: null },
      { id: "2", file: makeFile("second.jpg"), status: "pending", error: null },
      { id: "3", file: makeFile("third.jpg"), status: "pending", error: null },
    ];

    let attemptCount = 0;
    const firstRun = await uploadProviderListingImagesSequentially(LISTING_ID, items, {
      uploadFn: async (_lid, file) => {
        attempted.push(`run1:${file.name}`);
        if (file.name === "second.jpg") {
          throw new ApiError("http", "Unsupported image content.", { status: 415 });
        }
        return makeUploaded(file.name, file.name);
      },
    });

    assert.equal(firstRun.succeeded.length, 2);
    assert.equal(firstRun.failed.length, 1);
    assert.equal(firstRun.failed[0].file.name, "second.jpg");
    assert.equal(firstRun.storageUnavailable, false);

    // Retry with the exact returned items — already-uploaded items must NOT re-upload.
    const retryRun = await uploadProviderListingImagesSequentially(
      LISTING_ID,
      firstRun.items,
      {
        uploadFn: async (_lid, file) => {
          attemptCount += 1;
          attempted.push(`retry:${file.name}`);
          return makeUploaded(file.name, file.name);
        },
      }
    );

    assert.equal(attemptCount, 1);
    assert.ok(attempted.includes("retry:second.jpg"));
    assert.equal(retryRun.succeeded.length, 3);
    assert.equal(retryRun.failed.length, 0);
  });

  it("short-circuits remaining uploads on HTTP 503 and preserves all selected files for retry", async () => {
    let calls = 0;
    const items: PendingPhotoItem[] = [
      { id: "1", file: makeFile("a.jpg"), status: "pending", error: null },
      { id: "2", file: makeFile("b.jpg"), status: "pending", error: null },
      { id: "3", file: makeFile("c.jpg"), status: "pending", error: null },
    ];

    const summary = await uploadProviderListingImagesSequentially(LISTING_ID, items, {
      uploadFn: async () => {
        calls += 1;
        throw new ApiError("http", "Media storage is not configured.", { status: 503 });
      },
    });

    assert.equal(calls, 1);
    assert.equal(summary.storageUnavailable, true);
    assert.equal(summary.succeeded.length, 0);
    assert.equal(summary.failed.length, 3);
    assert.ok(
      summary.failed.every((f) =>
        f.error?.includes("Media storage is not configured")
      )
    );
  });
});

