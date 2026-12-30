"""Phase 8.1 tests: provider registration, ownership CRUD, inquiries, and media."""

from __future__ import annotations

import asyncio
import io
import uuid
from typing import Any

import httpx
from PIL import Image
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.core.config import Settings
from backend.app.db.base import Base
from backend.app.db.session import get_db
from backend.app.main import create_app
from backend.app.models.auth_session import AuthSession
from backend.app.models.listing_inquiry import InquiryStatus, InquiryStatusHistory, ListingInquiry
from backend.app.models.pg_listing import ListingStatus, PGListing
from backend.app.models.user import UserRole, UserStatus
from backend.app.schemas.listing import PGListingCreate
from backend.app.services import auth_service, listing_service
from backend.app.services.storage_service import StorageOperationError

TEST_JWT_SECRET = "p" * 48
TEST_PASSWORD = "StrongPassword123!"
TEST_ORIGIN = "http://localhost:5173"


class FakeStorageBackend:
    """In-memory mock object storage simulating Cloudflare R2."""

    def __init__(self, *, public_base_url: str = "https://media.test.example") -> None:
        self.public_base_url = public_base_url
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.deleted_keys: list[str] = []

    def put_object(self, *, key: str, data: bytes, content_type: str) -> None:
        self.objects[key] = (data, content_type)

    def delete_object(self, *, key: str) -> None:
        if key == "fail-delete":
            raise StorageOperationError("Simulated failure")
        self.deleted_keys.append(key)
        self.objects.pop(key, None)

    def build_public_url(self, key: str) -> str:
        return f"{self.public_base_url}/{key}"


def _make_image_bytes(fmt: str = "PNG", *, size: tuple[int, int] = (800, 600)) -> bytes:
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


def _create_env(**setting_overrides: Any):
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


async def _login(client: httpx.AsyncClient, email: str, password: str = TEST_PASSWORD) -> dict[str, Any]:
    resp = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    return resp.json()


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _seed_admin(sf, email: str = "admin@example.com"):
    with sf() as db:
        user = auth_service.register_user(db, email=email, password=TEST_PASSWORD, full_name="Platform Admin")
        user.role = UserRole.ADMIN
        db.commit()
        db.refresh(user)
        return user


def _seed_listing(sf, *, admin_id: uuid.UUID, title: str = "Admin Listing", status: ListingStatus = ListingStatus.ACTIVE):
    with sf() as db:
        return listing_service.create_listing(
            db,
            payload=PGListingCreate(
                title=title,
                city="Bengaluru",
                room_type="single",
                price=12000,
                amenities=["wifi"],
                status=status,
            ),
            admin_user_id=admin_id,
        )


def test_provider_registration_and_guards() -> None:
    async def run() -> None:
        app, sf, _ = _create_env(RATE_LIMIT_REGISTER_PER_MINUTE=3)
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://testserver",
        ) as client:
            # Valid provider registration forces role=contractor immediately.
            r1 = await client.post(
                "/api/v1/auth/register-provider",
                json={
                    "email": "  Owner.One@Example.COM ",
                    "password": TEST_PASSWORD,
                    "full_name": " Owner One ",
                },
            )
            assert r1.status_code == 201, r1.text
            body = r1.json()
            assert body["email"] == "owner.one@example.com"
            assert body["full_name"] == "Owner One"
            assert body["role"] == "contractor"
            assert body["status"] == "active"
            assert body["phone"] is None

            # Role injection / extra field strictly rejected.
            bad_role = await client.post(
                "/api/v1/auth/register-provider",
                json={
                    "email": "hacker@example.com",
                    "password": TEST_PASSWORD,
                    "full_name": "Hacker",
                    "role": "admin",
                },
            )
            assert bad_role.status_code == 422

            # Duplicate email rejected (case-insensitive).
            dup = await client.post(
                "/api/v1/auth/register-provider",
                json={
                    "email": "OWNER.ONE@example.com",
                    "password": TEST_PASSWORD,
                    "full_name": "Duplicate",
                },
            )
            assert dup.status_code == 409

            # Shared registration IP rate limit hits 429 on 4th attempt across endpoints.
            r_student = await client.post(
                "/api/v1/auth/register",
                json={
                    "email": "student@example.com",
                    "password": TEST_PASSWORD,
                    "full_name": "Student",
                },
            )
            assert r_student.status_code == 201
            assert r_student.json()["role"] == "user"

            r_limited = await client.post(
                "/api/v1/auth/register-provider",
                json={
                    "email": "owner.two@example.com",
                    "password": TEST_PASSWORD,
                    "full_name": "Owner Two",
                },
            )
            assert r_limited.status_code == 429
            assert "retry-after" in r_limited.headers

        # Immediate login works without manual approval.
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://testserver",
        ) as client:
            tok = await _login(client, "owner.one@example.com")
            assert tok["user"]["role"] == "contractor"

        # Clean unused fixture check.
        assert sf is not None

    asyncio.run(run())


def test_user_phone_profile_update() -> None:
    async def run() -> None:
        app, sf, _ = _create_env()
        with sf() as db:
            auth_service.register_user(db, email="stud@example.com", password=TEST_PASSWORD, full_name="Stud")

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://testserver",
        ) as client:
            tok = await _login(client, "stud@example.com")
            headers = _auth(tok["access_token"])

            # Invalid phone rejected.
            bad = await client.patch(
                "/api/v1/users/me",
                json={"full_name": "Stud", "phone": "abc"},
                headers=headers,
            )
            assert bad.status_code == 422

            # Set valid phone.
            ok = await client.patch(
                "/api/v1/users/me",
                json={"full_name": "Stud Updated", "phone": " +91 98765-43210 "},
                headers=headers,
            )
            assert ok.status_code == 200, ok.text
            assert ok.json()["phone"] == "+91 98765-43210"
            assert ok.json()["full_name"] == "Stud Updated"

            # Omitting phone preserves existing value.
            keep = await client.patch(
                "/api/v1/users/me",
                json={"full_name": "Stud Again"},
                headers=headers,
            )
            assert keep.status_code == 200
            assert keep.json()["phone"] == "+91 98765-43210"

            # Passing null clears phone.
            cleared = await client.patch(
                "/api/v1/users/me",
                json={"full_name": "Stud Final", "phone": None},
                headers=headers,
            )
            assert cleared.status_code == 200
            assert cleared.json()["phone"] is None

    asyncio.run(run())


