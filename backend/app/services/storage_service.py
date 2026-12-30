"""Cloudflare R2 (S3-compatible) storage adapter and secure Pillow image processing."""

from __future__ import annotations

import io
import logging
import os
import re
import uuid
import warnings
from dataclasses import dataclass
from typing import Protocol

from PIL import Image, ImageFile, ImageOps, UnidentifiedImageError

from backend.app.core.config import Settings

logger = logging.getLogger("pgconnect.storage")

# Ensure truncated/incomplete image files are always rejected rather than decoded partially.
ImageFile.LOAD_TRUNCATED_IMAGES = False

_ALLOWED_FORMATS: dict[str, tuple[str, str]] = {
    "JPEG": ("image/jpeg", "jpg"),
    "PNG": ("image/png", "png"),
    "WEBP": ("image/webp", "webp"),
}

MIN_IMAGE_WIDTH = 600
MIN_IMAGE_HEIGHT = 400
RECOMMENDED_IMAGE_WIDTH = 800
RECOMMENDED_IMAGE_HEIGHT = 533
MAX_IMAGE_WIDTH = 6000
MAX_IMAGE_HEIGHT = 6000
MAX_IMAGE_PIXELS = 25_000_000
MAX_OPTIMIZED_WIDTH = 1600
WEBP_QUALITY = 82
WEBP_METHOD = 4
MAX_IMAGES_PER_LISTING = 10

_OUTPUT_CONTENT_TYPE = "image/webp"
_OUTPUT_EXTENSION = "webp"
_EXIF_ORIENTATION_TAG = 274
_EXIF_SWAP_ORIENTATIONS = frozenset({5, 6, 7, 8})

_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
_MAX_FILENAME_LEN = 120


class StorageError(Exception):
    """Base error for object-storage operations."""


class StorageNotConfiguredError(StorageError):
    """Raised when R2 media storage credentials/settings are absent."""


class StorageOperationError(StorageError):
    """Raised when an object-storage upload or delete operation fails."""


class InvalidImageError(Exception):
    """Raised when uploaded bytes are not a supported, valid image (HTTP 415)."""


class ImageValidationError(Exception):
    """Raised when image dimensions/pixel counts violate policy (HTTP 422)."""


class ImageProcessingError(Exception):
    """Raised when safe image re-encoding unexpectedly fails (HTTP 422)."""


@dataclass(frozen=True, slots=True)
class ValidatedImage:
    """Result of inspecting actual binary image content (legacy helper)."""

    content_type: str
    extension: str
    file_size_bytes: int
    sanitized_filename: str


@dataclass(frozen=True, slots=True)
class ProcessedImage:
    """Optimized, metadata-stripped WebP image ready for object storage."""

    data: bytes
    content_type: str
    extension: str
    file_size_bytes: int
    width: int
    height: int
    sanitized_filename: str


IMAGEKIT_UPLOAD_URL = "https://upload.imagekit.io/api/v1/files/upload"
IMAGEKIT_DELETE_URL_BASE = "https://api.imagekit.io/v1/files"
IMAGEKIT_KEY_PREFIX = "ik:"
_MAX_STORAGE_KEY_LEN = 255


def encode_imagekit_storage_key(file_id: str, file_path: str) -> str:
    """Pack ImageKit fileId and delivery filePath into existing `storage_key` column."""
    clean_id = file_id.strip()
    clean_path = file_path.strip()
    if not clean_id or ":" in clean_id or any(ch.isspace() for ch in clean_id):
        raise StorageOperationError("Invalid file identifier returned by storage.")
    if not clean_path.startswith("/"):
        clean_path = "/" + clean_path.lstrip("/")
    if not clean_path or clean_path == "/":
        raise StorageOperationError("Invalid file path returned by storage.")
    packed = f"{IMAGEKIT_KEY_PREFIX}{clean_id}:{clean_path}"
    if len(packed) > _MAX_STORAGE_KEY_LEN:
        raise StorageOperationError("Storage identifier exceeds maximum length.")
    return packed


