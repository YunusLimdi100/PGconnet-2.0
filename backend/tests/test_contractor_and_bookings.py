"""Phase 6.6 tests: contractor role, assignments, booking requests, and history."""

from __future__ import annotations

import asyncio
import os
import tempfile
import threading
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx
import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, event, select, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.core.config import Settings, reset_settings_cache
from backend.app.db.base import Base
from backend.app.db.session import get_db
from backend.app.main import create_app
from backend.app.models.booking_request import (
    BookingRequest,
    BookingStatus,
    BookingStatusHistory,
)
from backend.app.models.pg_listing import ListingStatus, PGListing
from backend.app.models.user import UserRole, UserStatus
from backend.app.repositories import listing_repository, user_repository
from backend.app.schemas.listing import PGListingCreate
from backend.app.services import auth_service, booking_service, listing_service
from backend.app.services.booking_service import (
    DuplicateBookingRequestError,
    InvalidBookingTransitionError,
)
from backend.app.services.password_service import hash_password

TEST_JWT_SECRET = "c" * 48
TEST_PASSWORD = "StrongPassword123!"
TEST_ORIGIN = "http://localhost:5173"


def _future_date(days: int = 10) -> date:
    return datetime.now(timezone.utc).date() + timedelta(days=days)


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


def _enable_sqlite_fks(engine) -> None:
    @event.listens_for(engine, "connect")
    def _set_fk_pragma(dbapi_connection, _connection_record) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()


def _create_env(**setting_overrides: Any):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    _enable_sqlite_fks(engine)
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
    return app, settings, sf, engine


def _req(
    app,
    method: str,
    path: str,
    *,
    json: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
) -> httpx.Response:
    async def _run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver"
        ) as client:
            return await client.request(method, path, json=json, headers=headers)

    return asyncio.run(_run())


def _create_account(
    sf,
    settings: Settings,
    *,
    email: str,
    role: UserRole = UserRole.USER,
    status: UserStatus = UserStatus.ACTIVE,
) -> tuple[uuid.UUID, dict[str, str]]:
    with sf() as db:
        user = auth_service.register_user(
            db,
            email=email,
            password=TEST_PASSWORD,
            full_name=email.split("@")[0].replace(".", " ").title(),
        )
        if role != UserRole.USER:
            user.role = role
        if status != UserStatus.ACTIVE:
            user.status = status
        db.commit()
        if status == UserStatus.ACTIVE:
            login = auth_service.login_user(
                db,
                email=email,
                password=TEST_PASSWORD,
                settings=settings,
            )
            return user.id, {"Authorization": f"Bearer {login.access_token}"}
        return user.id, {}


def _create_listing(
    sf,
    admin_id: uuid.UUID,
    *,
    title: str,
    status: ListingStatus = ListingStatus.ACTIVE,
) -> uuid.UUID:
    with sf() as db:
        listing = listing_service.create_listing(
            db,
            payload=PGListingCreate(
                title=title,
                city="Bengaluru",
                price=12500,
                rating=4.4,
                room_type="double",
                amenities=["wifi", "ac"],
                status=status,
            ),
            admin_user_id=admin_id,
        )
        return listing.id


@pytest.fixture()
def env():
    app, settings, sf, engine = _create_env()
    try:
        yield app, settings, sf
    finally:
        engine.dispose()


# ---------------------------------------------------------------------------
# 1. Retired legacy routes return 404 & absent from OpenAPI
# ---------------------------------------------------------------------------


