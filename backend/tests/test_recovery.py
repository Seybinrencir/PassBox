import logging
import re
from datetime import timedelta
from unittest.mock import patch

import pytest
from django.db import connection
from django.http import HttpResponse
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.accounts.models import EmailCode, User
from apps.audit.models import AuditLog
from apps.security.keys import replace_recovery_key
from apps.security.totp import new_backup_codes
from apps.vault.models import VaultKey

from .conftest import (
    Browser,
    account_data,
    choose,
    create_user,
    random_base64,
    totp_code,
    turn_on_two_factor,
    wrong_totp_code,
)

pytestmark = pytest.mark.django_db
EMAIL = "ayse@example.com"
KEY = random_base64(32)
RECOVERY = random_base64(32)


@pytest.fixture
def user() -> User:
    return create_user(EMAIL, auth_key=KEY, recovery_auth_key=RECOVERY)


def new_keys() -> dict:
    """What the browser sends for the new Master Password and the new Recovery Key."""
    keys = account_data()
    del keys["vault_id"]
    return keys


def verify(
    browser: Browser, recovery_key: str = RECOVERY, email: str = EMAIL, **more
) -> HttpResponse:
    return browser.post(
        "auth/recovery/verify/", {"email": email, "recovery_auth_key": recovery_key, **more}
    )


def complete(browser: Browser, keys: dict | None = None) -> HttpResponse:
    return browser.post("auth/recovery/complete/", keys or new_keys())


def copy_of(user: User, kind: str) -> dict:
    copy = VaultKey.objects.get(vault__owner=user, kind=kind)
    return {
        "kind": kind,
        "version": copy.version,
        "nonce": copy.nonce,
        "wrapped_key": copy.wrapped_key,
    }


def test_a_new_password_and_recovery_key_replace_the_old_ones(user):
    elsewhere = Browser("198.51.100.4")
    assert elsewhere.login(EMAIL, KEY).status_code == 204
    browser = Browser()
    started = browser.post("auth/recovery/start/", {"email": EMAIL})
    assert (started.status_code, started.json()) == (200, {"verification": None})
    response = verify(browser)
    vault = {"id": str(user.vault.id), "key": copy_of(user, "recovery")}
    assert (response.status_code, response.json()) == (200, {"vault": vault})

    keys = new_keys()
    assert complete(browser, keys).status_code == 204
    # This browser is logged in with the new password, and every other session is closed.
    assert browser.get("account/").json()["kdf_salt"] == keys["kdf_salt"]
    master = next(copy for copy in keys["vault_keys"] if copy["kind"] == "master")
    assert browser.get("vaults/").json() == [{"id": vault["id"], "key": master}]
    assert elsewhere.get("vaults/").status_code == 401
    assert copy_of(user, "recovery") in keys["vault_keys"]

    assert Browser().login(EMAIL, KEY).status_code == 400
    assert Browser().login(EMAIL, keys["auth_key"]).status_code == 204
    assert verify(Browser()).json() == {"code": "invalid_credentials"}
    assert verify(Browser(), keys["recovery_auth_key"]).status_code == 200
    events = list(AuditLog.objects.filter(user=user).order_by("created_at").values_list("event"))
    recovered = events.index(("recovered",))
    # The same browser, so the login that follows is not a new device as well.
    assert events[recovered + 1] == ("login",)


@pytest.mark.usefixtures("user")
def test_an_address_without_an_account_cannot_be_told_apart():
    def attempt(email: str) -> list:
        browser = Browser()
        answers = [
            browser.post("auth/recovery/start/", {"email": email}),
            verify(browser, random_base64(32), email),
            complete(browser),
        ]
        return [(each.status_code, each.text, sorted(each.headers.items())) for each in answers]

    assert attempt("mehmet@example.com") == attempt(EMAIL)


