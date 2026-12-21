from unittest.mock import patch

import pytest
from django.contrib.sessions.models import Session

from apps.accounts.models import User
from apps.audit.models import AuditLog
from apps.vault.models import VaultKey

from .conftest import Browser, account_data, create_user, random_base64

pytestmark = pytest.mark.django_db
EMAIL = "ayse@example.com"
OLD_KEY, NEW_KEY = random_base64(32), random_base64(32)


@pytest.fixture
def user() -> User:
    return create_user(EMAIL, auth_key=OLD_KEY)


def change(**changes) -> dict:
    new = account_data(auth_key=NEW_KEY)
    master = next(copy for copy in new["vault_keys"] if copy["kind"] == "master")
    return {
        "auth_key": OLD_KEY,
        "new_auth_key": NEW_KEY,
        "kdf_salt": new["kdf_salt"],
        "kdf_params": new["kdf_params"] | {"memory_kib": 128 * 1024},
        "vault_key": master,
        **changes,
    }


def logged_in(address: str = "203.0.113.7") -> Browser:
    browser = Browser(address)
    assert browser.login(EMAIL, OLD_KEY).status_code == 204
    return browser


def copies(user: User) -> dict:
    keys = VaultKey.objects.filter(vault__owner=user)
    return {key.kind: (key.nonce, key.wrapped_key) for key in keys}


def test_the_new_password_replaces_the_old_one(user):
    browser = logged_in()
    request = change()
    recovery_before = copies(user)["recovery"]
    assert browser.post("account/password/", request).status_code == 204

    assert Browser("198.51.100.1").login(EMAIL, OLD_KEY).status_code == 400
    assert Browser("198.51.100.2").login(EMAIL, NEW_KEY).status_code == 204
    settings = Browser().post("auth/prelogin/", {"email": EMAIL}).json()
    assert settings == {"kdf_salt": request["kdf_salt"], "kdf_params": request["kdf_params"]}
    master = request["vault_key"]
    assert copies(user) == {
        "master": (master["nonce"], master["wrapped_key"]),
        # Only the copy of the password changes; the Recovery Key keeps working.
        "recovery": recovery_before,
    }
    assert AuditLog.objects.filter(user=user, event="password_changed").count() == 1


def test_other_sessions_end_and_this_one_gets_a_new_key(user):
    browser, phone = logged_in(), logged_in("203.0.113.8")
    old_cookie = browser.client.cookies["sessionid"].value
    assert browser.post("account/password/", change()).status_code == 204

    assert phone.get("vaults/").status_code == 401
    assert browser.get("vaults/").status_code == 200
    assert browser.client.cookies["sessionid"].value != old_cookie
    stolen = Browser()
    stolen.client.cookies["sessionid"] = old_cookie
    assert stolen.get("vaults/").status_code == 401
    # This session stays on the list, under its new key.
    [listed] = browser.get("account/sessions/").json()
    assert listed["current"]
    assert Session.objects.count() == 1


def test_a_wrong_old_password_changes_nothing(user):
    browser = logged_in()
    before = (User.objects.values().get(), copies(user))
    response = browser.post("account/password/", change(auth_key=random_base64(32)))
    assert (response.status_code, response.json()) == (400, {"code": "invalid_credentials"})
    assert (User.objects.values().get(), copies(user)) == before
    assert browser.get("vaults/").status_code == 200


def test_wrong_old_passwords_count_toward_the_lockout(user):
    browser = logged_in()
    wrong = change(auth_key=random_base64(32))
    answers = [browser.post("account/password/", wrong).status_code for _ in range(5)]
    assert answers == [400] * 4 + [429]
    response = browser.post("account/password/", change())
    assert (response.status_code, response.json()) == (429, {"code": "locked_out"})
    assert Browser().login(EMAIL, OLD_KEY).status_code == 429
    assert User.objects.get().check_password(OLD_KEY)


def test_a_change_that_is_cut_off_halfway_leaves_the_old_password(user):
    browser, phone = logged_in(), logged_in("203.0.113.8")
    before = (User.objects.values().get(), copies(user))
    browser.client.raise_request_exception = False
    with patch("apps.security.views.replace_vault_key", side_effect=RuntimeError("cut off")):
        assert browser.post("account/password/", change()).status_code == 500

    assert (User.objects.values().get(), copies(user)) == before
    assert not AuditLog.objects.filter(event="password_changed").exists()
    assert Browser("198.51.100.1").login(EMAIL, OLD_KEY).status_code == 204
    assert Browser("198.51.100.2").login(EMAIL, NEW_KEY).status_code == 400
    assert phone.get("vaults/").status_code == 200


@pytest.mark.usefixtures("user")
@pytest.mark.parametrize(
    "changes",
    [
        {"vault_key": account_data()["vault_keys"][1]},
        {"kdf_params": account_data()["kdf_params"] | {"memory_kib": 1024}},
        {"new_auth_key": "short"},
        {"auth_key": None},
    ],
    ids=["recovery copy", "weak settings", "broken key", "no old key"],
)
def test_refuses_data_that_breaks_the_format(changes):
    browser = logged_in()
    response = browser.post("account/password/", change(**changes))
    assert response.status_code == 400
    assert response.json() == {"code": "invalid", "fields": list(changes)}
    assert User.objects.get().check_password(OLD_KEY)


@pytest.mark.usefixtures("with_email")
def test_the_user_is_told_by_email(user, mailoutbox, settings, django_capture_on_commit_callbacks):
    browser = logged_in()
    mailoutbox.clear()
    with django_capture_on_commit_callbacks(execute=True):
        assert browser.post("account/password/", change()).status_code == 204
    [mail] = mailoutbox
    assert mail.to == [EMAIL]
    assert "Master Password of your PassBox account was changed" in mail.body
    assert f"{settings.PASSBOX_URL}/recover" in mail.body
    assert NEW_KEY not in mail.body
