"""Argon2id password hashing, verification, and strength validation service."""

from __future__ import annotations

import re
from functools import lru_cache

from argon2 import PasswordHasher, Type
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

PASSWORD_MIN_LENGTH = 8
PASSWORD_MAX_LENGTH = 128

_HAS_LETTER_RE = re.compile(r"[A-Za-z]")
_HAS_DIGIT_RE = re.compile(r"\d")
_COMMON_WEAK_PASSWORDS = frozenset(
    {
        "password",
        "password1",
        "password123",
        "12345678",
        "123456789",
        "1234567890",
        "qwerty123",
        "admin123",
        "letmein1",
        "welcome1",
    }
)

# Standard OWASP-aligned Argon2id parameters via argon2-cffi.
_password_hasher = PasswordHasher(
    time_cost=3,
    memory_cost=65536,
    parallelism=4,
    hash_len=32,
    salt_len=16,
    type=Type.ID,
)


def validate_password_strength(password: str, *, email: str | None = None) -> None:
    """Validate password length and basic complexity requirements.

    Raises ValueError with a safe, non-sensitive message on violation.
    """
    if not isinstance(password, str):
        raise ValueError("Password must be a string.")
    if len(password) < PASSWORD_MIN_LENGTH:
        raise ValueError(
            f"Password must be at least {PASSWORD_MIN_LENGTH} characters long."
        )
    if len(password) > PASSWORD_MAX_LENGTH:
        raise ValueError(
            f"Password must not exceed {PASSWORD_MAX_LENGTH} characters."
        )
    if not password.strip():
        raise ValueError("Password must not be blank.")
    if password.lower() in _COMMON_WEAK_PASSWORDS:
        raise ValueError("Password is too common. Choose a stronger password.")
    if not _HAS_LETTER_RE.search(password) or not _HAS_DIGIT_RE.search(password):
        raise ValueError("Password must include at least one letter and one digit.")
    if email:
        normalized = email.strip().lower()
        local_part = normalized.split("@", 1)[0]
        if password.lower() == normalized or (
            len(local_part) >= 4 and password.lower() == local_part
        ):
            raise ValueError("Password must not match your email address.")


def hash_password(password: str) -> str:
    """Hash a password using Argon2id."""
    if not password or len(password) > PASSWORD_MAX_LENGTH:
        raise ValueError("Password length is outside the allowed range.")
    return _password_hasher.hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plaintext password against an Argon2id hash in constant time."""
    if not plain_password or not hashed_password:
        return False
    if len(plain_password) > PASSWORD_MAX_LENGTH:
        return False
    try:
        return _password_hasher.verify(hashed_password, plain_password)
    except (VerifyMismatchError, InvalidHashError, VerificationError):
        return False


def needs_rehash(hashed_password: str) -> bool:
    """Return True if the stored Argon2id hash should be upgraded."""
    try:
        return _password_hasher.check_needs_rehash(hashed_password)
    except InvalidHashError:
        return True


@lru_cache(maxsize=1)
def get_dummy_password_hash() -> str:
    """Return a lazily generated Argon2id hash for timing equalization on login."""
    return _password_hasher.hash("dummy-timing-equalization-value-99")

