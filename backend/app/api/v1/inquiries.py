"""Student inquiry endpoints under /api/v1/users/me/inquiries."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from backend.app.api.deps import get_app_settings, require_active_user
from backend.app.core.config import Settings
from backend.app.core.rate_limit import enforce_rate_limit
from backend.app.db.session import get_db
from backend.app.models.listing_inquiry import InquiryStatus
from backend.app.models.user import User
from backend.app.schemas.inquiry import (
    InquiryCreate,
    InquiryDetailResponse,
    InquiryListResponse,
    InquiryResponse,
    InquiryWithdrawRequest,
)
from backend.app.services import inquiry_service
from backend.app.services.inquiry_service import (
    DuplicateInquiryError,
    InquiryListingNotFoundError,
    InquiryNotFoundError,
    InquiryProviderUnavailableError,
    InvalidInquiryTransitionError,
    SelfInquiryForbiddenError,
)

router = APIRouter(prefix="/users/me/inquiries", tags=["Inquiries"])


@router.post(
    "",
    response_model=InquiryDetailResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_my_inquiry(
    payload: InquiryCreate,
    request: Request,
    current_user: User = Depends(require_active_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> InquiryDetailResponse:
    """Submit a consent-bound inquiry for an active PG listing."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="inquiry_create",
        identifier=str(current_user.id),
        limit=settings.RATE_LIMIT_INQUIRY_CREATE_PER_MINUTE,
    )
    try:
        inquiry = inquiry_service.create_inquiry(
            db,
            user_id=current_user.id,
            listing_id=payload.listing_id,
            contact_name=payload.contact_name,
            contact_phone=payload.contact_phone,
            contact_email=payload.contact_email,
            message=payload.message,
        )
    except InquiryListingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Listing not found.",
        ) from exc
    except SelfInquiryForbiddenError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc
    except InquiryProviderUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except DuplicateInquiryError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc

    return InquiryDetailResponse.model_validate(inquiry)


@router.get("", response_model=InquiryListResponse)
def list_my_inquiries(
    status_filter: InquiryStatus | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1, le=10_000),
    limit: int = Query(default=20, ge=1, le=50),
    current_user: User = Depends(require_active_user),
    db: Session = Depends(get_db),
) -> InquiryListResponse:
    """List inquiries submitted by the authenticated user."""
    items, total, total_pages = inquiry_service.list_user_inquiries(
        db,
        user_id=current_user.id,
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


@router.get("/{inquiry_id}", response_model=InquiryDetailResponse)
def get_my_inquiry(
    inquiry_id: uuid.UUID,
    current_user: User = Depends(require_active_user),
    db: Session = Depends(get_db),
) -> InquiryDetailResponse:
    """Retrieve a single inquiry owned by the authenticated user with history."""
    try:
        inquiry = inquiry_service.get_user_inquiry(
            db,
            user_id=current_user.id,
            inquiry_id=inquiry_id,
        )
    except InquiryNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Inquiry not found.",
        ) from exc

    return InquiryDetailResponse.model_validate(inquiry)


@router.post("/{inquiry_id}/withdraw", response_model=InquiryDetailResponse)
def withdraw_my_inquiry(
    inquiry_id: uuid.UUID,
    request: Request,
    payload: InquiryWithdrawRequest | None = None,
    current_user: User = Depends(require_active_user),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> InquiryDetailResponse:
    """Withdraw an active ('new' or 'contacted') inquiry."""
    enforce_rate_limit(
        request,
        settings=settings,
        scope="inquiry_action",
        identifier=str(current_user.id),
        limit=settings.RATE_LIMIT_INQUIRY_ACTION_PER_MINUTE,
    )
    try:
        inquiry = inquiry_service.withdraw_user_inquiry(
            db,
            user_id=current_user.id,
            inquiry_id=inquiry_id,
            note=payload.note if payload is not None else None,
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