def test_provider_listing_crud_isolation_and_soft_delete() -> None:
    async def run() -> None:
        app, sf, _ = _create_env(RATE_LIMIT_PROVIDER_WRITE_PER_MINUTE=10)
        admin = _seed_admin(sf)
        admin_listing = _seed_listing(sf, admin_id=admin.id, title="Legacy Admin PG")

        with sf() as db:
            auth_service.register_provider(db, email="p1@example.com", password=TEST_PASSWORD, full_name="Provider 1")
            auth_service.register_provider(db, email="p2@example.com", password=TEST_PASSWORD, full_name="Provider 2")
            auth_service.register_user(db, email="s1@example.com", password=TEST_PASSWORD, full_name="Student 1")

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://testserver",
        ) as client:
            p1_tok = await _login(client, "p1@example.com")
            p2_tok = await _login(client, "p2@example.com")
            s1_tok = await _login(client, "s1@example.com")
            p1_h = _auth(p1_tok["access_token"])
            p2_h = _auth(p2_tok["access_token"])
            s1_h = _auth(s1_tok["access_token"])

            # Students cannot access provider routes.
            assert (await client.get("/api/v1/provider/listings", headers=s1_h)).status_code == 403
            assert (
                await client.post(
                    "/api/v1/provider/listings",
                    json={"title": "Nope", "city": "Pune", "room_type": "single"},
                    headers=s1_h,
                )
            ).status_code == 403

            # Reject mass-assignment fields.
            for forbidden in (
                {"owner_user_id": p2_tok["user"]["id"]},
                {"rating": 5},
                {"created_by_user_id": p2_tok["user"]["id"]},
            ):
                bad = await client.post(
                    "/api/v1/provider/listings",
                    json={"title": "Test", "city": "Pune", "room_type": "single", **forbidden},
                    headers=p1_h,
                )
                assert bad.status_code == 422, f"Expected 422 for {forbidden}: {bad.text}"

            # Provider 1 creates listing (defaults to active).
            created = await client.post(
                "/api/v1/provider/listings",
                json={
                    "title": "Koramangala Sunlit PG",
                    "city": "Bengaluru",
                    "room_type": "double",
                    "price": 11500,
                    "amenities": ["WiFi", "Laundry"],
                    "veg_only": True,
                },
                headers=p1_h,
            )
            assert created.status_code == 201, created.text
            lid = created.json()["id"]
            assert created.json()["status"] == "active"
            assert created.json()["owner_user_id"] == p1_tok["user"]["id"]
            assert created.json()["amenities"] == ["laundry", "wifi"]

            # Publicly visible immediately.
            pub = await client.get(f"/api/v1/listings/{lid}")
            assert pub.status_code == 200
            assert pub.json()["title"] == "Koramangala Sunlit PG"
            assert "owner_user_id" not in pub.json()

            # Provider 2 cannot access, edit, or delete Provider 1's listing.
            assert (await client.get(f"/api/v1/provider/listings/{lid}", headers=p2_h)).status_code == 404
            assert (
                await client.patch(f"/api/v1/provider/listings/{lid}", json={"title": "Hijack"}, headers=p2_h)
            ).status_code == 404
            assert (await client.delete(f"/api/v1/provider/listings/{lid}", headers=p2_h)).status_code == 404

            # Provider cannot edit admin-owned (owner_user_id=None) listing.
            assert (
                await client.patch(
                    f"/api/v1/provider/listings/{admin_listing.id}",
                    json={"title": "Hijack"},
                    headers=p1_h,
                )
            ).status_code == 404

            # Provider 1 updates own listing and switches to draft then active.
            upd = await client.patch(
                f"/api/v1/provider/listings/{lid}",
                json={"price": 12500, "status": "draft", "amenities": ["ac", "wifi"]},
                headers=p1_h,
            )
            assert upd.status_code == 200, upd.text
            assert upd.json()["price"] == 12500.0
            assert upd.json()["status"] == "draft"
            assert upd.json()["amenities"] == ["ac", "wifi"]
            assert (await client.get(f"/api/v1/listings/{lid}")).status_code == 404

            # Soft deactivate via DELETE sets status=inactive & deactivated_at.
            deleted = await client.delete(f"/api/v1/provider/listings/{lid}", headers=p1_h)
            assert deleted.status_code == 200, deleted.text
            assert deleted.json()["status"] == "inactive"
            assert deleted.json()["deactivated_at"] is not None

            # Provider 1 still sees it in own list with status filter.
            lst = await client.get("/api/v1/provider/listings?status=inactive", headers=p1_h)
            assert lst.status_code == 200
            assert lst.json()["total"] == 1
            assert lst.json()["items"][0]["id"] == lid

            # Provider 2 sees zero listings.
            lst2 = await client.get("/api/v1/provider/listings", headers=p2_h)
            assert lst2.status_code == 200
            assert lst2.json()["total"] == 0

    asyncio.run(run())


