"""Who can reach which endpoint. An endpoint that is missing here fails the test."""

import json
import re
import uuid
from collections.abc import Callable
from dataclasses import dataclass

import pytest
from django.contrib.sessions.models import Session
from django.urls import URLPattern, get_resolver

from apps.accounts.models import Invite, User
from apps.instance.models import InstanceSettings
from apps.security.models import BackupCode, UserSession
from apps.security.totp import new_backup_codes
from apps.vault.models import VaultItem

from .conftest import (
    Browser,
    choose,
    create_user,
    item_data,
    random_base64,
    turn_on_two_factor,
)

pytestmark = pytest.mark.django_db

PUBLIC = {
    "health/": "GET",
    "auth/csrf/": "GET",
    "auth/registration/": "GET",
    "auth/prelogin/": "POST",
    "auth/invite/": "POST",
    "auth/register/": "POST",
    "auth/verify-email/": "POST",
    "auth/login/": "POST",
    "auth/2fa/": "POST",
    "auth/recovery/start/": "POST",
    "auth/recovery/verify/": "POST",
    "auth/recovery/complete/": "POST",
}
FOR_USERS = {
    "auth/logout/": "POST",
    "account/": "GET",
    "account/password/": "POST",
    "account/recovery-key/": "POST",
    "account/2fa/": "POST",
    "account/2fa/confirm/": "POST",
    "account/2fa/disable/": "POST",
    "account/sessions/": "GET, DELETE",
    "account/audit/": "GET",
    "vaults/": "GET",
}
# Their address holds the IDs of a user's data. Someone else's IDs give 404, whatever the method.
FOR_OWNERS = {
    "account/sessions/<uuid:session_id>/": "DELETE",
    "vaults/<uuid:vault_id>/items/": "GET, POST",
    "vaults/<uuid:vault_id>/items/<uuid:item_id>/": "PUT, DELETE",
}
FOR_ADMINS = {
    "admin/users/": "GET",
    "admin/users/<uuid:user_id>/": "PATCH, DELETE",
    "admin/users/<uuid:user_id>/2fa/": "DELETE",
    "admin/invites/": "GET, POST",
    "admin/invites/<uuid:invite_id>/": "DELETE",
    "admin/settings/": "GET, PATCH",
    "admin/health/": "GET",
    "admin/test-email/": "POST",
}
# What a user without 2FA still gets while it is mandatory: the setup, and the way out.
TWO_FACTOR_SETUP = {"auth/logout/", "account/", "account/2fa/", "account/2fa/confirm/"}
METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]


def endpoints(patterns, prefix: str = "") -> set[str]:
    found = set()
    for pattern in patterns:
        route = prefix + str(pattern.pattern)
        if isinstance(pattern, URLPattern):
            found.add(route.removeprefix("api/v1/"))
        else:
            found |= endpoints(pattern.url_patterns, route)
    return found


def test_every_endpoint_is_listed():
    listed = [*PUBLIC, *FOR_USERS, *FOR_OWNERS, *FOR_ADMINS]
    assert endpoints(get_resolver().url_patterns) == set(listed)
    assert len(listed) == len(set(listed))
    # An address with an ID cannot be listed where the IDs of someone else are not tried.
    assert {route for route in [*PUBLIC, *FOR_USERS] if "<" in route} == set()
    assert all("<" in route for route in FOR_OWNERS)


def address(route: str, **ids) -> str:
    """Puts the IDs into the address. Those that are not given are made up."""
    return re.sub(r"<uuid:(\w+)>", lambda match: str(ids.get(match[1], uuid.uuid4())), route)


def request(browser: Browser, method: str, path: str, *, csrf: bool = True, body: str = "{}"):
    browser.get("auth/csrf/")
    headers = {"X-CSRFToken": browser.client.cookies["csrftoken"].value} if csrf else {}
    return browser.client.generic(
        method, f"/api/v1/{path}", body, content_type="application/json", headers=headers
    )


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize("route", [*FOR_USERS, *FOR_OWNERS, *FOR_ADMINS])
def test_without_a_session_everything_else_is_closed(browser, route, method):
    response = request(browser, method, address(route))
    assert response.status_code == 401
    assert method == "HEAD" or response.json() == {"code": "not_authenticated"}


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize("route", FOR_ADMINS)
def test_admin_endpoints_are_closed_to_users(route, method):
    """The answer is the same for an ID that exists, for one that does not and for one's own."""
    user, browser = logged_in("ayse@example.com")
    other = create_user("mehmet@example.com")
    invite = Invite.issue("zeynep@example.com")

    def snapshot() -> list:
        tables = (User, Invite, InstanceSettings)
        return [row for table in tables for row in table.objects.order_by("pk").values()]

    before = snapshot()
    for user_id, invite_id in (
        (other.pk, invite.public_id),
        (uuid.uuid4(), uuid.uuid4()),
        (user.pk, invite.public_id),
    ):
        path = address(route, user_id=user_id, invite_id=invite_id)
        response = request(browser, method, path)
        assert response.status_code == 403
        assert method == "HEAD" or response.json() == {"code": "permission_denied"}
    assert snapshot() == before


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize("route", [route for route in FOR_ADMINS if "<" in route])
def test_an_id_that_does_not_exist_is_not_found_for_an_admin(browser, route, method):
    key = random_base64(32)
    create_user("admin@example.com", is_admin=True, auth_key=key)
    browser.login("admin@example.com", key)
    response = request(browser, method, address(route))
    assert response.status_code == 404
    assert method == "HEAD" or response.json() == {"code": "not_found"}


