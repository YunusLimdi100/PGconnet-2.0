"""Phase 9.4.2 tests for GET /api/v1/provider/summary and terminology update."""

from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.core.config import Settings
from backend.app.db.base import Base
from backend.app.db.session import get_db
from backend.app.main import create_app
from backend.app.models.listing_inquiry import InquiryStatus, ListingInquiry
from backend.app.models.pg_listing import ListingStatus, PGListing, RoomType
from backend.app.models.user import UserStatus
from backend.app.services import auth_service

TEST_JWT_SECRET = "s" * 48
TEST_PASSWORD = "StrongPassword123!"
TEST_ORIGIN = "http://localhost:5173"


def _make_env():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )

    @event.listens_for(engine, "connect")
    def _set_fk(dbapi_connection, _record) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    Base.metadata.create_all(engine)
    sf = sessionmaker(
        bind=engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
        class_=Session,
    )
    settings = Settings(
        APP_ENV="test",
        DEBUG=False,
        DATABASE_URL="sqlite://",
        JWT_SECRET_KEY=TEST_JWT_SECRET,
        JWT_ALGORITHM="HS256",
        JWT_ISSUER="pgconnect-api",
        JWT_AUDIENCE="pgconnect-web",
        ACCESS_TOKEN_EXPIRE_MINUTES=15,
        REFRESH_TOKEN_EXPIRE_DAYS=7,
        REFRESH_TOKEN_COOKIE_SECURE=False,
        ALLOWED_ORIGINS=TEST_ORIGIN,
        _env_file=None,
    )
    app = create_app(settings)

    def _override_get_db():
        session = sf()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = _override_get_db
    return app, sf


async def _login(client: httpx.AsyncClient, email: str) -> dict[str, Any]:
    resp = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": TEST_PASSWORD},
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _create_listing(
    db: Session,
    *,
    owner_id: uuid.UUID,
    title: str,
    city: str = "Bengaluru",
    status: ListingStatus = ListingStatus.ACTIVE,
    room_type: RoomType = RoomType.SINGLE,
    image_url: str | None = None,
) -> PGListing:
    listing = PGListing(
        title=title,
        city=city,
        room_type=room_type,
        status=status,
        owner_user_id=owner_id,
        created_by_user_id=owner_id,
        image_url=image_url,
    )
    db.add(listing)
    db.commit()
    db.refresh(listing)
    return listing


def _create_inquiry(
    db: Session,
    *,
    listing_id: uuid.UUID,
    user_id: uuid.UUID,
    name: str,
    status: InquiryStatus,
    created_at: datetime,
    phone: str = "+919876543210",
    email: str = "student@example.com",
    message: str = "Private inquiry message",
    inquiry_id: uuid.UUID | None = None,
) -> ListingInquiry:
    inq = ListingInquiry(
        id=inquiry_id or uuid.uuid4(),
        listing_id=listing_id,
        user_id=user_id,
        status=status,
        contact_name=name,
        contact_phone=phone,
        contact_email=email,
        message=message,
        contact_shared_at=created_at,
        created_at=created_at,
        updated_at=created_at,
    )
    db.add(inq)
    db.commit()
    db.refresh(inq)
    return inq


