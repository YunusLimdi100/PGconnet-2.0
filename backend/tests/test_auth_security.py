"""Phase 6.2 security test suite for PGConnect 3.0 authentication & authorization.

All tests run against isolated temporary SQLite databases with test settings.
Never touches backend/pgconnect.db or any hosted PostgreSQL database.
"""

from __future__ import annotations

import asyncio
import threading
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx
import jwt
import pytest
from fastapi import Depends
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.api.deps import require_active_user, require_admin
from backend.app.core.config import Settings
from backend.app.db.base import Base
from backend.app.db.session import get_db
from backend.app.main import create_app
from backend.app.models.auth_session import AuthSession
from backend.app.models.user import User, UserRole, UserStatus
from backend.app.repositories import user_repository
from backend.app.services import auth_service
from backend.app.services.auth_service import RefreshTokenReuseError
from backend.app.services.password_service import (
    hash_password,
    validate_password_strength,
    verify_password,
)
from backend.app.services.token_service import (
    TokenError,
    create_access_token,
    decode_access_token,
    hash_refresh_token,
)

TEST_JWT_SECRET = "t" * 48
TEST_PASSWORD = "StrongPassword123!"
TEST_ALLOWED_ORIGIN = "http://localhost:5173"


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
        REFRESH_TOKEN_COOKIE_NAME="pgconnect_refresh_token",
        REFRESH_TOKEN_COOKIE_PATH="/api/v1/auth",
        REFRESH_TOKEN_COOKIE_SAMESITE="lax",
        REFRESH_TOKEN_COOKIE_SECURE=False,
        CSRF_COOKIE_NAME="pgconnect_csrf_token",
        CSRF_HEADER_NAME="X-CSRF-Token",
        ALLOWED_ORIGINS=TEST_ALLOWED_ORIGIN,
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


def _create_isolated_env(**setting_overrides: Any):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )
    _enable_sqlite_fks(engine)
    Base.metadata.create_all(engine)
    testing_session_factory = sessionmaker(
        bind=engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
        class_=Session,
    )
    settings = _make_settings(**setting_overrides)
    app = create_app(settings)

    def _override_get_db():
        session = testing_session_factory()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = _override_get_db

    # Mount minimal protected test probes for authorization dependency verification.
    @app.get("/api/v1/test/active")
    def _active_probe(user: User = Depends(require_active_user)):
        return {"user_id": str(user.id), "role": user.role.value}

    @app.get("/api/v1/test/admin")
    def _admin_probe(admin: User = Depends(require_admin)):
        return {"admin_id": str(admin.id), "role": admin.role.value}

    return app, settings, testing_session_factory, engine


def _client_request(
    app,
    method: str,
    path: str,
    *,
    json: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
    cookies: dict[str, str] | None = None,
) -> httpx.Response:
    async def _run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport,
            base_url="http://testserver",
            cookies=cookies,
        ) as client:
            return await client.request(method, path, json=json, headers=headers)

    return asyncio.run(_run())


def _register_and_login(
    app,
    email: str = "student@example.com",
    password: str = TEST_PASSWORD,
    full_name: str = "Test Student",
) -> tuple[httpx.Response, httpx.Response]:
    reg = _client_request(
        app,
        "POST",
        "/api/v1/auth/register",
        json={"email": email, "password": password, "full_name": full_name},
    )
    login = _client_request(
        app,
        "POST",
        "/api/v1/auth/login",
        json={"email": email, "password": password},
    )
    return reg, login


def _auth_cookies_and_headers(
    login_resp: httpx.Response,
    settings: Settings,
) -> tuple[dict[str, str], dict[str, str]]:
    refresh_cookie = login_resp.cookies.get(settings.REFRESH_TOKEN_COOKIE_NAME)
    csrf_cookie = login_resp.cookies.get(settings.CSRF_COOKIE_NAME)
    csrf_body = login_resp.json()["csrf_token"]
    assert refresh_cookie
    assert csrf_cookie == csrf_body
    cookies = {
        settings.REFRESH_TOKEN_COOKIE_NAME: refresh_cookie,
        settings.CSRF_COOKIE_NAME: csrf_cookie,
    }
    headers = {settings.CSRF_HEADER_NAME: csrf_body}
    return cookies, headers


