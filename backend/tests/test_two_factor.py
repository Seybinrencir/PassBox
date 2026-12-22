import re
from datetime import UTC, datetime
from urllib.parse import parse_qs, unquote, urlsplit

import pyotp
import pytest
from cryptography.exceptions import InvalidTag
from django.test import override_settings

from apps.accounts.models import User
from apps.audit.models import AuditLog
from apps.security.checks import totp_key_is_set
from apps.security.models import BackupCode, TotpDevice
from apps.security.totp import (
    decrypt_secret,
    matching_step,
    read_backup_code,
    use_backup_code,
    use_totp_code,
)

from .conftest import Browser, choose, create_user, random_base64

pytestmark = pytest.mark.django_db
EMAIL = "ayse@example.com"
KEY = random_base64(32)


@pytest.fixture
def user() -> User:
    return create_user(EMAIL, auth_key=KEY)


@pytest.fixture
def browser(user) -> Browser:
    browser = Browser()
    assert browser.login(EMAIL, KEY).status_code == 204
    return browser


def start(browser: Browser) -> str:
    response = browser.post("account/2fa/", {"auth_key": KEY})
    assert response.status_code == 200
    return response.json()["secret"]


def turn_on(browser: Browser) -> tuple[str, list[str]]:
    secret = start(browser)
    response = browser.post("account/2fa/confirm/", {"code": pyotp.TOTP(secret).now()})
    assert response.status_code == 200
    return secret, response.json()["backup_codes"]


def events(user: User) -> list[str]:
    recorded = AuditLog.objects.filter(user=user).order_by("created_at")
    return list(recorded.values_list("event", flat=True))


def test_setup_gives_a_secret_that_only_the_server_can_read(user, browser):
    response = browser.post("account/2fa/", {"auth_key": KEY})
    assert response.status_code == 200
    secret = response.json()["secret"]
    assert re.fullmatch(r"[A-Z2-7]{32}", secret)
    address = urlsplit(response.json()["uri"])
    assert (address.scheme, address.netloc) == ("otpauth", "totp")
    assert unquote(address.path) == f"/PassBox:{EMAIL}"
    assert parse_qs(address.query) == {"secret": [secret], "issuer": ["PassBox"]}

    device = TotpDevice.objects.get(user=user)
    stored = bytes(device.secret_encrypted)
    assert secret.encode() not in stored
    assert decrypt_secret(user.pk, stored) == secret
    # Moved to another user, the secret does not open.
    other = create_user("mehmet@example.com")
    with pytest.raises(InvalidTag):
        decrypt_secret(other.pk, stored)
    # 2FA is not on until a code is confirmed.
    assert browser.get("account/").json()["two_factor"] is None
    assert device.confirmed_at is None


def test_setup_needs_the_master_password(user, browser):
    response = browser.post("account/2fa/", {"auth_key": random_base64(32)})
    assert (response.status_code, response.json()) == (400, {"code": "invalid_credentials"})
    assert not TotpDevice.objects.exists()
    for _ in range(4):
        browser.post("account/2fa/", {"auth_key": random_base64(32)})
    # The wrong passwords count toward the lockout, like failed logins.
    assert browser.post("account/2fa/", {"auth_key": KEY}).status_code == 429
    assert Browser().login(EMAIL, KEY).status_code == 429


def test_the_first_right_code_turns_2fa_on(user, browser):
    secret = start(browser)
    wrong = browser.post("account/2fa/confirm/", {"code": "000000"})
    assert (wrong.status_code, wrong.json()) == (400, {"code": "code_invalid"})
    assert browser.get("account/").json()["two_factor"] is None

    response = browser.post("account/2fa/confirm/", {"code": pyotp.TOTP(secret).now()})
    assert response.status_code == 200
    codes = response.json()["backup_codes"]
    assert len(set(codes)) == 10
    assert all(re.fullmatch(r"([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}", c) for c in codes)
    assert browser.get("account/").json()["two_factor"] == {"backup_codes_left": 10}
    assert TotpDevice.objects.get(user=user).confirmed_at is not None
    assert events(user)[-1] == "two_factor_enabled"
    # Only hashes are stored.
    hashes = " ".join(BackupCode.objects.values_list("code_hash", flat=True))
    assert not any(code.replace("-", "") in hashes for code in codes)