def test_retired_legacy_booking_and_contractor_routes_return_404(env) -> None:
    app, settings, sf = env
    admin_id, admin_headers = _create_account(
        sf, settings, email="ret-admin@example.com", role=UserRole.ADMIN
    )
    _u_id, user_headers = _create_account(sf, settings, email="ret-student@example.com")
    _p_id, provider_headers = _create_account(
        sf, settings, email="ret-provider@example.com", role=UserRole.CONTRACTOR
    )
    pg_id = _create_listing(sf, admin_id, title="Oak Stay")
    fake_id = str(uuid.uuid4())

    retired_calls: list[tuple[str, str, dict[str, Any] | None]] = [
        # bookings_router (4)
        ("POST", "/api/v1/users/me/booking-requests", {"listing_id": str(pg_id), "move_in_date": _future_date(10).isoformat()}),
        ("GET", "/api/v1/users/me/booking-requests", None),
        ("GET", f"/api/v1/users/me/booking-requests/{fake_id}", None),
        ("POST", f"/api/v1/users/me/booking-requests/{fake_id}/cancel", {}),
        # contractor_router (6)
        ("GET", "/api/v1/contractor/listings", None),
        ("PATCH", f"/api/v1/contractor/listings/{pg_id}", {"price": 10000}),
        ("GET", "/api/v1/contractor/booking-requests", None),
        ("GET", f"/api/v1/contractor/booking-requests/{fake_id}", None),
        ("POST", f"/api/v1/contractor/booking-requests/{fake_id}/approve", {}),
        ("POST", f"/api/v1/contractor/booking-requests/{fake_id}/reject", {"decision_note": "No"}),
        # admin_bookings_router (7)
        ("POST", "/api/v1/admin/contractor-assignments", {"contractor_id": fake_id, "listing_id": str(pg_id)}),
        ("DELETE", f"/api/v1/admin/contractor-assignments/{fake_id}", None),
        ("GET", "/api/v1/admin/contractor-assignments", None),
        ("GET", "/api/v1/admin/booking-requests", None),
        ("GET", f"/api/v1/admin/booking-requests/{fake_id}", None),
        ("POST", f"/api/v1/admin/booking-requests/{fake_id}/approve", {}),
        ("POST", f"/api/v1/admin/booking-requests/{fake_id}/reject", {"decision_note": "No"}),
        # legacy contractor media routes (4)
        ("GET", f"/api/v1/contractor/listings/{pg_id}/images", None),
        ("POST", f"/api/v1/contractor/listings/{pg_id}/images", None),
        ("PATCH", f"/api/v1/contractor/listings/{pg_id}/images/{fake_id}", {"is_primary": True}),
        ("DELETE", f"/api/v1/contractor/listings/{pg_id}/images/{fake_id}", None),
    ]

    for actor_headers in ({}, user_headers, provider_headers, admin_headers):
        for method, path, body in retired_calls:
            resp = _req(app, method, path, json=body, headers=actor_headers)
            assert resp.status_code == 404, f"Expected 404 for {method} {path}, got {resp.status_code}"


def test_retired_routes_absent_from_openapi_and_active_routes_present(env) -> None:
    app, _settings, _sf = env
    schema = app.openapi()
    paths = set(schema["paths"].keys())

    # Zero retired legacy paths advertised.
    for path in paths:
        assert "booking-requests" not in path, f"Retired path leaked: {path}"
        assert "/contractor/" not in path, f"Retired path leaked: {path}"
        assert "contractor-assignments" not in path, f"Retired path leaked: {path}"

    # All core active PGConnect 3.0 routes remain documented.
    for expected in (
        "/api/v1/health",
        "/api/v1/ready",
        "/api/v1/listings",
        "/api/v1/listings/{listing_id}",
        "/api/v1/listings/{listing_id}/images",
        "/api/v1/users/me/shortlist",
        "/api/v1/users/me/inquiries",
        "/api/v1/users/me/inquiries/{inquiry_id}",
        "/api/v1/users/me/inquiries/{inquiry_id}/withdraw",
        "/api/v1/provider/listings",
        "/api/v1/provider/listings/{listing_id}/images",
        "/api/v1/provider/listings/{listing_id}/images/{image_id}",
        "/api/v1/provider/inquiries",
        "/api/v1/provider/inquiries/{inquiry_id}/status",
        "/api/v1/admin/users",
        "/api/v1/admin/listings",
        "/api/v1/admin/listings/{listing_id}/images",
    ):
        assert expected in paths, f"Expected active route missing from OpenAPI: {expected}"


