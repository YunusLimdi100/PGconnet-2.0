"""Phase 6.5 tests for the persistent PGConnect 3.0 shortlist domain."""

from __future__ import annotations

import asyncio
import threading
import uuid
from pathlib import Path
from typing import Any

import httpx
import pytest
from sqlalchemy import create_engine, event, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.core.config import Settings
from backend.app.db.base import Base
from backend.app.db.session import get_db
from backend.app.main import create_app
from backend.app.models.pg_listing import ListingStatus, PGListing
from backend.app.models.user import UserRole, UserStatus
from backend.app.models.user_shortlist import UserShortlist
from backend.app.repositories import listing_repository, user_repository
from backend.app.schemas.listing import PGListingCreate
from backend.app.services import auth_service, listing_service, shortlist_service
from backend.app.services.shortlist_service import AlreadyShortlistedError

TEST_JWT_SECRET = "q" * 48
TEST_PASSWORD = "StrongPassword123!"
TEST_ORIGIN = "http://localhost:5173"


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
    session_factory = sessionmaker(
        bind=engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
        class_=Session,
    )
    settings = _make_settings(**setting_overrides)
    app = create_app(settings)

    def _override_get_db():
        session = session_factory()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = _override_get_db
    return app, settings, session_factory, engine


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


def _create_user_headers(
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
        if role == UserRole.ADMIN:
            user.role = UserRole.ADMIN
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
    title: str,
    status: ListingStatus = ListingStatus.ACTIVE,
) -> uuid.UUID:
    with sf() as db:
        listing = listing_service.create_listing(
            db,
            payload=PGListingCreate(
                title=title,
                city="Bengaluru",
                price=11000,
                rating=4.5,
                room_type="double",
                amenities=["wifi", "ac"],
                status=status,
            ),
            admin_user_id=admin_id,
        )
        return listing.id


@pytest.fixture()
def env():
    app, settings, session_factory, engine = _create_env()
    try:
        yield app, settings, session_factory
    finally:
        engine.dispose()


def test_shortlist_crud_pagination_and_duplicate_handling(env) -> None:
    app, settings, sf = env
    admin_id, _ = _create_user_headers(
        sf, settings, email="admin@example.com", role=UserRole.ADMIN
    )
    _, user_headers = _create_user_headers(sf, settings, email="alice@example.com")

    pg1 = _create_listing(sf, admin_id, title="Maple Residency")
    pg2 = _create_listing(sf, admin_id, title="Birch House")
    draft_pg = _create_listing(sf, admin_id, title="Draft Stay", status=ListingStatus.DRAFT)
    inactive_pg = _create_listing(
        sf, admin_id, title="Inactive Stay", status=ListingStatus.INACTIVE
    )

    # Empty shortlist initially.
    empty = _req(app, "GET", "/api/v1/users/me/shortlist", headers=user_headers)
    assert empty.status_code == 200
    assert empty.json() == {
        "items": [],
        "total": 0,
        "page": 1,
        "limit": 20,
        "total_pages": 0,
    }

    # Add two active listings.
    add1 = _req(app, "POST", f"/api/v1/users/me/shortlist/{pg1}", headers=user_headers)
    assert add1.status_code == 201
    item1 = add1.json()
    assert item1["listing_id"] == str(pg1)
    assert item1["created_at"]
    assert item1["listing"]["title"] == "Maple Residency"
    assert item1["listing"]["amenities"] == ["ac", "wifi"]
    assert "status" not in item1["listing"]
    assert "created_by_user_id" not in item1["listing"]

    add2 = _req(app, "POST", f"/api/v1/users/me/shortlist/{pg2}", headers=user_headers)
    assert add2.status_code == 201

    # Duplicate addition -> 409 Conflict.
    dup = _req(app, "POST", f"/api/v1/users/me/shortlist/{pg1}", headers=user_headers)
    assert dup.status_code == 409

    # Invalid UUID, missing, draft, and inactive listings rejected.
    assert (
        _req(app, "POST", "/api/v1/users/me/shortlist/not-a-uuid", headers=user_headers).status_code
        == 422
    )
    assert (
        _req(app, "POST", f"/api/v1/users/me/shortlist/{uuid.uuid4()}", headers=user_headers).status_code
        == 404
    )
    assert (
        _req(app, "POST", f"/api/v1/users/me/shortlist/{draft_pg}", headers=user_headers).status_code
        == 404
    )
    assert (
        _req(app, "POST", f"/api/v1/users/me/shortlist/{inactive_pg}", headers=user_headers).status_code
        == 404
    )

    # Bounded pagination returns expected totals.
    page1 = _req(
        app, "GET", "/api/v1/users/me/shortlist?page=1&limit=1", headers=user_headers
    )
    assert page1.status_code == 200
    assert page1.json()["total"] == 2
    assert page1.json()["total_pages"] == 2
    assert len(page1.json()["items"]) == 1

    # Remove existing entry succeeds; removing again returns 404.
    removed = _req(app, "DELETE", f"/api/v1/users/me/shortlist/{pg1}", headers=user_headers)
    assert removed.status_code == 200
    missing_remove = _req(
        app, "DELETE", f"/api/v1/users/me/shortlist/{pg1}", headers=user_headers
    )
    assert missing_remove.status_code == 404

    after_remove = _req(app, "GET", "/api/v1/users/me/shortlist", headers=user_headers)
    assert after_remove.json()["total"] == 1
    assert after_remove.json()["items"][0]["listing_id"] == str(pg2)


