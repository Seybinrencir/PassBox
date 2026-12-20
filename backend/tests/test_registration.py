import json
import re
from datetime import timedelta
from unittest.mock import patch

import pytest
from django.db import IntegrityError, connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.accounts.models import Invite, PendingRegistration, User
from apps.security.models import RecoveryKit
from apps.vault.models import Vault, VaultKey

from .conftest import Browser, account_data, create_user, random_base64, token_of

pytestmark = pytest.mark.django_db
EMAIL = "ayse@example.com"


def request_for(email: str = EMAIL, **changes) -> dict:
    _invite, link = Invite.issue(email)
    return {"invite": token_of(link), **account_data(**changes)}


def registered_after_the_invite() -> dict:
    """The invite stays open in spite of the account. The app prevents this, the test forces it."""
    create_user(EMAIL)
    return request_for(EMAIL)


# Without email


def test_creates_the_account_and_its_vault(browser):
    request = request_for()
    response = browser.post("auth/register/", request)
    assert (response.status_code, response.json()) == (201, {"verification": None})

    user = User.objects.get()
    assert (user.email, user.is_staff, user.email_verified_at) == (EMAIL, False, None)
    assert (user.kdf_salt, user.kdf_params) == (request["kdf_salt"], request["kdf_params"])
    assert user.check_password(request["auth_key"])
    assert str(user.vault.id) == request["vault_id"]
    stored = list(user.vault.keys.values("kind", "version", "nonce", "wrapped_key"))
    assert sorted(stored, key=lambda key: key["kind"]) == request["vault_keys"]
    assert request["recovery_auth_key"] not in str(RecoveryKit.objects.values().get(user=user))
    assert Browser().login(EMAIL, request["auth_key"]).status_code == 204


def test_an_invite_works_only_once(browser):
    request = request_for()
    assert browser.post("auth/register/", request).status_code == 201
    response = browser.post("auth/register/", request | account_data())
    assert (response.status_code, response.json()) == (400, {"code": "invite_invalid"})
    assert User.objects.get().check_password(request["auth_key"])


def test_registering_ends_the_other_invites_of_the_address(browser):
    request = request_for()
    # Two admins can create an invite at the same moment.
    Invite.objects.create(
        email=EMAIL, token_hash="other", expires_at=timezone.now() + timedelta(hours=1)
    )
    assert browser.post("auth/register/", request).status_code == 201
    assert not Invite.objects.open().exists()


def test_a_registered_address_looks_like_a_closed_invite(browser):
    response = browser.post("auth/register/", registered_after_the_invite())
    assert (response.status_code, response.json()) == (400, {"code": "invite_invalid"})
    assert User.objects.count() == 1


def test_nobody_can_take_over_an_existing_vault(browser):
    victim = create_user("mehmet@example.com")
    with pytest.raises(IntegrityError):
        browser.post("auth/register/", request_for(vault_id=str(victim.vault.id)))


@pytest.mark.django_db(transaction=True)
def test_creates_everything_or_nothing(browser):
    request = request_for()
    with (
        patch.object(VaultKey.objects, "bulk_create", side_effect=RuntimeError),
        pytest.raises(RuntimeError),
    ):
        browser.post("auth/register/", request)
    assert not User.objects.exists()
    assert not Vault.objects.exists()
    # The invite is still open, so the user can try again.
    assert browser.post("auth/register/", request).status_code == 201


def test_nobody_can_make_themselves_an_admin(browser):
    request = request_for() | {"email": "admin@example.com", "is_admin": True, "is_staff": True}
    assert browser.post("auth/register/", request).status_code == 201
    user = User.objects.get()
    assert (user.email, user.is_staff) == (EMAIL, False)


def changed(field: str, **changes) -> dict:
    return {field: account_data()[field] | changes}


def keys(**changes) -> dict:
    master, recovery = account_data()["vault_keys"]
    return {"vault_keys": [master | changes, recovery]}