@pytest.mark.parametrize("route", [*FOR_USERS, *FOR_OWNERS, *FOR_ADMINS])
def test_while_2fa_is_mandatory_a_session_without_it_gets_only_the_setup(browser, route):
    """Also an admin, and also a session that was open before."""
    key = random_base64(32)
    admin = create_user("admin@example.com", is_admin=True, auth_key=key)
    item = add_item(admin)
    browser.login("admin@example.com", key)
    listed = UserSession.objects.get(user=admin)
    # Everything behind these addresses belongs to the admin, so nothing else can refuse it.
    ids = {"vault_id": admin.vault.id, "item_id": item.id, "session_id": listed.id}
    path = address(
        route, **ids, user_id=admin.pk, invite_id=Invite.issue("x@example.com").public_id
    )
    choose(require_2fa=True)
    for method in METHODS:
        response = request(browser, method, path)
        if route in TWO_FACTOR_SETUP:
            assert response.status_code != 403, method
        else:
            assert response.status_code == 403, method
            assert method == "HEAD" or response.json() == {"code": "two_factor_required"}
        if route == "auth/logout/" and method == "POST":
            assert response.status_code == 204
            browser.login("admin@example.com", key)


def bodies_for_an_admin(method: str, route: str) -> str:
    """What the request needs so that it succeeds."""
    return json.dumps(
        {
            "PATCH admin/users/<uuid:user_id>/": {"is_admin": True},
            "POST admin/invites/": {"email": "zeynep@example.com"},
            "PATCH admin/settings/": {"registration_mode": "closed"},
        }.get(f"{method} {route}", {})
    )


@pytest.mark.parametrize(
    ("route", "method"),
    [(route, method) for route, methods in FOR_ADMINS.items() for method in methods.split(", ")],
)
@pytest.mark.usefixtures("with_email")
def test_no_answer_to_an_admin_contains_keys_or_encrypted_data(browser, route, method):
    key = random_base64(32)
    admin = create_user("admin@example.com", is_admin=True, auth_key=key)
    browser.login("admin@example.com", key)
    user = create_user("ayse@example.com")
    turn_on_two_factor(user)
    new_backup_codes(user)
    add_item(user)
    secrets = []
    for person in (admin, user):
        secrets += [person.password, person.kdf_salt, person.recovery_kit.auth_key_hash]
        for copy in person.vault.keys.all():
            secrets += [copy.wrapped_key, copy.nonce]
    for item in VaultItem.objects.all():
        secrets += [item.ciphertext, item.nonce]
    secrets += BackupCode.objects.values_list("code_hash", flat=True)
    invite = Invite.issue("mehmet@example.com")
    secrets += [invite.token, invite.token_hash]
    assert len(secrets) == 2 * 3 + 2 * 2 * 2 + 2 + 10 + 2
    assert all(len(secret) >= 16 for secret in secrets)

    path = address(route, user_id=user.pk, invite_id=invite.public_id)
    response = request(browser, method, path, body=bodies_for_an_admin(method, route))
    assert response.status_code in {200, 201, 204}, response.text
    # The names of the fields, too: an empty or shortened value would not be found above.
    names = ("password", "kdf", "salt", "nonce", "cipher", "wrapped", "hash", "vault", "secret")
    found = [text for text in (*secrets, *names) if text in response.text]
    assert found == []


# health/ is left out, because it only reads and has no use for a session.
@pytest.mark.parametrize("route", [*PUBLIC, *FOR_USERS, *FOR_OWNERS, *FOR_ADMINS][1:])
def test_changes_need_a_csrf_token(browser, route):
    key = random_base64(32)
    admin = create_user("admin@example.com", is_admin=True, auth_key=key)
    path = address(route, vault_id=admin.vault.id)
    for logged_in in (False, True):
        if logged_in:
            assert browser.login("admin@example.com", key).status_code == 204
        for method in ("POST", "PUT", "PATCH", "DELETE"):
            response = request(browser, method, path, csrf=False)
            assert (response.status_code, response.json()) == (403, {"code": "csrf_failed"})


