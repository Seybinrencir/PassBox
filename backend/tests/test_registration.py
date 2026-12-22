import json
import re
import threading
from datetime import timedelta
from unittest.mock import patch

import pytest
from django.db import IntegrityError, connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.accounts.models import Invite, PendingRegistration, User
from apps.security.models import RecoveryKit
from apps.vault.models import Vault, VaultKey

from .conftest import Browser, account_data, choose, create_user, random_base64

pytestmark = pytest.mark.django_db
EMAIL = "ayse@example.com"


def request_for(email: str = EMAIL, **changes) -> dict:
    return {"invite": Invite.issue(email).token, **account_data(**changes)}


def public_request(email: str = EMAIL, **changes) -> dict:
    """What the browser sends in public mode, where there is no invite."""
    choose(registration_mode="public")
    return {"email": email, **account_data(**changes)}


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
    request = request_for() | {"is_admin": True, "is_staff": True}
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


@pytest.mark.parametrize("by", [{"invite": "0" * 32, "email": EMAIL}, {}])
def test_needs_either_an_invite_or_an_address(browser, by):
    choose(registration_mode="public")
    response = browser.post("auth/register/", {**by, **account_data()})
    assert (response.status_code, response.json()) == (
        400,
        {"code": "invalid", "fields": ["invite"]},
    )


# Who can register


@pytest.mark.parametrize(
    ("chosen", "email_host", "mode"),
    [
        (None, "mail.example.com", "invite"),
        ("invite", "mail.example.com", "invite"),
        ("public", "mail.example.com", "public"),
        # The email settings were removed from the server after an admin had chosen it.
        ("public", "", "invite"),
        ("closed", "", "closed"),
    ],
)
def test_everyone_can_ask_who_can_register(browser, settings, chosen, email_host, mode):
    settings.EMAIL_HOST = email_host
    if chosen:
        choose(registration_mode=chosen)
    response = browser.get("auth/registration/")
    assert (response.status_code, response.json()) == (200, {"mode": mode})


CLOSED = (403, {"code": "registration_closed"})


@pytest.mark.parametrize(
    ("mode", "email_host"),
    [("invite", "mail.example.com"), ("closed", "mail.example.com"), ("public", "")],
)
def test_without_an_invite_only_public_mode_lets_anyone_in(
    browser, settings, mailoutbox, mode, email_host
):
    settings.EMAIL_HOST = email_host
    request = public_request()
    choose(registration_mode=mode)
    response = browser.post("auth/register/", request)
    assert (response.status_code, response.json()) == CLOSED
    assert not PendingRegistration.objects.exists()
    assert not User.objects.exists()
    assert mailoutbox == []


def test_open_invites_stop_working_while_registration_is_closed(browser):
    request = request_for()
    choose(registration_mode="closed")
    for path in ("auth/invite/", "auth/register/"):
        response = browser.post(path, request)
        assert (response.status_code, response.json()) == CLOSED
    assert not User.objects.exists()
    choose(registration_mode="invite")
    assert browser.post("auth/invite/", request).json() == {"email": EMAIL}
    assert browser.post("auth/register/", request).status_code == 201