def test_provider_summary_auth_and_empty_states() -> None:
    async def _run() -> None:
        app, sf = _make_env()
        with sf() as db:
            auth_service.register_provider(
                db,
                email="new-provider@example.com",
                password=TEST_PASSWORD,
                full_name="New Provider",
            )
            listings_only = auth_service.register_provider(
                db,
                email="no-inq@example.com",
                password=TEST_PASSWORD,
                full_name="Listings Only",
            )
            _create_listing(
                db,
                owner_id=listings_only.id,
                title="Quiet Stay",
                status=ListingStatus.ACTIVE,
            )
            _create_listing(
                db,
                owner_id=listings_only.id,
                title="Draft Stay",
                status=ListingStatus.DRAFT,
            )
            auth_service.register_user(
                db,
                email="student@example.com",
                password=TEST_PASSWORD,
                full_name="Student User",
            )
            disabled = auth_service.register_provider(
                db,
                email="disabled@example.com",
                password=TEST_PASSWORD,
                full_name="Disabled Provider",
            )

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # Unauthenticated -> 401
            unauth = await client.get("/api/v1/provider/summary")
            assert unauth.status_code == 401

            # Student -> 403 with updated Property Provider wording
            student_tokens = await _login(client, "student@example.com")
            forbidden = await client.get(
                "/api/v1/provider/summary",
                headers={"Authorization": f"Bearer {student_tokens['access_token']}"},
            )
            assert forbidden.status_code == 403
            assert forbidden.json()["detail"] == "Property Provider privileges required."

            # Disabled provider -> 403 after token issuance
            disabled_tokens = await _login(client, "disabled@example.com")
            with sf() as db:
                row = db.get(type(disabled), disabled.id)
                assert row is not None
                row.status = UserStatus.DISABLED
                db.commit()
            disabled_resp = await client.get(
                "/api/v1/provider/summary",
                headers={"Authorization": f"Bearer {disabled_tokens['access_token']}"},
            )
            assert disabled_resp.status_code == 403

            # New provider with zero listings -> 200 with all zeros
            new_tokens = await _login(client, "new-provider@example.com")
            empty = await client.get(
                "/api/v1/provider/summary",
                headers={"Authorization": f"Bearer {new_tokens['access_token']}"},
            )
            assert empty.status_code == 200
            assert empty.json() == {
                "listings": {"active": 0, "draft": 0, "inactive": 0, "total": 0},
                "inquiries": {
                    "new": 0,
                    "contacted": 0,
                    "closed": 0,
                    "withdrawn": 0,
                    "total": 0,
                },
                "recent_inquiries": [],
            }

            # Provider with listings but no inquiries
            no_inq_tokens = await _login(client, "no-inq@example.com")
            no_inq = await client.get(
                "/api/v1/provider/summary",
                headers={"Authorization": f"Bearer {no_inq_tokens['access_token']}"},
            )
            assert no_inq.status_code == 200
            data = no_inq.json()
            assert data["listings"] == {"active": 1, "draft": 1, "inactive": 0, "total": 2}
            assert data["inquiries"] == {
                "new": 0,
                "contacted": 0,
                "closed": 0,
                "withdrawn": 0,
                "total": 0,
            }
            assert data["recent_inquiries"] == []

    asyncio.run(_run())


