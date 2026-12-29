"""Unit & isolated-SQLite tests for backend.scripts.import_legacy_listings."""

from __future__ import annotations

import sqlite3
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path

import pytest
from sqlalchemy import create_engine, event, func, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.db.base import Base
from backend.app.models.pg_listing import (
    GenderPreference,
    ListingStatus,
    PGListing,
    PGListingAmenity,
    RoomType,
)
from backend.scripts.import_legacy_listings import (
    ImportConflictError,
    ImportValidationError,
    build_import_plan,
    execute_import,
    legacy_listing_uuid,
    normalize_city,
    parse_amenities,
    transform_legacy_row,
)


def _create_target_session() -> Session:
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )

    @event.listens_for(engine, "connect")
    def _enable_fk(dbapi_connection, _record) -> None:
        cur = dbapi_connection.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    Base.metadata.create_all(engine)
    sf = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    return sf()


def _create_source_sqlite(db_path: Path, rows: list[tuple]) -> None:
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()
    cur.execute(
        """
        CREATE TABLE pgs (
            id INTEGER PRIMARY KEY,
            title TEXT NOT NULL,
            city TEXT NOT NULL,
            price REAL,
            rating REAL,
            discount REAL,
            type TEXT,
            amenities TEXT,
            image TEXT,
            femaleOnly INTEGER,
            vegOnly INTEGER,
            minimum_stay INTEGER,
            available_from TEXT,
            food_available INTEGER,
            gender_preference TEXT,
            occupancy_limit INTEGER,
            created_at TIMESTAMP
        )
        """
    )
    cur.executemany(
        """
        INSERT INTO pgs VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        """,
        rows,
    )
    conn.commit()
    conn.close()


def _sample_rows() -> list[tuple]:
    return [
        (
            1,
            "Urban Living Suites",
            "Bangalore",
            11000.0,
            4.9,
            15.0,
            "single",
            "WiFi, ac, wifi, gym , food",
            "pgs/p3.jpeg",
            0,
            0,
            3,
            "2026-10-20",
            1,
            "any",
            25,
            "2026-12-25 16:55:15",
        ),
        (
            2,
            "Metro Stay Residency",
            "Delhi",
            6500.0,
            4.2,
            0.0,
            "triple",
            "wifi,food",
            "pgs/p4.jpeg",
            0,
            1,
            1,
            "2026-10-05",
            0,
            "male",
            18,
            "2026-12-25 16:55:15",
        ),
    ]


def _seed_images(images_dir: Path, names: list[str]) -> None:
    images_dir.mkdir(parents=True, exist_ok=True)
    for name in names:
        (images_dir / name).write_bytes(b"\xff\xd8\xff\xe0test-jpeg")


def test_deterministic_uuid_generation() -> None:
    u1_a = legacy_listing_uuid(1)
    u1_b = legacy_listing_uuid(1)
    u2 = legacy_listing_uuid(2)
    assert isinstance(u1_a, uuid.UUID)
    assert u1_a == u1_b
    assert u1_a != u2
    with pytest.raises(ValueError):
        legacy_listing_uuid(0)


def test_city_normalization_and_amenity_deduplication() -> None:
    assert normalize_city("Bangalore") == ("Bengaluru", True)
    assert normalize_city("delhi ") == ("New Delhi", True)
    assert normalize_city("Mumbai") == ("Mumbai", False)

    amenities, errs = parse_amenities("WiFi, ac, wifi, Laundry, , ")
    assert errs == []
    assert amenities == ("ac", "laundry", "wifi")

    bad_amenities, bad_errs = parse_amenities("wifi, invalid token!")
    assert bad_amenities == ("wifi",)
    assert len(bad_errs) == 1


def test_field_transformations_and_no_fabricated_data(tmp_path: Path) -> None:
    images_dir = tmp_path / "imgs"
    _seed_images(images_dir, ["p3.jpeg"])
    row = {
        "id": 3,
        "title": "  Urban Living Suites  ",
        "city": "Bangalore",
        "price": 11000.0,
        "rating": 4.9,
        "discount": 15.0,
        "type": "single",
        "amenities": "wifi,ac,wifi,food",
        "image": "pgs/p3.jpeg",
        "femaleOnly": 0,
        "vegOnly": 1,
        "minimum_stay": 3,
        "available_from": "2026-10-20",
        "food_available": 1,
        "gender_preference": "any",
        "occupancy_limit": 25,
        "created_at": "2026-12-25 16:55:15",
    }
    t = transform_legacy_row(row, images_dir=images_dir)
    assert t.validation_errors == ()
    assert t.city == "Bengaluru"
    assert t.city_normalized is True
    assert t.description is None
    assert t.price == Decimal("11000.00")
    assert t.rating == Decimal("4.90")
    assert t.discount_percent == Decimal("15.00")
    assert t.room_type == RoomType.SINGLE
    assert t.gender_preference == GenderPreference.ANY
    assert t.veg_only is True
    assert t.food_available is True
    assert t.available_from == date(2026, 10, 20)
    assert t.amenities == ("ac", "food", "wifi")
    assert t.image_url == "/images/pgs/p3.jpeg"
    assert t.image_exists is True
    assert t.status == ListingStatus.ACTIVE
    assert t.owner_user_id is None
    assert t.created_by_user_id is None
    assert t.created_at == datetime(2026, 12, 25, 16, 55, 15, tzinfo=timezone.utc)


