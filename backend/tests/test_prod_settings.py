"""prod ayarları ayrı bir süreçte yüklenir, çünkü Django ayarları bir kez okur."""

import os
import subprocess
import sys
from pathlib import Path

import pytest
from django.core.management.utils import get_random_secret_key

BACKEND = Path(__file__).resolve().parents[1]


@pytest.fixture
def secrets_dir(tmp_path):
    (tmp_path / "django_secret_key").write_text(get_random_secret_key(), encoding="utf-8")
    (tmp_path / "postgres_password").write_text("parola\n", encoding="utf-8")
    return tmp_path


def run_manage(secrets_dir, *args, domain="passbox.example.com"):
    env = {
        **os.environ,
        "DJANGO_SETTINGS_MODULE": "config.settings.prod",
        "PASSBOX_SECRETS_DIR": str(secrets_dir),
        "PASSBOX_DOMAIN": domain,
        "PYTHONIOENCODING": "utf-8",
    }
    return subprocess.run(  # noqa: S603
        [sys.executable, "manage.py", *args],
        cwd=BACKEND,
        env=env,
        capture_output=True,
        encoding="utf-8",
        check=False,
    )


@pytest.mark.parametrize("domain", ["passbox.example.com", "203.0.113.10"])
def test_deploy_check_has_no_warnings(secrets_dir, domain):
    result = run_manage(secrets_dir, "check", "--deploy", "--fail-level", "WARNING", domain=domain)

    assert result.returncode == 0, result.stderr


@pytest.mark.parametrize("missing", ["django_secret_key", "postgres_password"])
def test_missing_secret_stops_startup(secrets_dir, missing):
    (secrets_dir / missing).unlink()

    result = run_manage(secrets_dir, "check")

    assert result.returncode != 0
    assert missing in result.stderr


@pytest.mark.parametrize(
    "domain",
    [
        "",
        "https://passbox.example.com",
        "passbox.example.com:8443",
        "203.0.113.10:8443",
        "203.0.113",
        "203.0.113.256",
    ],
)
def test_missing_or_malformed_address_stops_startup(secrets_dir, domain):
    result = run_manage(secrets_dir, "check", domain=domain)

    assert result.returncode != 0
    assert "ImproperlyConfigured: PASSBOX_DOMAIN" in result.stderr


def test_cookies_are_locked_to_the_host(secrets_dir):
    code = (
        "from django.conf import settings as s;"
        "print(s.SESSION_COOKIE_NAME, s.SESSION_COOKIE_SECURE, s.SESSION_COOKIE_HTTPONLY,"
        " s.SESSION_COOKIE_SAMESITE, s.CSRF_COOKIE_NAME, s.CSRF_COOKIE_SECURE)"
    )
    result = run_manage(secrets_dir, "shell", "--no-imports", "-c", code)

    assert result.stdout.split() == [
        "__Host-sessionid",
        "True",
        "True",
        "Strict",
        "__Host-csrftoken",
        "True",
    ]
