"""Tests for ImageKit media storage adapter, settings validation, and lifecycle."""

from __future__ import annotations

import asyncio
import base64
import io
import uuid
from typing import Any
from unittest.mock import patch

import httpx
import pytest
from PIL import Image
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.core.config import Settings
from backend.app.db.base import Base
from backend.app.db.session import get_db
from backend.app.main import create_app
from backend.app.models.pg_listing import ListingStatus, PGListing, RoomType
from backend.app.services import auth_service
from backend.app.services.storage_service import (
    IMAGEKIT_DELETE_URL_BASE,
    IMAGEKIT_UPLOAD_URL,
    MAX_IMAGES_PER_LISTING,
    ImageKitStorageBackend,
    R2StorageBackend,
    StorageNotConfiguredError,
    StorageOperationError,
    encode_imagekit_storage_key,
    get_configured_storage_backend,
    parse_imagekit_storage_key,
)

TEST_JWT_SECRET = "k" * 48
TEST_PASSWORD = "StrongPassword123!"
TEST_PUBLIC_KEY = "public_test_key_placeholder"
TEST_PRIVATE_KEY = "private_SUPER_SECRET_value_12345"
TEST_URL_ENDPOINT = "https://ik.imagekit.io/pgconnect_test"


def _make_jpg(size: tuple[int, int] = (900, 600)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color=(24, 72, 216)).save(buf, format="JPEG")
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
        ALLOWED_ORIGINS="http://localhost:5173",
        IMAGEKIT_PUBLIC_KEY=TEST_PUBLIC_KEY,
        IMAGEKIT_PRIVATE_KEY=TEST_PRIVATE_KEY,
        IMAGEKIT_URL_ENDPOINT=TEST_URL_ENDPOINT,
        _env_file=None,
    )
    defaults.update(overrides)
    return Settings(**defaults)


def _make_env(**setting_overrides: Any):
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

    def _override_get_db():
        session = sf()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = _override_get_db
    return app, sf, settings


async def _login(client: httpx.AsyncClient, email: str) -> str:
    resp = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": TEST_PASSWORD},
    )
    assert resp.status_code == 200, resp.text
    return resp.json()["access_token"]


def _create_listing(db: Session, owner_id: uuid.UUID, title: str = "IK PG") -> PGListing:
    listing = PGListing(
        title=title,
        city="Bengaluru",
        room_type=RoomType.SINGLE,
        status=ListingStatus.ACTIVE,
        owner_user_id=owner_id,
        created_by_user_id=owner_id,
    )
    db.add(listing)
    db.commit()
    db.refresh(listing)
    return listing


class _MockHttpxResponse:
    def __init__(self, status_code: int, json_body: Any = None, *, bad_json: bool = False) -> None:
        self.status_code = status_code
        self._json_body = json_body
        self._bad_json = bad_json

    def json(self) -> Any:
        if self._bad_json:
            raise ValueError("not json")
        return self._json_body


class _MockHttpxClient:
    """Drop-in mock for httpx.Client context manager."""

    def __init__(self, handler) -> None:
        self._handler = handler

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def post(self, url: str, **kwargs: Any):
        return self._handler("POST", url, kwargs)

    def delete(self, url: str, **kwargs: Any):
        return self._handler("DELETE", url, kwargs)


# ---------------------------------------------------------------------------
# Configuration & Key Encoding Tests
# ---------------------------------------------------------------------------


