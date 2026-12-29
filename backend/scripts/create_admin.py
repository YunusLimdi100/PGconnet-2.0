"""Explicit interactive CLI script to provision the first administrator account.

Usage (from project root):
    python -m backend.scripts.create_admin

Security properties:
- Never executes automatically at application startup.
- Never accepts passwords on the command line or hardcodes credentials.
- Uses interactive getpass prompts and Argon2id hashing.
- Refuses duplicate administrator creation and never overwrites existing accounts.
"""

from __future__ import annotations

import getpass
import sys

from pydantic import BaseModel, EmailStr, ValidationError
from sqlalchemy.exc import IntegrityError

from backend.app.db.session import dispose_engine, get_session_factory
from backend.app.models.user import UserRole, UserStatus, normalize_email
from backend.app.repositories import user_repository
from backend.app.services.password_service import (
    hash_password,
    validate_password_strength,
)


class _EmailInput(BaseModel):
    email: EmailStr


def _prompt_email() -> str:
    raw = input("Administrator email: ").strip()
    try:
        validated = _EmailInput(email=raw)
    except ValidationError as exc:
        raise ValueError("Please enter a valid email address.") from exc
    return normalize_email(str(validated.email))


def _prompt_full_name() -> str:
    raw = input("Administrator full name: ").strip()
    if not raw or len(raw) > 120:
        raise ValueError("Full name must be between 1 and 120 characters.")
    return raw


def _prompt_password(email: str) -> str:
    password = getpass.getpass("Administrator password: ")
    confirm = getpass.getpass("Confirm password: ")
    if password != confirm:
        raise ValueError("Passwords do not match.")
    validate_password_strength(password, email=email)
    return password


def main() -> int:
    try:
        email = _prompt_email()
        full_name = _prompt_full_name()
        password = _prompt_password(email)
    except ValueError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    except (EOFError, KeyboardInterrupt):
        print("\nAborted.", file=sys.stderr)
        return 1

    session_factory = get_session_factory()
    db = session_factory()
    try:
        if user_repository.count_admins(db) > 0:
            print(
                "Error: An administrator account already exists. "
                "Duplicate admin provisioning is refused.",
                file=sys.stderr,
            )
            return 1

        if user_repository.get_by_email(db, email) is not None:
            print(
                "Error: An account with that email already exists. "
                "Existing accounts are never overwritten.",
                file=sys.stderr,
            )
            return 1

        hashed = hash_password(password)
        user = user_repository.create(
            db,
            email=email,
            hashed_password=hashed,
            full_name=full_name,
            role=UserRole.ADMIN,
            status=UserStatus.ACTIVE,
            is_email_verified=True,
        )
        db.commit()
        print(f"Created initial administrator account: {user.email} (id={user.id})")
        return 0
    except IntegrityError:
        db.rollback()
        print(
            "Error: Database constraint rejected administrator creation.",
            file=sys.stderr,
        )
        return 1
    finally:
        db.close()
        dispose_engine()


if __name__ == "__main__":
    raise SystemExit(main())

