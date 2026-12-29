import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { ArrowLeft, CheckCircle2, Upload, X } from "lucide-react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { ApiError } from "../../api/client";
import type { V1GenderPreference, V1RoomType } from "../../api/listingsV1Api";
import {
  createProviderListing,
  fetchProviderListingById,
  updateProviderListing,
  uploadProviderListingImagesSequentially,
  validateMultipleImageFiles,
  validateProviderListingForm,
  type PendingPhotoItem,
  type ProviderListingStatus,
} from "../../api/providerApi";
import { DataErrorState } from "../../components/DataStates";
import { getReadableErrorMessage } from "../../context/ListingsContext";
import {
  AMENITY_KEYS,
  AMENITY_LABELS,
  CITIES,
  GENDER_POLICY_LABELS,
  ROOM_TYPE_LABELS,
  ROOM_TYPES,
  type AmenityKey,
} from "../../data/listings";
import {
  ProviderListingImagesPanel,
  type InitialUploadCarryover,
} from "./ProviderListingImagesPanel";
import { ProviderPortalLayout } from "./ProviderPortalLayout";

const GENDER_OPTIONS: readonly V1GenderPreference[] = ["any", "female", "male"];

interface LocalDraftPhoto extends PendingPhotoItem {
  previewUrl: string;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ProviderListingFormPage() {
  const { listingId } = useParams<{ listingId?: string }>();
  const isEdit = Boolean(listingId);
  const navigate = useNavigate();
  const location = useLocation();
  const navState = location.state as
    | {
        justCreated?: boolean;
        uploadedPhotosCount?: number;
        photoCarryover?: InitialUploadCarryover;
      }
    | null;
  const justCreated = Boolean(navState?.justCreated);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [loading, setLoading] = useState(isEdit);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [title, setTitle] = useState("");
  const [city, setCity] = useState<string>(CITIES[0]);
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [discountPercent, setDiscountPercent] = useState("0");
  const [roomType, setRoomType] = useState<V1RoomType>("single");
  const [amenities, setAmenities] = useState<AmenityKey[]>([]);
  const [genderPreference, setGenderPreference] = useState<V1GenderPreference>("any");
  const [vegOnly, setVegOnly] = useState(false);
  const [foodAvailable, setFoodAvailable] = useState<"unknown" | "yes" | "no">("unknown");
  const [minimumStayMonths, setMinimumStayMonths] = useState("");
  const [availableFrom, setAvailableFrom] = useState("");
  const [occupancyLimit, setOccupancyLimit] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [status, setStatus] = useState<ProviderListingStatus>("active");

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(() => {
    if (!justCreated) return null;
    if (navState?.photoCarryover?.failedItems?.length) {
      return "Listing created successfully. Some selected photos could not be uploaded — review them in Property Photos below.";
    }
    if (navState?.uploadedPhotosCount && navState.uploadedPhotosCount > 0) {
      return `Listing created and ${navState.uploadedPhotosCount} ${navState.uploadedPhotosCount === 1 ? "photo" : "photos"} uploaded successfully.`;
    }
    return "Listing created successfully. You can continue editing or upload photos below.";
  });
  const [submitting, setSubmitting] = useState(false);
  const [uploadStage, setUploadStage] = useState<string | null>(null);

  // Create-mode photo selection queue (object URLs revoked on removal/unmount).
  const [draftPhotos, setDraftPhotos] = useState<LocalDraftPhoto[]>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const draftPhotosRef = useRef<LocalDraftPhoto[]>(draftPhotos);
  draftPhotosRef.current = draftPhotos;

  useEffect(() => {
    return () => {
      for (const item of draftPhotosRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
    };
  }, []);

  const handleSelectDraftPhotos = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.target.files ?? []);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (selected.length === 0) return;

    setPhotoError(null);
    const { validIndices, errors } = validateMultipleImageFiles(selected);
    if (errors.length > 0) {
      setPhotoError(errors.join(" "));
    }
    if (validIndices.length === 0) return;

    const nextItems: LocalDraftPhoto[] = validIndices.map((idx) => {
      const file = selected[idx];
      return {
        id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        status: "pending",
        error: null,
      };
    });
    setDraftPhotos((prev) => [...prev, ...nextItems]);
  };