def test_provider_deactivation_lifecycle_preserves_ownership_and_inquiries() -> None:
    async def run() -> None:
        app, sf, _ = _create_env()
        _seed_admin(sf, "boss@example.com")
        with sf() as db:
            auth_service.register_provider(db, email="prov@example.com", password=TEST_PASSWORD, full_name="Prov")
            auth_service.register_user(db, email="stud@example.com", password=TEST_PASSWORD, full_name="Stud")

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://testserver",
        ) as client:
            admin_tok = await _login(client, "boss@example.com")
            prov_tok = await _login(client, "prov@example.com")
            stud_tok = await _login(client, "stud@example.com")
            admin_h = _auth(admin_tok["access_token"])
            prov_h = _auth(prov_tok["access_token"])
            stud_h = _auth(stud_tok["access_token"])

            # Provider creates one active and one draft listing.
            active_r = await client.post(
                "/api/v1/provider/listings",
                json={"title": "Active PG", "city": "Mumbai", "room_type": "single", "status": "active"},
                headers=prov_h,
            )
            draft_r = await client.post(
                "/api/v1/provider/listings",
                json={"title": "Draft PG", "city": "Mumbai", "room_type": "double", "status": "draft"},
                headers=prov_h,
            )
            active_id = active_r.json()["id"]
            draft_id = draft_r.json()["id"]

            # Student creates an inquiry on the active listing.
            inq_r = await client.post(
                "/api/v1/users/me/inquiries",
                json={
                    "listing_id": active_id,
                    "confirm_contact_share": True,
                    "contact_name": "Stud",
                    "contact_phone": "+919876543210",
                    "contact_email": "stud@example.com",
                    "message": "Interested in visiting.",
                },
                headers=stud_h,
            )
            assert inq_r.status_code == 201, inq_r.text
            inq_id = inq_r.json()["id"]

            # Admin disables the provider.
            dis = await client.patch(
                f"/api/v1/admin/users/{prov_tok['user']['id']}/status",
                json={"status": "disabled"},
                headers=admin_h,
            )
            assert dis.status_code == 200, dis.text
            assert dis.json()["status"] == "disabled"

            # Provider's active token & refresh sessions are revoked / blocked.
            assert (await client.get("/api/v1/provider/listings", headers=prov_h)).status_code == 403
            with sf() as db:
                sessions = list(
                    db.scalars(
                        select(AuthSession).where(AuthSession.user_id == uuid.UUID(prov_tok["user"]["id"]))
                    ).all()
                )
                assert sessions and all(s.revoked_at is not None for s in sessions)

                # Active listing became inactive with deactivated_at; draft stayed draft.
                active_row = db.get(PGListing, uuid.UUID(active_id))
                draft_row = db.get(PGListing, uuid.UUID(draft_id))
                assert active_row is not None
                assert active_row.status == ListingStatus.INACTIVE
                assert active_row.deactivated_at is not None
                assert str(active_row.owner_user_id) == prov_tok["user"]["id"]
                assert draft_row is not None
                assert draft_row.status == ListingStatus.DRAFT

                # Inquiry and history preserved.
                inq_row = db.get(ListingInquiry, uuid.UUID(inq_id))
                assert inq_row is not None
                history_rows = list(
                    db.scalars(
                        select(InquiryStatusHistory).where(InquiryStatusHistory.inquiry_id == uuid.UUID(inq_id))
                    ).all()
                )
                assert len(history_rows) == 1

            # Student can still view their inquiry even after listing deactivation.
            stud_inq = await client.get(f"/api/v1/users/me/inquiries/{inq_id}", headers=stud_h)
            assert stud_inq.status_code == 200
            assert stud_inq.json()["listing"]["status"] == "inactive"

            # Re-enabling provider does NOT auto-reactivate old listings.
            reen = await client.patch(
                f"/api/v1/admin/users/{prov_tok['user']['id']}/status",
                json={"status": "active"},
                headers=admin_h,
            )
            assert reen.status_code == 200
            with sf() as db:
                active_row = db.get(PGListing, uuid.UUID(active_id))
                assert active_row is not None
                assert active_row.status == ListingStatus.INACTIVE

    asyncio.run(run())


