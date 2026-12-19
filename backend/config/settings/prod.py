"""Docker Compose kurulumu."""

import re
from ipaddress import IPv4Address

from django.core.exceptions import ImproperlyConfigured

from config.env import secret

from .base import *


def validated_host(host: str) -> str:
    """Adres Nginx ayarına ve e-postalardaki linklere de girer, bu yüzden biçimi denetlenir."""
    if re.fullmatch(r"(?=.*[a-z])[a-z0-9-]+(\.[a-z0-9-]+)*", host):
        return host
    try:
        return str(IPv4Address(host))
    except ValueError:
        raise ImproperlyConfigured(
            "PASSBOX_HOST https:// ve port olmadan yazılmış bir IPv4 adresi ya da küçük harfli "
            "bir alan adı olmalı. Örnek: 203.0.113.10, passbox.example.com"
        ) from None


DEBUG = False
SECRET_KEY = secret("django_secret_key")

PASSBOX_HOST = validated_host(env("PASSBOX_HOST"))
# Değer, yalnızca bir adresi dinlemek için 127.0.0.1:8443 biçiminde de yazılabilir.
_port = env("PASSBOX_HTTPS_PORT", "443").rpartition(":")[2]
# Kullanıcının tarayıcısında görünen adres.
PASSBOX_URL = f"https://{PASSBOX_HOST}" + ("" if _port == "443" else f":{_port}")

ALLOWED_HOSTS = [PASSBOX_HOST]
CSRF_TRUSTED_ORIGINS = [PASSBOX_URL]

DATABASES["default"]["PASSWORD"] = secret("postgres_password")

# Dosya yalnızca worker'a bağlanır, e-postayı yollayan tek servis odur.
EMAIL_HOST_PASSWORD = secret("email_password", required=False)

# HTTPS Nginx'te ya da dıştaki proxy'de biter. Nginx bu başlığı her istekte kendisi yazar.
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

# __Host- önekli cookie'yi tarayıcı yalnızca HTTPS'te ve yalnızca bu adres için kabul eder.
SESSION_COOKIE_NAME = "__Host-sessionid"
SESSION_COOKIE_AGE = 7 * 24 * 60 * 60
SESSION_COOKIE_SECURE = True
SESSION_COOKIE_SAMESITE = "Strict"
CSRF_COOKIE_NAME = "__Host-csrftoken"
CSRF_COOKIE_SECURE = True
CSRF_COOKIE_SAMESITE = "Strict"

# HSTS başlığını ve HTTPS'e yönlendirmeyi Nginx yapar.
SILENCED_SYSTEM_CHECKS = ["security.W004", "security.W008"]