def test_a_new_setup_replaces_one_that_was_not_finished(browser):
    first = start(browser)
    second = start(browser)
    assert first != second
    old = browser.post("account/2fa/confirm/", {"code": pyotp.TOTP(first).now()})
    assert (old.status_code, old.json()) == (400, {"code": "code_invalid"})
    new = browser.post("account/2fa/confirm/", {"code": pyotp.TOTP(second).now()})
    assert new.status_code == 200


def test_cannot_be_set_up_twice(browser):
    turn_on(browser)
    response = browser.post("account/2fa/", {"auth_key": KEY})
    assert (response.status_code, response.json()) == (409, {"code": "two_factor_on"})
    again = browser.post("account/2fa/confirm/", {"code": "123456"})
    assert (again.status_code, again.json()) == (409, {"code": "two_factor_on"})


def test_a_code_needs_a_setup(browser):
    response = browser.post("account/2fa/confirm/", {"code": "123456"})
    assert (response.status_code, response.json()) == (409, {"code": "two_factor_not_started"})


def test_turning_off_needs_the_master_password(user, browser):
    turn_on(browser)
    wrong = browser.post("account/2fa/disable/", {"auth_key": random_base64(32)})
    assert (wrong.status_code, wrong.json()) == (400, {"code": "invalid_credentials"})
    assert TotpDevice.objects.filter(user=user).exists()

    assert browser.post("account/2fa/disable/", {"auth_key": KEY}).status_code == 204
    assert not TotpDevice.objects.filter(user=user).exists()
    assert not BackupCode.objects.filter(user=user).exists()
    assert browser.get("account/").json()["two_factor"] is None
    assert events(user)[-1] == "two_factor_disabled"
    # Already off: nothing happens, and nothing is recorded.
    assert browser.post("account/2fa/disable/", {"auth_key": KEY}).status_code == 204
    assert events(user).count("two_factor_disabled") == 1


@pytest.mark.usefixtures("with_email")
def test_the_user_is_told_when_2fa_is_turned_off(
    user, browser, mailoutbox, settings, django_capture_on_commit_callbacks
):
    turn_on(browser)
    mailoutbox.clear()
    with django_capture_on_commit_callbacks(execute=True):
        assert browser.post("account/2fa/disable/", {"auth_key": KEY}).status_code == 204
    [mail] = mailoutbox
    assert "Two-step verification was turned off" in mail.body
    assert f"{settings.PASSBOX_URL}/security" in mail.body


def test_a_code_is_accepted_once(user, browser):
    secret, _codes = turn_on(browser)
    device = TotpDevice.objects.get(user=user)
    # Not by the clock, because the next step can begin at any moment.
    confirmed, later = (
        pyotp.TOTP(secret).generate_otp(device.last_used_step + step) for step in (0, 1)
    )
    assert not use_totp_code(device, confirmed)
    assert use_totp_code(device, later)
    assert not use_totp_code(device, later)


def test_the_steps_next_to_the_current_one_are_accepted():
    secret = pyotp.random_base32(32)
    totp = pyotp.TOTP(secret)
    now = datetime(2026, 12, 21, 12, 0, 10, tzinfo=UTC)
    current = totp.timecode(now)
    for offset in (-1, 0, 1):
        assert matching_step(secret, totp.generate_otp(current + offset), now) == current + offset
    for offset in (-2, 2):
        assert matching_step(secret, totp.generate_otp(current + offset), now) is None
    assert matching_step(secret, "12345", now) is None
    # Digits of another script, which the code must not compare.
    assert matching_step(secret, "\uff11\uff12\uff13\uff14\uff15\uff16", now) is None


