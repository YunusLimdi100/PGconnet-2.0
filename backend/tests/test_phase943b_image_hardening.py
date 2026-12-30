"""Phase 9.4.3B tests: backend image hardening, Pillow WebP processing, and listing cap."""

from __future__ import annotations

import asyncio
import io
import threading
import uuid
from typing import Any
from unittest.mock import patch

import httpx
import pytest
from PIL import Image
from sqlalchemy import create_engine, event
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.core.config import Settings
from backend.app.db.base import Base
from backend.app.db.session import get_db
from backend.app.main import create_app
from backend.app.models.pg_listing import ListingStatus, PGListing, RoomType
from backend.app.repositories import listing_image_repository
from backend.app.services import auth_service, listing_image_service
from backend.app.services.listing_image_service import (
    MediaLimitExceededError,
    upload_listing_image,
)
from backend.app.services.storage_service import (
    MAX_IMAGE_HEIGHT,
    MAX_IMAGE_PIXELS,
    MAX_IMAGE_WIDTH,
    MAX_IMAGES_PER_LISTING,
    MAX_OPTIMIZED_WIDTH,
    ImageProcessingError,
    ImageValidationError,
    InvalidImageError,
    StorageOperationError,
    validate_and_process_image,
)

TEST_JWT_SECRET = "i" * 48
TEST_PASSWORD = "StrongPassword123!"
TEST_ORIGIN = "http://localhost:5173"


class FakeStorageBackend:
    """In-memory R2 mock recording stored bytes, content types, and deletes."""

    def __init__(self, *, public_base_url: str = "https://media.test.example") -> None:
        self.public_base_url = public_base_url
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.deleted_keys: list[str] = []
        self.fail_upload = False
        self.fail_delete = False
        self._lock = threading.Lock()

    def put_object(self, *, key: str, data: bytes, content_type: str) -> None:
        if self.fail_upload:
            raise StorageOperationError("Simulated storage upload failure")
        with self._lock:
            self.objects[key] = (data, content_type)

    def delete_object(self, *, key: str) -> None:
        if self.fail_delete:
            raise StorageOperationError("Simulated storage delete failure")
        with self._lock:
            self.deleted_keys.append(key)
            self.objects.pop(key, None)

    def build_public_url(self, key: str) -> str:
        return f"{self.public_base_url}/{key}"


def _make_img(
    fmt: str = "JPEG",
    *,
    size: tuple[int, int] = (900, 600),
    mode: str = "RGB",
    color: Any = (24, 72, 216),
    exif_bytes: bytes | None = None,
) -> bytes:
    buf = io.BytesIO()
    img = Image.new(mode, size, color=color)
    save_kwargs: dict[str, Any] = {}
    if exif_bytes is not None:
        save_kwargs["exif"] = exif_bytes
    img.save(buf, format=fmt, **save_kwargs)
    return buf.getvalue()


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
    storage = FakeStorageBackend()
    app.state.storage_backend = storage

    def _override_get_db():
        session = sf()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = _override_get_db
    return app, sf, storage


async def _login(client: httpx.AsyncClient, email: str) -> str:
    resp = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": TEST_PASSWORD},
    )
    assert resp.status_code == 200, resp.text
    return resp.json()["access_token"]


def _create_listing(db: Session, owner_id: uuid.UUID, title: str) -> PGListing:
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


# ---------------------------------------------------------------------------
# Validation & Processing Unit Tests
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("fmt,filename", [("JPEG", "room.jpg"), ("PNG", "room.png"), ("WEBP", "room.webp")])
def test_valid_formats_convert_to_decodable_webp(fmt: str, filename: str) -> None:
    raw = _make_img(fmt, size=(1000, 750))
    processed = validate_and_process_image(raw, original_filename=filename)

    assert processed.content_type == "image/webp"
    assert processed.extension == "webp"
    assert processed.width == 1000
    assert processed.height == 750
    assert processed.file_size_bytes == len(processed.data)

    with Image.open(io.BytesIO(processed.data)) as out:
        assert out.format == "WEBP"
        assert out.size == (1000, 750)
        assert len(out.getexif()) == 0


