"""Reads settings from environment variables and secret values from Docker secrets files.

A missing or wrong value stops the app from starting; it does not run silently with a wrong setting.
"""

import os
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured


def env(name: str, default: str | None = None) -> str:
    # Compose passes a variable that is left empty in .env as an empty string.
    value = os.environ.get(name, "").strip() or default
    if value is None:
        raise ImproperlyConfigured(f"{name} is not set, check the .env file.")
    return value


def choice(name: str, default: str, allowed: tuple[str, ...]) -> str:
    value = env(name, default)
    if value not in allowed:
        raise ImproperlyConfigured(f"{name} must be one of these: {', '.join(allowed)}.")
    return value


def secret(name: str, *, required: bool = True) -> str:
    path = Path(env("PASSBOX_SECRETS_DIR", "/run/secrets")) / name
    value = path.read_text(encoding="utf-8").strip() if path.is_file() else ""
    if required and not value:
        raise ImproperlyConfigured(
            f"The secret {name} is missing or empty, scripts/setup.sh creates it."
        )
    return value