def parse_imagekit_storage_key(key: str) -> tuple[str, str] | None:
    """Return `(file_id, file_path)` if `key` is an encoded ImageKit key, else None."""
    if not key.startswith(IMAGEKIT_KEY_PREFIX):
        return None
    rest = key[len(IMAGEKIT_KEY_PREFIX):]
    if ":" not in rest:
        return None
    file_id, file_path = rest.split(":", 1)
    file_id = file_id.strip()
    file_path = file_path.strip()
    if not file_id or not file_path:
        return None
    return file_id, file_path


class ObjectStorageBackend(Protocol):
    """Protocol abstracting media storage (ImageKit / R2) so tests can inject mocks."""

    def put_object(
        self,
        *,
        key: str,
        data: bytes,
        content_type: str,
    ) -> str | None: ...

    def delete_object(self, *, key: str) -> None: ...

    def build_public_url(self, key: str) -> str: ...


class ImageKitStorageBackend:
    """ImageKit REST API storage adapter backed by httpx with Basic Auth.

    Uses only Media Management endpoints (upload + delete); compatible with
    restricted private keys configured with Media Read/Write and no Account Mgmt.
    """

    def __init__(self, settings: Settings) -> None:
        if not settings.is_imagekit_configured:
            raise StorageNotConfiguredError("Media storage is not configured.")

        self._private_key = settings.IMAGEKIT_PRIVATE_KEY.strip()
        self._url_endpoint = settings.IMAGEKIT_URL_ENDPOINT.strip().rstrip("/")
        self._upload_url = IMAGEKIT_UPLOAD_URL
        self._delete_url_base = IMAGEKIT_DELETE_URL_BASE

    def put_object(
        self,
        *,
        key: str,
        data: bytes,
        content_type: str,
    ) -> str:
        import httpx

        clean_key = key.strip().lstrip("/")
        if "/" in clean_key:
            folder_part, filename = clean_key.rsplit("/", 1)
            folder = f"/{folder_part}"
        else:
            folder = "/"
            filename = clean_key

        try:
            with httpx.Client(
                timeout=httpx.Timeout(connect=5.0, read=15.0, write=15.0, pool=5.0)
            ) as client:
                response = client.post(
                    self._upload_url,
                    auth=httpx.BasicAuth(self._private_key, ""),
                    data={
                        "fileName": filename,
                        "folder": folder,
                        "useUniqueFileName": "false",
                    },
                    files={"file": (filename, data, content_type)},
                )
        except httpx.HTTPError:
            logger.error("ImageKit upload request failed due to network/transport error")
            raise StorageOperationError("Failed to upload image to storage.") from None

        if response.status_code not in (200, 201):
            logger.error("ImageKit upload failed with HTTP status=%d", response.status_code)
            raise StorageOperationError("Failed to upload image to storage.")

        try:
            payload = response.json()
        except ValueError:
            logger.error("ImageKit upload returned non-JSON response")
            raise StorageOperationError("Failed to upload image to storage.") from None

        file_id = payload.get("fileId") if isinstance(payload, dict) else None
        file_path = payload.get("filePath") if isinstance(payload, dict) else None
        if not isinstance(file_id, str) or not isinstance(file_path, str):
            logger.error("ImageKit upload response missing fileId or filePath")
            raise StorageOperationError("Failed to upload image to storage.")

        return encode_imagekit_storage_key(file_id, file_path)

    def delete_object(self, *, key: str) -> None:
        import httpx

        parsed = parse_imagekit_storage_key(key)
        if parsed is None:
            logger.error("ImageKit delete received invalid storage key format")
            raise StorageOperationError("Failed to delete image from storage.")
        file_id, _file_path = parsed

        try:
            with httpx.Client(
                timeout=httpx.Timeout(connect=5.0, read=15.0, write=15.0, pool=5.0)
            ) as client:
                response = client.delete(
                    f"{self._delete_url_base}/{file_id}",
                    auth=httpx.BasicAuth(self._private_key, ""),
                )
        except httpx.HTTPError:
            logger.error("ImageKit delete request failed due to network/transport error")
            raise StorageOperationError("Failed to delete image from storage.") from None

        if response.status_code not in (200, 204):
            logger.error("ImageKit delete failed with HTTP status=%d", response.status_code)
            raise StorageOperationError("Failed to delete image from storage.")

    def build_public_url(self, key: str) -> str:
        parsed = parse_imagekit_storage_key(key)
        if parsed is not None:
            _file_id, file_path = parsed
            return f"{self._url_endpoint}/{file_path.lstrip('/')}"
        return f"{self._url_endpoint}/{key.lstrip('/')}"