@pytest.mark.parametrize(
    "changes",
    [
        {"auth_key": random_base64(31)},
        {"auth_key": random_base64(33)},
        {"auth_key": random_base64(32).rstrip("=")},
        {"auth_key": " " + random_base64(32)},
        {"auth_key": random_base64(32) + "\n"},
        # The same bytes in the other spelling that base64 allows.
        {"auth_key": "A" * 42 + "B="},
        {"auth_key": "şifre"},
        {"auth_key": None},
        {"recovery_auth_key": random_base64(16)},
        {"kdf_salt": random_base64(15)},
        changed("kdf_params", algorithm="pbkdf2"),
        changed("kdf_params", memory_kib=19 * 1024 - 1),
        changed("kdf_params", memory_kib=256 * 1024 + 1),
        changed("kdf_params", iterations=1),
        changed("kdf_params", iterations=11),
        changed("kdf_params", parallelism=0),
        changed("kdf_params", parallelism=5),
        {"kdf_params": {}},
        {"vault_id": "1"},
        keys(version=2),
        keys(nonce=random_base64(16)),
        keys(wrapped_key=random_base64(32)),
        keys(kind="recovery"),
        keys(kind="other"),
        {"vault_keys": account_data()["vault_keys"][:1]},
        {"vault_keys": []},
    ],
    ids=lambda changes: json.dumps(changes)[:60],
)
def test_refuses_data_that_breaks_the_format(browser, changes):
    request = request_for(**changes)
    response = browser.post("auth/register/", request)
    assert response.status_code == 400
    assert response.json() == {"code": "invalid", "fields": list(changes)}
    assert not User.objects.exists()


# With email


def code_in(mailbox) -> str:
    [code] = set(re.findall(r"^\d{4} \d{4}$", mailbox[-1].body, re.MULTILINE))
    return code