def test_imagekit_settings_validation_and_secret_redaction() -> None:
    s = _make_settings()
    assert s.is_imagekit_configured is True
    assert TEST_PRIVATE_KEY not in repr(s)
    backend = get_configured_storage_backend(s)
    assert isinstance(backend, ImageKitStorageBackend)

    # Partial config rejected
    with pytest.raises(ValueError, match="Incomplete ImageKit configuration"):
        _make_settings(
            IMAGEKIT_PUBLIC_KEY=TEST_PUBLIC_KEY,
            IMAGEKIT_PRIVATE_KEY="",
            IMAGEKIT_URL_ENDPOINT=TEST_URL_ENDPOINT,
        )

    # Non-HTTPS rejected in production
    with pytest.raises(ValueError, match="must use 'https://'"):
        _make_settings(
            APP_ENV="production",
            DATABASE_URL="postgresql+psycopg://u:p@db.example.com/neondb?sslmode=require",
            ALLOWED_ORIGINS="https://pgconnect.example.com",
            REFRESH_TOKEN_COOKIE_SECURE=True,
            IMAGEKIT_URL_ENDPOINT="http://ik.imagekit.io/test",
        )

    # Missing both ImageKit & R2 raises StorageNotConfiguredError
    none_cfg = _make_settings(
        IMAGEKIT_PUBLIC_KEY="",
        IMAGEKIT_PRIVATE_KEY="",
        IMAGEKIT_URL_ENDPOINT="",
    )
    with pytest.raises(StorageNotConfiguredError):
        get_configured_storage_backend(none_cfg)

    # R2 still selectable when ImageKit is unconfigured
    r2_cfg = _make_settings(
        IMAGEKIT_PUBLIC_KEY="",
        IMAGEKIT_PRIVATE_KEY="",
        IMAGEKIT_URL_ENDPOINT="",
        R2_ENDPOINT_URL="https://acct.r2.cloudflarestorage.com",
        R2_BUCKET_NAME="bucket",
        R2_ACCESS_KEY_ID="ak",
        R2_SECRET_ACCESS_KEY="sk",
        R2_PUBLIC_BASE_URL="https://media.example.com",
    )
    assert isinstance(get_configured_storage_backend(r2_cfg), R2StorageBackend)


def test_encode_and_parse_imagekit_storage_key() -> None:
    packed = encode_imagekit_storage_key("65abc123", "/listings/l1/img.webp")
    assert packed == "ik:65abc123:/listings/l1/img.webp"
    assert parse_imagekit_storage_key(packed) == ("65abc123", "/listings/l1/img.webp")
    assert parse_imagekit_storage_key("listings/l1/img.webp") is None

    with pytest.raises(StorageOperationError):
        encode_imagekit_storage_key("bad:id", "/listings/a.webp")
    with pytest.raises(StorageOperationError):
        encode_imagekit_storage_key("valid", "/" + "a" * 260)


# ---------------------------------------------------------------------------
# Direct Adapter Tests (Upload / Delete / Auth / Error Safety)
# ---------------------------------------------------------------------------


def test_imagekit_adapter_upload_delete_and_error_redaction() -> None:
    adapter = ImageKitStorageBackend(_make_settings())
    seen: list[tuple[str, str, dict[str, Any]]] = []

    def _ok_handler(method: str, url: str, kwargs: dict[str, Any]):
        seen.append((method, url, kwargs))
        if method == "POST":
            return _MockHttpxResponse(
                200,
                {
                    "fileId": "ik_file_001",
                    "filePath": "/listings/abc/room.webp",
                    "url": f"{TEST_URL_ENDPOINT}/listings/abc/room.webp",
                },
            )
        return _MockHttpxResponse(204)

    with patch("httpx.Client", return_value=_MockHttpxClient(_ok_handler)):
        stored_key = adapter.put_object(
            key="listings/abc/room.webp",
            data=b"webp-bytes",
            content_type="image/webp",
        )
        assert stored_key == "ik:ik_file_001:/listings/abc/room.webp"
        assert adapter.build_public_url(stored_key) == f"{TEST_URL_ENDPOINT}/listings/abc/room.webp"
        assert "ik_file_001" not in adapter.build_public_url(stored_key)

        adapter.delete_object(key=stored_key)

    # Verify exact ImageKit endpoints & Basic Auth header (private_key:)
    assert seen[0][0] == "POST" and seen[0][1] == IMAGEKIT_UPLOAD_URL
    auth = seen[0][2]["auth"]
    expected_basic = base64.b64encode(f"{TEST_PRIVATE_KEY}:".encode()).decode()
    assert auth._auth_header == f"Basic {expected_basic}"
    assert seen[0][2]["data"]["folder"] == "/listings/abc"
    assert seen[0][2]["data"]["fileName"] == "room.webp"
    assert seen[0][2]["data"]["useUniqueFileName"] == "false"

    assert seen[1][0] == "DELETE"
    assert seen[1][1] == f"{IMAGEKIT_DELETE_URL_BASE}/ik_file_001"

    # Failure cases must never leak private key
    for bad_handler in (
        lambda m, u, k: _MockHttpxResponse(403, {"message": f"bad key {TEST_PRIVATE_KEY}"}),
        lambda m, u, k: _MockHttpxResponse(200, bad_json=True),
        lambda m, u, k: _MockHttpxResponse(200, {"missing": True}),
    ):
        with patch("httpx.Client", return_value=_MockHttpxClient(bad_handler)):
            with pytest.raises(StorageOperationError) as exc_info:
                adapter.put_object(
                    key="listings/abc/room.webp",
                    data=b"x",
                    content_type="image/webp",
                )
            assert TEST_PRIVATE_KEY not in str(exc_info.value)

    def _boom_net(m, u, k):
        raise httpx.ConnectError(f"failed with {TEST_PRIVATE_KEY}")

    with patch("httpx.Client", return_value=_MockHttpxClient(_boom_net)):
        with pytest.raises(StorageOperationError) as exc_info:
            adapter.delete_object(key=stored_key)
        assert TEST_PRIVATE_KEY not in str(exc_info.value)