def test_an_invite_of_the_command_works_in_every_mode(browser):
    """Otherwise nobody could get back in after the last admin has lost their account."""
    choose(registration_mode="closed")
    invite = Invite.issue(EMAIL, is_admin=True)
    assert browser.post("auth/invite/", {"invite": invite.token}).json() == {"email": EMAIL}
    request = {"invite": invite.token, **account_data()}
    assert browser.post("auth/register/", request).status_code == 201
    assert User.objects.get().is_staff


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

    @pytest.mark.parametrize(
        ("new_request", "registered_request"),
        [
            (request_for, registered_after_the_invite),
            (public_request, lambda: create_user(EMAIL) and public_request()),
        ],
        ids=["invite", "public"],
    )
    def test_a_registered_address_cannot_be_told_apart(
        self, mailoutbox, settings, new_request, registered_request
    ):
        def attempt(request: dict) -> list:
            browser, seen = Browser(), []
            answers = [
                browser.get("auth/registration/"),
                browser.post("auth/invite/", {"invite": request.get("invite", "0")}),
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

        new = attempt(new_request())
        assert [mail.to for mail in mailoutbox] == [[EMAIL]] * 2
        assert code_in(mailoutbox)
        Invite.objects.all().delete()
        PendingRegistration.objects.all().delete()
        mailoutbox.clear()

        registered = attempt(registered_request())
        assert registered == new
        assert User.objects.count() == 1
        # Only the owner of the address learns it, and the email carries no code.
        assert [mail.to for mail in mailoutbox] == [[EMAIL]] * 2
        assert "already has an account" in mailoutbox[0].body
        assert settings.PASSBOX_URL in mailoutbox[0].body
        assert not re.search(r"\d{4} \d{4}", mailoutbox[0].body)

    @pytest.mark.parametrize(
        "request_body", [request_for, registered_after_the_invite, public_request]
    )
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

    def test_the_admin_can_close_registration_before_the_code_is_typed(self, browser, mailoutbox):
        for new_request, mode in ((public_request, "invite"), (request_for, "closed")):
            verification = browser.post("auth/register/", new_request()).json()
            choose(registration_mode=mode)
            typed = {**verification, "code": code_in(mailoutbox)}
            response = browser.post("auth/verify-email/", typed)
            assert (response.status_code, response.json()) == CLOSED
        assert not User.objects.exists()


@pytest.mark.usefixtures("with_email")
class TestPublicMode:
    def test_the_owner_of_the_address_gets_an_account(self, browser, mailoutbox):
        invite = Invite.issue(EMAIL)
        request = public_request("Ayse@Example.com") | {"is_admin": True}
        response = browser.post("auth/register/", request)
        assert response.status_code == 202
        assert not User.objects.exists()
        [mail] = mailoutbox
        assert mail.to == [EMAIL]

        verification = {**response.json(), "code": code_in(mailoutbox)}
        assert browser.post("auth/verify-email/", verification).status_code == 204
        user = User.objects.get()
        assert (user.email, user.is_staff) == (EMAIL, False)
        assert user.email_verified_at is not None
        assert browser.login(EMAIL, request["auth_key"]).status_code == 204
        # The open invite of the address has ended, and the code works only once.
        assert not Invite.objects.filter(pk=invite.pk).exists()
        again = browser.post("auth/verify-email/", verification)
        assert (again.status_code, again.json()) == (400, {"code": "code_expired"})
        assert request["vault_id"] not in str(PendingRegistration.objects.values())

    def test_an_address_gets_only_a_few_emails(self, browser, mailoutbox):
        statuses = [
            browser.post("auth/register/", public_request()).status_code for _attempt in range(4)
        ]
        assert statuses == [202] * 3 + [429]
        assert len(mailoutbox) == 3
        # Nobody else has to wait.
        assert browser.post("auth/register/", public_request("m@example.com")).status_code == 202

    def test_a_new_account_does_not_free_a_place(self, browser, mailoutbox):
        """Otherwise a stranger who fills the places would see when the address gets an account."""
        answers = [browser.post("auth/register/", public_request()).json() for _ in range(3)]
        verification = {**answers[-1], "code": code_in(mailoutbox)}
        assert browser.post("auth/verify-email/", verification).status_code == 204
        stranger = Browser()
        assert stranger.post("auth/register/", public_request()).status_code == 429
        wrong = stranger.post("auth/verify-email/", {**answers[0], "code": "00000000"})
        assert (wrong.status_code, wrong.json()) == (400, {"code": "code_invalid"})

    def test_a_client_can_start_only_a_few_registrations(self, mailoutbox):
        with patch("apps.accounts.registration.PUBLIC_PER_CLIENT_AND_HOUR", 2):
            statuses = [
                Browser().post("auth/register/", public_request(f"{n}@example.com")).status_code
                for n in range(3)
            ]
            assert statuses == [202, 202, 429]
            other = Browser("198.51.100.20")
            assert other.post("auth/register/", public_request()).status_code == 202
            # An invite is not limited by what others do from the same address.
            assert Browser().post("auth/register/", request_for()).status_code == 202
        assert len(mailoutbox) == 4

    @pytest.mark.django_db(transaction=True)
    def test_two_codes_of_one_address_at_the_same_time_give_one_account(self, mailoutbox):
        typed = []
        for _attempt in range(2):
            answer = Browser().post("auth/register/", public_request()).json()
            typed.append({**answer, "code": code_in(mailoutbox)})
        browsers = [Browser(), Browser()]
        for browser in browsers:
            browser.get("auth/csrf/")
        barrier = threading.Barrier(2)
        answers = []

        def verify(browser: Browser, data: dict) -> None:
            barrier.wait()
            try:
                response = browser.post("auth/verify-email/", data)
                answers.append((response.status_code, response.text))
            finally:
                connection.close()

        threads = [
            threading.Thread(target=verify, args=arguments)
            for arguments in zip(browsers, typed, strict=True)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        assert sorted(answers) == [(204, ""), (400, '{"code":"code_expired"}')]
        assert User.objects.count() == Vault.objects.count() == 1
