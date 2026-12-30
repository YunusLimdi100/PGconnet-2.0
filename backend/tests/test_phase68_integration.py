"""Phase 6.8 tests: media rate limits, primary-image consistency, recovery, and cross-domain integration."""

from __future__ import annotations

import asyncio
import io
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
import pytest
from PIL import Image
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.core.config import Settings
from backend.app.db.base import Base
from backend.app.db.session import get_db
from backend.app.main import create_app
from backend.app.models.listing_image import ListingImage
from backend.app.models.user import UserRole
from backend.app.services import auth_service
from backend.app.services.storage_service import StorageOperationError

TEST_JWT_SECRET = "h" * 48
TEST_PASSWORD = "StrongPassword123!"
TEST_ORIGIN = "http://localhost:5173"


class FakeStorageBackend:
    """In-memory mock storage backend for deterministic integration tests."""

    def __init__(self, *, public_base_url: str = "https://media.integration.test") -> None:
        self.public_base_url = public_base_url
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.fail_delete = False

    def put_object(self, *, key: str, data: bytes, content_type: str) -> None:
        self.objects[key] = (data, content_type)

    def delete_object(self, *, key: str) -> None:
        if self.fail_delete:
            raise StorageOperationError("Simulated R2 outage.")
        self.objects.pop(key, None)

    def build_public_url(self, key: str) -> str:
        return f"{self.public_base_url}/{key}"


def _img_bytes(fmt: str = "JPEG") -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (800, 600), color=(24, 72, 216)).save(buf, format=fmt)
    return buf.getvalue()


def _future_date(days: int = 10) -> str:
    return (datetime.now(timezone.utc).date() + timedelta(days=days)).isoformat()


def _create_env(**setting_overrides: Any):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )

    @event.listens_for(engine, "connect")
    def _set_fk(dbapi_conn, _record) -> None:
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    Base.metadata.create_all(engine)
    sf = sessionmaker(
        bind=engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
        class_=Session,
    )
    defaults: dict[str, Any] = dict(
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
    defaults.update(setting_overrides)
    settings = Settings(**defaults)
    app = create_app(settings)
    storage = FakeStorageBackend()
    app.state.storage_backend = storage

    def _override_get_db():
        session = sf()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = _override_get_db
    return app, settings, sf, storage, engine


def _req(
    app,
    method: str,
    path: str,
    *,
    json: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
    files: dict[str, Any] | None = None,
) -> httpx.Response:
    async def _run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver"
        ) as client:
            return await client.request(
                method, path, json=json, headers=headers, files=files
            )

    return asyncio.run(_run())


def _create_account(
    sf,
    settings: Settings,
    *,
    email: str,
    role: UserRole = UserRole.USER,
) -> tuple[uuid.UUID, dict[str, str]]:
    with sf() as db:
        user = auth_service.register_user(
            db,
            email=email,
            password=TEST_PASSWORD,
            full_name=email.split("@")[0].title(),
        )
        if role != UserRole.USER:
            user.role = role
            db.commit()
        login = auth_service.login_user(
            db,
            email=email,
            password=TEST_PASSWORD,
            settings=settings,
        )
        return user.id, {"Authorization": f"Bearer {login.access_token}"}


# ---------------------------------------------------------------------------
# 1. Media rate-limiting tests (contractor & admin upload/delete)
# ---------------------------------------------------------------------------