# ---------------------------------------------------------------------------
# End-to-End FastAPI Integration (Mocked ImageKit HTTP Calls)
# ---------------------------------------------------------------------------


def test_imagekit_end_to_end_upload_ownership_limit_primary_and_delete() -> None:
    async def _run() -> None:
        app, sf, _settings = _make_env()
        with sf() as db:
            p1 = auth_service.register_provider(
                db, email="ik-p1@example.com", password=TEST_PASSWORD, full_name="P1"
            )
            p2 = auth_service.register_provider(
                db, email="ik-p2@example.com", password=TEST_PASSWORD, full_name="P2"
            )
            auth_service.register_user(
                db, email="ik-student@example.com", password=TEST_PASSWORD, full_name="Stu"
            )
            listing = _create_listing(db, p1.id, "ImageKit Residence")

        valid_jpg = _make_jpg((1000, 750))
        counter = {"n": 0}
        fail_delete = {"flag": False}
        deleted_ids: list[str] = []

        def _ik_handler(method: str, url: str, kwargs: dict[str, Any]):
            if method == "POST":
                counter["n"] += 1
                fname = kwargs["data"]["fileName"]
                folder = kwargs["data"]["folder"]
                return _MockHttpxResponse(
                    200,
                    {
                        "fileId": f"fid{counter['n']}",
                        "filePath": f"{folder}/{fname}",
                        "url": f"{TEST_URL_ENDPOINT}{folder}/{fname}",
                    },
                )
            if method == "DELETE":
                if fail_delete["flag"]:
                    return _MockHttpxResponse(500, {"message": "outage"})
                deleted_ids.append(url.rsplit("/", 1)[-1])
                return _MockHttpxResponse(204)
            raise AssertionError(f"Unexpected {method} {url}")

        transport = httpx.ASGITransport(app=app)
        with patch("httpx.Client", return_value=_MockHttpxClient(_ik_handler)):
            async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
                t1 = await _login(client, "ik-p1@example.com")
                t2 = await _login(client, "ik-p2@example.com")
                ts = await _login(client, "ik-student@example.com")

                # Student forbidden (403); Provider 2 isolated (404)
                assert (
                    await client.post(
                        f"/api/v1/provider/listings/{listing.id}/images",
                        headers={"Authorization": f"Bearer {ts}"},
                        files={"file": ("a.jpg", valid_jpg, "image/jpeg")},
                    )
                ).status_code == 403
                assert (
                    await client.post(
                        f"/api/v1/provider/listings/{listing.id}/images",
                        headers={"Authorization": f"Bearer {t2}"},
                        files={"file": ("a.jpg", valid_jpg, "image/jpeg")},
                    )
                ).status_code == 404

                # Invalid image rejected BEFORE calling ImageKit API
                calls_before = counter["n"]
                bad = await client.post(
                    f"/api/v1/provider/listings/{listing.id}/images",
                    headers={"Authorization": f"Bearer {t1}"},
                    files={"file": ("bad.svg", b"<svg></svg>", "image/svg+xml")},
                )
                assert bad.status_code == 415
                assert counter["n"] == calls_before

                # Upload 2 valid images; 1st becomes primary and syncs listing.image_url
                r1 = await client.post(
                    f"/api/v1/provider/listings/{listing.id}/images",
                    headers={"Authorization": f"Bearer {t1}"},
                    files={"file": ("one.jpg", valid_jpg, "image/jpeg")},
                )
                r2 = await client.post(
                    f"/api/v1/provider/listings/{listing.id}/images",
                    headers={"Authorization": f"Bearer {t1}"},
                    files={"file": ("two.jpg", valid_jpg, "image/jpeg")},
                )
                assert r1.status_code == 201 and r2.status_code == 201
                img1, img2 = r1.json(), r2.json()
                assert img1["is_primary"] is True
                assert img2["is_primary"] is False
                assert img1["content_type"] == "image/webp"
                assert img1["url"].startswith(TEST_URL_ENDPOINT)
                assert img1["url"].endswith(".webp")
                assert "fid1" not in img1["url"]

                # Failed delete -> 502, marks pending_deletion=True, promotes img2 to primary
                fail_delete["flag"] = True
                del_fail = await client.delete(
                    f"/api/v1/provider/listings/{listing.id}/images/{img1['id']}",
                    headers={"Authorization": f"Bearer {t1}"},
                )
                assert del_fail.status_code == 502
                fail_delete["flag"] = False

                pub_imgs = (await client.get(f"/api/v1/listings/{listing.id}/images")).json()
                assert pub_imgs["total"] == 1
                assert pub_imgs["items"][0]["id"] == img2["id"]
                assert pub_imgs["items"][0]["is_primary"] is True

                # Successful delete on img2 removes object from ImageKit using fid2
                del_ok = await client.delete(
                    f"/api/v1/provider/listings/{listing.id}/images/{img2['id']}",
                    headers={"Authorization": f"Bearer {t1}"},
                )
                assert del_ok.status_code == 200
                assert "fid2" in deleted_ids

                # Enforce 10-image limit with ImageKit backend
                for idx in range(MAX_IMAGES_PER_LISTING):
                    ok = await client.post(
                        f"/api/v1/provider/listings/{listing.id}/images",
                        headers={"Authorization": f"Bearer {t1}"},
                        files={"file": (f"g{idx}.jpg", valid_jpg, "image/jpeg")},
                    )
                    assert ok.status_code == 201
                calls_at_cap = counter["n"]
                over = await client.post(
                    f"/api/v1/provider/listings/{listing.id}/images",
                    headers={"Authorization": f"Bearer {t1}"},
                    files={"file": ("over.jpg", valid_jpg, "image/jpeg")},
                )
                assert over.status_code == 409
                assert counter["n"] == calls_at_cap

    asyncio.run(_run())


def test_missing_imagekit_and_r2_returns_503() -> None:
    async def _run() -> None:
        app, sf, _ = _make_env(
            IMAGEKIT_PUBLIC_KEY="",
            IMAGEKIT_PRIVATE_KEY="",
            IMAGEKIT_URL_ENDPOINT="",
        )
        with sf() as db:
            p1 = auth_service.register_provider(
                db, email="unconf@example.com", password=TEST_PASSWORD, full_name="P1"
            )
            listing = _create_listing(db, p1.id)
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            t1 = await _login(client, "unconf@example.com")
            resp = await client.post(
                f"/api/v1/provider/listings/{listing.id}/images",
                headers={"Authorization": f"Bearer {t1}"},
                files={"file": ("a.jpg", _make_jpg(), "image/jpeg")},
            )
            assert resp.status_code == 503

    asyncio.run(_run())

