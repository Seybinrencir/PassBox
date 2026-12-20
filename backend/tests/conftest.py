import base64
import os
import uuid

import pytest
from django.core.cache import cache
from django.http import HttpResponse
from django.test import Client

from apps.accounts.models import Invite, User
from apps.accounts.registration import create_account, hash_keys
from config.celery import app as celery_app


def random_base64(length: int) -> str:
    return base64.b64encode(os.urandom(length)).decode()


def account_data(**changes) -> dict:
    """What the browser sends at registration, without the invite. The bytes are random, because
    the server cannot look into them anyway."""
    return {
        "auth_key": random_base64(32),
        "kdf_salt": random_base64(16),
        "kdf_params": {
            "algorithm": "argon2id",
            "memory_kib": 64 * 1024,
            "iterations": 3,
            "parallelism": 4,
        },
        "recovery_auth_key": random_base64(32),
        "vault_id": str(uuid.uuid4()),
        "vault_keys": [
            {
                "kind": kind,
                "version": 1,
                "nonce": random_base64(12),
                "wrapped_key": random_base64(48),
            }
            for kind in ("master", "recovery")
        ],
        **changes,
    }


def token_of(link: str) -> str:
    return link.partition("#")[2]


def create_user(email: str, *, is_admin: bool = False, **changes) -> User:
    invite, _link = Invite.issue(email, is_admin=is_admin)
    create_account(invite, hash_keys(account_data(**changes)))
    return User.objects.get(email=email)


class Browser:
    """Keeps cookies and sends the CSRF token, like frontend/src/api/client.ts."""

    def __init__(self, address: str = "203.0.113.7") -> None:
        self.client = Client(enforce_csrf_checks=True, REMOTE_ADDR=address)

    def get(self, path: str) -> HttpResponse:
        return self.client.get(f"/api/v1/{path}")

    def post(self, path: str, data: dict | None = None) -> HttpResponse:
        if "csrftoken" not in self.client.cookies:
            self.get("auth/csrf/")
        return self.client.post(
            f"/api/v1/{path}",
            data or {},
            content_type="application/json",
            headers={"X-CSRFToken": self.client.cookies["csrftoken"].value},
        )

    def login(self, email: str, auth_key: str) -> HttpResponse:
        return self.post("auth/login/", {"email": email, "auth_key": auth_key})


@pytest.fixture
def browser() -> Browser:
    return Browser()


@pytest.fixture(autouse=True)
def without_email(settings) -> None:
    """Email is optional, so this is the default. Tests that need it turn it on."""
    settings.EMAIL_HOST = ""


@pytest.fixture
def with_email(without_email, settings) -> None:
    settings.EMAIL_HOST = "mail.example.com"


@pytest.fixture(autouse=True)
def isolate_redis():
    """Lockouts live in the cache, and tasks run at once instead of waiting for a worker."""
    cache.clear()
    celery_app.conf.update(task_always_eager=True, task_eager_propagates=True)
    yield
    celery_app.conf.update(task_always_eager=False, task_eager_propagates=False)