def test_media_upload_and_delete_rate_limits_return_429() -> None:
    app, settings, sf, _storage, engine = _create_env(
        RATE_LIMIT_MEDIA_UPLOAD_PER_MINUTE=1,
        RATE_LIMIT_MEDIA_DELETE_PER_MINUTE=1,
    )
    try:
        _admin_id, admin_h = _create_account(
            sf, settings, email="admin@example.com", role=UserRole.ADMIN
        )
        c_id, c_h = _create_account(
            sf, settings, email="contractor@example.com", role=UserRole.CONTRACTOR
        )

        pg = _req(
            app,
            "POST",
            "/api/v1/provider/listings",
            json={
                "title": "Rate Limit PG",
                "city": "Pune",
                "price": 10000,
                "room_type": "double",
                "status": "active",
            },
            headers=c_h,
        )
        assert pg.status_code == 201
        pg_id = pg.json()["id"]

        # Admin upload rate limit.
        a_up1 = _req(
            app,
            "POST",
            f"/api/v1/admin/listings/{pg_id}/images",
            headers=admin_h,
            files={"file": ("a1.jpg", _img_bytes("JPEG"), "image/jpeg")},
        )
        assert a_up1.status_code == 201
        a_up2 = _req(
            app,
            "POST",
            f"/api/v1/admin/listings/{pg_id}/images",
            headers=admin_h,
            files={"file": ("a2.jpg", _img_bytes("JPEG"), "image/jpeg")},
        )
        assert a_up2.status_code == 429
        assert "retry-after" in a_up2.headers

        # Provider upload rate limit.
        c_up1 = _req(
            app,
            "POST",
            f"/api/v1/provider/listings/{pg_id}/images",
            headers=c_h,
            files={"file": ("c1.png", _img_bytes("PNG"), "image/png")},
        )
        assert c_up1.status_code == 201
        c_up2 = _req(
            app,
            "POST",
            f"/api/v1/provider/listings/{pg_id}/images",
            headers=c_h,
            files={"file": ("c2.png", _img_bytes("PNG"), "image/png")},
        )
        assert c_up2.status_code == 429
        assert "retry-after" in c_up2.headers

        img_a_id = a_up1.json()["id"]
        img_c_id = c_up1.json()["id"]

        # Admin delete rate limit.
        assert (
            _req(
                app,
                "DELETE",
                f"/api/v1/admin/listings/{pg_id}/images/{img_a_id}",
                headers=admin_h,
            ).status_code
            == 200
        )
        a_del2 = _req(
            app,
            "DELETE",
            f"/api/v1/admin/listings/{pg_id}/images/{img_c_id}",
            headers=admin_h,
        )
        assert a_del2.status_code == 429
        assert "retry-after" in a_del2.headers

        # Provider delete rate limit.
        assert (
            _req(
                app,
                "DELETE",
                f"/api/v1/provider/listings/{pg_id}/images/{img_c_id}",
                headers=c_h,
            ).status_code
            == 200
        )
        c_del2 = _req(
            app,
            "DELETE",
            f"/api/v1/provider/listings/{pg_id}/images/{uuid.uuid4()}",
            headers=c_h,
        )
        assert c_del2.status_code == 429
        assert "retry-after" in c_del2.headers
    finally:
        engine.dispose()


# ---------------------------------------------------------------------------
# 2. Primary image consistency & pending-deletion recovery endpoint
# ---------------------------------------------------------------------------