@pytest.mark.usefixtures("with_email")
class TestWithEmail:
    def test_the_account_is_created_only_after_the_code(self, browser, mailoutbox):
        request = request_for()
        response = browser.post("auth/register/", request)
        assert response.status_code == 202
        assert not User.objects.exists()
        [mail] = mailoutbox
        assert mail.to == [EMAIL]

        verification = {**response.json(), "code": code_in(mailoutbox)}
        assert browser.post("auth/verify-email/", verification).status_code == 204
        user = User.objects.get()
        assert user.email_verified_at is not None
        assert str(user.vault.id) == request["vault_id"]
        assert browser.login(EMAIL, request["auth_key"]).status_code == 204
        assert not PendingRegistration.objects.exists()

        # The code and the invite are used up.
        again = browser.post("auth/verify-email/", verification)
        assert again.json() == {"code": "code_expired"}
        assert browser.post("auth/register/", request).json() == {"code": "invite_invalid"}

    def test_a_registered_address_cannot_be_told_apart(self, mailoutbox, settings):
        def attempt(request: dict) -> list:
            browser, seen = Browser(), []
            token = {"invite": request["invite"]}
            answers = [
                browser.post("auth/invite/", token),
                browser.post("auth/register/", request),
            ]
            verification = answers[-1].json()
            wrong_codes = ["00000000"] * PendingRegistration.MAX_ATTEMPTS + ["00000000"]
            answers += [
                browser.post("auth/verify-email/", {**verification, "code": code})
                for code in wrong_codes
            ]
            # The last way to find out would be to log in with the new password.
            answers += [
                browser.post("auth/prelogin/", {"email": EMAIL}),
                browser.login(EMAIL, request["auth_key"]),
                browser.post("auth/register/", request),
            ]
            for answer in answers:
                # Salts and IDs are random; everything else must be equal.
                body = re.sub(r'"(kdf_salt|verification)":"[^"]+"', r'"\1":"*"', answer.text)
                cookies = sorted(answer.cookies)
                seen.append((answer.status_code, body, sorted(answer.headers.items()), cookies))
            return seen

        new = attempt(request_for(EMAIL))
        assert [mail.to for mail in mailoutbox] == [[EMAIL]] * 2
        assert code_in(mailoutbox)
        Invite.objects.all().delete()
        mailoutbox.clear()

        registered = attempt(registered_after_the_invite())
        assert registered == new
        assert User.objects.count() == 1
        # Only the owner of the address learns it, and the email carries no code.
        assert [mail.to for mail in mailoutbox] == [[EMAIL]] * 2
        assert "already has an account" in mailoutbox[0].body
        assert settings.PASSBOX_URL in mailoutbox[0].body
        assert not re.search(r"\d{4} \d{4}", mailoutbox[0].body)

    @pytest.mark.parametrize("request_body", [request_for, registered_after_the_invite])
    def test_the_request_does_not_look_the_address_up(self, request_body):
        """If it did, the time it takes could reveal whether the address is registered."""
        browser, request = Browser(), request_body()
        browser.get("auth/csrf/")
        with (
            patch("apps.accounts.views.send_registration_email.delay") as delay,
            CaptureQueriesContext(connection) as queries,
        ):
            response = browser.post("auth/register/", request)
        assert response.status_code == 202
        assert not [query["sql"] for query in queries if "accounts_user" in query["sql"]]
        # The task gets only the ID: neither the address nor the code ends up in Redis.
        delay.assert_called_once_with(response.json()["verification"])

    def test_the_code_is_refused_after_five_wrong_ones(self, browser, mailoutbox):
        verification = browser.post("auth/register/", request_for()).json()
        for _attempt in range(5):
            wrong = browser.post("auth/verify-email/", {**verification, "code": "00000000"})
            assert (wrong.status_code, wrong.json()) == (400, {"code": "code_invalid"})
        right = browser.post("auth/verify-email/", {**verification, "code": code_in(mailoutbox)})
        assert (right.status_code, right.json()) == (400, {"code": "code_expired"})
        assert not User.objects.exists()

    def test_an_expired_code_is_refused(self, browser, mailoutbox):
        verification = browser.post("auth/register/", request_for()).json()
        assert PendingRegistration.objects.get().expires_at <= timezone.now() + timedelta(hours=1)
        PendingRegistration.objects.update(expires_at=timezone.now())
        response = browser.post("auth/verify-email/", {**verification, "code": code_in(mailoutbox)})
        assert (response.status_code, response.json()) == (400, {"code": "code_expired"})
        assert not User.objects.exists()

    def test_a_code_belongs_to_a_single_attempt(self, mailoutbox):
        """Someone who got hold of the link cannot have their own data confirmed by the victim."""
        request = request_for()
        stranger, owner = Browser(), Browser()
        stranger.post("auth/register/", request | account_data())
        strangers_code = code_in(mailoutbox)
        verification = owner.post("auth/register/", request).json()
        wrong = owner.post("auth/verify-email/", {**verification, "code": strangers_code})
        assert wrong.json() == {"code": "code_invalid"}
        right = owner.post("auth/verify-email/", {**verification, "code": code_in(mailoutbox)})
        assert right.status_code == 204
        assert User.objects.get().check_password(request["auth_key"])

    def test_the_number_of_emails_is_limited(self, browser, mailoutbox):
        request = request_for()
        statuses = [browser.post("auth/register/", request).status_code for _ in range(6)]
        assert statuses == [202] * 5 + [429]
        assert len(mailoutbox) == 5

    def test_neither_the_code_nor_the_keys_are_stored(self, browser, mailoutbox):
        request = request_for()
        browser.post("auth/register/", request)
        stored = str(PendingRegistration.objects.values().get())
        for secret in (request["auth_key"], request["recovery_auth_key"], request["invite"]):
            assert secret not in stored
        assert code_in(mailoutbox).replace(" ", "") not in stored