@pytest.mark.usefixtures("user")
def test_wrong_recovery_keys_count_toward_the_lockout():
    for _attempt in range(4):
        assert Browser().login(EMAIL, random_base64(32)).status_code == 400
    browser = Browser()
    response = verify(browser, random_base64(32))
    assert (response.status_code, response.json()) == (429, {"code": "locked_out"})
    # Locked out: not even the right Recovery Key works now, and neither does the password.
    assert verify(browser).status_code == 429
    assert Browser().login(EMAIL, KEY).status_code == 429


def test_recovery_does_not_bypass_2fa(user):
    secret = turn_on_two_factor(user)
    browser = Browser()
    assert verify(browser).json() == {"two_factor": True}
    # Nothing of the vault and no new password before the code.
    assert complete(browser).json() == {"code": "recovery_expired"}
    wrong = verify(browser, two_factor_code=wrong_totp_code(secret))
    assert wrong.json() == {"code": "code_invalid"}
    assert "vault" in verify(browser, two_factor_code=totp_code(secret)).json()

    keys = new_keys()
    assert complete(browser, keys).status_code == 204
    # 2FA stays as it was.
    assert Browser().login(EMAIL, keys["auth_key"]).json() == {"two_factor": True}


def test_wrong_2fa_codes_count_toward_the_lockout(user):
    secret = turn_on_two_factor(user)
    for _attempt in range(4):
        assert Browser().login(EMAIL, random_base64(32)).status_code == 400
    response = verify(Browser(), two_factor_code=wrong_totp_code(secret))
    assert (response.status_code, response.json()) == (429, {"code": "locked_out"})


def test_a_backup_code_works_once(user):
    turn_on_two_factor(user)
    codes = new_backup_codes(user)
    assert "vault" in verify(Browser(), two_factor_code=codes[0]).json()
    assert verify(Browser(), two_factor_code=codes[0]).json() == {"code": "code_invalid"}
    assert AuditLog.objects.filter(user=user, event="backup_code_used").count() == 1


@pytest.mark.usefixtures("user")
def test_the_new_password_needs_a_verified_recovery():
    assert complete(Browser()).json() == {"code": "recovery_expired"}
    # A login is not a recovery.
    browser = Browser()
    assert browser.login(EMAIL, KEY).status_code == 204
    assert complete(browser).json() == {"code": "recovery_expired"}
    assert Browser().login(EMAIL, KEY).status_code == 204


@pytest.mark.usefixtures("user")
def test_the_new_password_must_come_within_15_minutes():
    browser = Browser()
    assert verify(browser).status_code == 200
    later = timezone.now() + timedelta(minutes=15, seconds=1)
    with patch("apps.security.recovery.timezone.now", return_value=later):
        assert complete(browser).json() == {"code": "recovery_expired"}
    assert complete(browser).json() == {"code": "recovery_expired"}
    assert Browser().login(EMAIL, KEY).status_code == 204


def test_a_recovery_key_renewed_meanwhile_ends_the_recovery(user):
    browser = Browser()
    assert verify(browser).status_code == 200
    replace_recovery_key(user, random_base64(32))
    assert complete(browser).json() == {"code": "recovery_expired"}


def test_a_recovery_cut_off_halfway_changes_nothing(user):
    browser = Browser()
    browser.client.raise_request_exception = False
    assert verify(browser).status_code == 200
    copies = [copy_of(user, kind) for kind in ("master", "recovery")]
    with patch("apps.security.views.replace_recovery_key", side_effect=RuntimeError("cut off")):
        assert complete(browser).status_code == 500
    assert [copy_of(user, kind) for kind in ("master", "recovery")] == copies
    assert Browser().login(EMAIL, KEY).status_code == 204
    assert verify(Browser()).status_code == 200
    # The recovery can be finished afterwards.
    assert complete(browser).status_code == 204