@pytest.fixture()
def auth_env():
    app, settings, session_factory, engine = _create_isolated_env()
    try:
        yield app, settings, session_factory
    finally:
        engine.dispose()


# ---------------------------------------------------------------------------
# 1. Registration security tests
# ---------------------------------------------------------------------------


def test_register_valid_user_normalizes_email_and_hides_password(auth_env) -> None:
    app, _settings, session_factory = auth_env
    resp = _client_request(
        app,
        "POST",
        "/api/v1/auth/register",
        json={
            "email": "  Alice.Student@Example.COM ",
            "password": TEST_PASSWORD,
            "full_name": "  Alice Student  ",
        },
    )
    assert resp.status_code == 201
    data = resp.json()
    assert data["email"] == "alice.student@example.com"
    assert data["full_name"] == "Alice Student"
    assert data["role"] == "user"
    assert data["status"] == "active"
    assert data["is_email_verified"] is False
    assert "hashed_password" not in data
    assert "password" not in data
    uuid.UUID(data["id"])

    with session_factory() as db:
        stored = user_repository.get_by_email(db, "ALICE.STUDENT@example.com")
        assert stored is not None
        assert stored.hashed_password != TEST_PASSWORD
        assert stored.hashed_password.startswith("$argon2id$")
        assert stored.hashed_password not in repr(stored)


def test_register_rejects_duplicate_and_case_variant_email(auth_env) -> None:
    app, _settings, _sf = auth_env
    first = _client_request(
        app,
        "POST",
        "/api/v1/auth/register",
        json={"email": "bob@example.com", "password": TEST_PASSWORD, "full_name": "Bob"},
    )
    assert first.status_code == 201

    dup_exact = _client_request(
        app,
        "POST",
        "/api/v1/auth/register",
        json={"email": "bob@example.com", "password": TEST_PASSWORD, "full_name": "Bob"},
    )
    dup_case = _client_request(
        app,
        "POST",
        "/api/v1/auth/register",
        json={"email": "BOB@Example.COM", "password": TEST_PASSWORD, "full_name": "Bob"},
    )
    assert dup_exact.status_code == 409
    assert dup_case.status_code == 409


def test_register_rejects_invalid_email_and_weak_passwords(auth_env) -> None:
    app, _settings, _sf = auth_env
    bad_email = _client_request(
        app,
        "POST",
        "/api/v1/auth/register",
        json={"email": "not-an-email", "password": TEST_PASSWORD, "full_name": "User"},
    )
    assert bad_email.status_code == 422

    weak_passwords = [
        "Short1",
        "onlyletters",
        "1234567890",
        "password123",
        "user1234" + "x" * 130,
        "weakuser@example.com",
    ]
    for weak in weak_passwords:
        resp = _client_request(
            app,
            "POST",
            "/api/v1/auth/register",
            json={
                "email": "weakuser@example.com",
                "password": weak,
                "full_name": "Weak",
            },
        )
        assert resp.status_code == 422, f"Expected 422 for weak password {weak!r}"


def test_register_blocks_admin_role_injection(auth_env) -> None:
    app, _settings, session_factory = auth_env
    resp = _client_request(
        app,
        "POST",
        "/api/v1/auth/register",
        json={
            "email": "attacker@example.com",
            "password": TEST_PASSWORD,
            "full_name": "Attacker",
            "role": "admin",
        },
    )
    assert resp.status_code == 422

    with session_factory() as db:
        assert user_repository.get_by_email(db, "attacker@example.com") is None


# ---------------------------------------------------------------------------
# 2. Password security (Argon2id & >72-byte passwords)
# ---------------------------------------------------------------------------


def test_argon2id_hashing_and_long_password_distinctness() -> None:
    base_72 = "A" * 71 + "1"
    pw_a = base_72 + "-suffix-ALPHA"
    pw_b = base_72 + "-suffix-BETA"

    validate_password_strength(pw_a)
    hashed = hash_password(pw_a)
    assert hashed.startswith("$argon2id$")
    assert pw_a not in hashed
    assert verify_password(pw_a, hashed) is True
    # Would falsely match under bcrypt's 72-byte truncation; Argon2id distinguishes them.
    assert verify_password(pw_b, hashed) is False
    assert verify_password("wrong", hashed) is False