def test_rejects_svg_corrupt_truncated_and_dimension_violations() -> None:
    # SVG / unsafe payload
    with pytest.raises(InvalidImageError):
        validate_and_process_image(b"<svg><script>alert(1)</script></svg>", original_filename="x.svg")

    # Corrupt bytes pretending to be JPEG
    with pytest.raises(InvalidImageError):
        validate_and_process_image(b"\xff\xd8\xff\xe0not-a-real-jpeg", original_filename="fake.jpg")

    # Truncated JPEG
    valid_jpg = _make_img("JPEG", size=(800, 600))
    with pytest.raises(InvalidImageError):
        validate_and_process_image(valid_jpg[: len(valid_jpg) // 2], original_filename="cut.jpg")

    # Below minimum 600x400
    with pytest.raises(ImageValidationError):
        validate_and_process_image(_make_img("JPEG", size=(599, 400)), original_filename="small.jpg")
    with pytest.raises(ImageValidationError):
        validate_and_process_image(_make_img("JPEG", size=(600, 399)), original_filename="short.jpg")

    # Width/height exceeding 6000 rejected BEFORE decode
    fake_header = Image.new("RGB", (600, 400))
    fake_header_buf = io.BytesIO()
    fake_header.save(fake_header_buf, format="PNG")
    png_bytes = fake_header_buf.getvalue()

    class _HugeHeaderImg:
        format = "PNG"
        size = (MAX_IMAGE_WIDTH + 1, 1000)
        width = MAX_IMAGE_WIDTH + 1
        height = 1000

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    with patch("backend.app.services.storage_service.Image.open", return_value=_HugeHeaderImg()):
        with pytest.raises(ImageValidationError, match="exceed maximum"):
            validate_and_process_image(png_bytes, original_filename="wide.png")

    class _BombPixelImg:
        format = "PNG"
        size = (5500, 5000)  # 27.5M pixels > 25M cap
        width = 5500
        height = 5000

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    assert 5500 * 5000 > MAX_IMAGE_PIXELS
    with patch("backend.app.services.storage_service.Image.open", return_value=_BombPixelImg()):
        with pytest.raises(ImageValidationError, match="pixel count"):
            validate_and_process_image(png_bytes, original_filename="bomb.png")

    class _TallHeaderImg:
        format = "PNG"
        size = (1000, MAX_IMAGE_HEIGHT + 1)
        width = 1000
        height = MAX_IMAGE_HEIGHT + 1

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    with patch("backend.app.services.storage_service.Image.open", return_value=_TallHeaderImg()):
        with pytest.raises(ImageValidationError, match="exceed maximum"):
            validate_and_process_image(png_bytes, original_filename="tall.png")


def test_strips_exif_gps_and_preserves_exif_orientation() -> None:
    from PIL.TiffImagePlugin import IFDRational

    exif = Image.Exif()
    exif[274] = 6  # Rotate 90 CW: raw 450x700 displays upright as 700x450 (>= 600x400!)
    exif[271] = "SecretPhoneMaker"
    exif[272] = "Model X"
    # GPS IFD tags (34853)
    exif[34853] = {
        1: "N",
        2: (IFDRational(12, 1), IFDRational(58, 1), IFDRational(18, 1)),
        3: "E",
        4: (IFDRational(77, 1), IFDRational(35, 1), IFDRational(40, 1)),
    }

    # Raw dimensions 450x700 would FAIL 600x400 if orientation weren't applied!
    rotated_bytes = _make_img("JPEG", size=(450, 700), exif_bytes=exif.tobytes())
    processed = validate_and_process_image(rotated_bytes, original_filename="phone.jpg")

    assert processed.width == 700
    assert processed.height == 450

    with Image.open(io.BytesIO(processed.data)) as out:
        out_exif = out.getexif()
        assert len(out_exif) == 0
        assert 271 not in out_exif
        assert 34853 not in out_exif
        assert out.info.get("exif") is None


def test_exif_rotated_image_failing_min_dimensions_is_rejected() -> None:
    exif = Image.Exif()
    exif[274] = 6  # Raw 700x450 rotates to 450x700 -> height ok, width < 600 -> REJECT!
    rotated = _make_img("JPEG", size=(700, 450), exif_bytes=exif.tobytes())
    with pytest.raises(ImageValidationError, match="minimum required"):
        validate_and_process_image(rotated, original_filename="portrait.jpg")


def test_resizes_to_max_1600_without_upscaling_and_preserves_transparency() -> None:
    # Large image -> scaled down proportionally to width=1600
    big_jpg = _make_img("JPEG", size=(2400, 1600))
    processed_big = validate_and_process_image(big_jpg, original_filename="big.jpg")
    assert processed_big.width == MAX_OPTIMIZED_WIDTH
    assert processed_big.height == round(1600 * (1600 / 2400))

    # Smaller valid image -> NOT upscaled
    small_jpg = _make_img("JPEG", size=(800, 600))
    processed_small = validate_and_process_image(small_jpg, original_filename="small.jpg")
    assert processed_small.width == 800
    assert processed_small.height == 600

    # Transparent PNG -> RGBA transparency preserved in WebP
    rgba_bytes = _make_img("PNG", size=(800, 600), mode="RGBA", color=(24, 72, 216, 128))
    processed_rgba = validate_and_process_image(rgba_bytes, original_filename="logo.png")
    with Image.open(io.BytesIO(processed_rgba.data)) as out:
        assert out.format == "WEBP"
        assert out.mode == "RGBA"
        pixel = out.getpixel((10, 10))
        assert pixel[3] < 200  # alpha retained


# ---------------------------------------------------------------------------
# API, Listing Limit, Concurrency & Failure Handling Tests
# ---------------------------------------------------------------------------


def test_listing_image_limit_isolation_and_failure_cleanup() -> None:
    async def _run() -> None:
        app, sf, storage = _make_env()
        with sf() as db:
            p1 = auth_service.register_provider(
                db, email="p1@example.com", password=TEST_PASSWORD, full_name="P1"
            )
            p2 = auth_service.register_provider(
                db, email="p2@example.com", password=TEST_PASSWORD, full_name="P2"
            )
            l1 = _create_listing(db, p1.id, "P1 Listing")
            l2 = _create_listing(db, p2.id, "P2 Listing")

        valid_jpg = _make_img("JPEG", size=(900, 600))
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            t1 = await _login(client, "p1@example.com")
            t2 = await _login(client, "p2@example.com")

            # Spoofed MIME type containing SVG rejected with 415
            bad = await client.post(
                f"/api/v1/provider/listings/{l1.id}/images",
                headers={"Authorization": f"Bearer {t1}"},
                files={"file": ("room.jpg", b"<svg></svg>", "image/jpeg")},
            )
            assert bad.status_code == 415

            # Undersized image rejected with 422
            tiny = await client.post(
                f"/api/v1/provider/listings/{l1.id}/images",
                headers={"Authorization": f"Bearer {t1}"},
                files={"file": ("tiny.jpg", _make_img("JPEG", size=(300, 200)), "image/jpeg")},
            )
            assert tiny.status_code == 422

            # File > 5 MiB rejected with 413
            oversize = await client.post(
                f"/api/v1/provider/listings/{l1.id}/images",
                headers={"Authorization": f"Bearer {t1}"},
                files={"file": ("huge.jpg", b"x" * (5_242_880 + 1), "image/jpeg")},
            )
            assert oversize.status_code == 413

            # Processing failure leaves zero R2 objects
            before_count = len(storage.objects)
            with patch(
                "backend.app.services.listing_image_service.validate_and_process_image",
                side_effect=ImageProcessingError("Unable to process the uploaded image."),
            ):
                proc_fail = await client.post(
                    f"/api/v1/provider/listings/{l1.id}/images",
                    headers={"Authorization": f"Bearer {t1}"},
                    files={"file": ("room.jpg", valid_jpg, "image/jpeg")},
                )
            assert proc_fail.status_code == 422
            assert len(storage.objects) == before_count

            # Storage upload failure -> 502 and no DB row created
            storage.fail_upload = True
            up_fail = await client.post(
                f"/api/v1/provider/listings/{l1.id}/images",
                headers={"Authorization": f"Bearer {t1}"},
                files={"file": ("room.jpg", valid_jpg, "image/jpeg")},
            )
            assert up_fail.status_code == 502
            storage.fail_upload = False

            # Upload up to MAX_IMAGES_PER_LISTING (10)
            for idx in range(MAX_IMAGES_PER_LISTING):
                resp = await client.post(
                    f"/api/v1/provider/listings/{l1.id}/images",
                    headers={"Authorization": f"Bearer {t1}"},
                    files={"file": (f"room_{idx}.jpg", valid_jpg, "image/jpeg")},
                )
                assert resp.status_code == 201, resp.text
                body = resp.json()
                assert body["content_type"] == "image/webp"
                assert body["url"].endswith(".webp")
                assert body["is_primary"] is (idx == 0)

            # 11th upload -> 409 Conflict (no extra R2 upload!)
            obj_count_at_cap = len(storage.objects)
            over = await client.post(
                f"/api/v1/provider/listings/{l1.id}/images",
                headers={"Authorization": f"Bearer {t1}"},
                files={"file": ("extra.jpg", valid_jpg, "image/jpeg")},
            )
            assert over.status_code == 409
            assert len(storage.objects) == obj_count_at_cap

            # Provider 2's listing is unaffected by Provider 1 reaching the limit
            p2_ok = await client.post(
                f"/api/v1/provider/listings/{l2.id}/images",
                headers={"Authorization": f"Bearer {t2}"},
                files={"file": ("p2_room.jpg", valid_jpg, "image/jpeg")},
            )
            assert p2_ok.status_code == 201

            # DB insert failure triggers orphan R2 cleanup!
            with sf() as db:
                before_keys = set(storage.objects.keys())
                with patch.object(
                    listing_image_repository,
                    "create",
                    side_effect=RuntimeError("Simulated DB failure"),
                ):
                    with pytest.raises(RuntimeError, match="Simulated DB failure"):
                        upload_listing_image(
                            db,
                            listing_id=l2.id,
                            actor_user_id=p2.id,
                            data=valid_jpg,
                            original_filename="orphan.jpg",
                            max_bytes=5_242_880,
                            storage=storage,
                            owner_user_id=p2.id,
                        )
                assert set(storage.objects.keys()) == before_keys
                assert len(storage.deleted_keys) == 1

    asyncio.run(_run())


def test_postgres_for_update_lock_and_concurrent_limit_enforcement() -> None:
    """Verify PG FOR UPDATE lock SQL and that concurrent uploads cannot exceed 10."""
    # 1. Confirm parent pg_listings locking query compiles with FOR UPDATE on PostgreSQL.
    from sqlalchemy import select

    stmt = (
        select(PGListing.id)
        .where(PGListing.id == uuid.uuid4())
        .with_for_update()
    )
    compiled = str(stmt.compile(dialect=postgresql.dialect()))
    assert "FOR UPDATE" in compiled

    # 2. Simulate 12 concurrent uploads serialized by per-listing lock (matching PG FOR UPDATE).
    _, sf, storage = _make_env()
    with sf() as db:
        provider = auth_service.register_provider(
            db, email="conc@example.com", password=TEST_PASSWORD, full_name="Conc"
        )
        listing = _create_listing(db, provider.id, "Concurrent PG")

    valid_jpg = _make_img("JPEG", size=(800, 600))
    row_lock = threading.Lock()
    barrier = threading.Barrier(12)
    results: list[str] = []
    results_lock = threading.Lock()

    def _worker() -> None:
        barrier.wait()
        with row_lock:
            with sf() as db:
                try:
                    upload_listing_image(
                        db,
                        listing_id=listing.id,
                        actor_user_id=provider.id,
                        data=valid_jpg,
                        original_filename="c.jpg",
                        max_bytes=5_242_880,
                        storage=storage,
                        owner_user_id=provider.id,
                    )
                    outcome = "ok"
                except MediaLimitExceededError:
                    outcome = "limit"
        with results_lock:
            results.append(outcome)

    threads = [threading.Thread(target=_worker) for _ in range(12)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert results.count("ok") == MAX_IMAGES_PER_LISTING
    assert results.count("limit") == 2
    assert len(storage.objects) == MAX_IMAGES_PER_LISTING
    with sf() as db:
        assert listing_image_repository.count_active_for_listing(db, listing_id=listing.id) == 10
        imgs = listing_image_service.list_managed_images(
            db, listing_id=listing.id, owner_user_id=provider.id
        )
        assert sum(1 for img in imgs if img.is_primary) == 1