def test_whoever_was_logged_in_here_is_logged_out(user):
    other_key = random_base64(32)
    create_user("mehmet@example.com", auth_key=other_key)
    browser = Browser()
    assert browser.login("mehmet@example.com", other_key).status_code == 204
    assert verify(browser).status_code == 200
    assert browser.get("vaults/").status_code == 401
    assert complete(browser).status_code == 204
    assert browser.get("account/").json()["email"] == user.email


@pytest.mark.parametrize(
    "changes",
    [
        {"vault_keys": [copy | {"kind": "master"} for copy in account_data()["vault_keys"]]},
        {"auth_key": random_base64(16)},
        {"kdf_params": {**account_data()["kdf_params"], "memory_kib": 1024}},
    ],
)
@pytest.mark.usefixtures("user")
def test_refuses_new_keys_that_break_the_format(changes):
    browser = Browser()
    assert verify(browser).status_code == 200
    assert complete(browser, new_keys() | changes).json()["code"] == "invalid"
    assert Browser().login(EMAIL, KEY).status_code == 204


def test_recovery_works_without_a_mandatory_2fa_but_its_session_is_limited(user):
    """The setup of 2FA needs a Master Password, which this user has forgotten."""
    choose(require_2fa=True)
    browser = Browser()
    assert "vault" in verify(browser).json()
    assert complete(browser).status_code == 204
    assert browser.get("account/").json()["two_factor_required"] is True
    response = browser.get("vaults/")
    assert (response.status_code, response.json()) == (403, {"code": "two_factor_required"})


# With email


def code_in(mailbox) -> str:
    [code] = set(re.findall(r"^\d{4} \d{4}$", mailbox[-1].body, re.MULTILINE))
    return code


def start(browser: Browser, email: str = EMAIL) -> str:
    response = browser.post("auth/recovery/start/", {"email": email})
    assert response.status_code == 202
    return response.json()["verification"]