def test_inquiry_consent_lifecycle_history_and_privacy() -> None:
    async def run() -> None:
        app, sf, _ = _create_env(
            RATE_LIMIT_INQUIRY_CREATE_PER_MINUTE=5,
            RATE_LIMIT_INQUIRY_ACTION_PER_MINUTE=10,
        )
        with sf() as db:
            auth_service.register_provider(db, email="owner@example.com", password=TEST_PASSWORD, full_name="Owner")
            auth_service.register_provider(db, email="other_owner@example.com", password=TEST_PASSWORD, full_name="Other")
            auth_service.register_user(db, email="alice@example.com", password=TEST_PASSWORD, full_name="Alice")
            auth_service.register_user(db, email="bob@example.com", password=TEST_PASSWORD, full_name="Bob")

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://testserver",
        ) as client:
            owner_h = _auth((await _login(client, "owner@example.com"))["access_token"])
            other_h = _auth((await _login(client, "other_owner@example.com"))["access_token"])
            alice_h = _auth((await _login(client, "alice@example.com"))["access_token"])
            bob_h = _auth((await _login(client, "bob@example.com"))["access_token"])

            pg_r = await client.post(
                "/api/v1/provider/listings",
                json={"title": "Indiranagar Loft", "city": "Bengaluru", "room_type": "single"},
                headers=owner_h,
            )
            draft_r = await client.post(
                "/api/v1/provider/listings",
                json={"title": "Draft Loft", "city": "Bengaluru", "room_type": "single", "status": "draft"},
                headers=owner_h,
            )
            pg_id = pg_r.json()["id"]
            draft_id = draft_r.json()["id"]

            # Consent is mandatory.
            no_consent = await client.post(
                "/api/v1/users/me/inquiries",
                json={
                    "listing_id": pg_id,
                    "confirm_contact_share": False,
                    "contact_name": "Alice",
                    "contact_phone": "+919876543210",
                    "contact_email": "alice@example.com",
                },
                headers=alice_h,
            )
            assert no_consent.status_code == 422

            # Message > 1000 chars rejected.
            long_msg = await client.post(
                "/api/v1/users/me/inquiries",
                json={
                    "listing_id": pg_id,
                    "confirm_contact_share": True,
                    "contact_name": "Alice",
                    "contact_phone": "+919876543210",
                    "contact_email": "alice@example.com",
                    "message": "x" * 1001,
                },
                headers=alice_h,
            )
            assert long_msg.status_code == 422

            # Cannot inquire on draft listing.
            draft_inq = await client.post(
                "/api/v1/users/me/inquiries",
                json={
                    "listing_id": draft_id,
                    "confirm_contact_share": True,
                    "contact_name": "Alice",
                    "contact_phone": "+919876543210",
                    "contact_email": "alice@example.com",
                },
                headers=alice_h,
            )
            assert draft_inq.status_code == 404

            # Cannot inquire on own listing.
            self_inq = await client.post(
                "/api/v1/users/me/inquiries",
                json={
                    "listing_id": pg_id,
                    "confirm_contact_share": True,
                    "contact_name": "Owner",
                    "contact_phone": "+919876543210",
                    "contact_email": "owner@example.com",
                },
                headers=owner_h,
            )
            assert self_inq.status_code == 403

            # Valid inquiry succeeds and captures contact snapshot + initial history.
            created = await client.post(
                "/api/v1/users/me/inquiries",
                json={
                    "listing_id": pg_id,
                    "confirm_contact_share": True,
                    "contact_name": "Alice",
                    "contact_phone": "+91 9876543210",
                    "contact_email": "ALICE@Example.com",
                    "message": "Can I visit Saturday?",
                },
                headers=alice_h,
            )
            assert created.status_code == 201, created.text
            inq = created.json()
            inq_id = inq["id"]
            assert inq["status"] == "new"
            assert inq["contact_email"] == "alice@example.com"
            assert len(inq["history"]) == 1
            assert inq["history"][0]["previous_status"] is None
            assert inq["history"][0]["new_status"] == "new"

            # Duplicate active inquiry rejected (409).
            dup = await client.post(
                "/api/v1/users/me/inquiries",
                json={
                    "listing_id": pg_id,
                    "confirm_contact_share": True,
                    "contact_name": "Alice",
                    "contact_phone": "+91 9876543210",
                    "contact_email": "alice@example.com",
                },
                headers=alice_h,
            )
            assert dup.status_code == 409

            # Public listing never leaks student contact data.
            pub_text = (await client.get(f"/api/v1/listings/{pg_id}")).text
            assert "alice@example.com" not in pub_text
            assert "9876543210" not in pub_text

            # Isolation: Bob and Other Provider cannot see Alice's inquiry.
            assert (await client.get(f"/api/v1/users/me/inquiries/{inq_id}", headers=bob_h)).status_code == 404
            assert (await client.post(f"/api/v1/users/me/inquiries/{inq_id}/withdraw", headers=bob_h)).status_code == 404
            assert (await client.get(f"/api/v1/provider/inquiries/{inq_id}", headers=other_h)).status_code == 404
            assert (
                await client.patch(
                    f"/api/v1/provider/inquiries/{inq_id}/status",
                    json={"status": "contacted"},
                    headers=other_h,
                )
            ).status_code == 404
            assert (await client.get("/api/v1/provider/inquiries", headers=other_h)).json()["total"] == 0

            # Provider marks contacted -> closed with history.
            assert (
                await client.patch(
                    f"/api/v1/provider/inquiries/{inq_id}/status",
                    json={"status": "withdrawn"},
                    headers=owner_h,
                )
            ).status_code == 422

            contacted = await client.patch(
                f"/api/v1/provider/inquiries/{inq_id}/status",
                json={"status": "contacted", "note": "Called Alice"},
                headers=owner_h,
            )
            assert contacted.status_code == 200, contacted.text
            assert contacted.json()["status"] == "contacted"

            closed = await client.patch(
                f"/api/v1/provider/inquiries/{inq_id}/status",
                json={"status": "closed", "note": "Room filled"},
                headers=owner_h,
            )
            assert closed.status_code == 200
            assert closed.json()["status"] == "closed"
            assert [h["new_status"] for h in closed.json()["history"]] == ["new", "contacted", "closed"]

            # Terminal state blocks both provider transition and student withdrawal.
            assert (
                await client.patch(
                    f"/api/v1/provider/inquiries/{inq_id}/status",
                    json={"status": "contacted"},
                    headers=owner_h,
                )
            ).status_code == 409
            assert (
                await client.post(f"/api/v1/users/me/inquiries/{inq_id}/withdraw", headers=alice_h)
            ).status_code == 409

            # After terminal status, Alice can submit a fresh inquiry.
            re_inq = await client.post(
                "/api/v1/users/me/inquiries",
                json={
                    "listing_id": pg_id,
                    "confirm_contact_share": True,
                    "contact_name": "Alice",
                    "contact_phone": "+91 9876543210",
                    "contact_email": "alice@example.com",
                    "message": "Checking again.",
                },
                headers=alice_h,
            )
            assert re_inq.status_code == 201, re_inq.text
            re_id = re_inq.json()["id"]
            assert re_id != inq_id

            # Alice withdraws her active inquiry -> provider cannot update withdrawn inquiry.
            wd = await client.post(
                f"/api/v1/users/me/inquiries/{re_id}/withdraw",
                json={"note": "Found another PG"},
                headers=alice_h,
            )
            assert wd.status_code == 200
            assert wd.json()["status"] == "withdrawn"
            assert (
                await client.patch(
                    f"/api/v1/provider/inquiries/{re_id}/status",
                    json={"status": "contacted"},
                    headers=owner_h,
                )
            ).status_code == 409

            # Bob submits an inquiry (confirm multi-student support).
            bob_inq = await client.post(
                "/api/v1/users/me/inquiries",
                json={
                    "listing_id": pg_id,
                    "confirm_contact_share": True,
                    "contact_name": "Bob",
                    "contact_phone": "+91 9988776655",
                    "contact_email": "bob@example.com",
                },
                headers=bob_h,
            )
            assert bob_inq.status_code == 201

            # Provider listing filter works.
            filtered = await client.get(
                f"/api/v1/provider/inquiries?listing_id={pg_id}&status=new",
                headers=owner_h,
            )
            assert filtered.status_code == 200
            assert filtered.json()["total"] == 1
            assert filtered.json()["items"][0]["contact_email"] == "bob@example.com"

            # Rate limit check on inquiry creation (Alice already made 2 valid + 1 dup + 1 draft + 1 no_consent? wait: only route calls count: 1 no_consent(422) + 1 long_msg(422) + 1 draft(404) + 1 created(201) + 1 dup(409) + 1 re_inq(201) = wait 422 happened before route!).
            # Use Bob with fresh limit verification.
            bob_extra1 = await client.post(
                "/api/v1/users/me/inquiries",
                json={
                    "listing_id": pg_id,
                    "confirm_contact_share": True,
                    "contact_name": "Bob",
                    "contact_phone": "+91 9988776655",
                    "contact_email": "bob@example.com",
                },
                headers=bob_h,
            )
            assert bob_extra1.status_code == 409
            for _ in range(3):
                await client.post(
                    "/api/v1/users/me/inquiries",
                    json={
                        "listing_id": pg_id,
                        "confirm_contact_share": True,
                        "contact_name": "Bob",
                        "contact_phone": "+91 9988776655",
                        "contact_email": "bob@example.com",
                    },
                    headers=bob_h,
                )
            rl = await client.post(
                "/api/v1/users/me/inquiries",
                json={
                    "listing_id": pg_id,
                    "confirm_contact_share": True,
                    "contact_name": "Bob",
                    "contact_phone": "+91 9988776655",
                    "contact_email": "bob@example.com",
                },
                headers=bob_h,
            )
            assert rl.status_code == 429
            assert "retry-after" in rl.headers

    asyncio.run(run())


