"""Property Provider endpoints under /api/v1/provider.

Authorization requires an active account with internal role `contractor`.
All listing, media, and inquiry operations are strictly scoped by
`pg_listings.owner_user_id == current_user.id`.
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile, status
from sqlalchemy.orm import Session

from backend.app.api.deps import get_app_settings, require_contractor
from backend.app.api.v1.media import (
    _get_optional_storage,
    _handle_delete,
    _handle_update,
    _handle_upload,
)
from backend.app.core.config import Settings
from backend.app.core.rate_limit import enforce_rate_limit
from backend.app.db.session import get_db
from backend.app.models.listing_inquiry import InquiryStatus
from backend.app.models.pg_listing import ListingStatus
from backend.app.models.user import User
from backend.app.schemas.auth import MessageResponse
from backend.app.schemas.inquiry import (
    InquiryDetailResponse,
    InquiryListResponse,
    InquiryResponse,
    InquiryStatusUpdateRequest,
)
from backend.app.schemas.media import (
    ListingImageListManageResponse,
    ListingImageManageResponse,
    ListingImageUpdateRequest,
)
from backend.app.schemas.provider import (
    ProviderListingCreate,
    ProviderListingListResponse,
    ProviderListingResponse,
    ProviderListingUpdate,
    ProviderSummaryResponse,
)
from backend.app.services import (
    inquiry_service,
    listing_image_service,
    provider_service,
)
from backend.app.services.inquiry_service import (
    InquiryNotFoundError,
    InvalidInquiryTransitionError,
)
from backend.app.services.listing_image_service import MediaListingNotFoundError
from backend.app.services.provider_service import (
    InvalidProviderUpdateError,
    ProviderListingNotFoundError,
)

router = APIRouter(prefix="/provider", tags=["Property Provider"])


# ---------------------------------------------------------------------------
# Provider Dashboard Summary (single request, 3 aggregate/projection queries)
# ---------------------------------------------------------------------------


@router.get("/summary", response_model=ProviderSummaryResponse)
def get_my_summary(
    provider: User = Depends(require_contractor),
    db: Session = Depends(get_db),
) -> ProviderSummaryResponse:
    """Return aggregated listing/inquiry counts and latest 5 inquiries for the provider."""
    return provider_service.get_provider_summary(
        db,
        owner_user_id=provider.id,
        recent_limit=5,
    )


# ---------------------------------------------------------------------------
# Provider-owned PG Listings CRUD (soft deactivate on DELETE)
# ---------------------------------------------------------------------------


@router.get("/listings", response_model=ProviderListingListResponse)
def list_my_listings(
    status_filter: ListingStatus | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1, le=10_000),
    limit: int = Query(default=20, ge=1, le=50),
    provider: User = Depends(require_contractor),
    db: Session = Depends(get_db),
) -> ProviderListingListResponse:
    """List PG listings directly owned by the authenticated provider."""
    items, total, total_pages = provider_service.list_provider_listings(
        db,
        owner_user_id=provider.id,
        status_filter=status_filter,
        page=page,
        limit=limit,
    )
    return ProviderListingListResponse(
        items=[ProviderListingResponse.model_validate(item) for item in items],
        total=total,
        page=page,
        limit=limit,
        total_pages=total_pages,
    )


@router.post(
    "/listings",
    response_model=ProviderListingResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_my_listing(
    payload: ProviderListingCreate,
    request: Request,
    provider: User = Depends(require_contractor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> ProviderListingResponse:
    """Create a PG listing directly owned by the authenticated provider."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="provider_listing_write",
        identifier=str(provider.id),
        limit=settings.RATE_LIMIT_PROVIDER_WRITE_PER_MINUTE,
    )
    listing = provider_service.create_provider_listing(
        db,
        owner_user_id=provider.id,
        payload=payload,
    )
    return ProviderListingResponse.model_validate(listing)


@router.get("/listings/{listing_id}", response_model=ProviderListingResponse)
def get_my_listing(
    listing_id: uuid.UUID,
    provider: User = Depends(require_contractor),
    db: Session = Depends(get_db),
) -> ProviderListingResponse:
    """Retrieve a single listing owned by the authenticated provider."""
    try:
        listing = provider_service.get_provider_listing(
            db,
            owner_user_id=provider.id,
            listing_id=listing_id,
        )
    except ProviderListingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Listing not found.",
        ) from exc
    return ProviderListingResponse.model_validate(listing)


@router.patch("/listings/{listing_id}", response_model=ProviderListingResponse)
def update_my_listing(
    listing_id: uuid.UUID,
    payload: ProviderListingUpdate,
    request: Request,
    provider: User = Depends(require_contractor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> ProviderListingResponse:
    """Update permitted fields or status on a listing owned by the provider."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="provider_listing_write",
        identifier=str(provider.id),
        limit=settings.RATE_LIMIT_PROVIDER_WRITE_PER_MINUTE,
    )
    try:
        listing = provider_service.update_provider_listing(
            db,
            owner_user_id=provider.id,
            listing_id=listing_id,
            payload=payload,
        )
    except ProviderListingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Listing not found.",
        ) from exc
    except InvalidProviderUpdateError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    return ProviderListingResponse.model_validate(listing)


@router.delete("/listings/{listing_id}", response_model=ProviderListingResponse)
def deactivate_my_listing(
    listing_id: uuid.UUID,
    request: Request,
    provider: User = Depends(require_contractor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> ProviderListingResponse:
    """Soft-deactivate a provider-owned listing (preserves inquiries & history)."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="provider_listing_write",
        identifier=str(provider.id),
        limit=settings.RATE_LIMIT_PROVIDER_WRITE_PER_MINUTE,
    )
    try:
        listing = provider_service.deactivate_provider_listing(
            db,
            owner_user_id=provider.id,
            listing_id=listing_id,
        )
    except ProviderListingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Listing not found.",
        ) from exc
    return ProviderListingResponse.model_validate(listing)