def test_role_guards_and_privilege_escalation_blocked(env) -> None:
    app, settings, sf = env
    _admin_id, _admin_headers = _create_account(
        sf, settings, email="admin@example.com", role=UserRole.ADMIN
    )
    _user_id, user_headers = _create_account(sf, settings, email="student@example.com")
    _c1_id, c1_headers = _create_account(
        sf, settings, email="contractor1@example.com", role=UserRole.CONTRACTOR
    )

    # Public registration cannot create contractor or admin.
    for role_attempt in ("contractor", "admin"):
        r = _req(
            app,
            "POST",
            "/api/v1/auth/register",
            json={
                "email": f"{role_attempt}@example.com",
                "password": TEST_PASSWORD,
                "full_name": "Attempt",
                "role": role_attempt,
            },
        )
        assert r.status_code == 422

    # User cannot self-promote via profile update.
    for role_attempt in ("contractor", "admin"):
        r = _req(
            app,
            "PATCH",
            "/api/v1/users/me",
            json={"full_name": "Sneaky", "role": role_attempt},
            headers=user_headers,
        )
        assert r.status_code == 422

    # Active authorization boundaries remain intact.
    assert _req(app, "GET", "/api/v1/admin/users", headers=c1_headers).status_code == 403
    assert _req(app, "GET", "/api/v1/provider/listings", headers=user_headers).status_code == 403
    assert _req(app, "GET", "/api/v1/provider/listings", headers=c1_headers).status_code == 200


# ---------------------------------------------------------------------------
# 4. Concurrency protection (duplicate creation & competing reviewers)
# ---------------------------------------------------------------------------


def test_concurrent_booking_creation_and_review_races(tmp_path: Path) -> None:
    db_file = tmp_path / "booking_race.db"
    engine = create_engine(
        f"sqlite:///{db_file.as_posix()}",
        connect_args={"check_same_thread": False, "timeout": 10},
        future=True,
    )
    _enable_sqlite_fks(engine)
    Base.metadata.create_all(engine)
    sf = sessionmaker(bind=engine, autoflush=False, autocommit=False, class_=Session)
    settings = _make_settings(DATABASE_URL=f"sqlite:///{db_file.as_posix()}")

    try:
        admin_id, _ = _create_account(
            sf, settings, email="admin@example.com", role=UserRole.ADMIN
        )
        user_id, _ = _create_account(sf, settings, email="racer@example.com")
        pg_id = _create_listing(sf, admin_id, title="Race Stay")

        # 1. Concurrent duplicate creation race.
        barrier_create = threading.Barrier(2)
        create_outcomes: list[str] = []
        lock = threading.Lock()
        booking_ids: list[uuid.UUID] = []

        def _create_worker() -> None:
            with sf() as db:
                barrier_create.wait()
                try:
                    bk = booking_service.create_booking_request(
                        db,
                        user_id=user_id,
                        listing_id=pg_id,
                        move_in_date=_future_date(7),
                    )
                    with lock:
                        booking_ids.append(bk.id)
                        create_outcomes.append("created")
                except DuplicateBookingRequestError:
                    with lock:
                        create_outcomes.append("duplicate")

        t1 = threading.Thread(target=_create_worker)
        t2 = threading.Thread(target=_create_worker)
        t1.start()
        t2.start()
        t1.join(timeout=10)
        t2.join(timeout=10)
        assert sorted(create_outcomes) == ["created", "duplicate"], create_outcomes

        # 2. Competing approve vs reject race on the exact same pending booking.
        target_id = booking_ids[0]
        barrier_review = threading.Barrier(2)
        review_outcomes: list[str] = []

        def _review_worker(target: BookingStatus, note: str) -> None:
            with sf() as db:
                barrier_review.wait()
                try:
                    booking_service.review_booking_as_admin(
                        db,
                        admin_id=admin_id,
                        booking_id=target_id,
                        target_status=target,
                        decision_note=note,
                    )
                    outcome = "decided"
                except InvalidBookingTransitionError:
                    outcome = "conflict"
                with lock:
                    review_outcomes.append(outcome)

        r1 = threading.Thread(
            target=_review_worker, args=(BookingStatus.APPROVED, "OK")
        )
        r2 = threading.Thread(
            target=_review_worker, args=(BookingStatus.REJECTED, "No")
        )
        r1.start()
        r2.start()
        r1.join(timeout=10)
        r2.join(timeout=10)
        assert sorted(review_outcomes) == ["conflict", "decided"], review_outcomes

        with sf() as db:
            history_rows = db.scalars(
                select(BookingStatusHistory).where(
                    BookingStatusHistory.booking_request_id == target_id
                )
            ).all()
            assert len(history_rows) == 2
    finally:
        engine.dispose()