def test_provider_media_ownership_and_upload_body_cap() -> None:
    async def run() -> None:
        # Set MAX_REQUEST_BODY_BYTES low (10 KiB) so we prove MaxRequestBodySizeMiddleware
        # allows provider image uploads up to R2_MAX_UPLOAD_BYTES (5 MiB).
        app, sf, storage = _create_env(MAX_REQUEST_BODY_BYTES=10_240)
        with sf() as db:
            auth_service.register_provider(db, email="m1@example.com", password=TEST_PASSWORD, full_name="Media 1")
            auth_service.register_provider(db, email="m2@example.com", password=TEST_PASSWORD, full_name="Media 2")
            auth_service.register_user(db, email="ms@example.com", password=TEST_PASSWORD, full_name="Student")

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://testserver",
        ) as client:
            m1_h = _auth((await _login(client, "m1@example.com"))["access_token"])
            m2_h = _auth((await _login(client, "m2@example.com"))["access_token"])
            ms_h = _auth((await _login(client, "ms@example.com"))["access_token"])

            pg_r = await client.post(
                "/api/v1/provider/listings",
                json={"title": "Photo PG", "city": "Pune", "room_type": "single"},
                headers=m1_h,
            )
            lid = pg_r.json()["id"]

            # Create a >10 KiB valid PNG to exercise the upload body-cap exemption.
            big_png = _make_image_bytes("PNG", size=(800, 600))
            if len(big_png) <= 10_240:
                big_png = _make_image_bytes("JPEG", size=(900, 600))
                ext, ctype = "jpg", "image/jpeg"
            else:
                ext, ctype = "png", "image/png"
            # Construct noisy PNG if uniform solid image compressed below 10 KiB.
            if len(big_png) <= 10_240:
                import os

                buf = io.BytesIO()
                noise = Image.frombytes("RGB", (600, 400), os.urandom(600 * 400 * 3))
                noise.save(buf, format="PNG")
                big_png = buf.getvalue()
                ext, ctype = "png", "image/png"
            assert len(big_png) > 10_240

            up1 = await client.post(
                f"/api/v1/provider/listings/{lid}/images",
                files={"file": (f"front.{ext}", big_png, ctype)},
                headers=m1_h,
            )
            assert up1.status_code == 201, up1.text
            img1_id = up1.json()["id"]
            assert up1.json()["is_primary"] is True

            small_png = _make_image_bytes("PNG")
            up2 = await client.post(
                f"/api/v1/provider/listings/{lid}/images",
                files={"file": ("room.png", small_png, "image/png")},
                headers=m1_h,
            )
            assert up2.status_code == 201, up2.text
            img2_id = up2.json()["id"]
            assert up2.json()["is_primary"] is False

            # Student blocked (403); Provider 2 isolated (404).
            assert (await client.get(f"/api/v1/provider/listings/{lid}/images", headers=ms_h)).status_code == 403
            assert (await client.get(f"/api/v1/provider/listings/{lid}/images", headers=m2_h)).status_code == 404
            assert (
                await client.post(
                    f"/api/v1/provider/listings/{lid}/images",
                    files={"file": ("x.png", small_png, "image/png")},
                    headers=m2_h,
                )
            ).status_code == 404
            assert (
                await client.patch(
                    f"/api/v1/provider/listings/{lid}/images/{img2_id}",
                    json={"is_primary": True},
                    headers=m2_h,
                )
            ).status_code == 404
            assert (
                await client.delete(
                    f"/api/v1/provider/listings/{lid}/images/{img1_id}",
                    headers=m2_h,
                )
            ).status_code == 404

            # Provider 1 promotes img2 to primary and deletes img1.
            promote = await client.patch(
                f"/api/v1/provider/listings/{lid}/images/{img2_id}",
                json={"is_primary": True, "display_order": 0},
                headers=m1_h,
            )
            assert promote.status_code == 200, promote.text
            assert promote.json()["is_primary"] is True

            deleted = await client.delete(
                f"/api/v1/provider/listings/{lid}/images/{img1_id}",
                headers=m1_h,
            )
            assert deleted.status_code == 200
            assert len(storage.objects) == 1

            # Public gallery reflects only the remaining image.
            pub = await client.get(f"/api/v1/listings/{lid}/images")
            assert pub.status_code == 200
            assert pub.json()["total"] == 1
            assert pub.json()["items"][0]["id"] == img2_id

    asyncio.run(run())


