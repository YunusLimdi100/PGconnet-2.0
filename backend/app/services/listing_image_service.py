"""Business logic for Cloudflare R2-backed listing image management."""

from __future__ import annotations

import logging
import math
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.models.listing_image import ListingImage
from backend.app.models.pg_listing import PGListing
from backend.app.repositories import (
    contractor_repository,
    listing_image_repository,
    listing_repository,
    provider_repository,
)
from backend.app.services.storage_service import (
    MAX_IMAGES_PER_LISTING,
    ObjectStorageBackend,
    StorageOperationError,
    build_storage_key,
    validate_and_process_image,
)

logger = logging.getLogger("pgconnect.media")


class MediaError(Exception):
    """Base domain error for listing media operations."""


class MediaListingNotFoundError(MediaError):
    """Raised when the target listing is missing, inactive (public), or unassigned."""


class MediaImageNotFoundError(MediaError):
    """Raised when the requested image does not exist on the given listing."""


class MediaFileTooLargeError(MediaError):
    """Raised when an uploaded image exceeds the configured size cap."""


class InvalidPrimaryImageUpdateError(MediaError):
    """Raised when an update would leave a listing without a consistent primary image."""


class MediaDeletionPendingError(MediaError):
    """Raised when DB marked image pending deletion but R2 delete failed."""


class MediaLimitExceededError(MediaError):
    """Raised when a listing has already reached MAX_IMAGES_PER_LISTING."""


def _resolve_listing(
    db: Session,
    *,
    listing_id: uuid.UUID,
    contractor_id: uuid.UUID | None = None,
    owner_user_id: uuid.UUID | None = None,
    public_only: bool = False,
    for_update: bool = False,
) -> PGListing:
    if owner_user_id is not None:
        listing = provider_repository.get_owned_listing(
            db,
            owner_user_id=owner_user_id,
            listing_id=listing_id,
        )
    elif contractor_id is not None:
        listing = contractor_repository.get_assigned_listing(
            db,
            contractor_id=contractor_id,
            listing_id=listing_id,
        )
    elif public_only:
        listing = listing_repository.get_active_by_id(db, listing_id)
    else:
        listing = listing_repository.get_by_id(db, listing_id)

    if listing is None:
        raise MediaListingNotFoundError("Listing not found.")

    if for_update:
        # Serialize concurrent primary-image swaps per listing on PostgreSQL.
        db.execute(
            select(PGListing.id)
            .where(PGListing.id == listing.id)
            .with_for_update()
        )
    return listing


def _build_url(
    image: ListingImage,
    storage: ObjectStorageBackend | None,
) -> str | None:
    if storage is None:
        return None
    return storage.build_public_url(image.storage_key)


def serialize_public_image(
    image: ListingImage,
    storage: ObjectStorageBackend | None,
) -> dict:
    return {
        "id": image.id,
        "listing_id": image.listing_id,
        "url": _build_url(image, storage),
        "content_type": image.content_type,
        "file_size_bytes": image.file_size_bytes,
        "display_order": image.display_order,
        "is_primary": image.is_primary,
        "created_at": image.created_at,
    }


def serialize_manage_image(
    image: ListingImage,
    storage: ObjectStorageBackend | None,
) -> dict:
    data = serialize_public_image(image, storage)
    data["original_filename"] = image.original_filename
    data["pending_deletion"] = image.pending_deletion
    data["created_by_user_id"] = image.created_by_user_id
    return data


def list_public_images(
    db: Session,
    *,
    listing_id: uuid.UUID,
) -> list[ListingImage]:
    _resolve_listing(db, listing_id=listing_id, public_only=True)
    return listing_image_repository.list_for_listing(
        db,
        listing_id=listing_id,
        include_pending_deletion=False,
    )


def list_managed_images(
    db: Session,
    *,
    listing_id: uuid.UUID,
    contractor_id: uuid.UUID | None = None,
    owner_user_id: uuid.UUID | None = None,
) -> list[ListingImage]:
    _resolve_listing(
        db,
        listing_id=listing_id,
        contractor_id=contractor_id,
        owner_user_id=owner_user_id,
    )
    return listing_image_repository.list_for_listing(
        db,
        listing_id=listing_id,
        include_pending_deletion=True,
    )


def upload_listing_image(
    db: Session,
    *,
    listing_id: uuid.UUID,
    actor_user_id: uuid.UUID,
    data: bytes,
    original_filename: str | None,
    max_bytes: int,
    storage: ObjectStorageBackend,
    contractor_id: uuid.UUID | None = None,
    owner_user_id: uuid.UUID | None = None,
    max_images_per_listing: int = MAX_IMAGES_PER_LISTING,
) -> ListingImage:
    """Validate, optimize to WebP, enforce listing cap under lock, upload to R2, and persist."""
    listing = _resolve_listing(
        db,
        listing_id=listing_id,
        contractor_id=contractor_id,
        owner_user_id=owner_user_id,
        for_update=True,
    )

    # Check per-listing cap under the parent listing row lock BEFORE expensive
    # image decoding or external storage upload so concurrent uploads cannot
    # exceed `max_images_per_listing` or leave orphaned R2 objects.
    active_count = listing_image_repository.count_active_for_listing(
        db, listing_id=listing.id
    )
    if active_count >= max_images_per_listing:
        raise MediaLimitExceededError(
            f"Maximum of {max_images_per_listing} images per listing reached."
        )

    if len(data) > max_bytes:
        raise MediaFileTooLargeError(
            f"Image exceeds maximum allowed size of {max_bytes} bytes."
        )

    processed = validate_and_process_image(data, original_filename=original_filename)
    storage_key = build_storage_key(listing.id, processed.extension)

    # Upload first so failed uploads never leave dangling DB metadata.
    # Adapters such as ImageKit return an encoded storage key containing fileId.
    returned_key = storage.put_object(
        key=storage_key,
        data=processed.data,
        content_type=processed.content_type,
    )
    persisted_key = returned_key if isinstance(returned_key, str) and returned_key else storage_key

    try:
        make_primary = active_count == 0
        display_order = listing_image_repository.next_display_order(
            db, listing_id=listing.id
        )
        image = listing_image_repository.create(
            db,
            listing_id=listing.id,
            storage_key=persisted_key,
            original_filename=processed.sanitized_filename,
            content_type=processed.content_type,
            file_size_bytes=processed.file_size_bytes,
            display_order=display_order,
            is_primary=make_primary,
            created_by_user_id=actor_user_id,
        )
        # Keep compatibility field synchronized when a new primary image is added.
        if make_primary:
            listing.image_url = storage.build_public_url(persisted_key)
        db.commit()
    except Exception:
        db.rollback()
        # Best-effort cleanup of the newly uploaded storage object on DB failure.
        try:
            storage.delete_object(key=persisted_key)
        except StorageOperationError:
            logger.error(
                "Orphaned storage object cleanup failed for key=%s", persisted_key
            )
        raise

    db.refresh(image)
    return image