class R2StorageBackend:
    """S3-compatible Cloudflare R2 client backed by boto3."""

    def __init__(self, settings: Settings) -> None:
        if not settings.is_r2_configured:
            raise StorageNotConfiguredError("Media storage is not configured.")

        import boto3
        from botocore.config import Config as BotoConfig

        self._bucket = settings.R2_BUCKET_NAME.strip()
        self._public_base_url = settings.R2_PUBLIC_BASE_URL.strip().rstrip("/")
        self._client = boto3.client(
            "s3",
            endpoint_url=settings.R2_ENDPOINT_URL.strip(),
            aws_access_key_id=settings.R2_ACCESS_KEY_ID.strip(),
            aws_secret_access_key=settings.R2_SECRET_ACCESS_KEY.strip(),
            region_name=settings.R2_REGION.strip() or "auto",
            config=BotoConfig(
                signature_version="s3v4",
                connect_timeout=5,
                read_timeout=15,
                retries={"max_attempts": 2, "mode": "standard"},
            ),
        )

    def put_object(
        self,
        *,
        key: str,
        data: bytes,
        content_type: str,
    ) -> None:
        try:
            self._client.put_object(
                Bucket=self._bucket,
                Key=key,
                Body=data,
                ContentType=content_type,
                CacheControl="public, max-age=31536000, immutable",
            )
        except Exception as exc:
            logger.error("R2 object upload failed for key=%s", key)
            raise StorageOperationError("Failed to upload image to storage.") from exc

    def delete_object(self, *, key: str) -> None:
        try:
            self._client.delete_object(Bucket=self._bucket, Key=key)
        except Exception as exc:
            logger.error("R2 object delete failed for key=%s", key)
            raise StorageOperationError("Failed to delete image from storage.") from exc

    def build_public_url(self, key: str) -> str:
        return f"{self._public_base_url}/{key.lstrip('/')}"


def build_storage_key(listing_id: uuid.UUID, extension: str) -> str:
    """Generate an unpredictable R2 object key independent of client filenames."""
    safe_ext = extension.lower().lstrip(".")
    if safe_ext not in {"jpg", "png", "webp"}:
        raise InvalidImageError("Unsupported image extension.")
    return f"listings/{listing_id}/{uuid.uuid4().hex}.{safe_ext}"


def sanitize_filename(raw_filename: str | None) -> str:
    """Strip directory components, traversal attempts, and unsafe characters."""
    if not raw_filename:
        return "upload"
    base = os.path.basename(raw_filename.replace("\\", "/")).strip()
    cleaned = _SAFE_FILENAME_RE.sub("_", base).strip("._-")
    if not cleaned:
        return "upload"
    return cleaned[:_MAX_FILENAME_LEN]


def _matches_magic_bytes(data: bytes, fmt: str) -> bool:
    if fmt == "JPEG":
        return len(data) >= 3 and data[:3] == b"\xff\xd8\xff"
    if fmt == "PNG":
        return len(data) >= 8 and data[:8] == b"\x89PNG\r\n\x1a\n"
    if fmt == "WEBP":
        return (
            len(data) >= 12
            and data[:4] == b"RIFF"
            and data[8:12] == b"WEBP"
        )
    return False


