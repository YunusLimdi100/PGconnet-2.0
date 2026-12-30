import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  AlertCircle,
  CheckCircle2,
  RotateCw,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { ApiError } from "../../api/client";
import {
  deleteProviderListingImage,
  fetchProviderListingImages,
  updateProviderListingImage,
  uploadProviderListingImagesSequentially,
  validateImageFilesWithDimensions,
  type PendingPhotoItem,
  type ProviderListingImage,
} from "../../api/providerApi";
import { getReadableErrorMessage } from "../../context/ListingsContext";

const R2_UNCONFIGURED_MESSAGE =
  "Uploaded image storage is temporarily unavailable in this environment. You can continue editing your listing or provide an external image URL above.";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function makeLocalId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

interface PreviewCardItem extends PendingPhotoItem {
  previewUrl: string;
}

export interface InitialUploadCarryover {
  failedItems: Array<{ file: File; error: string | null }>;
  succeededCount: number;
  storageUnavailable: boolean;
}

export function ProviderListingImagesPanel({
  listingId,
  initialCarryover,
}: {
  listingId: string;
  initialCarryover?: InitialUploadCarryover | null;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [images, setImages] = useState<ProviderListingImage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dimensionWarnings, setDimensionWarnings] = useState<string[]>([]);
  const [success, setSuccess] = useState<string | null>(null);
  const [storageUnavailable, setStorageUnavailable] = useState(
    Boolean(initialCarryover?.storageUnavailable)
  );

  // Queued/failed local photos waiting to upload or retry (with managed object URLs).
  const [queue, setQueue] = useState<PreviewCardItem[]>(() => {
    if (!initialCarryover?.failedItems?.length) return [];
    return initialCarryover.failedItems.map((entry) => ({
      id: makeLocalId(),
      file: entry.file,
      previewUrl: URL.createObjectURL(entry.file),
      status: "failed" as const,
      error: entry.error,
    }));
  });
  const [carryoverSucceededCount, setCarryoverSucceededCount] = useState<number>(
    initialCarryover?.succeededCount ?? 0
  );
  const queueRef = useRef<PreviewCardItem[]>(queue);
  queueRef.current = queue;

  const [uploading, setUploading] = useState(false);
  const [busyImageId, setBusyImageId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [orderDrafts, setOrderDrafts] = useState<Record<string, string>>({});

  // Revoke any remaining object URLs strictly on unmount.
  useEffect(() => {
    return () => {
      for (const item of queueRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const loadImages = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const resp = await fetchProviderListingImages(listingId, { signal });
        if (signal?.aborted) return;
        setImages(resp.items);
        const drafts: Record<string, string> = {};
        for (const img of resp.items) {
          drafts[img.id] = String(img.display_order);
        }
        setOrderDrafts(drafts);
        if (resp.items.length > 0 && resp.items.every((img) => img.url === null)) {
          setStorageUnavailable(true);
        }
      } catch (err) {
        if (signal?.aborted) return;
        if (err instanceof ApiError && err.kind === "aborted") return;
        if (err instanceof ApiError && err.status === 503) {
          setStorageUnavailable(true);
        } else {
          setError(getReadableErrorMessage(err));
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [listingId]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadImages(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadImages]);

  const runQueueUpload = useCallback(
    async (itemsToUpload: PreviewCardItem[]) => {
      if (uploading || storageUnavailable || itemsToUpload.length === 0) return;
      setError(null);
      setSuccess(null);
      setUploading(true);

      const previewById = new Map<string, string>();
      for (const item of itemsToUpload) {
        previewById.set(item.id, item.previewUrl);
      }

      const summary = await uploadProviderListingImagesSequentially(
        listingId,
        itemsToUpload,
        {
          onItemUpdate: (updated) => {
            setQueue((prev) =>
              prev.map((entry) =>
                entry.id === updated.id
                  ? {
                      ...updated,
                      previewUrl: previewById.get(updated.id) ?? entry.previewUrl,
                    }
                  : entry
              )
            );
          },
        }
      );

      setUploading(false);

      if (summary.storageUnavailable) {
        setStorageUnavailable(true);
      }

      // Remove uploaded items from the local queue (revoking their object URLs)
      // and refresh the server gallery so they appear as persisted photos.
      const uploadedIds = new Set(summary.succeeded.map((item) => item.id));
      if (uploadedIds.size > 0) {
        setQueue((prev) => {
          const remaining: PreviewCardItem[] = [];
          for (const item of prev) {
            if (uploadedIds.has(item.id)) {
              URL.revokeObjectURL(item.previewUrl);
            } else {
              remaining.push(item);
            }
          }
          return remaining;
        });
        await loadImages();
      }

      if (summary.succeeded.length > 0 && summary.failed.length === 0) {
        setCarryoverSucceededCount(0);
        setSuccess(
          `${summary.succeeded.length} ${summary.succeeded.length === 1 ? "photo" : "photos"} uploaded successfully.`
        );
      } else if (summary.succeeded.length > 0 && summary.failed.length > 0) {
        setError(
          `${summary.succeeded.length} photo(s) uploaded, ${summary.failed.length} failed. Retry the failed photos below.`
        );
      } else if (summary.failed.length > 0 && !summary.storageUnavailable) {
        setError(
          `${summary.failed.length} photo(s) failed to upload. You can retry or remove them below.`
        );
      }
    },
    [listingId, loadImages, uploading]
  );

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(event.target.files ?? []);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (selectedFiles.length === 0 || uploading || storageUnavailable) return;

    setError(null);
    setDimensionWarnings([]);
    setSuccess(null);

    const { validIndices, errors, warnings } =
      await validateImageFilesWithDimensions(selectedFiles);
    if (errors.length > 0) {
      setError(errors.join(" "));
    }
    if (warnings.length > 0) {
      setDimensionWarnings(warnings);
    }

    if (validIndices.length === 0) return;

    const newItems: PreviewCardItem[] = validIndices.map((idx) => {
      const file = selectedFiles[idx];
      return {
        id: makeLocalId(),
        file,
        previewUrl: URL.createObjectURL(file),
        status: "pending",
        error: null,
      };
    });

    const combined = [...queue, ...newItems];
    setQueue(combined);
    await runQueueUpload(combined);
  };

  const handleRemoveQueued = (id: string) => {
    setQueue((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  };

  const handleClearQueue = () => {
    for (const item of queue) {
      URL.revokeObjectURL(item.previewUrl);
    }
    setQueue([]);
    setCarryoverSucceededCount(0);
    setError(null);
  };

  const handlePromotePrimary = async (imageId: string) => {
    if (busyImageId) return;
    setError(null);
    setSuccess(null);
    setBusyImageId(imageId);
    try {
      await updateProviderListingImage(listingId, imageId, { is_primary: true });
      setSuccess("Primary photo updated.");
      await loadImages();
    } catch (err) {
      setError(getReadableErrorMessage(err));
    } finally {
      setBusyImageId(null);
    }
  };

  const handleUpdateOrder = async (imageId: string) => {
    if (busyImageId) return;
    const raw = orderDrafts[imageId] ?? "";
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 1000) {
      setError("Display order must be a whole number between 0 and 1,000.");
      return;
    }
    setError(null);
    setSuccess(null);
    setBusyImageId(imageId);
    try {
      await updateProviderListingImage(listingId, imageId, { display_order: parsed });
      setSuccess("Display order saved.");
      await loadImages();
    } catch (err) {
      setError(getReadableErrorMessage(err));
    } finally {
      setBusyImageId(null);
    }
  };

  const handleDelete = async (imageId: string) => {
    if (busyImageId) return;
    setError(null);
    setSuccess(null);
    setBusyImageId(imageId);
    try {
      await deleteProviderListingImage(listingId, imageId);
      setConfirmDeleteId(null);
      setSuccess("Photo deleted.");
      await loadImages();
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) {
        setStorageUnavailable(true);
      } else {
        setError(getReadableErrorMessage(err));
      }
    } finally {
      setBusyImageId(null);
    }
  };

  const failedQueueCount = useMemo(
    () => queue.filter((item) => item.status === "failed").length,
    [queue]
  );

  return (
    <section
      id="images"
      aria-labelledby="provider-images-heading"
      className="scroll-mt-24 rounded-[12px] border border-line bg-card p-6 sm:p-8"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 id="provider-images-heading" className="font-serif text-[24px] text-ink">
            Property Photos
          </h2>
          <p className="mt-1 text-[13px] text-ink-secondary">
            Select one or more JPEG, PNG, or WebP photos (up to 5 MiB each). The first uploaded photo becomes primary.
          </p>
        </div>

        <div>
          <input
            ref={fileInputRef}
            id="provider-image-upload-input"
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            disabled={uploading || storageUnavailable}
            onChange={handleFileChange}
            className="sr-only peer"
          />
          <label
            htmlFor="provider-image-upload-input"
            aria-disabled={uploading || storageUnavailable || undefined}
            className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[8px] px-4 text-[13px] font-medium transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2 sm:min-h-[40px] ${
              uploading || storageUnavailable
                ? "cursor-not-allowed border border-line bg-raised text-ink-muted"
                : "cursor-pointer bg-accent text-card hover:bg-accent-hover"
            }`}
          >
            <Upload size={15} aria-hidden="true" />
            <span>
              {uploading
                ? "Uploading..."
                : storageUnavailable
                  ? "Uploads unavailable"
                  : "Add photos"}
            </span>
          </label>
        </div>
      </div>

      {storageUnavailable && (
        <div
          role="status"
          className="mt-5 flex items-start gap-2.5 rounded-[8px] border border-warning/40 bg-warning/10 px-4 py-3 text-[13px] text-ink"
        >
          <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-medium">{R2_UNCONFIGURED_MESSAGE}</p>
            {queue.length > 0 && (
              <p className="mt-1 text-ink-secondary">
                Your listing was saved successfully. Your selected photos are kept below so you can retry once storage is enabled, or continue without photos.
              </p>
            )}
          </div>
        </div>
      )}

      {carryoverSucceededCount > 0 && queue.length > 0 && (
        <div
          role="status"
          className="mt-4 rounded-[8px] border border-success/30 bg-success/10 px-4 py-3 text-[13px] text-success-text"
        >
          {carryoverSucceededCount} photo(s) uploaded with your listing. Only the failed photo(s) below remain to retry.
        </div>
      )}

      {success && (
        <div
          role="status"
          aria-live="polite"
          className="mt-4 flex items-center gap-2 rounded-[8px] border border-success/30 bg-success/10 px-4 py-3 text-[13px] text-success-text"
        >
          <CheckCircle2 size={16} aria-hidden="true" />
          <span>{success}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-[8px] border border-danger/30 bg-danger/5 px-4 py-3 text-[13px] text-danger-text"
        >
          {error}
        </div>
      )}

      {dimensionWarnings.length > 0 && (
        <div
          role="status"
          aria-live="polite"
          className="mt-4 rounded-[8px] border border-warning/40 bg-warning/10 px-4 py-3 text-[12px] text-ink"
        >
          <p className="font-medium">Image resolution warning:</p>
          <ul className="mt-1 list-disc pl-5 text-ink-secondary">
            {dimensionWarnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Pending / failed local upload queue (with retry & continue-without-photos) */}
      {queue.length > 0 && (
        <div className="mt-6 rounded-[10px] border border-line-strong bg-raised/60 p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="font-mono text-[11px] uppercase tracking-[0.1em] text-ink-secondary">
              {uploading
                ? "Uploading selected photos..."
                : `${failedQueueCount} photo(s) pending retry`}
            </p>
            <div className="flex flex-wrap gap-2">
              {!storageUnavailable && (
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => void runQueueUpload(queue)}
                  className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-[6px] bg-ink px-3.5 text-[12px] font-medium text-card hover:bg-accent disabled:opacity-50 sm:min-h-[32px] sm:px-3"
                >
                  <RotateCw size={12} aria-hidden="true" />
                  <span>Retry failed uploads</span>
                </button>
              )}
              <button
                type="button"
                disabled={uploading}
                onClick={handleClearQueue}
                className="inline-flex min-h-[44px] cursor-pointer items-center rounded-[6px] border border-line-strong bg-card px-3.5 text-[12px] text-ink hover:bg-raised disabled:opacity-50 sm:min-h-[32px] sm:px-3"
              >
                Continue without photos
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {queue.map((item) => (
              <div
                key={item.id}
                className="overflow-hidden rounded-[8px] border border-line bg-card"
              >
                <div className="relative aspect-[16/10] bg-raised">
                  <img
                    src={item.previewUrl}
                    alt={item.file.name}
                    className="h-full w-full object-cover"
                  />
                  <span
                    className={`absolute top-2 left-2 rounded-full px-2 py-0.5 font-mono text-[10px] uppercase text-card ${
                      item.status === "failed"
                        ? "bg-danger"
                        : item.status === "uploading"
                          ? "bg-accent"
                          : "bg-ink"
                    }`}
                  >
                    {item.status === "failed"
                      ? "Not uploaded"
                      : item.status === "uploading"
                        ? "Uploading"
                        : "Queued"}
                  </span>
                  <button
                    type="button"
                    disabled={uploading}
                    aria-label={`Remove ${item.file.name}`}
                    onClick={() => handleRemoveQueued(item.id)}
                    className="absolute top-2 right-2 inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-ink/80 text-card hover:bg-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 disabled:opacity-40 sm:h-7 sm:w-7"
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
                <div className="p-2.5 text-[12px]">
                  <p className="truncate font-medium text-ink">{item.file.name}</p>
                  <p className="font-mono text-[11px] text-ink-muted tabular-nums">
                    {formatFileSize(item.file.size)}
                  </p>
                  {item.error && (
                    <p className="mt-1 text-[11px] text-danger-text">{item.error}</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Persisted listing images */}
      <div className="mt-6">
        {loading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2].map((n) => (
              <div key={n} className="h-48 animate-pulse rounded-[10px] border border-line bg-raised" />
            ))}
          </div>
        ) : images.length === 0 ? (
          queue.length === 0 && (
            <div className="rounded-[10px] border border-dashed border-line-strong bg-raised/50 p-8 text-center text-[13px] text-ink-secondary">
              No uploaded photos yet. Use <strong className="font-medium text-ink">Add photos</strong> above or provide an external{" "}
              <span className="font-mono text-ink">http(s)://</span> image URL in the listing form.
            </div>
          )
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {images.map((img) => (
              <article
                key={img.id}
                className="flex flex-col overflow-hidden rounded-[10px] border border-line bg-canvas"
              >
                <div className="relative aspect-[16/10] bg-raised">
                  {img.url ? (
                    <img
                      src={img.url}
                      alt={img.original_filename}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center px-4 text-center text-[12px] text-ink-muted">
                      Preview unavailable (media storage unconfigured)
                    </div>
                  )}
                  {img.is_primary && (
                    <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-ink px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] text-card">
                      <Star size={10} fill="currentColor" aria-hidden="true" />
                      Primary
                    </span>
                  )}
                  {img.pending_deletion && (
                    <span className="absolute top-2 right-2 rounded-full bg-danger px-2 py-0.5 font-mono text-[10px] uppercase text-card">
                      Pending delete
                    </span>
                  )}
                </div>

                <div className="flex flex-1 flex-col gap-3 p-3.5 text-[12px]">
                  <div>
                    <p className="truncate font-medium text-ink">{img.original_filename}</p>
                    <p className="font-mono text-[11px] text-ink-muted tabular-nums">
                      {img.content_type} · {formatFileSize(img.file_size_bytes)}
                    </p>
                  </div>

                  {!img.pending_deletion && (
                    <>
                      <div className="flex items-center gap-2">
                        <label
                          htmlFor={`order-${img.id}`}
                          className="font-mono text-[10px] uppercase text-ink-muted"
                        >
                          Order
                        </label>
                        <input
                          id={`order-${img.id}`}
                          type="number"
                          min={0}
                          max={1000}
                          value={orderDrafts[img.id] ?? String(img.display_order)}
                          onChange={(e) =>
                            setOrderDrafts((prev) => ({
                              ...prev,
                              [img.id]: e.target.value,
                            }))
                          }
                          className="min-h-[44px] w-20 rounded-[6px] border border-line bg-card px-2 font-mono text-[12px] text-ink focus:border-accent focus:outline-none sm:min-h-[32px]"
                        />
                        <button
                          type="button"
                          disabled={busyImageId === img.id}
                          onClick={() => handleUpdateOrder(img.id)}
                          className="inline-flex min-h-[44px] cursor-pointer items-center rounded-[6px] border border-line bg-card px-3.5 text-[12px] text-ink hover:bg-raised disabled:opacity-50 sm:min-h-[32px] sm:px-2.5"
                        >
                          Save
                        </button>
                      </div>

                      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5">
                        {!img.is_primary ? (
                          <button
                            type="button"
                            disabled={busyImageId === img.id}
                            onClick={() => handlePromotePrimary(img.id)}
                            className="inline-flex min-h-[44px] cursor-pointer items-center font-medium text-accent hover:underline disabled:opacity-50 sm:min-h-[32px]"
                          >
                            Set primary
                          </button>
                        ) : (
                          <span className="font-mono text-[10px] uppercase text-success-text">
                            Current primary
                          </span>
                        )}

                        {confirmDeleteId !== img.id ? (
                          <button
                            type="button"
                            disabled={busyImageId === img.id || storageUnavailable}
                            onClick={() => setConfirmDeleteId(img.id)}
                            className="inline-flex min-h-[44px] cursor-pointer items-center gap-1 text-danger-text hover:underline disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-[32px]"
                          >
                            <Trash2 size={12} aria-hidden="true" />
                            <span>Delete</span>
                          </button>
                        ) : (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busyImageId === img.id}
                              onClick={() => handleDelete(img.id)}
                              className="inline-flex min-h-[44px] cursor-pointer items-center rounded-[4px] bg-danger px-3 font-medium text-card disabled:opacity-50 sm:min-h-[28px] sm:px-2"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="inline-flex min-h-[44px] cursor-pointer items-center px-2 text-ink-secondary hover:text-ink sm:min-h-[28px] sm:px-1"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
