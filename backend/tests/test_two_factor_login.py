from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import pyotp
import pytest
from django.utils import timezone

from apps.accounts.models import User
from apps.audit.models import AuditLog
from apps.security.models import TotpDevice
from apps.security.totp import encrypt_secret, new_backup_codes

from .conftest import Browser, create_user, random_base64

pytestmark = pytest.mark.django_db
EMAIL = "ayse@example.com"
KEY = random_base64(32)


@pytest.fixture
def user() -> User:
    return create_user(EMAIL, auth_key=KEY)


@pytest.fixture
def secret(user) -> str:
    secret = pyotp.random_base32(32)
    TotpDevice.objects.create(
        user=user, secret_encrypted=encrypt_secret(user.pk, secret), confirmed_at=timezone.now()
    )
    return secret


def code(secret: str, steps: int = 0) -> str:
    return pyotp.TOTP(secret).at(datetime.now(UTC) + timedelta(seconds=30 * steps))


def wrong(secret: str) -> str:
    accepted = {code(secret, steps) for steps in (-1, 0, 1)}
    return next(f"{number:06}" for number in range(1_000_000) if f"{number:06}" not in accepted)


def waiting(address: str = "203.0.113.7") -> Browser:
    browser = Browser(address)
    response = browser.login(EMAIL, KEY)
    assert (response.status_code, response.json()) == (200, {"two_factor": True})
    return browser


def send(browser: Browser, typed: str):
    return browser.post("auth/2fa/", {"code": typed})


def test_the_vault_key_is_not_given_out_before_the_code(secret):
    browser = waiting()
    for path in ("vaults/", "account/", "account/sessions/"):
        assert browser.get(path).status_code == 401, path

    assert send(browser, code(secret)).status_code == 204
    assert browser.get("vaults/").status_code == 200
    assert browser.get("account/").json()["two_factor"] == {"backup_codes_left": 0}


def test_a_login_without_2fa_needs_no_code(user):
    response = Browser().login(EMAIL, KEY)
    assert (response.status_code, response.content) == (204, b"")


def test_a_code_needs_a_right_login_key_first(secret):
    browser = Browser()
    assert browser.login(EMAIL, random_base64(32)).status_code == 400
    response = send(browser, code(secret))
    assert (response.status_code, response.json()) == (400, {"code": "two_factor_expired"})
    assert browser.get("vaults/").status_code == 401


def test_a_code_is_accepted_only_once(secret):
    used = code(secret)
    assert send(waiting(), used).status_code == 204
    other = waiting("198.51.100.4")
    response = send(other, used)
    assert (response.status_code, response.json()) == (400, {"code": "code_invalid"})
    assert send(other, code(secret, 1)).status_code == 204


def test_wrong_codes_count_toward_the_lockout(secret):
    for _ in range(4):
        assert Browser().login(EMAIL, random_base64(32)).status_code == 400
    browser = waiting()
    response = send(browser, wrong(secret))
    assert (response.status_code, response.json()) == (429, {"code": "locked_out"})
    # Locked out: not even the right code opens a session now.
    assert send(browser, code(secret)).status_code == 429
    assert browser.get("vaults/").status_code == 401
    assert Browser().login(EMAIL, KEY).status_code == 429


def test_the_login_starts_over_after_five_wrong_codes(secret):
    browser = waiting()
    answers = [send(browser, wrong(secret)) for _ in range(5)]
    assert [answer.json()["code"] for answer in answers[:4]] == ["code_invalid"] * 4
    # The fifth failure also reaches the lockout of this address and email.
    assert answers[4].status_code == 429
    assert send(browser, code(secret)).json() == {"code": "two_factor_expired"}


def test_five_wrong_codes_end_the_login_from_any_address(secret):
    browser = waiting()
    for attempt in range(5):
        # Each from another address, so that none of them reaches the lockout.
        browser.client.defaults["REMOTE_ADDR"] = f"198.51.100.{attempt + 10}"
        response = send(browser, wrong(secret))
        expected = "code_invalid" if attempt < 4 else "two_factor_expired"
        assert (response.status_code, response.json()["code"]) == (400, expected)
    assert send(browser, code(secret)).json() == {"code": "two_factor_expired"}
    assert browser.get("vaults/").status_code == 401


def test_the_code_must_come_within_five_minutes(secret):
    browser = waiting()
    later = timezone.now() + timedelta(minutes=5, seconds=1)
    with patch("apps.security.login.timezone.now", return_value=later):
        response = send(browser, code(secret))
    assert (response.status_code, response.json()) == (400, {"code": "two_factor_expired"})
    assert browser.get("vaults/").status_code == 401


def test_a_password_changed_meanwhile_ends_the_login(user, secret):
    browser = waiting()
    user.set_password(random_base64(32))
    user.save()
    assert send(browser, code(secret)).json() == {"code": "two_factor_expired"}
    assert browser.get("vaults/").status_code == 401


def test_2fa_turned_off_meanwhile_ends_the_login(user, secret):
    browser = waiting()
    TotpDevice.objects.filter(user=user).delete()
    assert send(browser, code(secret)).json() == {"code": "two_factor_expired"}
    # The next login needs no code.
    assert browser.login(EMAIL, KEY).status_code == 204


@pytest.mark.usefixtures("secret")
def test_a_backup_code_works_once(user):
    codes = new_backup_codes(user)
    browser = waiting()
    assert send(browser, codes[3].lower()).status_code == 204
    assert browser.get("account/").json()["two_factor"] == {"backup_codes_left": 9}
    latest = AuditLog.objects.filter(user=user).order_by("created_at").last()
    assert latest.event == "backup_code_used"
    response = send(waiting("198.51.100.4"), codes[3])
    assert (response.status_code, response.json()) == (400, {"code": "code_invalid"})


def test_a_new_login_replaces_the_session_of_someone_else(secret):
    other = create_user("mehmet@example.com", auth_key=(other_key := random_base64(32)))
    browser = Browser()
    assert browser.login(other.email, other_key).status_code == 204
    assert browser.login(EMAIL, KEY).json() == {"two_factor": True}
    # Mehmet is logged out as soon as Ayşe's key is right.
    assert browser.get("vaults/").status_code == 401
    assert send(browser, code(secret)).status_code == 204
    assert browser.get("account/").json()["email"] == EMAIL
