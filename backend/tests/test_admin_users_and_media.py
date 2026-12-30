"""Phase 6.7 tests: admin user/contractor management and mocked R2 media domain."""

from __future__ import annotations

import asyncio
import io
import uuid
from typing import Any

import httpx
import pytest
from PIL import Image
from pydantic import ValidationError
from sqlalchemy import create_engine, event, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.core.config import Settings
from backend.app.db.base import Base
from backend.app.db.session import get_db
from backend.app.main import create_app
from backend.app.models.auth_session import AuthSession
from backend.app.models.listing_image import ListingImage
from backend.app.models.pg_listing import ListingStatus
from backend.app.models.user import UserRole, UserStatus
from backend.app.schemas.listing import PGListingCreate
from backend.app.services import auth_service, contractor_service, listing_service
from backend.app.services.storage_service import StorageOperationError

TEST_JWT_SECRET = "m" * 48
TEST_PASSWORD = "StrongPassword123!"
TEST_ORIGIN = "http://localhost:5173"


class FakeStorageBackend:
    """In-memory mock object storage simulating Cloudflare R2."""

    def __init__(self, *, public_base_url: str = "https://media.test.example") -> None:
        self.public_base_url = public_base_url
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.fail_put = False
        self.fail_delete = False
        self.deleted_keys: list[str] = []

    def put_object(self, *, key: str, data: bytes, content_type: str) -> None:
        if self.fail_put:
            raise StorageOperationError("Simulated R2 put failure.")
        self.objects[key] = (data, content_type)

    def delete_object(self, *, key: str) -> None:
        if self.fail_delete:
            raise StorageOperationError("Simulated R2 delete failure.")
        self.deleted_keys.append(key)
        self.objects.pop(key, None)

    def build_public_url(self, key: str) -> str:
        return f"{self.public_base_url}/{key}"


def _make_image_bytes(fmt: str, *, size: tuple[int, int] = (800, 600)) -> bytes:
    buf = io.BytesIO()
    img = Image.new("RGB", size, color=(24, 72, 216))
    img.save(buf, format=fmt)
    return buf.getvalue()


def _make_settings(**overrides: Any) -> Settings:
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
    defaults.update(overrides)
    return Settings(**defaults)


