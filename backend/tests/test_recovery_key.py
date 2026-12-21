from unittest.mock import patch

import pytest

from apps.accounts.models import User
from apps.audit.models import AuditLog
from apps.security.models import RecoveryKit, hash_recovery_key
from apps.vault.models import VaultKey

from .conftest import Browser, account_data, create_user, random_base64

pytestmark = pytest.mark.django_db
EMAIL = "ayse@example.com"
AUTH_KEY, OLD_RECOVERY, NEW_RECOVERY = (random_base64(32) for _ in range(3))


@pytest.fixture
def user() -> User:
    return create_user(EMAIL, auth_key=AUTH_KEY, recovery_auth_key=OLD_RECOVERY)


@pytest.fixture
def browser(user) -> Browser:
    browser = Browser()
    assert browser.login(EMAIL, AUTH_KEY).status_code == 204
    return browser


def renewal(**changes) -> dict:
    copies = account_data()["vault_keys"]
    recovery = next(copy for copy in copies if copy["kind"] == "recovery")
    return {
        "auth_key": AUTH_KEY,
        "recovery_auth_key": NEW_RECOVERY,
        "vault_key": recovery,
        **changes,
    }


def stored(user: User) -> tuple:
    keys = VaultKey.objects.filter(vault__owner=user).order_by("kind")
    kit = RecoveryKit.objects.get(user=user)
    return kit.auth_key_hash, [(key.kind, key.nonce, key.wrapped_key) for key in keys]


def test_the_new_recovery_key_replaces_the_old_one(user, browser):
    master_before = VaultKey.objects.get(vault__owner=user, kind="master").wrapped_key
    request = renewal()
    assert browser.post("account/recovery-key/", request).status_code == 204

    kit = RecoveryKit.objects.get(user=user)
    assert kit.auth_key_hash == hash_recovery_key(NEW_RECOVERY)
    assert kit.auth_key_hash != hash_recovery_key(OLD_RECOVERY)
    recovery = VaultKey.objects.get(vault__owner=user, kind="recovery")
    assert (recovery.nonce, recovery.wrapped_key) == (
        request["vault_key"]["nonce"],
        request["vault_key"]["wrapped_key"],
    )
    # The password and the sessions stay as they are.
    assert VaultKey.objects.get(vault__owner=user, kind="master").wrapped_key == master_before
    assert browser.get("vaults/").status_code == 200
    assert Browser("198.51.100.1").login(EMAIL, AUTH_KEY).status_code == 204


def test_records_the_renewal(user, browser):
    assert browser.post("account/recovery-key/", renewal()).status_code == 204
    latest = AuditLog.objects.filter(user=user).latest("created_at")
    assert (latest.event, latest.ip) == ("recovery_key_renewed", "203.0.113.7")


def test_a_wrong_password_changes_nothing(user, browser):
    before = stored(user)
    response = browser.post("account/recovery-key/", renewal(auth_key=random_base64(32)))
    assert (response.status_code, response.json()) == (400, {"code": "invalid_credentials"})
    assert stored(user) == before
    assert not AuditLog.objects.filter(event="recovery_key_renewed").exists()


def test_wrong_passwords_count_toward_the_lockout(user, browser):
    wrong = renewal(auth_key=random_base64(32))
    answers = [browser.post("account/recovery-key/", wrong).status_code for _ in range(5)]
    assert answers == [400] * 4 + [429]
    assert browser.post("account/recovery-key/", renewal()).status_code == 429
    assert RecoveryKit.objects.get(user=user).auth_key_hash == hash_recovery_key(OLD_RECOVERY)


def test_a_renewal_that_is_cut_off_keeps_the_old_key(user, browser):
    before = stored(user)
    browser.client.raise_request_exception = False
    with patch("apps.security.views.replace_vault_key", side_effect=RuntimeError("cut off")):
        assert browser.post("account/recovery-key/", renewal()).status_code == 500
    assert stored(user) == before


@pytest.mark.parametrize(
    "changes",
    [
        {"vault_key": account_data()["vault_keys"][0]},
        {"recovery_auth_key": "short"},
        {"auth_key": None},
    ],
    ids=["master copy", "broken key", "no login key"],
)
def test_refuses_data_that_breaks_the_format(user, browser, changes):
    before = stored(user)
    response = browser.post("account/recovery-key/", renewal(**changes))
    assert response.status_code == 400
    assert response.json() == {"code": "invalid", "fields": list(changes)}
    assert stored(user) == before


@pytest.mark.usefixtures("with_email")
def test_no_email_is_sent(user, browser, mailoutbox, django_capture_on_commit_callbacks):
    mailoutbox.clear()
    with django_capture_on_commit_callbacks(execute=True):
        assert browser.post("account/recovery-key/", renewal()).status_code == 204
    assert mailoutbox == []