  const handleRemoveDraftPhoto = (id: string) => {
    setDraftPhotos((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  };

  useEffect(() => {
    if (!isEdit || !listingId) {
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);

    fetchProviderListingById(listingId, { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        setTitle(data.title);
        setCity(data.city);
        setDescription(data.description ?? "");
        setPrice(data.price !== null ? String(data.price) : "");
        setDiscountPercent(String(data.discount_percent ?? 0));
        setRoomType(data.room_type);
        setAmenities(
          data.amenities.filter((a): a is AmenityKey =>
            (AMENITY_KEYS as readonly string[]).includes(a)
          )
        );
        setGenderPreference(data.gender_preference);
        setVegOnly(data.veg_only);
        setFoodAvailable(
          data.food_available === true
            ? "yes"
            : data.food_available === false
              ? "no"
              : "unknown"
        );
        setMinimumStayMonths(
          data.minimum_stay_months !== null ? String(data.minimum_stay_months) : ""
        );
        setAvailableFrom(data.available_from ?? "");
        setOccupancyLimit(
          data.occupancy_limit !== null ? String(data.occupancy_limit) : ""
        );
        setImageUrl(data.image_url ?? "");
        setStatus(data.status);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.kind === "aborted") return;
        setLoadError(getReadableErrorMessage(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [isEdit, listingId, reloadTick]);

  const toggleAmenity = (key: AmenityKey) => {
    setAmenities((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setSubmitError(null);
    setSavedNotice(null);

    const errors = validateProviderListingForm({
      title,
      city,
      allowedCities: CITIES,
      description,
      price,
      discountPercent,
      roomType,
      minimumStayMonths,
      occupancyLimit,
      imageUrl,
    });
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      return;
    }

    const payload = {
      title: title.trim(),
      city: city.trim(),
      description: description.trim() ? description.trim() : null,
      price: price.trim() ? Number(price) : null,
      discount_percent: discountPercent.trim() ? Number(discountPercent) : 0,
      room_type: roomType,
      amenities,
      gender_preference: genderPreference,
      veg_only: vegOnly,
      food_available:
        foodAvailable === "yes" ? true : foodAvailable === "no" ? false : null,
      minimum_stay_months: minimumStayMonths.trim()
        ? Number.parseInt(minimumStayMonths, 10)
        : null,
      available_from: availableFrom.trim() ? availableFrom.trim() : null,
      occupancy_limit: occupancyLimit.trim()
        ? Number.parseInt(occupancyLimit, 10)
        : null,
      image_url: imageUrl.trim() ? imageUrl.trim() : null,
      status,
    };

    setSubmitting(true);
    setUploadStage(null);
    try {
      if (isEdit && listingId) {
        await updateProviderListing(listingId, payload);
        setSavedNotice("Listing updated successfully.");
      } else {
        const created = await createProviderListing(payload);
        if (draftPhotos.length === 0) {
          navigate(`/provider/listings/${created.id}/edit`, {
            replace: true,
            state: { justCreated: true },
          });
          return;
        }

        setUploadStage(`Uploading ${draftPhotos.length} photo(s)...`);
        const summary = await uploadProviderListingImagesSequentially(
          created.id,
          draftPhotos,
          {
            onItemUpdate: (updated) => {
              setDraftPhotos((prev) =>
                prev.map((item) =>
                  item.id === updated.id
                    ? { ...updated, previewUrl: item.previewUrl }
                    : item
                )
              );
            },
          }
        );

        const navTarget = `/provider/listings/${created.id}/edit#images`;
        if (summary.failed.length > 0) {
          navigate(navTarget, {
            replace: true,
            state: {
              justCreated: true,
              photoCarryover: {
                failedItems: summary.failed.map((item) => ({
                  file: item.file,
                  error: item.error,
                })),
                succeededCount: summary.succeeded.length,
                storageUnavailable: summary.storageUnavailable,
              } satisfies InitialUploadCarryover,
            },
          });
        } else {
          navigate(navTarget, {
            replace: true,
            state: {
              justCreated: true,
              uploadedPhotosCount: summary.succeeded.length,
            },
          });
        }
      }
    } catch (err) {
      setSubmitError(getReadableErrorMessage(err));
    } finally {
      setSubmitting(false);
      setUploadStage(null);
    }
  };

  return (
    <ProviderPortalLayout
      title={isEdit ? "Edit Listing" : "Add Listing"}
      subtitle={
        isEdit
          ? "Update details, change publishing status, or manage images for this residence."
          : "Publish immediately to students or save as a draft while finalizing details."
      }
    >
      <div className="mb-6">
        <Link
          to="/provider/listings"
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-accent hover:underline"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Back to My Listings</span>
        </Link>
      </div>

      {loading ? (
        <div className="h-96 animate-pulse rounded-[12px] border border-line bg-raised" />
      ) : loadError ? (
        <DataErrorState
          title="Unable to load listing"
          message={loadError}
          onRetry={() => setReloadTick((t) => t + 1)}
        />
      ) : (
        <div className="space-y-8">
          <form
            onSubmit={handleSubmit}
            noValidate
            className="rounded-[12px] border border-line bg-card p-6 sm:p-8"
          >
            {savedNotice && (
              <div
                role="status"
                aria-live="polite"
                className="mb-6 flex items-center gap-2 rounded-[8px] border border-success/30 bg-success/10 px-4 py-3 text-[13px] text-success-text"
              >
                <CheckCircle2 size={16} aria-hidden="true" />
                <span>{savedNotice}</span>
              </div>
            )}

            {submitError && (
              <div
                role="alert"
                className="mb-6 rounded-[8px] border border-danger/30 bg-danger/5 px-4 py-3 text-[13px] text-danger-text"
              >
                {submitError}
              </div>
            )}

            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label
                  htmlFor="listing-title"
                  className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
                >
                  Title *
                </label>
                <input
                  id="listing-title"
                  type="text"
                  maxLength={160}
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Indiranagar Sunlit PG"
                  className="mt-1.5 h-11 w-full rounded-[8px] border border-line bg-raised px-3.5 text-[15px] text-ink focus:border-accent focus:outline-none"
                />
                {fieldErrors.title && (
                  <p className="mt-1 text-[12px] text-danger-text">{fieldErrors.title}</p>
                )}
              </div>

              <div>
                <label
                  htmlFor="listing-city"
                  className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
                >
                  City *
                </label>
                <select
                  id="listing-city"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="mt-1.5 h-11 w-full rounded-[8px] border border-line bg-raised px-3.5 text-[15px] text-ink focus:border-accent focus:outline-none"
                >
                  {CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                {fieldErrors.city && (
                  <p className="mt-1 text-[12px] text-danger-text">{fieldErrors.city}</p>
                )}
              </div>

              <div>
                <label
                  htmlFor="listing-room-type"
                  className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
                >
                  Room type *
                </label>
                <select
                  id="listing-room-type"
                  value={roomType}
                  onChange={(e) => setRoomType(e.target.value as V1RoomType)}
                  className="mt-1.5 h-11 w-full rounded-[8px] border border-line bg-raised px-3.5 text-[15px] text-ink focus:border-accent focus:outline-none"
                >
                  {ROOM_TYPES.map((rt) => (
                    <option key={rt} value={rt}>
                      {ROOM_TYPE_LABELS[rt]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="listing-description"
                    className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
                  >
                    Description
                  </label>
                  <span className="font-mono text-[10px] text-ink-muted tabular-nums">
                    {description.length}/2000
                  </span>
                </div>
                <textarea
                  id="listing-description"
                  rows={4}
                  maxLength={2000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Highlight neighborhood access, room features, and house policies."
                  className="mt-1.5 w-full rounded-[8px] border border-line bg-raised px-3.5 py-2.5 text-[14px] text-ink focus:border-accent focus:outline-none"
                />
                {fieldErrors.description && (
                  <p className="mt-1 text-[12px] text-danger-text">{fieldErrors.description}</p>
                )}
              </div>

              <div>
                <label
                  htmlFor="listing-price"
                  className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
                >
                  Monthly rent (INR)
                </label>
                <input
                  id="listing-price"
                  type="number"
                  min={0}
                  step="0.01"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="12000"
                  className="mt-1.5 h-11 w-full rounded-[8px] border border-line bg-raised px-3.5 font-mono text-[14px] text-ink focus:border-accent focus:outline-none"
                />
                {fieldErrors.price && (
                  <p className="mt-1 text-[12px] text-danger-text">{fieldErrors.price}</p>
                )}
              </div>

              <div>
                <label
                  htmlFor="listing-discount"
                  className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
                >
                  Discount (%)
                </label>
                <input
                  id="listing-discount"
                  type="number"
                  min={0}
                  max={100}
                  step="0.01"
                  value={discountPercent}
                  onChange={(e) => setDiscountPercent(e.target.value)}
                  className="mt-1.5 h-11 w-full rounded-[8px] border border-line bg-raised px-3.5 font-mono text-[14px] text-ink focus:border-accent focus:outline-none"
                />
                {fieldErrors.discount_percent && (
                  <p className="mt-1 text-[12px] text-danger-text">
                    {fieldErrors.discount_percent}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="listing-gender"
                  className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
                >
                  Gender preference
                </label>
                <select
                  id="listing-gender"
                  value={genderPreference}
                  onChange={(e) =>
                    setGenderPreference(e.target.value as V1GenderPreference)
                  }
                  className="mt-1.5 h-11 w-full rounded-[8px] border border-line bg-raised px-3.5 text-[14px] text-ink focus:border-accent focus:outline-none"
                >
                  {GENDER_OPTIONS.map((g) => (
                    <option key={g} value={g}>
                      {GENDER_POLICY_LABELS[g]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="listing-food"
                  className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
                >
                  Food availability
                </label>
                <select
                  id="listing-food"
                  value={foodAvailable}
                  onChange={(e) =>
                    setFoodAvailable(e.target.value as "unknown" | "yes" | "no")
                  }
                  className="mt-1.5 h-11 w-full rounded-[8px] border border-line bg-raised px-3.5 text-[14px] text-ink focus:border-accent focus:outline-none"
                >
                  <option value="unknown">Not specified</option>
                  <option value="yes">Available</option>
                  <option value="no">Not available</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="listing-min-stay"
                  className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
                >
                  Minimum stay (months)
                </label>
                <input
                  id="listing-min-stay"
                  type="number"
                  min={1}
                  max={60}
                  step="1"
                  value={minimumStayMonths}
                  onChange={(e) => setMinimumStayMonths(e.target.value)}
                  placeholder="3"
                  className="mt-1.5 h-11 w-full rounded-[8px] border border-line bg-raised px-3.5 font-mono text-[14px] text-ink focus:border-accent focus:outline-none"
                />
                {fieldErrors.minimum_stay_months && (
                  <p className="mt-1 text-[12px] text-danger-text">
                    {fieldErrors.minimum_stay_months}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="listing-occupancy"
                  className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
                >
                  Occupancy limit
                </label>
                <input
                  id="listing-occupancy"
                  type="number"
                  min={1}
                  max={500}
                  step="1"
                  value={occupancyLimit}
                  onChange={(e) => setOccupancyLimit(e.target.value)}
                  placeholder="20"
                  className="mt-1.5 h-11 w-full rounded-[8px] border border-line bg-raised px-3.5 font-mono text-[14px] text-ink focus:border-accent focus:outline-none"
                />
                {fieldErrors.occupancy_limit && (
                  <p className="mt-1 text-[12px] text-danger-text">
                    {fieldErrors.occupancy_limit}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="listing-available-from"
                  className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
                >
                  Available from
                </label>
                <input
                  id="listing-available-from"
                  type="date"
                  value={availableFrom}
                  onChange={(e) => setAvailableFrom(e.target.value)}
                  className="mt-1.5 h-11 w-full rounded-[8px] border border-line bg-raised px-3.5 font-mono text-[14px] text-ink focus:border-accent focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="listing-status"
                  className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
                >
                  Publishing status
                </label>
                <select
                  id="listing-status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as ProviderListingStatus)}
                  className="mt-1.5 h-11 w-full rounded-[8px] border border-line bg-raised px-3.5 text-[14px] text-ink focus:border-accent focus:outline-none"
                >
                  <option value="active">Active — Publish immediately</option>
                  <option value="draft">Draft — Save privately</option>
                  {isEdit && <option value="inactive">Inactive — Hidden from students</option>}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="listing-image-url"
                  className="block font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted"
                >
                  External image URL (optional)
                </label>
                <input
                  id="listing-image-url"
                  type="url"
                  maxLength={500}
                  value={imageUrl}
                  onChange={(e) => setImageUrl(e.target.value)}
                  placeholder="https://example.com/photo.jpg"
                  className="mt-1.5 h-11 w-full rounded-[8px] border border-line bg-raised px-3.5 font-mono text-[13px] text-ink focus:border-accent focus:outline-none"
                />
                {fieldErrors.image_url && (
                  <p className="mt-1 text-[12px] text-danger-text">{fieldErrors.image_url}</p>
                )}
              </div>

              {/* Amenities chips */}
              <fieldset className="sm:col-span-2">
                <legend className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">
                  Amenities
                </legend>
                <div className="mt-2 flex flex-wrap gap-2">
                  {AMENITY_KEYS.map((key) => {
                    const checked = amenities.includes(key);
                    return (
                      <label
                        key={key}
                        className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-[8px] border px-3.5 text-[13px] font-medium transition-colors ${
                          checked
                            ? "border-accent bg-accent text-card"
                            : "border-line bg-raised text-ink-secondary hover:border-line-strong hover:text-ink"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleAmenity(key)}
                          className="sr-only"
                        />
                        <span>{AMENITY_LABELS[key]}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              <div className="sm:col-span-2">
                <label className="inline-flex cursor-pointer items-center gap-2.5 text-[14px] text-ink">
                  <input
                    type="checkbox"
                    checked={vegOnly}
                    onChange={(e) => setVegOnly(e.target.checked)}
                    className="h-4 w-4 cursor-pointer accent-accent"
                  />
                  <span>Vegetarian-only property</span>
                </label>
              </div>

              {/* Integrated Property Photos selector during listing creation */}
              {!isEdit && (
                <div className="sm:col-span-2 border-t border-line pt-6">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <h2 className="font-serif text-[22px] text-ink">
                        Property Photos
                      </h2>
                      <p className="mt-0.5 text-[13px] text-ink-secondary">
                        Optional. Select JPEG, PNG, or WebP photos (up to 5 MiB each). They will upload right after your listing is created.
                      </p>
                    </div>
                    <div>
                      <input
                        ref={fileInputRef}
                        id="create-listing-photos-input"
                        type="file"
                        multiple
                        accept="image/jpeg,image/png,image/webp"
                        disabled={submitting}
                        onChange={handleSelectDraftPhotos}
                        className="sr-only"
                      />
                      <label
                        htmlFor="create-listing-photos-input"
                        className={`inline-flex h-10 items-center gap-2 rounded-[8px] border border-line-strong bg-raised px-4 text-[13px] font-medium text-ink transition-colors hover:bg-card ${
                          submitting ? "cursor-not-allowed opacity-50" : "cursor-pointer"
                        }`}
                      >
                        <Upload size={15} aria-hidden="true" />
                        <span>Select photos</span>
                      </label>
                    </div>
                  </div>

                  {photoError && (
                    <div
                      role="alert"
                      className="mt-3 rounded-[8px] border border-danger/30 bg-danger/5 px-3.5 py-2.5 text-[12px] text-danger-text"
                    >
                      {photoError}
                    </div>
                  )}

                  {draftPhotos.length === 0 ? (
                    <div className="mt-4 rounded-[10px] border border-dashed border-line-strong bg-raised/50 p-6 text-center text-[13px] text-ink-secondary">
                      No photos selected yet. You can publish now and add photos anytime later.
                    </div>
                  ) : (
                    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {draftPhotos.map((item, idx) => (
                        <div
                          key={item.id}
                          className="overflow-hidden rounded-[8px] border border-line bg-canvas"
                        >
                          <div className="relative aspect-[16/10] bg-raised">
                            <img
                              src={item.previewUrl}
                              alt={item.file.name}
                              className="h-full w-full object-cover"
                            />
                            {idx === 0 && (
                              <span className="absolute top-2 left-2 rounded-full bg-ink px-2 py-0.5 font-mono text-[10px] uppercase text-card">
                                First / Primary
                              </span>
                            )}
                            <button
                              type="button"
                              disabled={submitting}
                              aria-label={`Remove ${item.file.name}`}
                              onClick={() => handleRemoveDraftPhoto(item.id)}
                              className="absolute top-2 right-2 inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-ink/80 text-card hover:bg-ink disabled:opacity-40"
                            >
                              <X size={13} aria-hidden="true" />
                            </button>
                          </div>
                          <div className="p-2.5 text-[12px]">
                            <p className="truncate font-medium text-ink">
                              {item.file.name}
                            </p>
                            <p className="font-mono text-[11px] text-ink-muted tabular-nums">
                              {formatFileSize(item.file.size)}
                              {item.status === "uploading" ? " · Uploading..." : ""}
                              {item.status === "uploaded" ? " · Uploaded" : ""}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-line pt-6">
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex h-11 cursor-pointer items-center justify-center rounded-[8px] bg-accent px-6 text-[14px] font-medium text-card transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                {uploadStage
                  ? uploadStage
                  : submitting
                    ? isEdit
                      ? "Saving changes..."
                      : "Creating listing..."
                    : isEdit
                      ? "Save changes"
                      : status === "draft"
                        ? "Save draft"
                        : "Publish listing"}
              </button>
              <Link
                to="/provider/listings"
                className="inline-flex h-11 items-center justify-center rounded-[8px] border border-line-strong bg-card px-5 text-[14px] font-medium text-ink hover:bg-raised"
              >
                Cancel
              </Link>
            </div>
          </form>

          {isEdit && listingId && (
            <ProviderListingImagesPanel
              listingId={listingId}
              initialCarryover={navState?.photoCarryover ?? null}
            />
          )}
        </div>
      )}
    </ProviderPortalLayout>
  );
}

