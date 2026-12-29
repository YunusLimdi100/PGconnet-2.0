"""Phase 6.3 tests: PG listings, admin CRUD, user profile, and API hardening."""

from __future__ import annotations

import asyncio
import uuid
from typing import Any

import httpx
import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.core.config import Settings
from backend.app.db.base import Base
from backend.app.db.session import get_db
from backend.app.main import create_app
from backend.app.models.pg_listing import ListingStatus, PGListing
from backend.app.models.user import UserRole
from backend.app.repositories import listing_repository, user_repository
from backend.app.schemas.listing import PGListingCreate
from backend.app.services import auth_service, listing_service

TEST_JWT_SECRET = "s" * 48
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


def _create_env(**setting_overrides: Any):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )

    @event.listens_for(engine, "connect")
    def _set_fk_pragma(dbapi_connection, _connection_record) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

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
    cookies: dict[str, str] | None = None,
    content: bytes | None = None,
) -> httpx.Response:
    async def _run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport,
            base_url="http://testserver",
            cookies=cookies,
        ) as client:
            return await client.request(
                method, path, json=json, headers=headers, content=content
            )

    return asyncio.run(_run())


def _issue_auth_header(
    session_factory,
    settings: Settings,
    *,
    email: str,
    role: UserRole = UserRole.USER,
    full_name: str = "Test User",
) -> tuple[uuid.UUID, dict[str, str]]:
    with session_factory() as db:
        user = auth_service.register_user(
            db,
            email=email,
            password=TEST_PASSWORD,
            full_name=full_name,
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


@pytest.fixture()
def env():
    app, settings, session_factory, engine = _create_env()
    try:
        yield app, settings, session_factory
    finally:
        engine.dispose()


def _sample_payload(**overrides: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "title": "Oakwood Student Residence",
        "city": "Bengaluru",
        "description": "Quiet furnished stay near transit.",
        "price": 12000,
        "rating": 4.6,
        "discount_percent": 5,
        "room_type": "double",
        "amenities": ["WiFi", "AC", "wifi"],
        "gender_preference": "any",
        "veg_only": False,
        "food_available": True,
        "minimum_stay_months": 3,
        "available_from": "2027-01-15",
        "occupancy_limit": 24,
        "image_url": "https://cdn.example.com/pgs/oakwood.jpg",
        "status": "active",
    }
    base.update(overrides)
    return base


# ---------------------------------------------------------------------------
# 1. Public listing API tests
# ---------------------------------------------------------------------------


def test_public_listings_filters_sorting_pagination_and_visibility(env) -> None:
    app, settings, sf = env
    _admin_id, admin_headers = _issue_auth_header(
        sf, settings, email="admin@example.com", role=UserRole.ADMIN
    )

    # Seed diverse listings through the real admin endpoint.
    created_ids: list[str] = []
    specs = [
        _sample_payload(
            title="Alpha Residency",
            city="Bengaluru",
            price=15000,
            rating=4.8,
            room_type="single",
            amenities=["wifi", "ac", "gym"],
            gender_preference="male",
            veg_only=False,
        ),
        _sample_payload(
            title="Lotus Women Stay",
            city="Pune",
            price=9500,
            rating=4.3,
            room_type="double",
            amenities=["wifi", "food"],
            gender_preference="female",
            veg_only=True,
        ),
        _sample_payload(
            title="Cedar Shared House",
            city="Bengaluru",
            price=None,
            rating=None,
            room_type="triple",
            amenities=["wifi", "laundry"],
            gender_preference="any",
            veg_only=True,
        ),
        _sample_payload(title="Draft Secret PG", status="draft"),
        _sample_payload(title="Inactive Old PG", status="inactive"),
    ]
    for spec in specs:
        r = _req(app, "POST", "/api/v1/admin/listings", json=spec, headers=admin_headers)
        assert r.status_code == 201
        created_ids.append(r.json()["id"])

    # Only the 3 active listings are visible; no admin fields leaked.
    all_resp = _req(app, "GET", "/api/v1/listings?sort=rating_desc&limit=2&page=1")
    assert all_resp.status_code == 200
    body = all_resp.json()
    assert body["total"] == 3
    assert body["page"] == 1
    assert body["limit"] == 2
    assert body["total_pages"] == 2
    assert [item["title"] for item in body["items"]] == [
        "Alpha Residency",
        "Lotus Women Stay",
    ]
    for item in body["items"]:
        assert "status" not in item
        assert "created_by_user_id" not in item
        assert "deactivated_at" not in item

    # Page 2 returns the null-rating listing last (NULLS LAST).
    page2 = _req(app, "GET", "/api/v1/listings?sort=rating_desc&limit=2&page=2")
    assert [i["title"] for i in page2.json()["items"]] == ["Cedar Shared House"]

    # Sort price ascending puts NULL price last.
    asc = _req(app, "GET", "/api/v1/listings?sort=price_asc")
    assert [i["title"] for i in asc.json()["items"]] == [
        "Lotus Women Stay",
        "Alpha Residency",
        "Cedar Shared House",
    ]

    # Sort price descending puts highest first and NULL price last.
    desc = _req(app, "GET", "/api/v1/listings?sort=price_desc")
    assert [i["title"] for i in desc.json()["items"]] == [
        "Alpha Residency",
        "Lotus Women Stay",
        "Cedar Shared House",
    ]

    # Min/max rent excludes NULL-rent listings cleanly.
    rent_filtered = _req(app, "GET", "/api/v1/listings?min_rent=9000&max_rent=16000")
    assert rent_filtered.json()["total"] == 2
    assert _req(app, "GET", "/api/v1/listings?min_rent=20000&max_rent=10000").status_code == 422

    # Amenities AND-filtering (both repeatable & comma-separated).
    am_rep = _req(app, "GET", "/api/v1/listings?amenities=wifi&amenities=ac")
    assert [i["title"] for i in am_rep.json()["items"]] == ["Alpha Residency"]
    am_csv = _req(app, "GET", "/api/v1/listings?amenities=wifi,food")
    assert [i["title"] for i in am_csv.json()["items"]] == ["Lotus Women Stay"]

    # City, gender, veg, room_type, search.
    assert [
        i["title"]
        for i in _req(
            app,
            "GET",
            "/api/v1/listings?city=pune&gender_preference=female&veg_only=true&room_type=double",
        ).json()["items"]
    ] == ["Lotus Women Stay"]
    assert [
        i["title"]
        for i in _req(app, "GET", "/api/v1/listings?search=alpha").json()["items"]
    ] == ["Alpha Residency"]

    # Draft and inactive listings return 404 on public detail endpoint.
    assert _req(app, "GET", f"/api/v1/listings/{created_ids[0]}").status_code == 200
    assert _req(app, "GET", f"/api/v1/listings/{created_ids[3]}").status_code == 404
    assert _req(app, "GET", f"/api/v1/listings/{created_ids[4]}").status_code == 404
    assert _req(app, "GET", f"/api/v1/listings/{uuid.uuid4()}").status_code == 404
    assert _req(app, "GET", "/api/v1/listings/not-a-uuid").status_code == 422


def test_public_listings_sql_injection_and_wildcard_resistance(env) -> None:
    app, settings, sf = env
    _, admin_headers = _issue_auth_header(
        sf, settings, email="admin@example.com", role=UserRole.ADMIN
    )
    _req(
        app,
        "POST",
        "/api/v1/admin/listings",
        json=_sample_payload(title="Safe 100% Stay"),
        headers=admin_headers,
    )

    # SQL injection payload behaves safely as literal text and returns 0 results.
    sqli = _req(
        app,
        "GET",
        "/api/v1/listings",
        headers=None,
        json=None,
    )
    assert sqli.status_code == 200
    for evil in ["' OR '1'='1", "Bengaluru' --", "100%; DROP TABLE pg_listings; --"]:
        r = _req(app, "GET", f"/api/v1/listings?search={evil}")
        assert r.status_code == 200
        assert r.json()["total"] == 0

    # Escaped literal '%' matches only titles containing '%'.
    pct = _req(app, "GET", "/api/v1/listings?search=100%25")
    assert pct.json()["total"] == 1


# ---------------------------------------------------------------------------
# 2. Admin listing CRUD and validation tests
# ---------------------------------------------------------------------------


def test_admin_listing_crud_soft_delete_and_access_control(env) -> None:
    app, settings, sf = env
    admin_id, admin_headers = _issue_auth_header(
        sf, settings, email="admin@example.com", role=UserRole.ADMIN
    )
    _, user_headers = _issue_auth_header(
        sf, settings, email="user@example.com", role=UserRole.USER
    )

    # Unauthorized & non-admin rejected on all admin routes.
    assert _req(app, "POST", "/api/v1/admin/listings", json=_sample_payload()).status_code == 401
    assert (
        _req(
            app,
            "POST",
            "/api/v1/admin/listings",
            json=_sample_payload(),
            headers=user_headers,
        ).status_code
        == 403
    )

    # Create active listing with deduplicated/normalized amenities.
    created = _req(
        app,
        "POST",
        "/api/v1/admin/listings",
        json=_sample_payload(amenities=["WiFi", "AC", "wifi", "  Laundry "]),
        headers=admin_headers,
    )
    assert created.status_code == 201
    data = created.json()
    listing_id = data["id"]
    assert data["amenities"] == ["ac", "laundry", "wifi"]
    assert data["created_by_user_id"] == str(admin_id)
    assert data["status"] == "active"

    # Non-admin cannot PATCH or DELETE.
    assert (
        _req(
            app,
            "PATCH",
            f"/api/v1/admin/listings/{listing_id}",
            json={"price": 9999},
            headers=user_headers,
        ).status_code
        == 403
    )
    assert (
        _req(
            app,
            "DELETE",
            f"/api/v1/admin/listings/{listing_id}",
            headers=user_headers,
        ).status_code
        == 403
    )

    # Admin PATCH updates price & replaces amenities.
    patched = _req(
        app,
        "PATCH",
        f"/api/v1/admin/listings/{listing_id}",
        json={"price": 13500, "amenities": ["gym", "parking"]},
        headers=admin_headers,
    )
    assert patched.status_code == 200
    assert patched.json()["price"] == 13500.0
    assert patched.json()["amenities"] == ["gym", "parking"]

    # Setting non-nullable field to null returns 422.
    null_err = _req(
        app,
        "PATCH",
        f"/api/v1/admin/listings/{listing_id}",
        json={"title": None},
        headers=admin_headers,
    )
    assert null_err.status_code == 422

    # Soft delete marks inactive and removes from public view without deleting row.
    deleted = _req(
        app,
        "DELETE",
        f"/api/v1/admin/listings/{listing_id}",
        headers=admin_headers,
    )
    assert deleted.status_code == 200
    assert deleted.json()["status"] == "inactive"
    assert deleted.json()["deactivated_at"] is not None
    assert _req(app, "GET", f"/api/v1/listings/{listing_id}").status_code == 404

    with sf() as db:
        row = listing_repository.get_by_id(db, uuid.UUID(listing_id))
        assert row is not None
        assert row.status == ListingStatus.INACTIVE


def test_admin_listing_rejects_invalid_payloads(env) -> None:
    app, settings, sf = env
    _, admin_headers = _issue_auth_header(
        sf, settings, email="admin@example.com", role=UserRole.ADMIN
    )

    invalid_cases = [
        _sample_payload(price=-100),
        _sample_payload(rating=5.5),
        _sample_payload(discount_percent=120),
        _sample_payload(room_type="penthouse"),
        _sample_payload(gender_preference="invalid"),
        _sample_payload(image_url="javascript:alert(1)"),
        _sample_payload(image_url="data:image/png;base64,abc"),
        _sample_payload(image_url="//evil.example.com/pic.jpg"),
        {**_sample_payload(), "unexpected_field": "nope"},
    ]
    for payload in invalid_cases:
        resp = _req(
            app,
            "POST",
            "/api/v1/admin/listings",
            json=payload,
            headers=admin_headers,
        )
        assert resp.status_code == 422, f"Expected 422 for payload: {payload}"


# ---------------------------------------------------------------------------
# 3. User profile API tests
# ---------------------------------------------------------------------------


def test_user_profile_retrieval_update_and_field_protection(env) -> None:
    app, settings, sf = env
    user_id, user_headers = _issue_auth_header(
        sf, settings, email="profile@example.com", full_name="Old Name"
    )

    assert _req(app, "PATCH", "/api/v1/users/me", json={"full_name": "Nope"}).status_code == 401

    me_before = _req(app, "GET", "/api/v1/auth/me", headers=user_headers)
    assert me_before.status_code == 200
    assert me_before.json()["full_name"] == "Old Name"

    updated = _req(
        app,
        "PATCH",
        "/api/v1/users/me",
        json={"full_name": "  New Safe Name  "},
        headers=user_headers,
    )
    assert updated.status_code == 200
    assert updated.json()["full_name"] == "New Safe Name"
    assert updated.json()["role"] == "user"
    assert updated.json()["status"] == "active"

    # Attempts to escalate or alter protected attributes must be rejected with 422.
    for forbidden in [
        {"full_name": "X", "role": "admin"},
        {"full_name": "X", "status": "disabled"},
        {"full_name": "X", "password": "NewPassword123!"},
        {"full_name": "X", "is_email_verified": True},
        {"full_name": "X", "email": "other@example.com"},
    ]:
        r = _req(app, "PATCH", "/api/v1/users/me", json=forbidden, headers=user_headers)
        assert r.status_code == 422

    with sf() as db:
        reloaded = user_repository.get_by_id(db, user_id)
        assert reloaded is not None
        assert reloaded.full_name == "New Safe Name"
        assert reloaded.role == UserRole.USER
        assert reloaded.is_email_verified is False


# ---------------------------------------------------------------------------
# 4. Security hardening: rate limiting, body size cap, rollback, error masking
# ---------------------------------------------------------------------------


def test_rate_limiting_returns_429_and_scopes_login_by_ip_and_account() -> None:
    app, settings, sf, engine = _create_env(
        RATE_LIMIT_REGISTER_PER_MINUTE=2,
        RATE_LIMIT_LOGIN_IP_PER_MINUTE=10,
        RATE_LIMIT_LOGIN_ACCOUNT_PER_MINUTE=2,
        TRUSTED_PROXY_COUNT=1,
    )
    try:
        # Register limit (per IP).
        for idx in range(2):
            r = _req(
                app,
                "POST",
                "/api/v1/auth/register",
                json={
                    "email": f"u{idx}@example.com",
                    "password": TEST_PASSWORD,
                    "full_name": f"User {idx}",
                },
                headers={"X-Forwarded-For": "203.0.113.10"},
            )
            assert r.status_code == 201

        blocked_reg = _req(
            app,
            "POST",
            "/api/v1/auth/register",
            json={
                "email": "u2@example.com",
                "password": TEST_PASSWORD,
                "full_name": "User 2",
            },
            headers={"X-Forwarded-For": "203.0.113.10"},
        )
        assert blocked_reg.status_code == 429
        assert "retry-after" in blocked_reg.headers

        # Attacker IP exhausts account login limit for u0@example.com.
        for _ in range(2):
            _req(
                app,
                "POST",
                "/api/v1/auth/login",
                json={"email": "u0@example.com", "password": "WrongPassword999"},
                headers={"X-Forwarded-For": "198.51.100.77"},
            )
        attacker_blocked = _req(
            app,
            "POST",
            "/api/v1/auth/login",
            json={"email": "u0@example.com", "password": TEST_PASSWORD},
            headers={"X-Forwarded-For": "198.51.100.77"},
        )
        assert attacker_blocked.status_code == 429

        # Legitimate user from a different IP is NOT locked out.
        legit_login = _req(
            app,
            "POST",
            "/api/v1/auth/login",
            json={"email": "u0@example.com", "password": TEST_PASSWORD},
            headers={"X-Forwarded-For": "203.0.113.55"},
        )
        assert legit_login.status_code == 200
        assert settings.RATE_LIMIT_ENABLED is True
    finally:
        engine.dispose()


def test_request_body_size_limit_returns_413() -> None:
    app, _settings, _sf, engine = _create_env(MAX_REQUEST_BODY_BYTES=1024)
    try:
        oversized = b'{"title": "' + b"a" * 2048 + b'"}'
        resp = _req(
            app,
            "POST",
            "/api/v1/auth/login",
            content=oversized,
            headers={"Content-Type": "application/json"},
        )
        assert resp.status_code == 413
    finally:
        engine.dispose()


def test_database_error_masked_and_transaction_rolled_back(env, monkeypatch) -> None:
    app, settings, sf = env
    admin_id, _ = _issue_auth_header(
        sf, settings, email="admin@example.com", role=UserRole.ADMIN
    )

    # Verify DB error handler masks raw SQL exceptions.
    def _boom(*_args, **_kwargs):
        raise OperationalError("SELECT secret_table", {}, Exception("raw sqlite error"))

    monkeypatch.setattr(listing_repository, "list_public", _boom)

    async def _run_no_raise():
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver"
        ) as client:
            return await client.get("/api/v1/listings")

    err_resp = asyncio.run(_run_no_raise())
    assert err_resp.status_code == 500
    assert err_resp.json() == {"detail": "Internal server error"}
    assert "secret_table" not in err_resp.text
    assert "sqlite" not in err_resp.text.lower()

    # Verify service rolls back session when commit fails.
    with sf() as db:
        def _fail_commit():
            raise OperationalError("INSERT pg_listings", {}, Exception("commit boom"))

        monkeypatch.setattr(db, "commit", _fail_commit)
        with pytest.raises(OperationalError):
            listing_service.create_listing(
                db,
                payload=PGListingCreate(**_sample_payload(title="Rollback Stay")),
                admin_user_id=admin_id,
            )

    with sf() as db:
        count = db.query(PGListing).count()
        assert count == 0