def test_ownerless_listing_rejects_inquiry_but_allows_browse_and_shortlist() -> None:
    async def run() -> None:
        app, sf, _ = _create_env()
        admin = _seed_admin(sf, "ownerless-admin@example.com")
        ownerless = _seed_listing(sf, admin_id=admin.id, title="Legacy Unowned PG")

        with sf() as db:
            auth_service.register_provider(
                db, email="owned-prov@example.com", password=TEST_PASSWORD, full_name="Owned Provider"
            )
            auth_service.register_user(
                db, email="inq-stud@example.com", password=TEST_PASSWORD, full_name="Student"
            )

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://testserver",
        ) as client:
            prov_h = _auth((await _login(client, "owned-prov@example.com"))["access_token"])
            stud_h = _auth((await _login(client, "inq-stud@example.com"))["access_token"])

            # Ownerless active listing remains publicly browsable and readable.
            pub_list = await client.get("/api/v1/listings")
            assert pub_list.status_code == 200
            assert any(item["id"] == str(ownerless.id) for item in pub_list.json()["items"])

            pub_detail = await client.get(f"/api/v1/listings/{ownerless.id}")
            assert pub_detail.status_code == 200
            assert pub_detail.json()["title"] == "Legacy Unowned PG"

            # Ownerless listing remains shortlistable.
            sl_add = await client.post(
                f"/api/v1/users/me/shortlist/{ownerless.id}", headers=stud_h
            )
            assert sl_add.status_code in (200, 201), sl_add.text
            sl_get = await client.get("/api/v1/users/me/shortlist", headers=stud_h)
            assert sl_get.status_code == 200
            assert any(item["listing_id"] == str(ownerless.id) for item in sl_get.json()["items"])

            # Inquiry on ownerless listing is rejected with HTTP 409.
            rej = await client.post(
                "/api/v1/users/me/inquiries",
                json={
                    "listing_id": str(ownerless.id),
                    "confirm_contact_share": True,
                    "contact_name": "Student",
                    "contact_phone": "+919876543210",
                    "contact_email": "inq-stud@example.com",
                    "message": "Hello!",
                },
                headers=stud_h,
            )
            assert rej.status_code == 409, rej.text
            assert "temporarily unavailable" in rej.json()["detail"].lower()

            # Zero inquiry or history rows were persisted.
            with sf() as db:
                assert list(db.scalars(select(ListingInquiry)).all()) == []
                assert list(db.scalars(select(InquiryStatusHistory)).all()) == []

            # Owned active listing still accepts inquiries and transitions normally.
            owned_r = await client.post(
                "/api/v1/provider/listings",
                json={"title": "Owned PG", "city": "Bengaluru", "room_type": "single"},
                headers=prov_h,
            )
            assert owned_r.status_code == 201
            owned_id = owned_r.json()["id"]

            ok_inq = await client.post(
                "/api/v1/users/me/inquiries",
                json={
                    "listing_id": owned_id,
                    "confirm_contact_share": True,
                    "contact_name": "Student",
                    "contact_phone": "+919876543210",
                    "contact_email": "inq-stud@example.com",
                    "message": "Still works!",
                },
                headers=stud_h,
            )
            assert ok_inq.status_code == 201, ok_inq.text
            inq_id = ok_inq.json()["id"]

            contacted = await client.patch(
                f"/api/v1/provider/inquiries/{inq_id}/status",
                json={"status": "contacted"},
                headers=prov_h,
            )
            assert contacted.status_code == 200
            assert contacted.json()["status"] == "contacted"

            withdrawn = await client.post(
                f"/api/v1/users/me/inquiries/{inq_id}/withdraw",
                json={"note": "Changed plans"},
                headers=stud_h,
            )
            assert withdrawn.status_code == 200
            assert withdrawn.json()["status"] == "withdrawn"

    asyncio.run(run())


def test_get_for_provider_for_update_compiles_safe_postgresql_sql() -> None:
    """Ensure FOR UPDATE targets only listing_inquiries on PostgreSQL."""
    from sqlalchemy.dialects import postgresql
    from backend.app.repositories import inquiry_repository

    captured: list[Any] = []

    class _CaptureSession:
        def scalar(self, stmt: Any) -> None:
            captured.append(stmt)
            return None

    for include_history in (False, True):
        captured.clear()
        inquiry_repository.get_for_provider(
            _CaptureSession(),  # type: ignore[arg-type]
            inquiry_id=uuid.uuid4(),
            owner_user_id=uuid.uuid4(),
            for_update=True,
            include_history=include_history,
        )
        assert len(captured) == 1
        sql = str(captured[0].compile(dialect=postgresql.dialect()))
        assert "FOR UPDATE OF listing_inquiries" in sql
        assert sql.rstrip().endswith("FOR UPDATE OF listing_inquiries")
        assert "FOR UPDATE OF pg_listings" not in sql
        assert "LEFT OUTER JOIN pg_listings" in sql
        assert "pg_listings.owner_user_id" in sql