def _reject_unsafe_signatures(data: bytes) -> None:
    if not data:
        raise InvalidImageError("Uploaded image file is empty.")

    head = data[:64].lstrip().lower()
    if (
        head.startswith(b"<svg")
        or head.startswith(b"<?xml")
        or head.startswith(b"<!doctype")
        or head.startswith(b"<html")
        or head.startswith(b"<script")
        or head.startswith(b"mz")
        or head.startswith(b"\x7felf")
        or head.startswith(b"#!")
    ):
        raise InvalidImageError("Unsupported or unsafe file content.")


def _check_header_bounds(width: int, height: int) -> None:
    if width <= 0 or height <= 0:
        raise ImageValidationError("Image dimensions must be positive.")
    if width > MAX_IMAGE_WIDTH or height > MAX_IMAGE_HEIGHT:
        raise ImageValidationError(
            f"Image dimensions ({width}x{height} px) exceed maximum allowed {MAX_IMAGE_WIDTH}x{MAX_IMAGE_HEIGHT} px."
        )
    if width * height > MAX_IMAGE_PIXELS:
        raise ImageValidationError(
            f"Image pixel count exceeds maximum allowed {MAX_IMAGE_PIXELS:,} pixels."
        )


def _check_minimum_dimensions(width: int, height: int) -> None:
    if width < MIN_IMAGE_WIDTH or height < MIN_IMAGE_HEIGHT:
        raise ImageValidationError(
            f"Image dimensions ({width}x{height} px) are below the minimum required {MIN_IMAGE_WIDTH}x{MIN_IMAGE_HEIGHT} px."
        )


def _has_alpha_channel(img: Image.Image) -> bool:
    if img.mode in ("RGBA", "LA", "PA"):
        return True
    if img.mode == "P" and "transparency" in img.info:
        return True
    return False


def validate_image_bytes(
    data: bytes,
    *,
    original_filename: str | None,
) -> ValidatedImage:
    """Verify actual decoded image content using magic bytes and Pillow.

    Rejects SVG, HTML, executables, spoofed MIME types, corrupt files,
    and decompression-bomb headers.
    """
    _reject_unsafe_signatures(data)

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as img:
                detected_format = (img.format or "").upper()
                if detected_format not in _ALLOWED_FORMATS:
                    raise InvalidImageError(
                        "Only JPEG, PNG, and WebP images are supported."
                    )
                if not _matches_magic_bytes(data, detected_format):
                    raise InvalidImageError(
                        "Image header signature does not match format."
                    )
                _check_header_bounds(img.width, img.height)
                img.verify()
    except (InvalidImageError, ImageValidationError):
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise ImageValidationError(
            "Image is too large to process safely."
        ) from exc
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise InvalidImageError("Uploaded file is not a valid image.") from exc

    content_type, extension = _ALLOWED_FORMATS[detected_format]
    return ValidatedImage(
        content_type=content_type,
        extension=extension,
        file_size_bytes=len(data),
        sanitized_filename=sanitize_filename(original_filename),
    )


