"""Isolated tests for backend.scripts.create_admin CLI provisioning."""

from __future__ import annotations

import builtins
import getpass

import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.db.base import Base
from backend.app.models.user import UserRole
from backend.app.repositories import user_repository
from backend.app.services.password_service import verify_password
from backend.scripts import create_admin


@pytest.fixture()
def temp_sf(monkeypatch):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        future=True,
    )

    @event.listens_for(engine, "connect")
    def _set_fk(dbapi_conn, _record) -> None:
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    Base.metadata.create_all(engine)
    sf = sessionmaker(bind=engine, autoflush=False, autocommit=False, class_=Session)
    monkeypatch.setattr(create_admin, "get_session_factory", lambda: sf)
    monkeypatch.setattr(create_admin, "dispose_engine", lambda: None)
    try:
        yield sf
    finally:
        engine.dispose()


def _mock_prompts(monkeypatch, *, email: str, name: str, pw: str, confirm: str | None = None):
    answers = iter([email, name])
    monkeypatch.setattr(builtins, "input", lambda _prompt="": next(answers))
    pw_answers = iter([pw, pw if confirm is None else confirm])
    monkeypatch.setattr(getpass, "getpass", lambda _prompt="": next(pw_answers))


def test_create_admin_succeeds_and_never_prints_password(temp_sf, monkeypatch, capsys) -> None:
    secret_pw = "AdminStrongPass99!"
    _mock_prompts(
        monkeypatch,
        email="  ChiefAdmin@Example.COM ",
        name="Chief Admin",
        pw=secret_pw,
    )

    exit_code = create_admin.main()
    captured = capsys.readouterr()

    assert exit_code == 0
    assert "chiefadmin@example.com" in captured.out
    assert secret_pw not in captured.out
    assert secret_pw not in captured.err

    with temp_sf() as db:
        user = user_repository.get_by_email(db, "chiefadmin@example.com")
        assert user is not None
        assert user.role == UserRole.ADMIN
        assert user.hashed_password.startswith("$argon2id$")
        assert verify_password(secret_pw, user.hashed_password) is True


def test_create_admin_refuses_duplicate_admin(temp_sf, monkeypatch, capsys) -> None:
    _mock_prompts(
        monkeypatch,
        email="first@example.com",
        name="First Admin",
        pw="AdminStrongPass99!",
    )
    assert create_admin.main() == 0

    _mock_prompts(
        monkeypatch,
        email="second@example.com",
        name="Second Admin",
        pw="OtherStrongPass99!",
    )
    assert create_admin.main() == 1
    captured = capsys.readouterr()
    assert "already exists" in captured.err.lower()

    with temp_sf() as db:
        assert user_repository.count_admins(db) == 1
        assert user_repository.get_by_email(db, "second@example.com") is None


def test_create_admin_refuses_overwriting_existing_email(temp_sf, monkeypatch, capsys) -> None:
    from backend.app.services import auth_service

    with temp_sf() as db:
        auth_service.register_user(
            db,
            email="existing@example.com",
            password="UserPassword123!",
            full_name="Existing User",
        )

    _mock_prompts(
        monkeypatch,
        email="EXISTING@Example.com",
        name="Overwrite Attempt",
        pw="AdminStrongPass99!",
    )
    assert create_admin.main() == 1
    captured = capsys.readouterr()
    assert "already exists" in captured.err.lower()

    with temp_sf() as db:
        user = user_repository.get_by_email(db, "existing@example.com")
        assert user is not None
        assert user.role == UserRole.USER
        assert user.full_name == "Existing User"


def test_create_admin_rejects_invalid_email_and_weak_password(temp_sf, monkeypatch, capsys) -> None:
    _mock_prompts(
        monkeypatch,
        email="invalid-email",
        name="Bad Email",
        pw="AdminStrongPass99!",
    )
    assert create_admin.main() == 1
    assert "valid email" in capsys.readouterr().err.lower()

    _mock_prompts(
        monkeypatch,
        email="weak@example.com",
        name="Weak Password",
        pw="short1",
    )
    assert create_admin.main() == 1
    assert "at least" in capsys.readouterr().err.lower()

    with temp_sf() as db:
        assert user_repository.count_admins(db) == 0