def _create_env(*, inject_storage: bool = True, **setting_overrides: Any):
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
    settings = _make_settings(**setting_overrides)
    app = create_app(settings)
    storage = FakeStorageBackend() if inject_storage else None
    if storage is not None:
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
    full_name: str | None = None,
) -> tuple[uuid.UUID, dict[str, str]]:
    with sf() as db:
        user = auth_service.register_user(
            db,
            email=email,
            password=TEST_PASSWORD,
            full_name=full_name or email.split("@")[0].title(),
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


def _create_listing(
    sf,
    admin_id: uuid.UUID,
    *,
    title: str = "Media Test PG",
    status: ListingStatus = ListingStatus.ACTIVE,
) -> uuid.UUID:
    with sf() as db:
        listing = listing_service.create_listing(
            db,
            payload=PGListingCreate(
                title=title,
                city="Bengaluru",
                price=12000,
                room_type="double",
                amenities=["wifi"],
                status=status,
            ),
            admin_user_id=admin_id,
        )
        return listing.id


@pytest.fixture()
def env():
    app, settings, sf, storage, engine = _create_env(inject_storage=True)
    try:
        yield app, settings, sf, storage
    finally:
        engine.dispose()


# ---------------------------------------------------------------------------
# 1. Admin user & contractor lifecycle management
# ---------------------------------------------------------------------------


def test_admin_user_management_roles_status_and_protections(env) -> None:
    app, settings, sf, _storage = env
    admin1_id, admin1_headers = _create_account(
        sf, settings, email="admin1@example.com", role=UserRole.ADMIN, full_name="Admin One"
    )
    user_id, user_headers = _create_account(
        sf, settings, email="alice@example.com", full_name="Alice Student"
    )

    # Non-admin denied on all admin user endpoints.
    assert _req(app, "GET", "/api/v1/admin/users", headers=user_headers).status_code == 403
    assert _req(app, "GET", "/api/v1/admin/contractors", headers=user_headers).status_code == 403

    # List/search/detail return safe profiles with zero hashes/tokens.
    listing_resp = _req(app, "GET", "/api/v1/admin/users?search=alice", headers=admin1_headers)
    assert listing_resp.status_code == 200
    assert listing_resp.json()["total"] == 1
    assert "hashed_password" not in listing_resp.json()["items"][0]

    detail = _req(app, "GET", f"/api/v1/admin/users/{user_id}", headers=admin1_headers)
    assert detail.status_code == 200
    assert "hashed_password" not in detail.text

    # Cannot promote to 'admin' through role endpoint.
    assert (
        _req(
            app,
            "PATCH",
            f"/api/v1/admin/users/{user_id}/role",
            json={"role": "admin"},
            headers=admin1_headers,
        ).status_code
        == 422
    )
    # Cannot alter an existing admin's role through role endpoint.
    assert (
        _req(
            app,
            "PATCH",
            f"/api/v1/admin/users/{admin1_id}/role",
            json={"role": "user"},
            headers=admin1_headers,
        ).status_code
        == 400
    )

    # Promote user -> contractor via convenience endpoint and assign a listing.
    promo = _req(
        app,
        "POST",
        f"/api/v1/admin/contractors/{user_id}/promote",
        headers=admin1_headers,
    )
    assert promo.status_code == 200
    assert promo.json()["role"] == "contractor"
    assert (
        _req(app, "GET", "/api/v1/admin/contractors", headers=admin1_headers).json()["total"]
        == 1
    )

    pg_id = _create_listing(sf, admin1_id)
    with sf() as db:
        contractor_service.create_assignment(
            db,
            contractor_id=user_id,
            listing_id=pg_id,
            assigned_by_user_id=admin1_id,
        )

    # Revoke contractor role -> loses access immediately, assignment history preserved.
    revoked = _req(
        app,
        "POST",
        f"/api/v1/admin/contractors/{user_id}/revoke",
        headers=admin1_headers,
    )
    assert revoked.status_code == 200
    assert revoked.json()["role"] == "user"
    assert _req(app, "GET", "/api/v1/provider/listings", headers=user_headers).status_code == 403
    assert _req(app, "GET", "/api/v1/contractor/listings", headers=user_headers).status_code == 404
    with sf() as db:
        assignments, total, _ = contractor_service.list_assignments(db, contractor_id=user_id)
        assert total == 1
        assert len(assignments) == 1

    # Self-deactivation blocked.
    assert (
        _req(
            app,
            "PATCH",
            f"/api/v1/admin/users/{admin1_id}/status",
            json={"status": "disabled"},
            headers=admin1_headers,
        ).status_code
        == 400
    )

    # Last active admin protection verified via second admin trying? Wait: create admin2,
    # disable admin1 from admin2 (allowed because 2 active admins), then disable admin1 fails?
    # Verify: direct service call attempting to disable last active admin raises 409/error.
    admin2_id, admin2_headers = _create_account(
        sf, settings, email="admin2@example.com", role=UserRole.ADMIN
    )
    disable_a1 = _req(
        app,
        "PATCH",
        f"/api/v1/admin/users/{admin1_id}/status",
        json={"status": "disabled"},
        headers=admin2_headers,
    )
    assert disable_a1.status_code == 200
    assert disable_a1.json()["status"] == "disabled"
    # Active sessions revoked immediately and JWT rejected immediately.
    assert _req(app, "GET", "/api/v1/admin/users", headers=admin1_headers).status_code == 403
    with sf() as db:
        active_sessions = db.scalars(
            select(AuthSession).where(
                AuthSession.user_id == admin1_id,
                AuthSession.revoked_at.is_(None),
            )
        ).all()
        assert active_sessions == []

    # Last active admin protection (admin2 cannot be disabled by service or API).
    from backend.app.services import admin_user_service
    from backend.app.services.admin_user_service import LastActiveAdminError

    with sf() as db:
        with pytest.raises(LastActiveAdminError):
            admin_user_service.update_user_status(
                db,
                actor_admin_id=user_id,
                user_id=admin2_id,
                new_status=UserStatus.DISABLED,
            )

    # Reactivate admin1 succeeds.
    reactivated = _req(
        app,
        "PATCH",
        f"/api/v1/admin/users/{admin1_id}/status",
        json={"status": "active"},
        headers=admin2_headers,
    )
    assert reactivated.status_code == 200
    assert reactivated.json()["status"] == "active"


# ---------------------------------------------------------------------------
# 2. R2 configuration validation & unconfigured fallback
# ---------------------------------------------------------------------------


def test_r2_config_validation_and_unconfigured_503() -> None:
    # Partial R2 config fails fast.
    with pytest.raises(ValidationError, match="Incomplete R2 configuration"):
        _make_settings(R2_BUCKET_NAME="pgconnect-media")

    # Full R2 config validates cleanly and hides secrets from repr().
    full_cfg = _make_settings(
        R2_ENDPOINT_URL="https://acct.r2.cloudflarestorage.com",
        R2_BUCKET_NAME="pgconnect-media",
        R2_ACCESS_KEY_ID="SECRET_ACCESS_KEY_VALUE",
        R2_SECRET_ACCESS_KEY="SECRET_SIGNING_KEY_VALUE",
        R2_PUBLIC_BASE_URL="https://media.example.com",
    )
    assert full_cfg.is_r2_configured is True
    assert "SECRET_ACCESS_KEY_VALUE" not in repr(full_cfg)
    assert "SECRET_SIGNING_KEY_VALUE" not in repr(full_cfg)

    # Unconfigured app starts fine and returns 503 on upload without leaking secrets.
    app, settings, sf, _none_storage, engine = _create_env(inject_storage=False)
    try:
        admin_id, admin_headers = _create_account(
            sf, settings, email="admin@example.com", role=UserRole.ADMIN
        )
        pg_id = _create_listing(sf, admin_id)
        resp = _req(
            app,
            "POST",
            f"/api/v1/admin/listings/{pg_id}/images",
            headers=admin_headers,
            files={"file": ("room.jpg", _make_image_bytes("JPEG"), "image/jpeg")},
        )
        assert resp.status_code == 503
        assert "not configured" in resp.json()["detail"].lower()
    finally:
        engine.dispose()


# ---------------------------------------------------------------------------
# 3. Upload validation, formats, ownership, primary sync & partial failures
# ---------------------------------------------------------------------------


def test_media_upload_validation_formats_and_size_cap() -> None:
    app, settings, sf, storage, engine = _create_env(
        inject_storage=True,
        R2_MAX_UPLOAD_BYTES=65_536,
    )
    try:
        admin_id, admin_headers = _create_account(
            sf, settings, email="admin@example.com", role=UserRole.ADMIN
        )
        pg_id = _create_listing(sf, admin_id)

        # Valid JPEG, PNG, and WebP accepted; traversal filename sanitized; unpredictable key.
        for idx, (fmt, fname, mime) in enumerate(
            [
                ("JPEG", "../../etc/room photo.jpg", "image/jpeg"),
                ("PNG", "living.png", "image/png"),
                ("WEBP", "balcony.webp", "image/webp"),
            ]
        ):
            r = _req(
                app,
                "POST",
                f"/api/v1/admin/listings/{pg_id}/images",
                headers=admin_headers,
                files={"file": (fname, _make_image_bytes(fmt), mime)},
            )
            assert r.status_code == 201, r.text
            body = r.json()
            assert body["content_type"] == "image/webp"
            assert body["url"].endswith(".webp")
            assert body["is_primary"] is (idx == 0)
            assert ".." not in body["original_filename"]
            assert body["url"].startswith(f"{storage.public_base_url}/listings/{pg_id}/")

        # First primary image synced into compatibility field pg_listings.image_url.
        public_listing = _req(app, "GET", f"/api/v1/listings/{pg_id}").json()
        assert public_listing["image_url"].startswith(storage.public_base_url)

        # Reject SVG, HTML, executable, fake-extension text, and oversized payload.
        for bad_name, bad_bytes, bad_mime in [
            ("evil.svg", b"<svg xmlns='http://www.w3.org/2000/svg'></svg>", "image/svg+xml"),
            ("evil.jpg", b"<script>alert(1)</script>", "image/jpeg"),
            ("app.png", b"MZ\x90\x00binary-exe", "image/png"),
            ("fake.webp", b"not actually an image at all", "image/webp"),
        ]:
            rejected = _req(
                app,
                "POST",
                f"/api/v1/admin/listings/{pg_id}/images",
                headers=admin_headers,
                files={"file": (bad_name, bad_bytes, bad_mime)},
            )
            assert rejected.status_code == 415, f"Expected 415 for {bad_name}"

        oversized = _req(
            app,
            "POST",
            f"/api/v1/admin/listings/{pg_id}/images",
            headers=admin_headers,
            files={"file": ("big.png", b"\x89PNG\r\n\x1a\n" + b"0" * 70_000, "image/png")},
        )
        assert oversized.status_code == 413
    finally:
        engine.dispose()


def test_contractor_media_isolation_public_visibility_and_ordering(env) -> None:
    app, settings, sf, _storage = env
    admin_id, admin_headers = _create_account(
        sf, settings, email="admin@example.com", role=UserRole.ADMIN
    )
    _p1_id, p1_headers = _create_account(
        sf, settings, email="c1@example.com", role=UserRole.CONTRACTOR
    )
    _p2_id, p2_headers = _create_account(
        sf, settings, email="c2@example.com", role=UserRole.CONTRACTOR
    )
    active_pg = _req(
        app,
        "POST",
        "/api/v1/provider/listings",
        json={
            "title": "Provider Active PG",
            "city": "Bengaluru",
            "price": 12000,
            "room_type": "double",
            "amenities": ["wifi"],
            "status": "active",
        },
        headers=p1_headers,
    ).json()["id"]
    draft_pg = _create_listing(sf, admin_id, status=ListingStatus.DRAFT)

    # Retired legacy contractor media endpoints must return 404.
    assert (
        _req(
            app,
            "GET",
            f"/api/v1/contractor/listings/{active_pg}/images",
            headers=p1_headers,
        ).status_code
        == 404
    )
    assert (
        _req(
            app,
            "POST",
            f"/api/v1/contractor/listings/{active_pg}/images",
            headers=p1_headers,
            files={"file": ("legacy.jpg", _make_image_bytes("JPEG"), "image/jpeg")},
        ).status_code
        == 404
    )

    # Provider 1 uploads two images to owned listing; Provider 2 blocked (404).
    img1 = _req(
        app,
        "POST",
        f"/api/v1/provider/listings/{active_pg}/images",
        headers=p1_headers,
        files={"file": ("one.jpg", _make_image_bytes("JPEG"), "image/jpeg")},
    )
    img2 = _req(
        app,
        "POST",
        f"/api/v1/provider/listings/{active_pg}/images",
        headers=p1_headers,
        files={"file": ("two.png", _make_image_bytes("PNG"), "image/png")},
    )
    assert img1.status_code == 201 and img2.status_code == 201
    img1_id, img2_id = img1.json()["id"], img2.json()["id"]

    assert (
        _req(
            app,
            "POST",
            f"/api/v1/provider/listings/{active_pg}/images",
            headers=p2_headers,
            files={"file": ("sneak.jpg", _make_image_bytes("JPEG"), "image/jpeg")},
        ).status_code
        == 404
    )
    assert (
        _req(
            app,
            "DELETE",
            f"/api/v1/provider/listings/{active_pg}/images/{img1_id}",
            headers=p2_headers,
        ).status_code
        == 404
    )

    # Wrong listing/image association rejected.
    assert (
        _req(
            app,
            "DELETE",
            f"/api/v1/admin/listings/{draft_pg}/images/{img1_id}",
            headers=admin_headers,
        ).status_code
        == 404
    )

    # Promote img2 to primary and check public response order.
    promoted = _req(
        app,
        "PATCH",
        f"/api/v1/provider/listings/{active_pg}/images/{img2_id}",
        json={"is_primary": True, "display_order": 0},
        headers=p1_headers,
    )
    assert promoted.status_code == 200
    assert promoted.json()["is_primary"] is True

    public_imgs = _req(app, "GET", f"/api/v1/listings/{active_pg}/images")
    assert public_imgs.status_code == 200
    assert public_imgs.json()["items"][0]["id"] == img2_id
    assert "original_filename" not in public_imgs.json()["items"][0]

    # Draft listing images are hidden publicly but visible to admin.
    assert _req(app, "GET", f"/api/v1/listings/{draft_pg}/images").status_code == 404
    assert (
        _req(app, "GET", f"/api/v1/admin/listings/{draft_pg}/images", headers=admin_headers).status_code
        == 200
    )


def test_storage_failure_cleanup_and_two_phase_delete(env, monkeypatch) -> None:
    app, settings, sf, storage = env
    admin_id, admin_headers = _create_account(
        sf, settings, email="admin@example.com", role=UserRole.ADMIN
    )
    pg_id = _create_listing(sf, admin_id)

    # 1. R2 upload failure leaves zero DB rows.
    storage.fail_put = True
    put_fail = _req(
        app,
        "POST",
        f"/api/v1/admin/listings/{pg_id}/images",
        headers=admin_headers,
        files={"file": ("room.jpg", _make_image_bytes("JPEG"), "image/jpeg")},
    )
    assert put_fail.status_code == 502
    assert storage.objects == {}
    storage.fail_put = False

    # 2. DB commit failure after R2 upload triggers compensating R2 delete.
    from backend.app.repositories import listing_image_repository

    def _boom_create(*_args, **_kwargs):
        raise OperationalError("INSERT listing_images", {}, Exception("db down"))

    monkeypatch.setattr(listing_image_repository, "create", _boom_create)
    async def _run_no_raise():
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver"
        ) as client:
            return await client.post(
                f"/api/v1/admin/listings/{pg_id}/images",
                headers=admin_headers,
                files={"file": ("rollback.jpg", _make_image_bytes("JPEG"), "image/jpeg")},
            )

    db_fail = asyncio.run(_run_no_raise())
    assert db_fail.status_code == 500
    assert storage.objects == {}, "Uploaded R2 object should have been cleaned up"
    assert len(storage.deleted_keys) == 1
    monkeypatch.undo()

    # 3. Successful upload, then R2 delete failure marks pending_deletion & hides publicly.
    ok = _req(
        app,
        "POST",
        f"/api/v1/admin/listings/{pg_id}/images",
        headers=admin_headers,
        files={"file": ("keep.jpg", _make_image_bytes("JPEG"), "image/jpeg")},
    )
    assert ok.status_code == 201
    image_id = ok.json()["id"]

    storage.fail_delete = True
    del_fail = _req(
        app,
        "DELETE",
        f"/api/v1/admin/listings/{pg_id}/images/{image_id}",
        headers=admin_headers,
    )
    assert del_fail.status_code == 502
    # Hidden from public GET immediately while row preserved for retry cleanup.
    assert _req(app, "GET", f"/api/v1/listings/{pg_id}/images").json()["total"] == 0
    with sf() as db:
        row = db.get(ListingImage, uuid.UUID(image_id))
        assert row is not None
        assert row.pending_deletion is True

    # Retry delete succeeds once storage recovers and removes the DB row.
    storage.fail_delete = False
    del_retry = _req(
        app,
        "DELETE",
        f"/api/v1/admin/listings/{pg_id}/images/{image_id}",
        headers=admin_headers,
    )
    assert del_retry.status_code == 200
    with sf() as db:
        assert db.get(ListingImage, uuid.UUID(image_id)) is None

