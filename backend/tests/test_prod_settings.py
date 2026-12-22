"""The prod settings load in a separate process and do not mix with the dev settings of this one."""

import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
SHOW = """
import json
from django.conf import settings as s
names = ["ALLOWED_HOSTS", "CSRF_TRUSTED_ORIGINS", "PASSBOX_URL", "EMAIL_USE_TLS", "EMAIL_USE_SSL"]
print(json.dumps({name: getattr(s, name) for name in names}))
"""


@pytest.fixture
def run(tmp_path):
    (tmp_path / "django_secret_key").write_text("k" * 64 + "0123456789abcdef\n")
    (tmp_path / "postgres_password").write_text("password\n")
    (tmp_path / "totp_key").write_text("ab" * 32 + "\n")

    def run(*command, **variables):
        # Settings from the developer's own environment must not change the result.
        prefixes = ("PASSBOX_", "EMAIL_", "POSTGRES_", "REDIS_", "DJANGO_")
        env = {key: value for key, value in os.environ.items() if not key.startswith(prefixes)}
        env |= {
            "DJANGO_SETTINGS_MODULE": "config.settings.prod",
            "PASSBOX_SECRETS_DIR": str(tmp_path),
            "PASSBOX_HOST": "203.0.113.10",
            "PYTHONIOENCODING": "utf-8",
            **variables,
        }
        return subprocess.run(
            [sys.executable, *command], cwd=BACKEND, env=env, capture_output=True, encoding="utf-8"
        )

    return run


def test_passes_djangos_deployment_checks(run):
    result = run("manage.py", "check", "--deploy", "--fail-level", "WARNING")
    assert result.returncode == 0, result.stderr


def test_has_every_setting_that_the_apps_read(run):
    """The other tests run with the dev settings, and would not notice one that only those have."""
    code = "\n".join(path.read_text(encoding="utf-8") for path in BACKEND.glob("apps/**/*.py"))
    names = sorted(set(re.findall(r"\bsettings\.([A-Z][A-Z0-9_]+)", code)))
    assert "PASSBOX_URL" in names
    missing = f"print(*(name for name in {names} if not hasattr(settings, name)))"
    result = run("-c", f"from django.conf import settings; {missing}")
    assert result.returncode == 0, result.stderr
    assert result.stdout.split() == []


def test_web_does_not_start_without_the_totp_key(run, tmp_path):
    (tmp_path / "totp_key").unlink()
    # Its start command runs migrate, which runs the checks first; worker and beat run neither.
    result = run("manage.py", "check")
    assert result.returncode == 1
    assert "passbox.E001" in result.stderr
    assert run("-c", "import django; django.setup()").returncode == 0


@pytest.mark.parametrize(
    ("host", "port", "url"),
    [
        ("203.0.113.10", "8443", "https://203.0.113.10:8443"),
        ("203.0.113.10", "127.0.0.1:9443", "https://203.0.113.10:9443"),
        ("passbox.example.com", "443", "https://passbox.example.com"),
        ("localhost", "", "https://localhost"),
    ],
)
def test_knows_its_public_address(run, host, port, url):
    result = run("-c", SHOW, PASSBOX_HOST=host, PASSBOX_HTTPS_PORT=port)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout) == {
        "ALLOWED_HOSTS": [host],
        "CSRF_TRUSTED_ORIGINS": [url],
        "PASSBOX_URL": url,
        "EMAIL_USE_TLS": True,
        "EMAIL_USE_SSL": False,
    }


@pytest.mark.parametrize(
    ("variables", "message"),
    [
        ({"PASSBOX_HOST": ""}, "PASSBOX_HOST is not set"),
        ({"PASSBOX_HOST": "https://passbox.example.com"}, "PASSBOX_HOST must be an IPv4 address"),
        ({"PASSBOX_HOST": "Passbox.example.com"}, "PASSBOX_HOST must be an IPv4 address"),
        ({"PASSBOX_HOST": "203.0.113.999"}, "PASSBOX_HOST must be an IPv4 address"),
        ({"PASSBOX_HOST": "203.0.113.10; return 200"}, "PASSBOX_HOST must be an IPv4 address"),
        # A value written in uppercase must not silently send email unencrypted.
        ({"EMAIL_SECURITY": "STARTTLS"}, "EMAIL_SECURITY must be one of these"),
        ({"PASSBOX_SECRETS_DIR": "/missing"}, "The secret django_secret_key is missing"),
    ],
)
def test_refuses_to_start_with_a_wrong_value(run, variables, message):
    result = run("-c", SHOW, **variables)
    assert result.returncode != 0
    assert message in result.stderr