def test_a_backup_code_works_once_and_only_for_its_user(user, browser):
    _secret, codes = turn_on(browser)
    other = create_user("mehmet@example.com")
    assert not use_backup_code(other, codes[0])
    # Typed in lowercase, without dashes and with lookalike letters.
    typed = codes[0].replace("-", " ").lower().replace("1", "l").replace("0", "o")
    assert use_backup_code(user, typed)
    assert not use_backup_code(user, codes[0])
    assert browser.get("account/").json()["two_factor"] == {"backup_codes_left": 9}


@pytest.mark.parametrize(
    ("typed", "read"),
    [
        ("ABCD-EFGH-JKMN-PQRS", "ABCDEFGHJKMNPQRS"),
        ("abcd efgh jkmn pqrs", "ABCDEFGHJKMNPQRS"),
        ("ABCD\u2013EFGH\u2014JKMN\u2212PQRS", "ABCDEFGHJKMNPQRS"),
        ("IıİL-OoQR-STVW-XYZ0", "111100QRSTVWXYZ0"),
        ("ABCD-EFGH-JKMN-PQR", None),
        ("ABCD-EFGH-JKMN-PQRU", None),
        ("123456", None),
    ],
)
def test_reads_a_backup_code_the_way_people_type_it(typed, read):
    assert read_backup_code(typed) == read


@pytest.mark.parametrize("key", ["", "0" * 63, "g" * 64, "0" * 64 + "\n", "0" * 66])
def test_web_does_not_start_without_a_valid_key(key):
    with override_settings(TOTP_KEY=key):
        [error] = totp_key_is_set(None)
    assert error.id == "passbox.E001"
    with override_settings(TOTP_KEY="ab" * 32):
        assert totp_key_is_set(None) == []


class TestMandatory:
    """What test_isolation.py checks for every endpoint, here for a user who does as asked."""

    REFUSED = (403, {"code": "two_factor_required"})

    def vault(self, browser: Browser) -> tuple[int, dict | list]:
        response = browser.get("vaults/")
        return response.status_code, response.json()

    def test_an_open_session_gets_the_vault_back_after_the_setup(self, browser):
        opened = self.vault(browser)
        assert opened[0] == 200
        assert browser.get("account/").json()["two_factor_required"] is False
        choose(require_2fa=True)
        assert self.vault(browser) == self.REFUSED
        account = browser.get("account/").json()
        assert (account["two_factor"], account["two_factor_required"]) == (None, True)

        secret = start(browser)
        # Only a confirmed setup counts.
        assert self.vault(browser) == self.REFUSED
        code = pyotp.TOTP(secret).now()
        assert browser.post("account/2fa/confirm/", {"code": code}).status_code == 200
        assert self.vault(browser) == opened

    def test_a_login_with_the_password_alone_gets_no_vault_either(self, browser):
        choose(require_2fa=True)
        elsewhere = Browser()
        assert elsewhere.login(EMAIL, KEY).status_code == 204
        assert self.vault(elsewhere) == self.REFUSED
        # The setup in one session is enough for all of them.
        turn_on(browser)
        assert self.vault(elsewhere)[0] == 200

    def test_turning_it_off_closes_the_vault_until_the_next_setup(self, browser):
        turn_on(browser)
        choose(require_2fa=True)
        assert self.vault(browser)[0] == 200
        assert browser.post("account/2fa/disable/", {"auth_key": KEY}).status_code == 204
        assert self.vault(browser) == self.REFUSED
        turn_on(browser)
        assert self.vault(browser)[0] == 200

    def test_the_vault_opens_again_once_it_is_not_mandatory(self, browser):
        choose(require_2fa=True)
        assert self.vault(browser) == self.REFUSED
        choose(require_2fa=False)
        assert self.vault(browser)[0] == 200
