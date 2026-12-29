"""Safe, idempotent importer for legacy SQLite PG listings into PGConnect 3.0.

Usage (from project root):
    python -m backend.scripts.import_legacy_listings            # dry-run (default)
    python -m backend.scripts.import_legacy_listings --dry-run  # dry-run (explicit)
    python -m backend.scripts.import_legacy_listings --apply    # single-transaction write

Design guarantees:
- Opens SQLite source strictly in read-only URI mode (`?mode=ro`).
- Uses `backend.app.core.config.get_settings()` for PostgreSQL target configuration.
- Never runs schema creation or Alembic migrations.
- Never modifies, copies, moves, compresses, or deletes image files.
- Never creates users or assigns arbitrary listing ownership (`owner_user_id = NULL`).
- Uses deterministic UUID5 identifiers so repeated imports are idempotent and
  detects any conflicting existing target rows instead of overwriting them.
"""

from __future__ import annotations

import argparse
import re
import sqlite3
import sys
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.app.core.config import get_settings  # noqa: E402
from backend.app.db.session import dispose_engine, get_session_factory  # noqa: E402
from backend.app.models.pg_listing import (  # noqa: E402
    GenderPreference,
    ListingStatus,
    PGListing,
    PGListingAmenity,
    RoomType,
)

# Fixed, documented UUID5 namespace for legacy PGConnect SQLite listings.
# Name format: "pgconnect:legacy:pgs:{legacy_id}"
LEGACY_UUID_NAMESPACE = uuid.uuid5(uuid.NAMESPACE_DNS, "pgconnect.legacy")

DEFAULT_SQLITE_PATH = REPO_ROOT / "backend" / "pgconnect.db"
DEFAULT_IMAGES_DIR = REPO_ROOT / "apps" / "web" / "public" / "images" / "pgs"

CITY_NORMALIZATION: dict[str, str] = {
    "bangalore": "Bengaluru",
    "delhi": "New Delhi",
}

_AMENITY_PATTERN = re.compile(r"^[a-z0-9][a-z0-9_-]*$")
_VALID_ROOM_TYPES = frozenset(member.value for member in RoomType)
_VALID_GENDER_PREFS = frozenset(member.value for member in GenderPreference)


class ImportScriptError(RuntimeError):
    """Base error raised by the legacy listing import script."""


class ImportValidationError(ImportScriptError):
    """Raised when source validation fails (missing table, bad rows, missing images)."""


class ImportConflictError(ImportScriptError):
    """Raised when an existing deterministic UUID contains conflicting data."""


@dataclass(frozen=True, slots=True)
class TransformedListing:
    legacy_id: int
    id: uuid.UUID
    title: str
    raw_city: str
    city: str
    city_normalized: bool
    description: str | None
    price: Decimal | None
    rating: Decimal | None
    discount_percent: Decimal
    room_type: RoomType
    amenities: tuple[str, ...]
    gender_preference: GenderPreference
    veg_only: bool
    food_available: bool | None
    minimum_stay_months: int | None
    available_from: date | None
    occupancy_limit: int | None
    raw_image: str | None
    image_filename: str | None
    image_url: str | None
    image_exists: bool
    image_size_bytes: int | None
    status: ListingStatus
    owner_user_id: uuid.UUID | None
    created_by_user_id: uuid.UUID | None
    deactivated_at: datetime | None
    created_at: datetime
    updated_at: datetime
    validation_errors: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class ConflictEntry:
    listing_id: uuid.UUID
    legacy_id: int
    title: str
    mismatched_fields: tuple[str, ...]


@dataclass(slots=True)
class ImportPlan:
    source_path: Path
    images_dir: Path
    source_count: int
    transformed: list[TransformedListing] = field(default_factory=list)
    to_insert: list[TransformedListing] = field(default_factory=list)
    skipped_matching: list[TransformedListing] = field(default_factory=list)
    conflicts: list[ConflictEntry] = field(default_factory=list)

    @property
    def missing_images(self) -> list[TransformedListing]:
        return [item for item in self.transformed if item.image_url is None or not item.image_exists]

    @property
    def invalid_records(self) -> list[TransformedListing]:
        return [item for item in self.transformed if item.validation_errors]

    @property
    def expected_amenities_to_insert(self) -> int:
        return sum(len(item.amenities) for item in self.to_insert)