def validate_and_process_image(
    data: bytes,
    *,
    original_filename: str | None,
) -> ProcessedImage:
    """Validate, orient, strip metadata, resize, and encode upload to WebP.

    Security & memory guarantees:
    - Enforces magic-byte + Pillow format verification before decoding.
    - Rejects oversized headers (`> 6000x6000` or `> 25M` pixels) and
      decompression-bomb warnings/errors BEFORE decoding pixel buffers.
    - Validates minimum displayed dimensions (`>= 600x400`) after EXIF orientation.
    - Rejects corrupt and truncated image files.
    - Strips EXIF, GPS, ICC, XMP, and device metadata by copying raw pixel bytes
      into a fresh Pillow image instance before encoding.
    - Preserves transparency for PNG/WebP images containing alpha channels.
    - Caps output width at `1600px` proportionally without upscaling.
    """
    _reject_unsafe_signatures(data)

    # Phase 1: Lightweight header & integrity validation (before pixel decode).
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as header_img:
                detected_format = (header_img.format or "").upper()
                if detected_format not in _ALLOWED_FORMATS:
                    raise InvalidImageError(
                        "Only JPEG, PNG, and WebP images are supported."
                    )
                if not _matches_magic_bytes(data, detected_format):
                    raise InvalidImageError(
                        "Image header signature does not match format."
                    )
                raw_w, raw_h = header_img.size
                _check_header_bounds(raw_w, raw_h)

                # Reject structurally corrupt/truncated payloads immediately after open
                # (Pillow requires verify() before reading EXIF chunks on PNG files).
                header_img.verify()
    except (InvalidImageError, ImageValidationError):
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise ImageValidationError(
            "Image is too large to process safely."
        ) from exc
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise InvalidImageError("Uploaded file is not a valid image.") from exc

    # Phase 2: Check orientation-adjusted minimum dimensions before decoding,
    # then decode (catches truncated streams), orient, strip metadata,
    # resize proportionally (max width 1600px, no upscaling), and encode WebP.
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as img:
                orientation = 1
                try:
                    raw_orientation = img.getexif().get(_EXIF_ORIENTATION_TAG, 1)
                    if isinstance(raw_orientation, int):
                        orientation = raw_orientation
                except Exception:
                    orientation = 1

                eff_w, eff_h = (
                    (img.height, img.width)
                    if orientation in _EXIF_SWAP_ORIENTATIONS
                    else (img.width, img.height)
                )
                _check_minimum_dimensions(eff_w, eff_h)

                img.load()
                oriented = ImageOps.exif_transpose(img)
                _check_minimum_dimensions(oriented.width, oriented.height)

                target_mode = "RGBA" if _has_alpha_channel(oriented) else "RGB"
                converted = (
                    oriented
                    if oriented.mode == target_mode
                    else oriented.convert(target_mode)
                )

                if converted.width > MAX_OPTIMIZED_WIDTH:
                    new_height = max(
                        1,
                        round(converted.height * (MAX_OPTIMIZED_WIDTH / converted.width)),
                    )
                    converted = converted.resize(
                        (MAX_OPTIMIZED_WIDTH, new_height),
                        Image.Resampling.LANCZOS,
                    )

                # Rebuild a clean Image strictly from raw pixel bytes so ZERO
                # EXIF, GPS, device tags, ICC profiles, XMP, or text chunks survive.
                clean = Image.frombytes(
                    converted.mode,
                    converted.size,
                    converted.tobytes(),
                )
                out_buf = io.BytesIO()
                clean.save(
                    out_buf,
                    format="WEBP",
                    quality=WEBP_QUALITY,
                    method=WEBP_METHOD,
                )
                out_bytes = out_buf.getvalue()
                out_w, out_h = clean.size
    except (InvalidImageError, ImageValidationError):
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise ImageValidationError(
            "Image is too large to process safely."
        ) from exc
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise InvalidImageError(
            "Uploaded image is corrupt or incomplete."
        ) from exc
    except Exception as exc:
        logger.error("Unexpected image processing failure: %s", type(exc).__name__)
        raise ImageProcessingError(
            "Unable to process the uploaded image."
        ) from exc

    if not out_bytes:
        raise ImageProcessingError("Unable to process the uploaded image.")

    return ProcessedImage(
        data=out_bytes,
        content_type=_OUTPUT_CONTENT_TYPE,
        extension=_OUTPUT_EXTENSION,
        file_size_bytes=len(out_bytes),
        width=out_w,
        height=out_h,
        sanitized_filename=sanitize_filename(original_filename),
    )


def get_configured_storage_backend(settings: Settings) -> ObjectStorageBackend:
    """Instantiate the configured storage backend (ImageKit preferred, R2 fallback)."""
    if settings.is_imagekit_configured:
        return ImageKitStorageBackend(settings)
    if settings.is_r2_configured:
        return R2StorageBackend(settings)
    raise StorageNotConfiguredError("Media storage is not configured.")