def test_missing_image_detected_and_blocks_apply(tmp_path: Path) -> None:
    sqlite_path = tmp_path / "legacy.db"
    images_dir = tmp_path / "imgs"
    _create_source_sqlite(sqlite_path, _sample_rows())
    _seed_images(images_dir, ["p3.jpeg"])  # p4.jpeg intentionally missing

    session = _create_target_session()
    try:
        plan = build_import_plan(sqlite_path=sqlite_path, images_dir=images_dir, session=session)
        assert len(plan.missing_images) == 1
        assert plan.missing_images[0].legacy_id == 2
        with pytest.raises(ImportValidationError, match="missing images"):
            execute_import(session, plan, apply=True)
        assert session.scalar(select(func.count()).select_from(PGListing)) == 0
    finally:
        session.close()


def test_dry_run_performs_zero_writes_and_apply_is_idempotent(tmp_path: Path) -> None:
    sqlite_path = tmp_path / "legacy.db"
    images_dir = tmp_path / "imgs"
    _create_source_sqlite(sqlite_path, _sample_rows())
    _seed_images(images_dir, ["p3.jpeg", "p4.jpeg"])

    session = _create_target_session()
    try:
        plan = build_import_plan(sqlite_path=sqlite_path, images_dir=images_dir, session=session)
        assert len(plan.to_insert) == 2
        assert plan.expected_amenities_to_insert == 6  # 4 deduped + 2

        # Dry-run writes nothing.
        ins_l, ins_a = execute_import(session, plan, apply=False)
        assert (ins_l, ins_a) == (0, 0)
        assert session.scalar(select(func.count()).select_from(PGListing)) == 0

        # Apply inserts both listings and amenities in one transaction.
        ins_l, ins_a = execute_import(session, plan, apply=True)
        assert (ins_l, ins_a) == (2, 6)
        assert session.scalar(select(func.count()).select_from(PGListing)) == 2
        assert session.scalar(select(func.count()).select_from(PGListingAmenity)) == 6

        # Re-running skips matching records idempotently.
        plan2 = build_import_plan(sqlite_path=sqlite_path, images_dir=images_dir, session=session)
        assert len(plan2.to_insert) == 0
        assert len(plan2.skipped_matching) == 2
        assert len(plan2.conflicts) == 0
        ins_l2, ins_a2 = execute_import(session, plan2, apply=True)
        assert (ins_l2, ins_a2) == (0, 0)
    finally:
        session.close()


def test_conflicting_uuid_detected_and_never_overwritten(tmp_path: Path) -> None:
    sqlite_path = tmp_path / "legacy.db"
    images_dir = tmp_path / "imgs"
    _create_source_sqlite(sqlite_path, _sample_rows())
    _seed_images(images_dir, ["p3.jpeg", "p4.jpeg"])

    session = _create_target_session()
    try:
        existing = PGListing(
            id=legacy_listing_uuid(1),
            title="Different Title",
            city="Bengaluru",
            room_type=RoomType.SINGLE,
            status=ListingStatus.ACTIVE,
        )
        session.add(existing)
        session.commit()

        plan = build_import_plan(sqlite_path=sqlite_path, images_dir=images_dir, session=session)
        assert len(plan.conflicts) == 1
        assert plan.conflicts[0].legacy_id == 1
        assert "title" in plan.conflicts[0].mismatched_fields

        with pytest.raises(ImportConflictError, match="conflicting"):
            execute_import(session, plan, apply=True)

        # Existing record untouched and listing #2 was NOT inserted either.
        assert session.scalar(select(func.count()).select_from(PGListing)) == 1
        assert session.get(PGListing, legacy_listing_uuid(1)).title == "Different Title"
    finally:
        session.close()


def test_transaction_rolls_back_all_writes_on_error(tmp_path: Path) -> None:
    sqlite_path = tmp_path / "legacy.db"
    images_dir = tmp_path / "imgs"
    _create_source_sqlite(sqlite_path, _sample_rows())
    _seed_images(images_dir, ["p3.jpeg", "p4.jpeg"])

    session = _create_target_session()
    try:
        plan = build_import_plan(sqlite_path=sqlite_path, images_dir=images_dir, session=session)
        orig_commit = session.commit

        def _boom() -> None:
            raise RuntimeError("Simulated commit failure")

        session.commit = _boom  # type: ignore[method-assign]
        with pytest.raises(RuntimeError, match="Simulated commit failure"):
            execute_import(session, plan, apply=True)

        session.commit = orig_commit  # type: ignore[method-assign]
        # Zero rows committed because everything was rolled back together.
        assert session.scalar(select(func.count()).select_from(PGListing)) == 0
        assert session.scalar(select(func.count()).select_from(PGListingAmenity)) == 0
    finally:
        session.close()

