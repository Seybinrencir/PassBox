"""Ayarları ortam değişkenlerinden, gizli değerleri Docker secrets dosyalarından okur."""

import os
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured


def env(name: str, default: str | None = None) -> str:
    value = os.environ.get(name) or default
    if value is None:
        raise ImproperlyConfigured(f"{name} ortam değişkeni tanımlı değil.")
    return value


def secret(name: str, *, required: bool = True) -> str:
    path = Path(env("PASSBOX_SECRETS_DIR", "/run/secrets")) / name
    value = path.read_text(encoding="utf-8").strip() if path.is_file() else ""
    if required and not value:
        raise ImproperlyConfigured(
            f"{path} yok ya da boş. Gizli değerleri scripts/init-secrets.sh üretir."
        )
    return value
