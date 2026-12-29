"""Public, contractor, and admin listing-image endpoints backed by Cloudflare R2."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile, status
from sqlalchemy.orm import Session

from backend.app.api.deps import get_app_settings, require_admin, require_contractor
from backend.app.core.config import Settings
from backend.app.core.rate_limit import enforce_rate_limit
from backend.app.db.session import get_db
from backend.app.models.user import User
from backend.app.schemas.auth import MessageResponse
from backend.app.schemas.media import (
    ListingImageListManageResponse,
    ListingImageListPublicResponse,
    ListingImageManageResponse,
    ListingImagePublic,
    ListingImageUpdateRequest,
    PendingDeletionListResponse,
)
from backend.app.services import listing_image_service
from backend.app.services.listing_image_service import (
    InvalidPrimaryImageUpdateError,
    MediaDeletionPendingError,
    MediaFileTooLargeError,
    MediaImageNotFoundError,
    MediaListingNotFoundError,
)
from backend.app.services.storage_service import (
    InvalidImageError,
    ObjectStorageBackend,
    StorageNotConfiguredError,
    StorageOperationError,
    get_configured_storage_backend,
)

router = APIRouter(tags=["Listing Media"])

_READ_CHUNK_BYTES = 65_536


def _get_optional_storage(
    request: Request, settings: Settings
) -> ObjectStorageBackend | None:
    injected = getattr(request.app.state, "storage_backend", None)
    if injected is not None:
        return injected
    if not settings.is_r2_configured:
        return None
    try:
        return get_configured_storage_backend(settings)
    except StorageNotConfiguredError:
        return None


def _require_storage(request: Request, settings: Settings) -> ObjectStorageBackend:
    injected = getattr(request.app.state, "storage_backend", None)
    if injected is not None:
        return injected
    try:
        return get_configured_storage_backend(settings)
    except StorageNotConfiguredError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Media storage is not configured.",
        ) from exc


async def _read_upload_bounded(upload: UploadFile, max_bytes: int) -> bytes:
    """Read an uploaded file in bounded chunks to avoid unbounded memory use."""
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await upload.read(_READ_CHUNK_BYTES)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=f"Image exceeds maximum allowed size of {max_bytes} bytes.",
            )
        chunks.append(chunk)
    return b"".join(chunks)


async def _handle_upload(
    *,
    listing_id: uuid.UUID,
    file: UploadFile,
    request: Request,
    actor: User,
    db: Session,
    settings: Settings,
    contractor_id: uuid.UUID | None,
    owner_user_id: uuid.UUID | None = None,
) -> ListingImageManageResponse:
    enforce_rate_limit(
        request,
        settings=settings,
        scope="media_upload",
        identifier=str(actor.id),
        limit=settings.RATE_LIMIT_MEDIA_UPLOAD_PER_MINUTE,
    )
    storage = _require_storage(request, settings)
    data = await _read_upload_bounded(file, settings.R2_MAX_UPLOAD_BYTES)

    try:
        image = listing_image_service.upload_listing_image(
            db,
            listing_id=listing_id,
            actor_user_id=actor.id,
            data=data,
            original_filename=file.filename,
            max_bytes=settings.R2_MAX_UPLOAD_BYTES,
            storage=storage,
            contractor_id=contractor_id,
            owner_user_id=owner_user_id,
        )
    except MediaListingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Listing not found.",
        ) from exc
    except MediaFileTooLargeError as exc:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=str(exc),
        ) from exc
    except InvalidImageError as exc:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=str(exc),
        ) from exc
    except StorageOperationError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Media storage upload failed.",
        ) from exc

    return ListingImageManageResponse.model_validate(
        listing_image_service.serialize_manage_image(image, storage)
    )


def _handle_delete(
    *,
    listing_id: uuid.UUID,
    image_id: uuid.UUID,
    request: Request,
    actor: User,
    db: Session,
    settings: Settings,
    contractor_id: uuid.UUID | None,
    owner_user_id: uuid.UUID | None = None,
) -> MessageResponse:
    enforce_rate_limit(
        request,
        settings=settings,
        scope="media_delete",
        identifier=str(actor.id),
        limit=settings.RATE_LIMIT_MEDIA_DELETE_PER_MINUTE,
    )
    storage = _require_storage(request, settings)
    try:
        listing_image_service.delete_listing_image(
            db,
            listing_id=listing_id,
            image_id=image_id,
            storage=storage,
            contractor_id=contractor_id,
            owner_user_id=owner_user_id,
        )
    except (MediaListingNotFoundError, MediaImageNotFoundError) as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except InvalidPrimaryImageUpdateError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    except MediaDeletionPendingError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    return MessageResponse(detail="Listing image deleted.")


def _handle_update(
    *,
    listing_id: uuid.UUID,
    image_id: uuid.UUID,
    payload: ListingImageUpdateRequest,
    request: Request,
    db: Session,
    settings: Settings,
    contractor_id: uuid.UUID | None,
    owner_user_id: uuid.UUID | None = None,
) -> ListingImageManageResponse:
    storage = _get_optional_storage(request, settings)
    try:
        image = listing_image_service.update_listing_image(
            db,
            listing_id=listing_id,
            image_id=image_id,
            display_order=payload.display_order,
            is_primary=payload.is_primary,
            storage=storage,
            contractor_id=contractor_id,
            owner_user_id=owner_user_id,
        )
    except (MediaListingNotFoundError, MediaImageNotFoundError) as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except InvalidPrimaryImageUpdateError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    return ListingImageManageResponse.model_validate(
        listing_image_service.serialize_manage_image(image, storage)
    )


# ---------------------------------------------------------------------------
# Public listing images (read-only, active listings only)
# ---------------------------------------------------------------------------


@router.get(
    "/listings/{listing_id}/images",
    response_model=ListingImageListPublicResponse,
)
def get_public_listing_images(
    listing_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> ListingImageListPublicResponse:
    storage = _get_optional_storage(request, settings)
    try:
        images = listing_image_service.list_public_images(db, listing_id=listing_id)
    except MediaListingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Listing not found.",
        ) from exc

    items = [
        ListingImagePublic.model_validate(
            listing_image_service.serialize_public_image(img, storage)
        )
        for img in images
    ]
    return ListingImageListPublicResponse(items=items, total=len(items))


# ---------------------------------------------------------------------------
# Contractor listing images (assigned listings only)
# ---------------------------------------------------------------------------


@router.get(
    "/contractor/listings/{listing_id}/images",
    response_model=ListingImageListManageResponse,
)
def list_contractor_listing_images(
    listing_id: uuid.UUID,
    request: Request,
    contractor: User = Depends(require_contractor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> ListingImageListManageResponse:
    storage = _get_optional_storage(request, settings)
    try:
        images = listing_image_service.list_managed_images(
            db, listing_id=listing_id, contractor_id=contractor.id
        )
    except MediaListingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Listing not found.",
        ) from exc

    items = [
        ListingImageManageResponse.model_validate(
            listing_image_service.serialize_manage_image(img, storage)
        )
        for img in images
    ]
    return ListingImageListManageResponse(items=items, total=len(items))


@router.post(
    "/contractor/listings/{listing_id}/images",
    response_model=ListingImageManageResponse,
    status_code=status.HTTP_201_CREATED,
)
async def upload_contractor_listing_image(
    listing_id: uuid.UUID,
    request: Request,
    file: UploadFile = File(...),
    contractor: User = Depends(require_contractor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> ListingImageManageResponse:
    return await _handle_upload(
        listing_id=listing_id,
        file=file,
        request=request,
        actor=contractor,
        db=db,
        settings=settings,
        contractor_id=contractor.id,
    )


@router.patch(
    "/contractor/listings/{listing_id}/images/{image_id}",
    response_model=ListingImageManageResponse,
)
def update_contractor_listing_image(
    listing_id: uuid.UUID,
    image_id: uuid.UUID,
    payload: ListingImageUpdateRequest,
    request: Request,
    contractor: User = Depends(require_contractor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> ListingImageManageResponse:
    return _handle_update(
        listing_id=listing_id,
        image_id=image_id,
        payload=payload,
        request=request,
        db=db,
        settings=settings,
        contractor_id=contractor.id,
    )


@router.delete(
    "/contractor/listings/{listing_id}/images/{image_id}",
    response_model=MessageResponse,
)
def delete_contractor_listing_image(
    listing_id: uuid.UUID,
    image_id: uuid.UUID,
    request: Request,
    contractor: User = Depends(require_contractor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> MessageResponse:
    return _handle_delete(
        listing_id=listing_id,
        image_id=image_id,
        request=request,
        actor=contractor,
        db=db,
        settings=settings,
        contractor_id=contractor.id,
    )


# ---------------------------------------------------------------------------
# Admin listing images (platform-wide)
# ---------------------------------------------------------------------------


@router.get(
    "/admin/listings/{listing_id}/images",
    response_model=ListingImageListManageResponse,
)
def list_admin_listing_images(
    listing_id: uuid.UUID,
    request: Request,
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> ListingImageListManageResponse:
    storage = _get_optional_storage(request, settings)
    try:
        images = listing_image_service.list_managed_images(db, listing_id=listing_id)
    except MediaListingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Listing not found.",
        ) from exc

    items = [
        ListingImageManageResponse.model_validate(
            listing_image_service.serialize_manage_image(img, storage)
        )
        for img in images
    ]
    return ListingImageListManageResponse(items=items, total=len(items))


@router.post(
    "/admin/listings/{listing_id}/images",
    response_model=ListingImageManageResponse,
    status_code=status.HTTP_201_CREATED,
)
async def upload_admin_listing_image(
    listing_id: uuid.UUID,
    request: Request,
    file: UploadFile = File(...),
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> ListingImageManageResponse:
    return await _handle_upload(
        listing_id=listing_id,
        file=file,
        request=request,
        actor=admin_user,
        db=db,
        settings=settings,
        contractor_id=None,
    )


@router.patch(
    "/admin/listings/{listing_id}/images/{image_id}",
    response_model=ListingImageManageResponse,
)
def update_admin_listing_image(
    listing_id: uuid.UUID,
    image_id: uuid.UUID,
    payload: ListingImageUpdateRequest,
    request: Request,
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> ListingImageManageResponse:
    return _handle_update(
        listing_id=listing_id,
        image_id=image_id,
        payload=payload,
        request=request,
        db=db,
        settings=settings,
        contractor_id=None,
    )


@router.delete(
    "/admin/listings/{listing_id}/images/{image_id}",
    response_model=MessageResponse,
)
def delete_admin_listing_image(
    listing_id: uuid.UUID,
    image_id: uuid.UUID,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> MessageResponse:
    return _handle_delete(
        listing_id=listing_id,
        image_id=image_id,
        request=request,
        actor=admin_user,
        db=db,
        settings=settings,
        contractor_id=None,
    )


# ---------------------------------------------------------------------------
# Admin pending-deletion recovery (never accepts arbitrary storage keys)
# ---------------------------------------------------------------------------


@router.get(
    "/admin/media/pending-deletions",
    response_model=PendingDeletionListResponse,
)
def list_pending_media_deletions(
    request: Request,
    page: int = Query(default=1, ge=1, le=10_000),
    limit: int = Query(default=20, ge=1, le=50),
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> PendingDeletionListResponse:
    storage = _get_optional_storage(request, settings)
    images, total, total_pages = listing_image_service.list_pending_deletions(
        db, page=page, limit=limit
    )
    items = [
        ListingImageManageResponse.model_validate(
            listing_image_service.serialize_manage_image(img, storage)
        )
        for img in images
    ]
    return PendingDeletionListResponse(
        items=items,
        total=total,
        page=page,
        limit=limit,
        total_pages=total_pages,
    )


@router.post(
    "/admin/media/pending-deletions/{image_id}/retry",
    response_model=MessageResponse,
)
def retry_pending_media_deletion(
    image_id: uuid.UUID,
    request: Request,
    admin_user: User = Depends(require_admin),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> MessageResponse:
    enforce_rate_limit(
        request,
        settings=settings,
        scope="media_delete",
        identifier=str(admin_user.id),
        limit=settings.RATE_LIMIT_MEDIA_DELETE_PER_MINUTE,
    )
    storage = _require_storage(request, settings)
    try:
        listing_image_service.retry_pending_deletion(
            db, image_id=image_id, storage=storage
        )
    except MediaImageNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except MediaDeletionPendingError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    return MessageResponse(detail="Pending storage object deleted and record removed.")