def legacy_listing_uuid(legacy_id: int) -> uuid.UUID:
    """Return the deterministic UUID5 for a legacy SQLite `pgs.id` value."""
    if not isinstance(legacy_id, int) or isinstance(legacy_id, bool) or legacy_id < 1:
        raise ValueError(f"Legacy listing ID must be a positive integer, got {legacy_id!r}.")
    return uuid.uuid5(LEGACY_UUID_NAMESPACE, f"pgconnect:legacy:pgs:{legacy_id}")


def normalize_city(raw_city: str) -> tuple[str, bool]:
    cleaned = raw_city.strip()
    mapped = CITY_NORMALIZATION.get(cleaned.lower())
    if mapped is not None and mapped != cleaned:
        return mapped, True
    return cleaned, False


def parse_amenities(raw: object) -> tuple[tuple[str, ...], list[str]]:
    errors: list[str] = []
    if raw is None:
        return (), errors
    if not isinstance(raw, str):
        return (), [f"amenities must be comma-separated text, got {type(raw).__name__}"]
    seen: set[str] = set()
    for part in raw.split(","):
        token = part.strip().lower()
        if not token:
            continue
        if len(token) > 40 or not _AMENITY_PATTERN.match(token):
            errors.append(f"invalid amenity token: {token!r}")
            continue
        seen.add(token)
    return tuple(sorted(seen)), errors


def _to_decimal(
    raw: object,
    *,
    field_name: str,
    quant: str,
    nullable: bool = True,
) -> tuple[Decimal | None, list[str]]:
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        if nullable:
            return None, []
        return None, [f"{field_name} is required"]
    try:
        value = Decimal(str(raw)).quantize(Decimal(quant))
    except (InvalidOperation, ValueError):
        return None, [f"invalid decimal for {field_name}: {raw!r}"]
    return value, []


def _parse_iso_date(raw: object, field_name: str) -> tuple[date | None, list[str]]:
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return None, []
    text = str(raw).strip()[:10]
    try:
        return date.fromisoformat(text), []
    except ValueError:
        return None, [f"invalid ISO date for {field_name}: {raw!r}"]


def _parse_utc_timestamp(raw: object) -> tuple[datetime, list[str]]:
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return datetime.now(timezone.utc), ["missing created_at; defaulted to current UTC"]
    text = str(raw).strip().replace("Z", "+00:00")
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return datetime.now(timezone.utc), [f"invalid created_at timestamp: {raw!r}"]
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc), []
    return parsed.astimezone(timezone.utc), []


def resolve_legacy_image(
    raw_image: object,
    images_dir: Path,
) -> tuple[str | None, str | None, bool, int | None, list[str]]:
    if raw_image is None or (isinstance(raw_image, str) and not raw_image.strip()):
        return None, None, False, None, ["missing image path"]
    cleaned = str(raw_image).strip().replace("\\", "/")
    if ".." in cleaned.split("/"):
        return None, None, False, None, [f"unsafe image path: {raw_image!r}"]

    # Accept legacy "pgs/<file>", target "/images/pgs/<file>", or bare "<file>".
    rel = cleaned.lstrip("/")
    if rel.startswith("images/pgs/"):
        filename = rel[len("images/pgs/") :]
    elif rel.startswith("pgs/"):
        filename = rel[len("pgs/") :]
    else:
        filename = rel

    if not filename or "/" in filename:
        return None, None, False, None, [f"unexpected image path format: {raw_image!r}"]

    candidate = (images_dir / filename).resolve()
    try:
        candidate.relative_to(images_dir.resolve())
    except ValueError:
        return None, None, False, None, [f"image path escapes images dir: {raw_image!r}"]

    if not candidate.is_file():
        return filename, f"/images/pgs/{filename}", False, None, [f"referenced image file missing: {candidate}"]

    size = candidate.stat().st_size
    if size <= 0:
        return filename, f"/images/pgs/{filename}", False, size, [f"image file is empty: {candidate}"]

    return filename, f"/images/pgs/{filename}", True, size, []


def read_legacy_rows(sqlite_path: Path) -> list[dict[str, object]]:
    """Open the legacy SQLite database strictly read-only and return `pgs` rows."""
    resolved = sqlite_path.resolve()
    if not resolved.is_file():
        raise ImportValidationError(f"Legacy SQLite database not found: {resolved}")

    uri = f"file:{resolved.as_posix()}?mode=ro"
    conn = sqlite3.connect(uri, uri=True)
    try:
        conn.row_factory = sqlite3.Row
        cur = conn.cursor()
        exists = cur.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='pgs'"
        ).fetchone()
        if exists is None:
            raise ImportValidationError(f"Table 'pgs' does not exist in {resolved}")
        rows = cur.execute("SELECT * FROM pgs ORDER BY id ASC").fetchall()
        return [dict(row) for row in rows]
    finally:
        conn.close()