def update_listing_image(
    db: Session,
    *,
    listing_id: uuid.UUID,
    image_id: uuid.UUID,
    display_order: int | None = None,
    is_primary: bool | None = None,
    storage: ObjectStorageBackend | None = None,
    contractor_id: uuid.UUID | None = None,
    owner_user_id: uuid.UUID | None = None,
) -> ListingImage:
    """Update display order and/or primary image selection atomically.

    Explicitly unsetting the current primary image is rejected so listings
    never enter an inconsistent primary-image state; promote another image
    with `is_primary=True` instead.
    """
    listing = _resolve_listing(
        db,
        listing_id=listing_id,
        contractor_id=contractor_id,
        owner_user_id=owner_user_id,
        for_update=True,
    )
    image = listing_image_repository.get_by_id(
        db, listing_id=listing.id, image_id=image_id
    )
    if image is None or image.pending_deletion:
        raise MediaImageNotFoundError("Listing image not found.")

    if is_primary is False and image.is_primary:
        raise InvalidPrimaryImageUpdateError(
            "Cannot unset the primary image directly. Promote another image as primary instead."
        )

    try:
        if display_order is not None:
            image.display_order = display_order
        if is_primary is True and not image.is_primary:
            listing_image_repository.clear_primary(db, listing_id=listing.id)
            image.is_primary = True
            if storage is not None:
                listing.image_url = storage.build_public_url(image.storage_key)
        db.commit()
    except Exception:
        db.rollback()
        raise

    db.refresh(image)
    return image


def delete_listing_image(
    db: Session,
    *,
    listing_id: uuid.UUID,
    image_id: uuid.UUID,
    storage: ObjectStorageBackend,
    contractor_id: uuid.UUID | None = None,
    owner_user_id: uuid.UUID | None = None,
) -> None:
    """Two-phase safe delete: mark pending_deletion, delete from R2, then remove row.

    If R2 deletion fails, the row stays marked `pending_deletion=True` so it is
    hidden from public reads while preserving `storage_key` for retry cleanup.
    """
    listing = _resolve_listing(
        db,
        listing_id=listing_id,
        contractor_id=contractor_id,
        owner_user_id=owner_user_id,
        for_update=True,
    )
    image = listing_image_repository.get_by_id(
        db, listing_id=listing.id, image_id=image_id
    )
    if image is None:
        raise MediaImageNotFoundError("Listing image not found.")

    deleted_url = storage.build_public_url(image.storage_key)
    storage_key = image.storage_key
    was_primary = image.is_primary

    try:
        image.pending_deletion = True
        image.is_primary = False
        db.flush()

        if was_primary:
            remaining = listing_image_repository.list_for_listing(
                db,
                listing_id=listing.id,
                include_pending_deletion=False,
            )
            if remaining:
                replacement = remaining[0]
                replacement.is_primary = True
                listing.image_url = storage.build_public_url(replacement.storage_key)
            elif listing.image_url == deleted_url:
                listing.image_url = None
        db.commit()
    except Exception:
        db.rollback()
        raise

    try:
        storage.delete_object(key=storage_key)
    except StorageOperationError as exc:
        raise MediaDeletionPendingError(
            "Image hidden, pending storage deletion cleanup."
        ) from exc

    try:
        db.delete(image)
        db.commit()
    except Exception:
        db.rollback()
        raise


def list_pending_deletions(
    db: Session,
    *,
    page: int = 1,
    limit: int = 20,
) -> tuple[list[ListingImage], int, int]:
    items, total = listing_image_repository.list_pending_deletions(
        db, page=page, limit=limit
    )
    total_pages = math.ceil(total / limit) if total > 0 else 0
    return items, total, total_pages


def retry_pending_deletion(
    db: Session,
    *,
    image_id: uuid.UUID,
    storage: ObjectStorageBackend,
) -> None:
    """Retry R2 deletion strictly for an existing DB row marked pending_deletion."""
    image = listing_image_repository.get_pending_deletion_by_id(
        db, image_id=image_id
    )
    if image is None:
        raise MediaImageNotFoundError("Pending deletion record not found.")

    try:
        storage.delete_object(key=image.storage_key)
    except StorageOperationError as exc:
        logger.error("Retry R2 deletion failed for image_id=%s", image.id)
        raise MediaDeletionPendingError(
            "Storage deletion retry failed; record preserved."
        ) from exc

    try:
        db.delete(image)
        db.commit()
    except Exception:
        db.rollback()
        raise