def test_primary_image_consistency_and_pending_deletion_recovery() -> None:
    app, settings, sf, storage, engine = _create_env()
    try:
        _admin_id, admin_h = _create_account(
            sf, settings, email="admin@example.com", role=UserRole.ADMIN
        )
        _u_id, user_h = _create_account(sf, settings, email="user@example.com")

        pg = _req(
            app,
            "POST",
            "/api/v1/admin/listings",
            json={
                "title": "Gallery PG",
                "city": "Mumbai",
                "price": 15000,
                "room_type": "single",
                "image_url": "https://legacy.example.com/original.jpg",
                "status": "active",
            },
            headers=admin_h,
        )
        assert pg.status_code == 201
        pg_id = pg.json()["id"]

        # Upload 2 images -> first becomes primary and updates image_url.
        r1 = _req(
            app,
            "POST",
            f"/api/v1/admin/listings/{pg_id}/images",
            headers=admin_h,
            files={"file": ("1.jpg", _img_bytes("JPEG"), "image/jpeg")},
        )
        r2 = _req(
            app,
            "POST",
            f"/api/v1/admin/listings/{pg_id}/images",
            headers=admin_h,
            files={"file": ("2.png", _img_bytes("PNG"), "image/png")},
        )
        assert r1.status_code == 201 and r2.status_code == 201
        id1, url1 = r1.json()["id"], r1.json()["url"]
        id2, url2 = r2.json()["id"], r2.json()["url"]

        assert _req(app, "GET", f"/api/v1/listings/{pg_id}").json()["image_url"] == url1

        # Explicitly unsetting the current primary image is rejected (422).
        unset = _req(
            app,
            "PATCH",
            f"/api/v1/admin/listings/{pg_id}/images/{id1}",
            json={"is_primary": False},
            headers=admin_h,
        )
        assert unset.status_code == 422
        assert _req(app, "GET", f"/api/v1/listings/{pg_id}").json()["image_url"] == url1

        # Deleting primary fails in R2 -> still promotes id2, syncs image_url, marks id1 pending_deletion.
        storage.fail_delete = True
        d1 = _req(
            app,
            "DELETE",
            f"/api/v1/admin/listings/{pg_id}/images/{id1}",
            headers=admin_h,
        )
        assert d1.status_code == 502
        assert _req(app, "GET", f"/api/v1/listings/{pg_id}").json()["image_url"] == url2

        # Non-admin denied pending-deletions endpoints.
        assert _req(app, "GET", "/api/v1/admin/media/pending-deletions", headers=user_h).status_code == 403
        assert (
            _req(
                app,
                "POST",
                f"/api/v1/admin/media/pending-deletions/{id1}/retry",
                headers=user_h,
            ).status_code
            == 403
        )

        # Admin lists pending deletions (sees only id1).
        pending = _req(app, "GET", "/api/v1/admin/media/pending-deletions", headers=admin_h)
        assert pending.status_code == 200
        assert pending.json()["total"] == 1
        assert pending.json()["items"][0]["id"] == id1

        # Retry while storage is still down -> 502, record preserved.
        retry_fail = _req(
            app,
            "POST",
            f"/api/v1/admin/media/pending-deletions/{id1}/retry",
            headers=admin_h,
        )
        assert retry_fail.status_code == 502
        with sf() as db:
            assert db.get(ListingImage, uuid.UUID(id1)) is not None

        # Retry once storage recovers -> 200, row deleted.
        storage.fail_delete = False
        retry_ok = _req(
            app,
            "POST",
            f"/api/v1/admin/media/pending-deletions/{id1}/retry",
            headers=admin_h,
        )
        assert retry_ok.status_code == 200
        assert _req(app, "GET", "/api/v1/admin/media/pending-deletions", headers=admin_h).json()["total"] == 0
        # Retrying an unknown/non-pending ID returns 404.
        assert (
            _req(
                app,
                "POST",
                f"/api/v1/admin/media/pending-deletions/{id2}/retry",
                headers=admin_h,
            ).status_code
            == 404
        )
    finally:
        engine.dispose()


# ---------------------------------------------------------------------------
# 3. Full cross-domain end-to-end integration test
# ---------------------------------------------------------------------------


