"""Geliştirme ve testler: docker-compose.dev.yml içindeki PostgreSQL, Redis ve Mailpit."""

from .base import *

DEBUG = True
SECRET_KEY = "dev-only-not-a-secret"  # noqa: S105
ALLOWED_HOSTS = ["localhost", "127.0.0.1"]

DATABASES["default"]["PASSWORD"] = env("POSTGRES_PASSWORD", "passbox")

EMAIL_HOST = env("EMAIL_HOST", "127.0.0.1")
EMAIL_PORT = int(env("EMAIL_PORT", "1025"))
EMAIL_USE_TLS = False
EMAIL_USE_SSL = False