# ---------------------------------------------------------------------------
# 3. Login security tests
# ---------------------------------------------------------------------------


def test_login_success_sets_cookies_updates_last_login_and_hides_hashes(auth_env) -> None:
    app, settings, session_factory = auth_env
    reg, login = _register_and_login(app)
    assert reg.status_code == 201
    assert login.status_code == 200

    body = login.json()
    assert body["token_type"] == "bearer"
    assert body["expires_in"] == settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60
    assert body["access_token"]
    assert body["csrf_token"]
    assert "hashed_password" not in body["user"]
    assert body["user"]["last_login_at"] is not None

    # Access token must not carry an authoritative role claim.
    claims = jwt.decode(
        body["access_token"],
        options={"verify_signature": False},
    )
    assert "role" not in claims
    assert claims["type"] == "access"
    assert claims["iss"] == settings.JWT_ISSUER
    assert claims["aud"] == settings.JWT_AUDIENCE

    # Verify raw refresh token is never stored in DB.
    set_cookie_headers = login.headers.get_list("set-cookie")
    refresh_cookie_header = next(
        h for h in set_cookie_headers if h.startswith(f"{settings.REFRESH_TOKEN_COOKIE_NAME}=")
    )
    assert "httponly" in refresh_cookie_header.lower()
    raw_refresh = login.cookies.get(settings.REFRESH_TOKEN_COOKIE_NAME)
    assert raw_refresh

    with session_factory() as db:
        session = db.scalar(select(AuthSession))
        assert session is not None
        assert session.refresh_token_hash != raw_refresh
        assert session.refresh_token_hash == hash_refresh_token(raw_refresh)


def test_login_generic_errors_for_wrong_password_and_unknown_email(auth_env) -> None:
    app, _settings, _sf = auth_env
    _register_and_login(app, email="real@example.com")

    wrong_pw = _client_request(
        app,
        "POST",
        "/api/v1/auth/login",
        json={"email": "real@example.com", "password": "WrongPassword999"},
    )
    unknown = _client_request(
        app,
        "POST",
        "/api/v1/auth/login",
        json={"email": "ghost@example.com", "password": "WrongPassword999"},
    )
    assert wrong_pw.status_code == 401
    assert unknown.status_code == 401
    assert wrong_pw.json() == unknown.json()


def test_login_rejects_disabled_user_without_status_oracle(auth_env) -> None:
    app, _settings, session_factory = auth_env
    reg, _ = _register_and_login(app, email="disabled@example.com")
    user_id = uuid.UUID(reg.json()["id"])

    with session_factory() as db:
        user = user_repository.get_by_id(db, user_id)
        assert user is not None
        user.status = UserStatus.DISABLED
        db.commit()

    wrong_pw = _client_request(
        app,
        "POST",
        "/api/v1/auth/login",
        json={"email": "disabled@example.com", "password": "WrongPassword999"},
    )
    assert wrong_pw.status_code == 401
    assert wrong_pw.json()["detail"] == "Invalid email or password."

    right_pw = _client_request(
        app,
        "POST",
        "/api/v1/auth/login",
        json={"email": "disabled@example.com", "password": TEST_PASSWORD},
    )
    assert right_pw.status_code == 403


# ---------------------------------------------------------------------------
# 4. JWT validation tests
# ---------------------------------------------------------------------------