def test_cross_domain_lifecycle_end_to_end() -> None:
    app, settings, sf, _storage, engine = _create_env()
    try:
        _admin_id, admin_h = _create_account(
            sf, settings, email="admin@example.com", role=UserRole.ADMIN
        )
        p1_id, p1_h = _create_account(sf, settings, email="p1@example.com")
        p2_id, p2_h = _create_account(sf, settings, email="p2@example.com")
        _u_id, user_h = _create_account(sf, settings, email="student@example.com")

        # Promote p1 and p2 to Property Providers (internal role='contractor').
        assert _req(app, "POST", f"/api/v1/admin/contractors/{p1_id}/promote", headers=admin_h).status_code == 200
        assert _req(app, "POST", f"/api/v1/admin/contractors/{p2_id}/promote", headers=admin_h).status_code == 200

        # p1 creates active listing directly owned by p1.
        pg_resp = _req(
            app,
            "POST",
            "/api/v1/provider/listings",
            json={
                "title": "Integration PG",
                "city": "Bengaluru",
                "price": 13000,
                "room_type": "double",
                "amenities": ["wifi", "ac"],
                "status": "active",
            },
            headers=p1_h,
        )
        assert pg_resp.status_code == 201
        pg_id = pg_resp.json()["id"]
        assert pg_resp.json()["owner_user_id"] == str(p1_id)

        # p1 updates price and uploads image; p2 cannot access either.
        assert (
            _req(
                app,
                "PATCH",
                f"/api/v1/provider/listings/{pg_id}",
                json={"price": 13500},
                headers=p1_h,
            ).status_code
            == 200
        )
        assert (
            _req(
                app,
                "POST",
                f"/api/v1/provider/listings/{pg_id}/images",
                headers=p1_h,
                files={"file": ("cover.webp", _img_bytes("WEBP"), "image/webp")},
            ).status_code
            == 201
        )
        assert (
            _req(
                app,
                "PATCH",
                f"/api/v1/provider/listings/{pg_id}",
                json={"price": 1},
                headers=p2_h,
            ).status_code
            == 404
        )

        # User shortlists listing and submits a consent-bound inquiry (retired booking returns 404).
        assert _req(app, "POST", f"/api/v1/users/me/shortlist/{pg_id}", headers=user_h).status_code == 201
        assert (
            _req(
                app,
                "POST",
                "/api/v1/users/me/booking-requests",
                json={"listing_id": pg_id, "move_in_date": _future_date(15)},
                headers=user_h,
            ).status_code
            == 404
        )
        inq = _req(
            app,
            "POST",
            "/api/v1/users/me/inquiries",
            json={
                "listing_id": pg_id,
                "confirm_contact_share": True,
                "contact_name": "Student",
                "contact_phone": "+919876543210",
                "contact_email": "student@example.com",
                "message": "Interested!",
            },
            headers=user_h,
        )
        assert inq.status_code == 201, inq.text
        inq_id = inq.json()["id"]

        # Listing deactivated -> hidden from public browse, images, and shortlist.
        assert _req(app, "DELETE", f"/api/v1/provider/listings/{pg_id}", headers=p1_h).status_code == 200
        assert _req(app, "GET", f"/api/v1/listings/{pg_id}").status_code == 404
        assert _req(app, "GET", f"/api/v1/listings/{pg_id}/images").status_code == 404
        assert _req(app, "GET", "/api/v1/users/me/shortlist", headers=user_h).json()["total"] == 0

        # Reactivate -> shortlist entry & public image reappear without duplicates.
        assert (
            _req(
                app,
                "PATCH",
                f"/api/v1/provider/listings/{pg_id}",
                json={"status": "active"},
                headers=p1_h,
            ).status_code
            == 200
        )
        assert _req(app, "GET", "/api/v1/users/me/shortlist", headers=user_h).json()["total"] == 1
        assert _req(app, "GET", f"/api/v1/listings/{pg_id}/images").json()["total"] == 1

        # p1 marks inquiry contacted; p2 cannot access; student withdraws.
        assert (
            _req(
                app,
                "GET",
                f"/api/v1/provider/inquiries/{inq_id}",
                headers=p2_h,
            ).status_code
            == 404
        )
        assert (
            _req(
                app,
                "PATCH",
                f"/api/v1/provider/inquiries/{inq_id}/status",
                json={"status": "contacted", "note": "Called student."},
                headers=p1_h,
            ).status_code
            == 200
        )
        user_inq = _req(app, "GET", f"/api/v1/users/me/inquiries/{inq_id}", headers=user_h).json()
        assert user_inq["status"] == "contacted"
        assert len(user_inq["history"]) == 2

        wd = _req(
            app,
            "POST",
            f"/api/v1/users/me/inquiries/{inq_id}/withdraw",
            json={"note": "Found a room."},
            headers=user_h,
        )
        assert wd.status_code == 200
        assert wd.json()["status"] == "withdrawn"
        assert len(wd.json()["history"]) == 3

        # Admin disables p1 -> p1 loses access immediately and active listing is deactivated.
        assert (
            _req(
                app,
                "PATCH",
                f"/api/v1/admin/users/{p1_id}/status",
                json={"status": "disabled"},
                headers=admin_h,
            ).status_code
            == 200
        )
        assert _req(app, "GET", "/api/v1/provider/listings", headers=p1_h).status_code == 403
        assert _req(app, "GET", f"/api/v1/listings/{pg_id}").status_code == 404
    finally:
        engine.dispose()