@pytest.mark.usefixtures("with_email")
class TestWithEmail:
    def test_the_code_sent_to_the_address_is_needed_too(
        self, user, mailoutbox, django_capture_on_commit_callbacks
    ):
        browser = Browser()
        verification = start(browser)
        [mail] = mailoutbox
        assert mail.to == [EMAIL]
        code = code_in(mailoutbox)
        assert verify(browser).json() == {"code": "code_expired"}
        wrong = verify(browser, verification=verification, code="00000000")
        assert wrong.json() == {"code": "code_invalid"}
        # The code does not make up for a wrong Recovery Key.
        response = verify(browser, random_base64(32), verification=verification, code=code)
        assert response.json() == {"code": "invalid_credentials"}
        assert "vault" in verify(browser, verification=verification, code=code).json()

        with django_capture_on_commit_callbacks(execute=True):
            assert complete(browser).status_code == 204
        assert mailoutbox[-1].subject.startswith("Your PassBox account was recovered")

    def test_an_address_without_an_account_gets_no_code(self, user, mailoutbox):
        def attempt(email: str) -> list:
            browser = Browser()
            answers = [browser.post("auth/recovery/start/", {"email": email})]
            verification = answers[0].json()["verification"]
            answers += [
                verify(browser, email=email, verification=verification, code="00000000")
                for _attempt in range(EmailCode.MAX_ATTEMPTS + 1)
            ]
            seen = []
            for answer in answers:
                body = re.sub(r'"verification":"[^"]+"', '"verification":"*"', answer.text)
                seen.append((answer.status_code, body, sorted(answer.headers.items())))
            return seen

        new = attempt("mehmet@example.com")
        assert mailoutbox == []
        assert attempt(EMAIL) == new
        assert [mail.to for mail in mailoutbox] == [[EMAIL]]

    def test_the_request_does_not_look_the_address_up(self, user):
        """If it did, the time it takes could reveal whether the address is registered."""
        browser = Browser()
        browser.get("auth/csrf/")
        with (
            patch("apps.security.views.send_recovery_code.delay") as delay,
            CaptureQueriesContext(connection) as queries,
        ):
            verification = start(browser)
        assert not [query["sql"] for query in queries if "accounts_user" in query["sql"]]
        # The task gets only the ID: neither the address nor the code ends up in Redis.
        delay.assert_called_once_with(verification)

    @pytest.mark.usefixtures("user")
    def test_the_code_is_refused_after_five_attempts(self, mailoutbox):
        browser = Browser()
        verification = start(browser)
        for _attempt in range(EmailCode.MAX_ATTEMPTS):
            wrong = verify(browser, verification=verification, code="00000000")
            assert wrong.json() == {"code": "code_invalid"}
        right = verify(browser, verification=verification, code=code_in(mailoutbox))
        assert right.json() == {"code": "code_expired"}

    @pytest.mark.usefixtures("user")
    def test_the_code_must_come_within_15_minutes(self, mailoutbox):
        browser = Browser()
        verification = start(browser)
        later = timezone.now() + EmailCode.LIFETIME
        with patch("apps.security.recovery.timezone.now", return_value=later):
            response = verify(browser, verification=verification, code=code_in(mailoutbox))
        assert response.json() == {"code": "code_expired"}

    @pytest.mark.usefixtures("user")
    def test_a_code_belongs_to_its_address(self, mailoutbox):
        create_user("mehmet@example.com")
        browser = Browser()
        verification = start(browser, "mehmet@example.com")
        response = verify(browser, verification=verification, code=code_in(mailoutbox))
        assert response.json() == {"code": "code_expired"}

    def test_the_number_of_codes_is_limited(self, user, mailoutbox):
        browser = Browser()
        answers = [browser.post("auth/recovery/start/", {"email": EMAIL}) for _attempt in range(4)]
        assert [answer.status_code for answer in answers] == [202, 202, 202, 429]
        assert len(mailoutbox) == EmailCode.MAX_PER_ADDRESS

    def test_recovery_does_not_bypass_2fa_either(self, user, mailoutbox):
        secret = turn_on_two_factor(user)
        browser = Browser()
        verification = start(browser)
        code = code_in(mailoutbox)
        assert verify(browser, verification=verification, code=code).json() == {"two_factor": True}
        response = verify(
            browser, verification=verification, code=code, two_factor_code=totp_code(secret)
        )
        assert "vault" in response.json()

    def test_no_secret_gets_into_the_logs(self, user, caplog, mailoutbox):
        caplog.set_level(logging.DEBUG)
        # Queries are logged only in development. Here they would hide a real leak.
        logging.getLogger("django.db.backends").setLevel(logging.INFO)
        browser = Browser()
        verification = start(browser)
        code = code_in(mailoutbox)
        wrong_key = random_base64(32)
        verify(browser, wrong_key, verification=verification, code="12344321")
        verify(browser, wrong_key, verification=verification, code=code)
        verify(browser, verification=verification, code=code)
        keys = new_keys()
        assert complete(browser, keys).status_code == 204

        secrets = [
            *(RECOVERY, wrong_key, code, code.replace(" ", ""), "12344321"),
            *(keys["auth_key"], keys["recovery_auth_key"]),
            *(copy["wrapped_key"] for copy in keys["vault_keys"]),
        ]
        for secret in secrets:
            assert secret not in caplog.text

    def test_a_recovery_does_not_free_a_place(self, user, mailoutbox):
        """Otherwise a stranger who fills the places would see that the address has an account:
        only the code of a registered address can be used before it expires."""
        for _code in range(EmailCode.MAX_PER_ADDRESS):
            started = Browser().post("auth/recovery/start/", {"email": EMAIL}).json()
        browser = Browser()
        code = code_in(mailoutbox)
        assert verify(browser, **started, code=code).status_code == 200
        stranger = Browser().post("auth/recovery/start/", {"email": EMAIL})
        assert (stranger.status_code, stranger.json()) == (429, {"code": "too_many_requests"})
        # The code itself is used up.
        again = verify(Browser(), **started, code=code)
        assert (again.status_code, again.json()) == (400, {"code": "code_expired"})
