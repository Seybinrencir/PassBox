"""Ayarları ortam değişkenlerinden, gizli değerleri Docker secrets dosyalarından okur.

Eksik ya da hatalı bir değer uygulamanın açılışını durdurur; yanlış ayarla sessizce çalışmaz.
"""

import os
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured


def env(name: str, default: str | None = None) -> str:
    # Compose, .env içinde boş bırakılan değişkeni boş metin olarak yollar.
    value = os.environ.get(name, "").strip() or default
    if value is None:
        raise ImproperlyConfigured(f"{name} tanımlı değil, .env dosyasına bak.")
    return value


def choice(name: str, default: str, allowed: tuple[str, ...]) -> str:
    value = env(name, default)
    if value not in allowed:
        raise ImproperlyConfigured(f"{name} şunlardan biri olmalı: {', '.join(allowed)}.")
    return value


def secret(name: str, *, required: bool = True) -> str:
    path = Path(env("PASSBOX_SECRETS_DIR", "/run/secrets")) / name
    value = path.read_text(encoding="utf-8").strip() if path.is_file() else ""
    if required and not value:
        raise ImproperlyConfigured(
            f"{name} gizli değeri yok ya da boş, onu scripts/setup.sh üretir."
        )
    return value
