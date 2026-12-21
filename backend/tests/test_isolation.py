"""Who can reach which endpoint. An endpoint that is missing here fails the test."""

import json
import re
import uuid

import pytest
from django.urls import URLPattern, get_resolver

from apps.accounts.models import User
from apps.vault.models import VaultItem

from .conftest import Browser, create_user, item_data, random_base64

pytestmark = pytest.mark.django_db

PUBLIC = {
    "health/": "GET",
    "auth/csrf/": "GET",
    "auth/prelogin/": "POST",
    "auth/invite/": "POST",
    "auth/register/": "POST",
    "auth/verify-email/": "POST",
    "auth/login/": "POST",
}
FOR_USERS = {
    "auth/logout/": "POST",
    "account/": "GET",
    "vaults/": "GET",
}
# Their address holds the IDs of a user's data. Someone else's IDs give 404, whatever the method.
FOR_OWNERS = {
    "vaults/<uuid:vault_id>/items/": "GET, POST",
    "vaults/<uuid:vault_id>/items/<uuid:item_id>/": "PUT, DELETE",
}
FOR_ADMINS = {
    "admin/invites/": "POST",
}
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
@pytest.mark.parametrize("path", FOR_ADMINS)
def test_admin_endpoints_are_closed_to_users(browser, path, method):
    key = random_base64(32)
    create_user("ayse@example.com", auth_key=key)
    browser.login("ayse@example.com", key)
    assert request(browser, method, path).status_code == 403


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


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize("route", FOR_OWNERS)
def test_someone_elses_vault_is_not_found(route, method):
    """Ahmet gets the same answer as for IDs that do not exist, and Mehmet's data stays as it was.

    The requests are complete: the same request from Mehmet works.
    """
    ahmet, as_ahmet = logged_in("ahmet@example.com")
    mehmet, as_mehmet = logged_in("mehmet@example.com")
    target = add_item(mehmet, revision=4)
    # A new item for POST, the next revision for PUT and the current one for DELETE.
    body = json.dumps(item_data(revision=1 if method == "POST" else 5))
    query = f"?revision={target.revision}"
    attempts = [
        {"vault_id": mehmet.vault.id, "item_id": target.id},
        {"vault_id": uuid.uuid4(), "item_id": uuid.uuid4()},
    ]
    if "<uuid:item_id>" in route:
        # Ahmet's own vault does not hold Mehmet's item.
        attempts += [{"vault_id": ahmet.vault.id, "item_id": target.id}]
    before = list(VaultItem.objects.values())

    for ids in attempts:
        response = request(as_ahmet, method, address(route, **ids) + query, body=body)
        assert response.status_code == 404, ids
        assert method == "HEAD" or response.json() == {"code": "not_found"}
    assert list(VaultItem.objects.values()) == before

    path = address(route, vault_id=mehmet.vault.id, item_id=target.id) + query
    assert request(as_mehmet, method, path, body=body).status_code in {200, 201, 204, 405}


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
        people[email] = user, item, items, browser.get("account/").json(), browser.get("vaults/")

    for email, (user, item, items, account, vaults) in people.items():
        assert (account["email"], account["kdf_salt"]) == (email, user.kdf_salt)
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