def logged_in(email: str) -> tuple[User, Browser]:
    key = random_base64(32)
    user = create_user(email, auth_key=key)
    browser = Browser()
    assert browser.login(email, key).status_code == 204
    return user, browser


def add_item(user: User, **changes) -> VaultItem:
    data = item_data(**changes)
    return VaultItem.objects.create(vault=user.vault, **data)


@dataclass
class Target:
    """Mehmet's data behind an address, and a request to it that works for him."""

    ids: dict
    body: str
    query: str
    # What Ahmet's requests must leave as it was.
    snapshot: Callable[[], list]
    # Mehmet's IDs together with Ahmet's own, which must not lead to Mehmet's data either.
    mixed: tuple[dict, ...] = ()


def target(route: str, method: str, ahmet: User, mehmet: User) -> Target:
    if route.startswith("vaults/"):
        item = add_item(mehmet, revision=4)
        mixed = [{"vault_id": ahmet.vault.id, "item_id": item.id}] if "item_id" in route else []
        return Target(
            ids={"vault_id": mehmet.vault.id, "item_id": item.id},
            # A new item for POST, the next revision for PUT and the current one for DELETE.
            body=json.dumps(item_data(revision=1 if method == "POST" else 5)),
            query=f"?revision={item.revision}",
            snapshot=lambda: list(VaultItem.objects.values()),
            mixed=tuple(mixed),
        )
    if route.startswith("account/sessions/"):
        listed = UserSession.objects.get(user=mehmet)
        return Target(
            ids={"session_id": listed.id},
            body="{}",
            query="",
            snapshot=lambda: [
                list(UserSession.objects.filter(user=mehmet).values()),
                list(Session.objects.filter(pk=listed.session_id).values()),
            ],
        )
    raise AssertionError(f"Add Mehmet's data behind {route} to this test.")


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize("route", FOR_OWNERS)
def test_someone_elses_data_is_not_found(route, method):
    """Ahmet gets the same answer as for IDs that do not exist, and Mehmet's data stays as it was.

    The requests are complete: the same request from Mehmet works.
    """
    ahmet, as_ahmet = logged_in("ahmet@example.com")
    mehmet, as_mehmet = logged_in("mehmet@example.com")
    theirs = target(route, method, ahmet, mehmet)
    made_up = {name: uuid.uuid4() for name in theirs.ids}
    before = theirs.snapshot()

    for ids in (theirs.ids, made_up, *theirs.mixed):
        path = address(route, **ids) + theirs.query
        response = request(as_ahmet, method, path, body=theirs.body)
        assert response.status_code == 404, ids
        assert method == "HEAD" or response.json() == {"code": "not_found"}
    assert theirs.snapshot() == before

    path = address(route, **theirs.ids) + theirs.query
    assert request(as_mehmet, method, path, body=theirs.body).status_code in {200, 201, 204, 405}


def test_an_id_that_another_vault_uses_means_nothing_in_yours():
    ahmet, as_ahmet = logged_in("ahmet@example.com")
    mehmet, _as_mehmet = logged_in("mehmet@example.com")
    theirs = add_item(mehmet)
    mine = item_data(id=str(theirs.id))
    assert as_ahmet.post(f"vaults/{ahmet.vault.id}/items/", mine).status_code == 201
    assert VaultItem.objects.get(vault=mehmet.vault).ciphertext == theirs.ciphertext
    assert VaultItem.objects.get(vault=ahmet.vault).ciphertext == mine["ciphertext"]


def test_everyone_sees_only_their_own_data():
    people = {}
    for email in ("ahmet@example.com", "mehmet@example.com"):
        user, browser = logged_in(email)
        item = add_item(user)
        items = browser.get(f"vaults/{user.vault.id}/items/").json()
        sessions = browser.get("account/sessions/").json()
        history = browser.get("account/audit/").json()["events"]
        people[email] = (
            *(user, item, items, browser.get("account/").json(), browser.get("vaults/")),
            *(sessions, history),
        )

    for email, (user, item, items, account, vaults, sessions, history) in people.items():
        assert (account["email"], account["kdf_salt"]) == (email, user.kdf_salt)
        own = str(UserSession.objects.get(user=user).id)
        assert [(session["id"], session["current"]) for session in sessions] == [(own, True)]
        assert [event["event"] for event in history] == ["new_device"]
        master = user.vault.keys.get(kind="master")
        assert vaults.json() == [
            {
                "id": str(user.vault.id),
                "key": {
                    "kind": "master",
                    "version": 1,
                    "nonce": master.nonce,
                    "wrapped_key": master.wrapped_key,
                },
            }
        ]
        # Only recovery needs the other copy.
        assert user.vault.keys.get(kind="recovery").wrapped_key not in vaults.text
        assert [found["ciphertext"] for found in items["items"]] == [item.ciphertext]