def test_provider_status_transitions_terminal_guards_and_isolation() -> None:
    """Verify full provider inquiry transition matrix, history, and 404 isolation."""

    async def run() -> None:
        app, sf, _ = _create_env(
            RATE_LIMIT_INQUIRY_CREATE_PER_MINUTE=20,
            RATE_LIMIT_INQUIRY_ACTION_PER_MINUTE=20,
        )
        with sf() as db:
            auth_service.register_provider(
                db, email="matrix-owner@example.com", password=TEST_PASSWORD, full_name="Matrix Owner"
            )
            auth_service.register_provider(
                db, email="matrix-other@example.com", password=TEST_PASSWORD, full_name="Matrix Other"
            )
            auth_service.register_user(
                db, email="m-s1@example.com", password=TEST_PASSWORD, full_name="Student 1"
            )
            auth_service.register_user(
                db, email="m-s2@example.com", password=TEST_PASSWORD, full_name="Student 2"
            )
            auth_service.register_user(
                db, email="m-s3@example.com", password=TEST_PASSWORD, full_name="Student 3"
            )

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://testserver",
        ) as client:
            owner_h = _auth((await _login(client, "matrix-owner@example.com"))["access_token"])
            other_h = _auth((await _login(client, "matrix-other@example.com"))["access_token"])
            s1_h = _auth((await _login(client, "m-s1@example.com"))["access_token"])
            s2_h = _auth((await _login(client, "m-s2@example.com"))["access_token"])
            s3_h = _auth((await _login(client, "m-s3@example.com"))["access_token"])

            pg_r = await client.post(
                "/api/v1/provider/listings",
                json={"title": "Matrix PG", "city": "Bengaluru", "room_type": "single"},
                headers=owner_h,
            )
            assert pg_r.status_code == 201
            pg_id = pg_r.json()["id"]

            async def _submit(headers: dict[str, str], email: str) -> str:
                r = await client.post(
                    "/api/v1/users/me/inquiries",
                    json={
                        "listing_id": pg_id,
                        "confirm_contact_share": True,
                        "contact_name": "Student",
                        "contact_phone": "+919876543210",
                        "contact_email": email,
                    },
                    headers=headers,
                )
                assert r.status_code == 201, r.text
                return r.json()["id"]

            inq1 = await _submit(s1_h, "m-s1@example.com")
            inq2 = await _submit(s2_h, "m-s2@example.com")
            inq3 = await _submit(s3_h, "m-s3@example.com")

            # Cross-provider access and status change remain 404.
            assert (
                await client.patch(
                    f"/api/v1/provider/inquiries/{inq1}/status",
                    json={"status": "contacted"},
                    headers=other_h,
                )
            ).status_code == 404

            # inq1: new -> contacted -> closed, then reject closed -> contacted / closed -> new.
            r1 = await client.patch(
                f"/api/v1/provider/inquiries/{inq1}/status",
                json={"status": "contacted", "note": "Called student"},
                headers=owner_h,
            )
            assert r1.status_code == 200, r1.text
            assert r1.json()["status"] == "contacted"

            r2 = await client.patch(
                f"/api/v1/provider/inquiries/{inq1}/status",
                json={"status": "closed", "note": "Completed follow-up"},
                headers=owner_h,
            )
            assert r2.status_code == 200, r2.text
            assert r2.json()["status"] == "closed"
            assert [
                (h["previous_status"], h["new_status"]) for h in r2.json()["history"]
            ] == [(None, "new"), ("new", "contacted"), ("contacted", "closed")]

            assert (
                await client.patch(
                    f"/api/v1/provider/inquiries/{inq1}/status",
                    json={"status": "contacted"},
                    headers=owner_h,
                )
            ).status_code == 409
            assert (
                await client.patch(
                    f"/api/v1/provider/inquiries/{inq1}/status",
                    json={"status": "new"},
                    headers=owner_h,
                )
            ).status_code == 422

            # inq2: new -> closed directly, verify history & terminal guard.
            r3 = await client.patch(
                f"/api/v1/provider/inquiries/{inq2}/status",
                json={"status": "closed", "note": "No longer available"},
                headers=owner_h,
            )
            assert r3.status_code == 200, r3.text
            assert r3.json()["status"] == "closed"
            assert [
                (h["previous_status"], h["new_status"]) for h in r3.json()["history"]
            ] == [(None, "new"), ("new", "closed")]
            assert (
                await client.patch(
                    f"/api/v1/provider/inquiries/{inq2}/status",
                    json={"status": "contacted"},
                    headers=owner_h,
                )
            ).status_code == 409

            # inq3: student withdraws -> provider cannot mark contacted or closed.
            wd = await client.post(
                f"/api/v1/users/me/inquiries/{inq3}/withdraw",
                json={"note": "Changed plans"},
                headers=s3_h,
            )
            assert wd.status_code == 200, wd.text
            assert (
                await client.patch(
                    f"/api/v1/provider/inquiries/{inq3}/status",
                    json={"status": "contacted"},
                    headers=owner_h,
                )
            ).status_code == 409
            assert (
                await client.patch(
                    f"/api/v1/provider/inquiries/{inq3}/status",
                    json={"status": "closed"},
                    headers=owner_h,
                )
            ).status_code == 409

    asyncio.run(run())


