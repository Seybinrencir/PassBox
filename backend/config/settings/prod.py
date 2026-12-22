"""The Docker Compose installation."""

import re
from ipaddress import IPv4Address

from django.core.exceptions import ImproperlyConfigured

from config.env import secret

from .base import *


def validated_host(host: str) -> str:
    """The address also goes into the Nginx config and links in emails, so its format is checked."""
    if re.fullmatch(r"(?=.*[a-z])[a-z0-9-]+(\.[a-z0-9-]+)*", host):
        return host
    try:
        return str(IPv4Address(host))
    except ValueError:
        raise ImproperlyConfigured(
            "PASSBOX_HOST must be an IPv4 address or a lowercase domain name, without https:// or "
            "a port. Examples: 203.0.113.10, passbox.example.com"
        ) from None


DEBUG = False
SECRET_KEY = secret("django_secret_key")

PASSBOX_HOST = validated_host(env("PASSBOX_HOST"))
# The value can also be written as 127.0.0.1:8443, to listen on only one address.
_port = env("PASSBOX_HTTPS_PORT", "443").rpartition(":")[2]
# The address that the user's browser shows.
PASSBOX_URL = f"https://{PASSBOX_HOST}" + ("" if _port == "443" else f":{_port}")

ALLOWED_HOSTS = [PASSBOX_HOST]
CSRF_TRUSTED_ORIGINS = [PASSBOX_URL]

DATABASES["default"]["PASSWORD"] = secret("postgres_password")

# The file is mounted only into worker, the only service that sends email.
EMAIL_HOST_PASSWORD = secret("email_password", required=False)
# Only worker sees this one too, because it copies the backups.
BACKUP_STORAGE_KEY = secret("backup_storage_key", required=False)
# Mounted only into web, which checks the 2FA codes. A check stops web if the key is missing
# (apps/security/checks.py); worker and beat start without it.
TOTP_KEY = secret("totp_key", required=False)

MIDDLEWARE = ["config.middleware.ClientAddressMiddleware", *MIDDLEWARE]
# HTTPS ends in Nginx or in the outer proxy. Nginx writes this header itself on every request.
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

# Browsers accept a cookie with the __Host- prefix only over HTTPS and only for this address.
SESSION_COOKIE_NAME = "__Host-sessionid"
SESSION_COOKIE_SECURE = True
SESSION_COOKIE_SAMESITE = "Strict"
CSRF_COOKIE_NAME = "__Host-csrftoken"
CSRF_COOKIE_SECURE = True
CSRF_COOKIE_SAMESITE = "Strict"

# Nginx sends the HSTS header and redirects to HTTPS.
SILENCED_SYSTEM_CHECKS = ["security.W004", "security.W008"]
