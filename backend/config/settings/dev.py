"""Development and tests: PostgreSQL, Redis and Mailpit from docker-compose.dev.yml."""

from .base import *

DEBUG = True
SECRET_KEY = "dev-only-not-a-secret"  # noqa: S105
ALLOWED_HOSTS = ["localhost", "127.0.0.1"]
# The address of Vite, which forwards /api to Django.
PASSBOX_URL = "http://localhost:5173"

DATABASES["default"]["PASSWORD"] = "passbox"  # noqa: S105

EMAIL_HOST = "127.0.0.1"
EMAIL_PORT = 1025
EMAIL_USE_TLS = False
EMAIL_USE_SSL = False