def transform_legacy_row(
    row: dict[str, object],
    *,
    images_dir: Path,
) -> TransformedListing:
    errors: list[str] = []

    raw_id = row.get("id")
    if not isinstance(raw_id, int) or isinstance(raw_id, bool) or raw_id < 1:
        raise ImportValidationError(f"Legacy row has invalid integer id: {raw_id!r}")
    target_id = legacy_listing_uuid(raw_id)

    raw_title = str(row.get("title") or "").strip()
    if not raw_title:
        errors.append("title is blank")
    elif len(raw_title) > 160:
        errors.append("title exceeds 160 characters")

    raw_city = str(row.get("city") or "").strip()
    city, city_normalized = normalize_city(raw_city)
    if not city:
        errors.append("city is blank")
    elif len(city) > 80:
        errors.append("city exceeds 80 characters")

    price, price_err = _to_decimal(row.get("price"), field_name="price", quant="0.01", nullable=True)
    errors.extend(price_err)
    if price is not None and price < 0:
        errors.append("price cannot be negative")

    rating, rating_err = _to_decimal(row.get("rating"), field_name="rating", quant="0.01", nullable=True)
    errors.extend(rating_err)
    if rating is not None and not (Decimal("0") <= rating <= Decimal("5")):
        errors.append("rating must be between 0 and 5")

    discount, disc_err = _to_decimal(row.get("discount"), field_name="discount", quant="0.01", nullable=True)
    errors.extend(disc_err)
    if discount is None:
        discount = Decimal("0.00")
    elif not (Decimal("0") <= discount <= Decimal("100")):
        errors.append("discount_percent must be between 0 and 100")

    raw_type = str(row.get("type") or "").strip().lower()
    if raw_type in _VALID_ROOM_TYPES:
        room_type = RoomType(raw_type)
    else:
        room_type = RoomType.SINGLE
        errors.append(f"invalid room_type: {row.get('type')!r}")

    amenities, amenity_err = parse_amenities(row.get("amenities"))
    errors.extend(amenity_err)

    raw_gender = str(row.get("gender_preference") or "").strip().lower()
    if raw_gender in _VALID_GENDER_PREFS:
        gender_pref = GenderPreference(raw_gender)
    elif bool(row.get("femaleOnly")):
        gender_pref = GenderPreference.FEMALE
    else:
        gender_pref = GenderPreference.ANY
        if raw_gender:
            errors.append(f"invalid gender_preference: {row.get('gender_preference')!r}")

    veg_only = bool(row.get("vegOnly"))
    food_raw = row.get("food_available")
    food_available = None if food_raw is None else bool(food_raw)

    min_stay_raw = row.get("minimum_stay")
    minimum_stay_months: int | None = None
    if min_stay_raw is not None:
        try:
            minimum_stay_months = int(min_stay_raw)
            if minimum_stay_months < 1:
                errors.append("minimum_stay_months must be >= 1")
        except (TypeError, ValueError):
            errors.append(f"invalid minimum_stay: {min_stay_raw!r}")

    available_from, avail_err = _parse_iso_date(row.get("available_from"), "available_from")
    errors.extend(avail_err)

    occ_raw = row.get("occupancy_limit")
    occupancy_limit: int | None = None
    if occ_raw is not None:
        try:
            occupancy_limit = int(occ_raw)
            if occupancy_limit < 1:
                errors.append("occupancy_limit must be >= 1")
        except (TypeError, ValueError):
            errors.append(f"invalid occupancy_limit: {occ_raw!r}")

    image_filename, image_url, image_exists, image_size, img_err = resolve_legacy_image(
        row.get("image"), images_dir
    )
    errors.extend(img_err)

    created_at, ts_err = _parse_utc_timestamp(row.get("created_at"))
    errors.extend(ts_err)

    return TransformedListing(
        legacy_id=raw_id,
        id=target_id,
        title=raw_title,
        raw_city=raw_city,
        city=city,
        city_normalized=city_normalized,
        description=None,
        price=price,
        rating=rating,
        discount_percent=discount,
        room_type=room_type,
        amenities=amenities,
        gender_preference=gender_pref,
        veg_only=veg_only,
        food_available=food_available,
        minimum_stay_months=minimum_stay_months,
        available_from=available_from,
        occupancy_limit=occupancy_limit,
        raw_image=str(row.get("image")) if row.get("image") is not None else None,
        image_filename=image_filename,
        image_url=image_url,
        image_exists=image_exists,
        image_size_bytes=image_size,
        status=ListingStatus.ACTIVE,
        owner_user_id=None,
        created_by_user_id=None,
        deactivated_at=None,
        created_at=created_at,
        updated_at=created_at,
        validation_errors=tuple(errors),
    )