def test_jwt_validation_rejects_invalid_tokens() -> None:
    settings = _make_settings()
    user_id = uuid.uuid4()
    valid_token, payload = create_access_token(user_id=user_id, settings=settings)

    parsed = decode_access_token(valid_token, settings=settings)
    assert parsed.sub == user_id
    assert parsed.token_type == "access"
    assert "role" not in payload

    now = datetime.now(timezone.utc)
    # Expired token.
    expired_token, _ = create_access_token(
        user_id=user_id,
        settings=settings,
        now=now - timedelta(minutes=30),
    )
    with pytest.raises(TokenError):
        decode_access_token(expired_token, settings=settings)

    # Forged signature.
    forged = jwt.encode(payload, "wrong-secret-" + "x" * 40, algorithm="HS256")
    with pytest.raises(TokenError):
        decode_access_token(forged, settings=settings)

    # Wrong algorithm (HS384 when server expects HS256).
    wrong_alg = jwt.encode(payload, TEST_JWT_SECRET, algorithm="HS384")
    with pytest.raises(TokenError):
        decode_access_token(wrong_alg, settings=settings)

    # Wrong issuer.
    wrong_iss = jwt.encode({**payload, "iss": "other-issuer"}, TEST_JWT_SECRET, algorithm="HS256")
    with pytest.raises(TokenError):
        decode_access_token(wrong_iss, settings=settings)

    # Wrong audience.
    wrong_aud = jwt.encode({**payload, "aud": "other-audience"}, TEST_JWT_SECRET, algorithm="HS256")
    with pytest.raises(TokenError):
        decode_access_token(wrong_aud, settings=settings)

    # Invalid token type.
    wrong_type = jwt.encode({**payload, "type": "refresh"}, TEST_JWT_SECRET, algorithm="HS256")
    with pytest.raises(TokenError):
        decode_access_token(wrong_type, settings=settings)


# ---------------------------------------------------------------------------
# 5. Authorization tests (DB as authoritative source of truth)
# ---------------------------------------------------------------------------


def test_authorization_dependencies_enforce_db_state(auth_env) -> None:
    app, settings, session_factory = auth_env
    # Unauthenticated request.
    assert _client_request(app, "GET", "/api/v1/auth/me").status_code == 401
    assert _client_request(app, "GET", "/api/v1/test/admin").status_code == 401

    reg, login = _register_and_login(app, email="member@example.com")
    user_id = uuid.UUID(reg.json()["id"])
    token = login.json()["access_token"]
    auth_header = {"Authorization": f"Bearer {token}"}

    # Active ordinary user can access /me and /active, denied /admin.
    me = _client_request(app, "GET", "/api/v1/auth/me", headers=auth_header)
    assert me.status_code == 200
    assert "hashed_password" not in me.json()
    assert _client_request(app, "GET", "/api/v1/test/active", headers=auth_header).status_code == 200
    assert _client_request(app, "GET", "/api/v1/test/admin", headers=auth_header).status_code == 403

    # Even a validly signed JWT containing a spoofed role='admin' claim must be denied.
    spoofed_payload = {
        "sub": str(user_id),
        "jti": str(uuid.uuid4()),
        "type": "access",
        "iat": int(datetime.now(timezone.utc).timestamp()),
        "exp": int((datetime.now(timezone.utc) + timedelta(minutes=15)).timestamp()),
        "iss": settings.JWT_ISSUER,
        "aud": settings.JWT_AUDIENCE,
        "role": "admin",
    }
    spoofed_token = jwt.encode(spoofed_payload, TEST_JWT_SECRET, algorithm="HS256")
    assert (
        _client_request(
            app,
            "GET",
            "/api/v1/test/admin",
            headers={"Authorization": f"Bearer {spoofed_token}"},
        ).status_code
        == 403
    )

    # Promote to admin -> same token gains access via DB lookup.
    with session_factory() as db:
        user = user_repository.get_by_id(db, user_id)
        assert user is not None
        user.role = UserRole.ADMIN
        db.commit()
    assert _client_request(app, "GET", "/api/v1/test/admin", headers=auth_header).status_code == 200

    # Demote admin -> SAME unexpired JWT immediately loses admin access.
    with session_factory() as db:
        user = user_repository.get_by_id(db, user_id)
        assert user is not None
        user.role = UserRole.USER
        db.commit()
    assert _client_request(app, "GET", "/api/v1/test/admin", headers=auth_header).status_code == 403

    # Disable user -> SAME unexpired JWT immediately rejected.
    with session_factory() as db:
        user = user_repository.get_by_id(db, user_id)
        assert user is not None
        user.status = UserStatus.DISABLED
        db.commit()
    assert _client_request(app, "GET", "/api/v1/auth/me", headers=auth_header).status_code == 403

    # Delete user -> SAME unexpired JWT immediately rejected with 401.
    with session_factory() as db:
        user = user_repository.get_by_id(db, user_id)
        assert user is not None
        db.delete(user)
        db.commit()
    assert _client_request(app, "GET", "/api/v1/auth/me", headers=auth_header).status_code == 401


# ---------------------------------------------------------------------------
# 6. Refresh-token rotation, reuse detection, CSRF, logout, concurrency
# ---------------------------------------------------------------------------