# ---------------------------------------------------------------------------
# Provider-owned Listing Media (reuses R2 listing_image_service)
# ---------------------------------------------------------------------------


@router.get(
    "/listings/{listing_id}/images",
    response_model=ListingImageListManageResponse,
)
def list_provider_listing_images(
    listing_id: uuid.UUID,
    request: Request,
    provider: User = Depends(require_contractor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> ListingImageListManageResponse:
    storage = _get_optional_storage(request, settings)
    try:
        images = listing_image_service.list_managed_images(
            db,
            listing_id=listing_id,
            owner_user_id=provider.id,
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
    "/listings/{listing_id}/images",
    response_model=ListingImageManageResponse,
    status_code=status.HTTP_201_CREATED,
)
async def upload_provider_listing_image(
    listing_id: uuid.UUID,
    request: Request,
    file: UploadFile = File(...),
    provider: User = Depends(require_contractor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> ListingImageManageResponse:
    return await _handle_upload(
        listing_id=listing_id,
        file=file,
        request=request,
        actor=provider,
        db=db,
        settings=settings,
        contractor_id=None,
        owner_user_id=provider.id,
    )


@router.patch(
    "/listings/{listing_id}/images/{image_id}",
    response_model=ListingImageManageResponse,
)
def update_provider_listing_image(
    listing_id: uuid.UUID,
    image_id: uuid.UUID,
    payload: ListingImageUpdateRequest,
    request: Request,
    provider: User = Depends(require_contractor),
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
        owner_user_id=provider.id,
    )


@router.delete(
    "/listings/{listing_id}/images/{image_id}",
    response_model=MessageResponse,
)
def delete_provider_listing_image(
    listing_id: uuid.UUID,
    image_id: uuid.UUID,
    request: Request,
    provider: User = Depends(require_contractor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> MessageResponse:
    return _handle_delete(
        listing_id=listing_id,
        image_id=image_id,
        request=request,
        actor=provider,
        db=db,
        settings=settings,
        contractor_id=None,
        owner_user_id=provider.id,
    )


# ---------------------------------------------------------------------------
# Provider Inquiries (strictly scoped to owned listings)
# ---------------------------------------------------------------------------


@router.get("/inquiries", response_model=InquiryListResponse)
def list_provider_inquiries(
    listing_id: uuid.UUID | None = Query(default=None),
    status_filter: InquiryStatus | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1, le=10_000),
    limit: int = Query(default=20, ge=1, le=50),
    provider: User = Depends(require_contractor),
    db: Session = Depends(get_db),
) -> InquiryListResponse:
    """List inquiries received for listings owned by the authenticated provider."""
    items, total, total_pages = inquiry_service.list_provider_inquiries(
        db,
        owner_user_id=provider.id,
        listing_id=listing_id,
        status_filter=status_filter,
        page=page,
        limit=limit,
    )
    return InquiryListResponse(
        items=[InquiryResponse.model_validate(item) for item in items],
        total=total,
        page=page,
        limit=limit,
        total_pages=total_pages,
    )


@router.get("/inquiries/{inquiry_id}", response_model=InquiryDetailResponse)
def get_provider_inquiry(
    inquiry_id: uuid.UUID,
    provider: User = Depends(require_contractor),
    db: Session = Depends(get_db),
) -> InquiryDetailResponse:
    """Retrieve a single inquiry (with status history) for an owned listing."""
    try:
        inquiry = inquiry_service.get_provider_inquiry(
            db,
            owner_user_id=provider.id,
            inquiry_id=inquiry_id,
        )
    except InquiryNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Inquiry not found.",
        ) from exc
    return InquiryDetailResponse.model_validate(inquiry)


@router.patch(
    "/inquiries/{inquiry_id}/status",
    response_model=InquiryDetailResponse,
)
def update_provider_inquiry_status(
    inquiry_id: uuid.UUID,
    payload: InquiryStatusUpdateRequest,
    request: Request,
    provider: User = Depends(require_contractor),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> InquiryDetailResponse:
    """Transition an inquiry on an owned listing ('contacted' or 'closed')."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="inquiry_action",
        identifier=str(provider.id),
        limit=settings.RATE_LIMIT_INQUIRY_ACTION_PER_MINUTE,
    )
    try:
        inquiry = inquiry_service.update_provider_inquiry_status(
            db,
            owner_user_id=provider.id,
            inquiry_id=inquiry_id,
            target_status=payload.status,
            note=payload.note,
        )
    except InquiryNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Inquiry not found.",
        ) from exc
    except InvalidInquiryTransitionError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    return InquiryDetailResponse.model_validate(inquiry)