# ---------------------------------------------------------------------------
# 5. Migration 0003 -> 0004 preserves existing user & admin rows
# ---------------------------------------------------------------------------


def test_migration_0004_preserves_existing_users_and_roles() -> None:
    cfg = Config("backend/alembic.ini")
    cfg.set_main_option("script_location", "backend/alembic")
    prev_url = os.environ.get("DATABASE_URL")

    with tempfile.TemporaryDirectory() as td:
        db_path = Path(td, "upgrade_0004.db")
        url = f"sqlite:///{db_path.as_posix()}"
        os.environ["DATABASE_URL"] = url
        reset_settings_cache()
        try:
            command.upgrade(cfg, "0003_create_user_shortlists")

            eng = create_engine(url, future=True)
            try:
                pw_hash = hash_password(TEST_PASSWORD)
                with eng.begin() as conn:
                    conn.execute(
                        text(
                            "INSERT INTO users (id, email, hashed_password, full_name, role, status, is_email_verified) "
                            "VALUES (:id, :email, :pw, :name, :role, 'active', 0)"
                        ),
                        [
                            {
                                "id": uuid.uuid4().hex,
                                "email": "legacy_user@example.com",
                                "pw": pw_hash,
                                "name": "Legacy User",
                                "role": "user",
                            },
                            {
                                "id": uuid.uuid4().hex,
                                "email": "legacy_admin@example.com",
                                "pw": pw_hash,
                                "name": "Legacy Admin",
                                "role": "admin",
                            },
                        ],
                    )
            finally:
                eng.dispose()

            # Upgrade to 0004; existing roles must remain intact and 'contractor' allowed.
            command.upgrade(cfg, "0004_contractor_and_booking")

            eng = create_engine(url, future=True)
            try:
                with eng.begin() as conn:
                    rows = dict(
                        conn.execute(text("SELECT email, role FROM users")).fetchall()
                    )
                    assert rows == {
                        "legacy_user@example.com": "user",
                        "legacy_admin@example.com": "admin",
                    }
                    # Verify email lowercase unique index survived SQLite table rebuild.
                    idx_names = {
                        r[1]
                        for r in conn.execute(text("PRAGMA index_list('users')")).fetchall()
                    }
                    assert "uq_users_email_lower" in idx_names

                    # Insert a contractor account; verify constraint accepts it.
                    contractor_id = uuid.uuid4().hex
                    conn.execute(
                        text(
                            "INSERT INTO users (id, email, hashed_password, full_name, role, status, is_email_verified) "
                            "VALUES (:id, :email, :pw, :name, 'contractor', 'active', 0)"
                        ),
                        {
                            "id": contractor_id,
                            "email": "c@example.com",
                            "pw": pw_hash,
                            "name": "Contractor",
                        },
                    )
                    # Remove contractor before downgrade so downgrade CHECK succeeds cleanly.
                    conn.execute(
                        text("DELETE FROM users WHERE id = :id"),
                        {"id": contractor_id},
                    )
            finally:
                eng.dispose()

            command.downgrade(cfg, "0003_create_user_shortlists")
            command.upgrade(cfg, "head")
        finally:
            if prev_url is None:
                os.environ.pop("DATABASE_URL", None)
            else:
                os.environ["DATABASE_URL"] = prev_url
            reset_settings_cache()