def test_refresh_rotation_reuse_detection_and_csrf(auth_env) -> None:
    app, settings, _sf = auth_env
    _, login = _register_and_login(app, email="rotate@example.com")
    cookies_1, csrf_headers_1 = _auth_cookies_and_headers(login, settings)

    # Missing CSRF header -> 403.
    no_csrf = _client_request(app, "POST", "/api/v1/auth/refresh", cookies=cookies_1)
    assert no_csrf.status_code == 403

    # Disallowed Origin -> 403.
    bad_origin = _client_request(
        app,
        "POST",
        "/api/v1/auth/refresh",
        cookies=cookies_1,
        headers={**csrf_headers_1, "Origin": "https://evil.example.com"},
    )
    assert bad_origin.status_code == 403

    # Valid refresh rotates token.
    refreshed = _client_request(
        app,
        "POST",
        "/api/v1/auth/refresh",
        cookies=cookies_1,
        headers={**csrf_headers_1, "Origin": TEST_ALLOWED_ORIGIN},
    )
    assert refreshed.status_code == 200
    cookies_2, csrf_headers_2 = _auth_cookies_and_headers(refreshed, settings)
    assert (
        cookies_2[settings.REFRESH_TOKEN_COOKIE_NAME]
        != cookies_1[settings.REFRESH_TOKEN_COOKIE_NAME]
    )

    # Replaying old rotated token triggers reuse detection and revokes the whole family.
    reused = _client_request(
        app,
        "POST",
        "/api/v1/auth/refresh",
        cookies=cookies_1,
        headers=csrf_headers_1,
    )
    assert reused.status_code == 401
    assert "reuse" in reused.json()["detail"].lower()

    # The newer token in the SAME family must now also be rejected.
    after_reuse = _client_request(
        app,
        "POST",
        "/api/v1/auth/refresh",
        cookies=cookies_2,
        headers=csrf_headers_2,
    )
    assert after_reuse.status_code == 401


def test_refresh_rejects_expired_token_and_logout_revokes_session(auth_env) -> None:
    app, settings, session_factory = auth_env
    _, login = _register_and_login(app, email="logout@example.com")
    cookies, csrf_headers = _auth_cookies_and_headers(login, settings)

    # Logout revokes session and clears cookies.
    logout = _client_request(
        app,
        "POST",
        "/api/v1/auth/logout",
        cookies=cookies,
        headers=csrf_headers,
    )
    assert logout.status_code == 200
    cleared_headers = " ".join(logout.headers.get_list("set-cookie")).lower()
    assert settings.REFRESH_TOKEN_COOKIE_NAME in cleared_headers
    assert "max-age=0" in cleared_headers

    # Reusing revoked token after logout fails.
    after_logout = _client_request(
        app,
        "POST",
        "/api/v1/auth/refresh",
        cookies=cookies,
        headers=csrf_headers,
    )
    assert after_logout.status_code == 401

    # Fresh login, manually expire session in DB -> refresh fails.
    login_2 = _client_request(
        app,
        "POST",
        "/api/v1/auth/login",
        json={"email": "logout@example.com", "password": TEST_PASSWORD},
    )
    cookies_2, csrf_headers_2 = _auth_cookies_and_headers(login_2, settings)
    token_hash = hash_refresh_token(cookies_2[settings.REFRESH_TOKEN_COOKIE_NAME])
    with session_factory() as db:
        sess = db.scalar(
            select(AuthSession).where(AuthSession.refresh_token_hash == token_hash)
        )
        assert sess is not None
        sess.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()

    expired_resp = _client_request(
        app,
        "POST",
        "/api/v1/auth/refresh",
        cookies=cookies_2,
        headers=csrf_headers_2,
    )
    assert expired_resp.status_code == 401


