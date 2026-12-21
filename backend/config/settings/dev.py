"""Development and tests: PostgreSQL, Redis and Mailpit from docker-compose.dev.yml."""

from .base import *

DEBUG = True
SECRET_KEY = "dev-only-not-a-secret"  # noqa: S105
ALLOWED_HOSTS = ["localhost", "127.0.0.1"]
# The address of Vite, which forwards /api to Django.
PASSBOX_URL = "http://localhost:5173"
CSRF_TRUSTED_ORIGINS = [PASSBOX_URL]

DATABASES["default"]["PASSWORD"] = "passbox"  # noqa: S105
# The 2FA secrets of development accounts are not secret either.
TOTP_KEY = "0" * 64

EMAIL_HOST = "127.0.0.1"
EMAIL_PORT = 1025
EMAIL_USE_TLS = False
EMAIL_USE_SSL = False

# There is no worker in development. Tasks run at once, inside the request.
CELERY_TASK_ALWAYS_EAGER = True
CELERY_TASK_EAGER_PROPAGATES = True
