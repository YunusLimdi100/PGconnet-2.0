"""Cloudflare R2 (S3-compatible) storage adapter and strict image validation."""

from __future__ import annotations

import io
import logging
import os
import re
import uuid
from dataclasses import dataclass
from typing import Protocol

from PIL import Image, UnidentifiedImageError

from backend.app.core.config import Settings

logger = logging.getLogger("pgconnect.storage")

_ALLOWED_FORMATS: dict[str, tuple[str, str]] = {
    "JPEG": ("image/jpeg", "jpg"),
    "PNG": ("image/png", "png"),
    "WEBP": ("image/webp", "webp"),
}

_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
_MAX_FILENAME_LEN = 120


class StorageError(Exception):
    """Base error for object-storage operations."""


class StorageNotConfiguredError(StorageError):
    """Raised when R2 media storage credentials/settings are absent."""


class StorageOperationError(StorageError):
    """Raised when an object-storage upload or delete operation fails."""


class InvalidImageError(Exception):
    """Raised when uploaded bytes are not a supported, valid image."""


@dataclass(frozen=True, slots=True)
class ValidatedImage:
    """Result of inspecting actual binary image content."""

    content_type: str
    extension: str
    file_size_bytes: int
    sanitized_filename: str


class ObjectStorageBackend(Protocol):
    """Protocol abstracting Cloudflare R2 so tests can inject safe mocks."""

    def put_object(
        self,
        *,
        key: str,
        data: bytes,
        content_type: str,
    ) -> None: ...

    def delete_object(self, *, key: str) -> None: ...

    def build_public_url(self, key: str) -> str: ...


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


def validate_image_bytes(
    data: bytes,
    *,
    original_filename: str | None,
) -> ValidatedImage:
    """Verify actual decoded image content using magic bytes and Pillow.

    Rejects SVG, HTML, executables, spoofed MIME types, and corrupt payloads.
    """
    if not data:
        raise InvalidImageError("Uploaded image file is empty.")

    # Fast rejection of common text/SVG/executable signatures before Pillow.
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

    try:
        with Image.open(io.BytesIO(data)) as img:
            detected_format = (img.format or "").upper()
            if detected_format not in _ALLOWED_FORMATS:
                raise InvalidImageError(
                    "Only JPEG, PNG, and WebP images are supported."
                )
            if not _matches_magic_bytes(data, detected_format):
                raise InvalidImageError("Image header signature does not match format.")
            img.verify()
    except InvalidImageError:
        raise
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise InvalidImageError("Uploaded file is not a valid image.") from exc

    content_type, extension = _ALLOWED_FORMATS[detected_format]
    return ValidatedImage(
        content_type=content_type,
        extension=extension,
        file_size_bytes=len(data),
        sanitized_filename=sanitize_filename(original_filename),
    )


def get_configured_storage_backend(settings: Settings) -> ObjectStorageBackend:
    """Instantiate R2StorageBackend lazily or raise StorageNotConfiguredError."""
    if not settings.is_r2_configured:
        raise StorageNotConfiguredError("Media storage is not configured.")
    return R2StorageBackend(settings)