def test_get_for_user_for_update_compiles_safe_postgresql_sql() -> None:
    """Ensure student FOR UPDATE locks only listing_inquiries on PostgreSQL."""
    from sqlalchemy.dialects import postgresql
    from backend.app.repositories import inquiry_repository

    captured: list[Any] = []

    class _CaptureSession:
        def scalar(self, stmt: Any) -> None:
            captured.append(stmt)
            return None

    for include_history in (False, True):
        captured.clear()
        inquiry_repository.get_for_user(
            _CaptureSession(),  # type: ignore[arg-type]
            inquiry_id=uuid.uuid4(),
            user_id=uuid.uuid4(),
            for_update=True,
            include_history=include_history,
        )
        assert len(captured) == 1
        sql = str(captured[0].compile(dialect=postgresql.dialect()))
        assert "FOR UPDATE OF listing_inquiries" in sql
        assert sql.rstrip().endswith("FOR UPDATE OF listing_inquiries")
        assert "FOR UPDATE OF pg_listings" not in sql
        assert "LEFT OUTER JOIN pg_listings" in sql
        assert "listing_inquiries.user_id" in sql


def test_student_withdrawal_matrix_isolation_and_history() -> None:
    """Verify student withdrawal from new/contacted, isolation, terminal guards, and history."""

    async def run() -> None:
        app, sf, _ = _create_env(
            RATE_LIMIT_INQUIRY_CREATE_PER_MINUTE=20,
            RATE_LIMIT_INQUIRY_ACTION_PER_MINUTE=20,
        )
        with sf() as db:
            auth_service.register_provider(
                db, email="wd-owner@example.com", password=TEST_PASSWORD, full_name="WD Owner"
            )
            auth_service.register_user(
                db, email="wd-s1@example.com", password=TEST_PASSWORD, full_name="WD Student 1"
            )
            auth_service.register_user(
                db, email="wd-s2@example.com", password=TEST_PASSWORD, full_name="WD Student 2"
            )
            auth_service.register_user(
                db, email="wd-s3@example.com", password=TEST_PASSWORD, full_name="WD Student 3"
            )

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://testserver",
        ) as client:
            owner_h = _auth((await _login(client, "wd-owner@example.com"))["access_token"])
            s1_h = _auth((await _login(client, "wd-s1@example.com"))["access_token"])
            s2_h = _auth((await _login(client, "wd-s2@example.com"))["access_token"])
            s3_h = _auth((await _login(client, "wd-s3@example.com"))["access_token"])

            pg_r = await client.post(
                "/api/v1/provider/listings",
                json={"title": "Withdraw Test PG", "city": "Bengaluru", "room_type": "single"},
                headers=owner_h,
            )
            assert pg_r.status_code == 201
            pg_id = pg_r.json()["id"]

            async def _submit(headers: dict[str, str], email: str) -> str:
                r = await client.post(
                    "/api/v1/users/me/inquiries",
                    json={
                        "listing_id": pg_id,
                        "confirm_contact_share": True,
                        "contact_name": "Student",
                        "contact_phone": "+919876543210",
                        "contact_email": email,
                    },
                    headers=headers,
                )
                assert r.status_code == 201, r.text
                return r.json()["id"]

            inq_new = await _submit(s1_h, "wd-s1@example.com")
            inq_contacted = await _submit(s2_h, "wd-s2@example.com")
            inq_closed = await _submit(s3_h, "wd-s3@example.com")

            # Another student cannot withdraw someone else's inquiry (404).
            cross = await client.post(
                f"/api/v1/users/me/inquiries/{inq_new}/withdraw",
                headers=s2_h,
            )
            assert cross.status_code == 404

            # Missing inquiry ID returns 404.
            missing = await client.post(
                f"/api/v1/users/me/inquiries/{uuid.uuid4()}/withdraw",
                headers=s1_h,
            )
            assert missing.status_code == 404

            # Withdraw from `new`: succeeds, preserves eager-loaded listing, records history.
            wd_new = await client.post(
                f"/api/v1/users/me/inquiries/{inq_new}/withdraw",
                json={"note": "Found closer PG"},
                headers=s1_h,
            )
            assert wd_new.status_code == 200, wd_new.text
            assert wd_new.json()["status"] == "withdrawn"
            assert wd_new.json()["listing"]["id"] == pg_id
            assert wd_new.json()["listing"]["title"] == "Withdraw Test PG"
            assert [
                (h["previous_status"], h["new_status"]) for h in wd_new.json()["history"]
            ] == [(None, "new"), ("new", "withdrawn")]
            assert wd_new.json()["history"][-1]["note"] == "Found closer PG"

            # Re-withdrawing already withdrawn inquiry is rejected (409).
            assert (
                await client.post(
                    f"/api/v1/users/me/inquiries/{inq_new}/withdraw",
                    headers=s1_h,
                )
            ).status_code == 409

            # Withdraw from `contacted`: succeeds with full history and listing.
            c_res = await client.patch(
                f"/api/v1/provider/inquiries/{inq_contacted}/status",
                json={"status": "contacted"},
                headers=owner_h,
            )
            assert c_res.status_code == 200
            wd_contacted = await client.post(
                f"/api/v1/users/me/inquiries/{inq_contacted}/withdraw",
                json={"note": "Delaying move"},
                headers=s2_h,
            )
            assert wd_contacted.status_code == 200, wd_contacted.text
            assert wd_contacted.json()["status"] == "withdrawn"
            assert wd_contacted.json()["listing"]["id"] == pg_id
            assert [
                (h["previous_status"], h["new_status"]) for h in wd_contacted.json()["history"]
            ] == [(None, "new"), ("new", "contacted"), ("contacted", "withdrawn")]

            # Withdrawing a closed inquiry is rejected (409).
            cl_res = await client.patch(
                f"/api/v1/provider/inquiries/{inq_closed}/status",
                json={"status": "closed"},
                headers=owner_h,
            )
            assert cl_res.status_code == 200
            assert (
                await client.post(
                    f"/api/v1/users/me/inquiries/{inq_closed}/withdraw",
                    headers=s3_h,
                )
            ).status_code == 409

    asyncio.run(run())