def test_shortlist_user_isolation_and_auth_guards(env) -> None:
    app, settings, sf = env
    admin_id, _ = _create_user_headers(
        sf, settings, email="admin@example.com", role=UserRole.ADMIN
    )
    alice_id, alice_headers = _create_user_headers(sf, settings, email="alice@example.com")
    _, bob_headers = _create_user_headers(sf, settings, email="bob@example.com")
    pg1 = _create_listing(sf, admin_id, title="Shared PG")

    # Unauthenticated requests rejected.
    assert _req(app, "GET", "/api/v1/users/me/shortlist").status_code == 401
    assert _req(app, "POST", f"/api/v1/users/me/shortlist/{pg1}").status_code == 401
    assert _req(app, "DELETE", f"/api/v1/users/me/shortlist/{pg1}").status_code == 401

    # Alice shortlists pg1; Bob cannot see or remove it.
    assert (
        _req(app, "POST", f"/api/v1/users/me/shortlist/{pg1}", headers=alice_headers).status_code
        == 201
    )
    bob_list = _req(app, "GET", "/api/v1/users/me/shortlist", headers=bob_headers)
    assert bob_list.status_code == 200
    assert bob_list.json()["total"] == 0
    assert (
        _req(app, "DELETE", f"/api/v1/users/me/shortlist/{pg1}", headers=bob_headers).status_code
        == 404
    )

    # Disabling Alice immediately blocks shortlist access even with valid JWT.
    with sf() as db:
        alice = user_repository.get_by_id(db, alice_id)
        assert alice is not None
        alice.status = UserStatus.DISABLED
        db.commit()
    assert (
        _req(app, "GET", "/api/v1/users/me/shortlist", headers=alice_headers).status_code
        == 403
    )
    assert (
        _req(app, "POST", f"/api/v1/users/me/shortlist/{pg1}", headers=alice_headers).status_code
        == 403
    )


def test_shortlist_inactive_listing_kept_hidden_and_restored_on_reactivation(env) -> None:
    app, settings, sf = env
    admin_id, admin_headers = _create_user_headers(
        sf, settings, email="admin@example.com", role=UserRole.ADMIN
    )
    user_id, user_headers = _create_user_headers(sf, settings, email="alice@example.com")
    pg1 = _create_listing(sf, admin_id, title="Lifecycle PG")

    assert (
        _req(app, "POST", f"/api/v1/users/me/shortlist/{pg1}", headers=user_headers).status_code
        == 201
    )

    # Soft-delete listing -> hidden from shortlist response, row preserved in DB.
    assert (
        _req(app, "DELETE", f"/api/v1/admin/listings/{pg1}", headers=admin_headers).status_code
        == 200
    )
    hidden = _req(app, "GET", "/api/v1/users/me/shortlist", headers=user_headers)
    assert hidden.status_code == 200
    assert hidden.json()["total"] == 0
    assert hidden.json()["items"] == []

    with sf() as db:
        rows = db.scalars(
            select(UserShortlist).where(UserShortlist.user_id == user_id)
        ).all()
        assert len(rows) == 1

    # Reactivate listing -> appears again without duplicate records.
    assert (
        _req(
            app,
            "PATCH",
            f"/api/v1/admin/listings/{pg1}",
            json={"status": "active"},
            headers=admin_headers,
        ).status_code
        == 200
    )
    restored = _req(app, "GET", "/api/v1/users/me/shortlist", headers=user_headers)
    assert restored.status_code == 200
    assert restored.json()["total"] == 1
    assert restored.json()["items"][0]["listing_id"] == str(pg1)

    with sf() as db:
        rows = db.scalars(
            select(UserShortlist).where(UserShortlist.user_id == user_id)
        ).all()
        assert len(rows) == 1