def test_provider_summary_counts_ordering_isolation_and_no_pii_leak() -> None:
    async def _run() -> None:
        app, sf = _make_env()
        base_time = datetime(2026, 12, 30, 10, 0, 0, tzinfo=timezone.utc)
        id_tie_a = uuid.UUID("00000000-0000-4000-8000-000000000001")
        id_tie_b = uuid.UUID("00000000-0000-4000-8000-000000000002")

        with sf() as db:
            p1 = auth_service.register_provider(
                db,
                email="p1@example.com",
                password=TEST_PASSWORD,
                full_name="Provider One",
            )
            p2 = auth_service.register_provider(
                db,
                email="p2@example.com",
                password=TEST_PASSWORD,
                full_name="Provider Two",
            )
            s1 = auth_service.register_user(
                db,
                email="s1@example.com",
                password=TEST_PASSWORD,
                full_name="S1",
            )
            s2 = auth_service.register_user(
                db,
                email="s2@example.com",
                password=TEST_PASSWORD,
                full_name="S2",
            )
            s3 = auth_service.register_user(
                db,
                email="s3@example.com",
                password=TEST_PASSWORD,
                full_name="S3",
            )
            s4 = auth_service.register_user(
                db,
                email="s4@example.com",
                password=TEST_PASSWORD,
                full_name="S4",
            )

            # Provider 1: 2 active, 1 draft, 1 inactive = 4 listings
            l_active_1 = _create_listing(
                db,
                owner_id=p1.id,
                title="Sunlit Active PG",
                city="Vadodara",
                status=ListingStatus.ACTIVE,
                room_type=RoomType.SINGLE,
                image_url="https://example.com/cover.jpg",
            )
            l_active_2 = _create_listing(
                db,
                owner_id=p1.id,
                title="Garden Active PG",
                city="Pune",
                status=ListingStatus.ACTIVE,
                room_type=RoomType.DOUBLE,
            )
            _create_listing(
                db,
                owner_id=p1.id,
                title="Draft PG",
                status=ListingStatus.DRAFT,
            )
            l_inactive = _create_listing(
                db,
                owner_id=p1.id,
                title="Inactive PG",
                status=ListingStatus.INACTIVE,
            )

            # Provider 2: separate listing & inquiry that MUST NOT leak into Provider 1
            p2_listing = _create_listing(
                db,
                owner_id=p2.id,
                title="Other Provider PG",
                status=ListingStatus.ACTIVE,
            )
            _create_inquiry(
                db,
                listing_id=p2_listing.id,
                user_id=s1.id,
                name="Should Not Appear",
                status=InquiryStatus.NEW,
                created_at=base_time + timedelta(hours=10),
            )

            # Provider 1: 6 inquiries covering ALL 4 statuses (2 new, 2 contacted, 1 closed, 1 withdrawn)
            _create_inquiry(
                db,
                listing_id=l_inactive.id,
                user_id=s1.id,
                name="Oldest Withdrawn",
                status=InquiryStatus.WITHDRAWN,
                created_at=base_time,
            )
            _create_inquiry(
                db,
                listing_id=l_active_1.id,
                user_id=s1.id,
                name="Closed Lead",
                status=InquiryStatus.CLOSED,
                created_at=base_time + timedelta(minutes=10),
            )
            _create_inquiry(
                db,
                listing_id=l_active_1.id,
                user_id=s2.id,
                name="Contacted Earlier",
                status=InquiryStatus.CONTACTED,
                created_at=base_time + timedelta(minutes=20),
            )
            _create_inquiry(
                db,
                listing_id=l_active_2.id,
                user_id=s2.id,
                name="Contacted Later",
                status=InquiryStatus.CONTACTED,
                created_at=base_time + timedelta(minutes=30),
            )
            # Same timestamp tie -> ordered by id ASC
            _create_inquiry(
                db,
                inquiry_id=id_tie_b,
                listing_id=l_active_2.id,
                user_id=s4.id,
                name="Tie Second",
                status=InquiryStatus.NEW,
                created_at=base_time + timedelta(minutes=40),
            )
            _create_inquiry(
                db,
                inquiry_id=id_tie_a,
                listing_id=l_active_1.id,
                user_id=s3.id,
                name="Tie First",
                status=InquiryStatus.NEW,
                created_at=base_time + timedelta(minutes=40),
                phone="+919999900001",
                email="secret@example.com",
                message="Sensitive personal message",
            )

        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            p1_tokens = await _login(client, "p1@example.com")
            resp = await client.get(
                "/api/v1/provider/summary",
                headers={"Authorization": f"Bearer {p1_tokens['access_token']}"},
            )
            assert resp.status_code == 200, resp.text
            body = resp.json()

            assert body["listings"] == {
                "active": 2,
                "draft": 1,
                "inactive": 1,
                "total": 4,
            }
            assert body["inquiries"] == {
                "new": 2,
                "contacted": 2,
                "closed": 1,
                "withdrawn": 1,
                "total": 6,
            }

            recent = body["recent_inquiries"]
            assert len(recent) == 5
            assert [r["contact_name"] for r in recent] == [
                "Tie First",
                "Tie Second",
                "Contacted Later",
                "Contacted Earlier",
                "Closed Lead",
            ]

            # Check listing summary fields
            assert recent[0]["listing"] == {
                "id": str(l_active_1.id),
                "title": "Sunlit Active PG",
                "city": "Vadodara",
                "room_type": "single",
                "status": "active",
                "image_url": "https://example.com/cover.jpg",
            }

            # Strictly verify no phone, email, or message leakage in ANY recent inquiry item
            for item in recent:
                assert "contact_phone" not in item
                assert "contact_email" not in item
                assert "message" not in item
                assert item["contact_name"] != "Should Not Appear"

    asyncio.run(_run())

