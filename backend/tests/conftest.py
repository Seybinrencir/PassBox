import base64
import json
import os
import uuid

import pytest
from django.core.cache import cache
from django.core.serializers.json import DjangoJSONEncoder
from django.http import HttpResponse
from django.test import Client

from apps.accounts.models import Invite, User
from apps.accounts.registration import create_account, hash_keys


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


def item_data(**changes) -> dict:
    """What the browser sends for a new item: one block of 256 bytes and the tag. The bytes are
    random, the server cannot look into them anyway."""
    return {
        "id": str(uuid.uuid4()),
        "version": 1,
        "revision": 1,
        "nonce": random_base64(12),
        "ciphertext": random_base64(16 + 256),
        **changes,
    }


def token_of(link: str) -> str:
    return link.partition("#")[2]


def create_user(email: str, *, is_admin: bool = False, **changes) -> User:
    invite, _link = Invite.issue(email, is_admin=is_admin)
    create_account(invite, hash_keys(account_data(**changes)))
    return User.objects.get(email=email)


FIREFOX = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:150.0) Gecko/20100101 Firefox/150.0"


class Browser:
    """Keeps cookies and sends the CSRF token, like frontend/src/api/client.ts."""

    def __init__(self, address: str = "203.0.113.7", user_agent: str = FIREFOX) -> None:
        self.client = Client(
            enforce_csrf_checks=True, REMOTE_ADDR=address, HTTP_USER_AGENT=user_agent
        )

    def get(self, path: str) -> HttpResponse:
        return self.client.get(f"/api/v1/{path}")

    def send(self, method: str, path: str, data: dict | None = None) -> HttpResponse:
        if "csrftoken" not in self.client.cookies:
            self.get("auth/csrf/")
        return self.client.generic(
            method,
            f"/api/v1/{path}",
            json.dumps(data or {}, cls=DjangoJSONEncoder),
            content_type="application/json",
            headers={"X-CSRFToken": self.client.cookies["csrftoken"].value},
        )

    def post(self, path: str, data: dict | None = None) -> HttpResponse:
        return self.send("POST", path, data)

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
def without_lockouts() -> None:
    cache.clear()