def test_concurrent_refresh_allows_only_one_winner(tmp_path: Path) -> None:
    db_file = tmp_path / "concurrent_auth.db"
    engine = create_engine(
        f"sqlite:///{db_file.as_posix()}",
        connect_args={"check_same_thread": False, "timeout": 10},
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
    settings = _make_settings(DATABASE_URL=f"sqlite:///{db_file.as_posix()}")

    try:
        with session_factory() as db:
            auth_service.register_user(
                db,
                email="race@example.com",
                password=TEST_PASSWORD,
                full_name="Race User",
            )
            initial = auth_service.login_user(
                db,
                email="race@example.com",
                password=TEST_PASSWORD,
                settings=settings,
            )
            shared_token = initial.refresh_token

        barrier = threading.Barrier(2)
        outcomes: list[str] = []
        lock = threading.Lock()

        def _worker() -> None:
            with session_factory() as db:
                barrier.wait()
                try:
                    auth_service.rotate_refresh_session(
                        db,
                        raw_refresh_token=shared_token,
                        settings=settings,
                    )
                    outcome = "ok"
                except RefreshTokenReuseError:
                    outcome = "reuse"
                except Exception as exc:  # pragma: no cover - debug safety
                    outcome = f"unexpected:{type(exc).__name__}:{exc}"
                with lock:
                    outcomes.append(outcome)

        t1 = threading.Thread(target=_worker)
        t2 = threading.Thread(target=_worker)
        t1.start()
        t2.start()
        t1.join(timeout=10)
        t2.join(timeout=10)

        assert sorted(outcomes) == ["ok", "reuse"], f"Unexpected outcomes: {outcomes}"
    finally:
        engine.dispose()


def test_csrf_and_refresh_cookie_attributes_and_guards(auth_env) -> None:
    app, settings, _sf = auth_env
    _, login = _register_and_login(app, email="cookies@example.com")
    assert login.status_code == 200

    set_cookies = login.headers.get_list("set-cookie")
    refresh_hdr = next(
        h for h in set_cookies if h.startswith(f"{settings.REFRESH_TOKEN_COOKIE_NAME}=")
    )
    csrf_hdr = next(
        h for h in set_cookies if h.startswith(f"{settings.CSRF_COOKIE_NAME}=")
    )

    # Refresh cookie remains HttpOnly and scoped to /api/v1/auth.
    assert "httponly" in refresh_hdr.lower()
    assert f"path={settings.REFRESH_TOKEN_COOKIE_PATH}".lower() in refresh_hdr.lower()

    # CSRF cookie is readable at root path `/` (not HttpOnly).
    assert "httponly" not in csrf_hdr.lower()
    assert "path=/" in csrf_hdr.lower()
    assert "path=/api/v1/auth" not in csrf_hdr.lower()

    cookies, valid_csrf_headers = _auth_cookies_and_headers(login, settings)

    # Refresh rejects missing and invalid CSRF tokens.
    assert (
        _client_request(app, "POST", "/api/v1/auth/refresh", cookies=cookies).status_code
        == 403
    )
    assert (
        _client_request(
            app,
            "POST",
            "/api/v1/auth/refresh",
            cookies=cookies,
            headers={settings.CSRF_HEADER_NAME: "wrong-csrf-token"},
        ).status_code
        == 403
    )

    # Logout rejects missing and invalid CSRF tokens.
    assert (
        _client_request(app, "POST", "/api/v1/auth/logout", cookies=cookies).status_code
        == 403
    )
    assert (
        _client_request(
            app,
            "POST",
            "/api/v1/auth/logout",
            cookies=cookies,
            headers={settings.CSRF_HEADER_NAME: "wrong-csrf-token"},
        ).status_code
        == 403
    )

    # Valid logout clears both cookies with matching Path attributes.
    logout = _client_request(
        app,
        "POST",
        "/api/v1/auth/logout",
        cookies=cookies,
        headers=valid_csrf_headers,
    )
    assert logout.status_code == 200
    cleared = logout.headers.get_list("set-cookie")
    cleared_refresh = next(
        h for h in cleared if h.startswith(f"{settings.REFRESH_TOKEN_COOKIE_NAME}=")
    )
    cleared_csrf = next(
        h for h in cleared if h.startswith(f"{settings.CSRF_COOKIE_NAME}=")
    )
    assert "max-age=0" in cleared_refresh.lower()
    assert f"path={settings.REFRESH_TOKEN_COOKIE_PATH}".lower() in cleared_refresh.lower()
    assert "max-age=0" in cleared_csrf.lower()
    assert "path=/" in cleared_csrf.lower()
    assert "path=/api/v1/auth" not in cleared_csrf.lower()