def _norm_dec(val: Decimal | None) -> Decimal | None:
    return None if val is None else Decimal(str(val)).quantize(Decimal("0.01"))


def find_mismatched_fields(existing: PGListing, target: TransformedListing) -> tuple[str, ...]:
    diffs: list[str] = []
    checks = (
        ("title", existing.title, target.title),
        ("city", existing.city, target.city),
        ("description", existing.description, target.description),
        ("price", _norm_dec(existing.price), _norm_dec(target.price)),
        ("rating", _norm_dec(existing.rating), _norm_dec(target.rating)),
        (
            "discount_percent",
            _norm_dec(existing.discount_percent),
            _norm_dec(target.discount_percent),
        ),
        ("room_type", existing.room_type, target.room_type),
        ("gender_preference", existing.gender_preference, target.gender_preference),
        ("veg_only", existing.veg_only, target.veg_only),
        ("food_available", existing.food_available, target.food_available),
        ("minimum_stay_months", existing.minimum_stay_months, target.minimum_stay_months),
        ("available_from", existing.available_from, target.available_from),
        ("occupancy_limit", existing.occupancy_limit, target.occupancy_limit),
        ("image_url", existing.image_url, target.image_url),
        ("status", existing.status, target.status),
        ("owner_user_id", existing.owner_user_id, target.owner_user_id),
        ("created_by_user_id", existing.created_by_user_id, target.created_by_user_id),
        ("deactivated_at", existing.deactivated_at, target.deactivated_at),
        ("amenities", tuple(sorted(existing.amenities)), target.amenities),
    )
    for field_name, actual, expected in checks:
        if actual != expected:
            diffs.append(field_name)
    return tuple(diffs)


def build_import_plan(
    *,
    sqlite_path: Path,
    images_dir: Path,
    session: Session | None,
) -> ImportPlan:
    rows = read_legacy_rows(sqlite_path)
    plan = ImportPlan(
        source_path=sqlite_path.resolve(),
        images_dir=images_dir.resolve(),
        source_count=len(rows),
    )
    for row in rows:
        plan.transformed.append(transform_legacy_row(row, images_dir=images_dir))

    existing_by_id: dict[uuid.UUID, PGListing] = {}
    if session is not None and plan.transformed:
        ids = [item.id for item in plan.transformed]
        stmt = (
            select(PGListing)
            .options(selectinload(PGListing.amenity_items))
            .where(PGListing.id.in_(ids))
        )
        for existing in session.scalars(stmt).all():
            existing_by_id[existing.id] = existing

    for item in plan.transformed:
        existing = existing_by_id.get(item.id)
        if existing is None:
            plan.to_insert.append(item)
            continue
        mismatches = find_mismatched_fields(existing, item)
        if not mismatches:
            plan.skipped_matching.append(item)
        else:
            plan.conflicts.append(
                ConflictEntry(
                    listing_id=item.id,
                    legacy_id=item.legacy_id,
                    title=item.title,
                    mismatched_fields=mismatches,
                )
            )
    return plan