def test_shortlist_db_uniqueness_and_cascade_deletes(env) -> None:
    _app, settings, sf = env
    admin_id, _ = _create_user_headers(
        sf, settings, email="admin@example.com", role=UserRole.ADMIN
    )
    user_id, _ = _create_user_headers(sf, settings, email="alice@example.com")
    pg1 = _create_listing(sf, admin_id, title="Cascade Listing 1")
    pg2 = _create_listing(sf, admin_id, title="Cascade Listing 2")

    with sf() as db:
        db.add(UserShortlist(user_id=user_id, listing_id=pg1))
        db.commit()

        # Direct DB duplicate violates unique constraint.
        db.add(UserShortlist(user_id=user_id, listing_id=pg1))
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

        db.add(UserShortlist(user_id=user_id, listing_id=pg2))
        db.commit()

        # Hard-deleting listing removes its shortlist rows (no orphans).
        listing_obj = listing_repository.get_by_id(db, pg1)
        assert listing_obj is not None
        db.delete(listing_obj)
        db.commit()
        assert (
            db.scalars(
                select(UserShortlist).where(UserShortlist.listing_id == pg1)
            ).all()
            == []
        )

        # Deleting user cascade-deletes remaining shortlist rows.
        user_obj = user_repository.get_by_id(db, user_id)
        assert user_obj is not None
        db.delete(user_obj)
        db.commit()
        assert (
            db.scalars(
                select(UserShortlist).where(UserShortlist.user_id == user_id)
            ).all()
            == []
        )


def test_shortlist_concurrent_duplicate_add_allows_only_one_winner(tmp_path: Path) -> None:
    db_file = tmp_path / "shortlist_race.db"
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
        admin_id, _ = _create_user_headers(
            sf, settings, email="admin@example.com", role=UserRole.ADMIN
        )
        user_id, _ = _create_user_headers(sf, settings, email="racer@example.com")
        pg_id = _create_listing(sf, admin_id, title="Race PG")

        barrier = threading.Barrier(2)
        outcomes: list[str] = []
        lock = threading.Lock()

        def _worker() -> None:
            with sf() as db:
                barrier.wait()
                try:
                    shortlist_service.add_to_shortlist(
                        db, user_id=user_id, listing_id=pg_id
                    )
                    outcome = "created"
                except AlreadyShortlistedError:
                    outcome = "duplicate"
                with lock:
                    outcomes.append(outcome)

        t1 = threading.Thread(target=_worker)
        t2 = threading.Thread(target=_worker)
        t1.start()
        t2.start()
        t1.join(timeout=10)
        t2.join(timeout=10)

        assert sorted(outcomes) == ["created", "duplicate"], f"Got: {outcomes}"
        with sf() as db:
            rows = db.scalars(
                select(UserShortlist).where(
                    UserShortlist.user_id == user_id,
                    UserShortlist.listing_id == pg_id,
                )
            ).all()
            assert len(rows) == 1
    finally:
        engine.dispose()


def test_shortlist_write_rate_limit_returns_429() -> None:
    app, settings, sf, engine = _create_env(RATE_LIMIT_SHORTLIST_WRITE_PER_MINUTE=1)
    try:
        admin_id, _ = _create_user_headers(
            sf, settings, email="admin@example.com", role=UserRole.ADMIN
        )
        _, user_headers = _create_user_headers(sf, settings, email="burst@example.com")
        pg1 = _create_listing(sf, admin_id, title="Burst PG 1")
        pg2 = _create_listing(sf, admin_id, title="Burst PG 2")

        first = _req(
            app, "POST", f"/api/v1/users/me/shortlist/{pg1}", headers=user_headers
        )
        assert first.status_code == 201

        second = _req(
            app, "POST", f"/api/v1/users/me/shortlist/{pg2}", headers=user_headers
        )
        assert second.status_code == 429
        assert "retry-after" in second.headers
    finally:
        engine.dispose()

