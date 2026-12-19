"""Docker Compose kurulumu. Eksik bir değer varsa uygulama açılışta durur."""

import re
from ipaddress import IPv4Address

from django.core.exceptions import ImproperlyConfigured

from config.env import secret

from .base import *

DEBUG = False
PASSBOX_DOMAIN = env("PASSBOX_DOMAIN")
try:
    if not re.fullmatch(r"[a-z0-9.-]*[a-z][a-z0-9.-]*", PASSBOX_DOMAIN):
        IPv4Address(PASSBOX_DOMAIN)
except ValueError as error:
    raise ImproperlyConfigured(
        "PASSBOX_DOMAIN https:// ve port olmadan, küçük harfle yazılmış bir alan adı ya da "
        "sunucunun IPv4 adresi olmalı. Örnek: passbox.example.com, 203.0.113.10"
    ) from error
SECRET_KEY = secret("django_secret_key")
ALLOWED_HOSTS = [PASSBOX_DOMAIN]

DATABASES["default"]["PASSWORD"] = secret("postgres_password")

# Yalnızca worker e-posta yollar, parola da yalnızca ona bağlanır.
EMAIL_HOST_PASSWORD = secret("email_password", required=False)

# TLS Nginx'te ya da dıştaki proxy'de biter. Nginx bu başlığı her istekte kendisi yazar.
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

SESSION_COOKIE_NAME = "__Host-sessionid"
SESSION_COOKIE_AGE = 7 * 24 * 60 * 60
SESSION_COOKIE_SECURE = True
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Strict"
CSRF_COOKIE_NAME = "__Host-csrftoken"
CSRF_COOKIE_SECURE = True
CSRF_COOKIE_SAMESITE = "Strict"

# HSTS başlığını ve HTTPS yönlendirmesini Nginx yapar.
SILENCED_SYSTEM_CHECKS = ["security.W004", "security.W008"]