def execute_import(session: Session, plan: ImportPlan, *, apply: bool) -> tuple[int, int]:
    """Execute the import plan.

    Returns `(inserted_listings, inserted_amenities)`. Performs zero writes when
    `apply=False`. Runs all inserts in a single transaction when `apply=True`.
    """
    if not apply:
        return 0, 0

    if plan.missing_images:
        missing = ", ".join(
            f"id={item.legacy_id} ({item.raw_image})" for item in plan.missing_images
        )
        raise ImportValidationError(f"Aborting import due to missing images: {missing}")

    if plan.invalid_records:
        details = "; ".join(
            f"id={item.legacy_id}: {', '.join(item.validation_errors)}"
            for item in plan.invalid_records
        )
        raise ImportValidationError(f"Aborting import due to invalid records: {details}")

    if plan.conflicts:
        conflict_desc = "; ".join(
            f"id={c.legacy_id} uuid={c.listing_id} fields={','.join(c.mismatched_fields)}"
            for c in plan.conflicts
        )
        raise ImportConflictError(
            f"Aborting import due to conflicting existing records: {conflict_desc}"
        )

    inserted_listings = 0
    inserted_amenities = 0
    try:
        for item in plan.to_insert:
            listing = PGListing(
                id=item.id,
                title=item.title,
                city=item.city,
                description=item.description,
                price=item.price,
                rating=item.rating,
                discount_percent=item.discount_percent,
                room_type=item.room_type,
                gender_preference=item.gender_preference,
                veg_only=item.veg_only,
                food_available=item.food_available,
                minimum_stay_months=item.minimum_stay_months,
                available_from=item.available_from,
                occupancy_limit=item.occupancy_limit,
                image_url=item.image_url,
                status=item.status,
                owner_user_id=item.owner_user_id,
                created_by_user_id=item.created_by_user_id,
                deactivated_at=item.deactivated_at,
                created_at=item.created_at,
                updated_at=item.updated_at,
            )
            listing.amenity_items = [
                PGListingAmenity(amenity=name) for name in item.amenities
            ]
            session.add(listing)
            inserted_listings += 1
            inserted_amenities += len(item.amenities)
        session.commit()
    except Exception:
        session.rollback()
        raise

    return inserted_listings, inserted_amenities


def format_plan_report(plan: ImportPlan, *, apply: bool) -> str:
    lines: list[str] = [
        f"Mode: {'APPLY' if apply else 'DRY-RUN (no writes)'}",
        f"Source SQLite: {plan.source_path}",
        f"Images dir: {plan.images_dir}",
        f"Source listings: {plan.source_count}",
        f"Transformed listings: {len(plan.transformed)}",
        f"Missing images: {len(plan.missing_images)}",
        f"Invalid records: {len(plan.invalid_records)}",
        f"UUID collisions (matching/skip): {len(plan.skipped_matching)}",
        f"UUID collisions (conflicts): {len(plan.conflicts)}",
        f"Expected inserts: {len(plan.to_insert)} listings, {plan.expected_amenities_to_insert} amenities",
        "",
        "Listings:",
    ]
    for item in plan.transformed:
        city_note = f" (normalized from {item.raw_city!r})" if item.city_normalized else ""
        img_note = (
            f"OK ({item.image_size_bytes} bytes)"
            if item.image_exists
            else "MISSING"
        )
        lines.append(
            f"  - legacy_id={item.legacy_id} uuid={item.id} | {item.title} | "
            f"{item.city}{city_note} | {item.room_type.value} | "
            f"amenities={len(item.amenities)} ({','.join(item.amenities)}) | "
            f"image={item.image_url} [{img_note}] | owner=NULL | status={item.status.value}"
        )
        if item.validation_errors:
            lines.append(f"      ERRORS: {'; '.join(item.validation_errors)}")
    if plan.conflicts:
        lines.append("")
        lines.append("Conflicts:")
        for c in plan.conflicts:
            lines.append(
                f"  - legacy_id={c.legacy_id} uuid={c.listing_id} ({c.title}): "
                f"mismatched={', '.join(c.mismatched_fields)}"
            )
    return "\n".join(lines)


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Import legacy SQLite PG listings into PGConnect 3.0 PostgreSQL."
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate and preview import plan without writing (default).",
    )
    mode.add_argument(
        "--apply",
        action="store_true",
        help="Execute the import in a single PostgreSQL transaction.",
    )
    parser.add_argument(
        "--sqlite-path",
        type=Path,
        default=DEFAULT_SQLITE_PATH,
        help="Path to legacy SQLite database (opened read-only).",
    )
    parser.add_argument(
        "--images-dir",
        type=Path,
        default=DEFAULT_IMAGES_DIR,
        help="Path to existing frontend listing images directory.",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)
    apply = bool(args.apply)

    settings = get_settings()
    session_factory = get_session_factory(settings)
    session = session_factory()
    try:
        plan = build_import_plan(
            sqlite_path=args.sqlite_path,
            images_dir=args.images_dir,
            session=session,
        )
        print(format_plan_report(plan, apply=apply))
        if apply:
            inserted_l, inserted_a = execute_import(session, plan, apply=True)
            print(f"\nAPPLIED: inserted {inserted_l} listings and {inserted_a} amenities.")
        else:
            print("\nDry-run complete. Zero database writes were performed.")
        return 0
    except ImportScriptError as exc:
        print(f"\nERROR: {exc}", file=sys.stderr)
        return 1
    finally:
        session.close()
        dispose_engine()


if __name__ == "__main__":
    raise SystemExit(main())

