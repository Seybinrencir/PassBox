"""Who can reach which endpoint. An endpoint that is missing here fails the test."""

import json

import pytest
from django.urls import URLPattern, get_resolver

from .conftest import Browser, create_user, random_base64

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
    listed = [*PUBLIC, *FOR_USERS, *FOR_ADMINS]
    assert endpoints(get_resolver().url_patterns) == set(listed)
    assert len(listed) == len(set(listed))


def request(browser: Browser, method: str, path: str, *, csrf: bool = True):
    browser.get("auth/csrf/")
    headers = {"X-CSRFToken": browser.client.cookies["csrftoken"].value} if csrf else {}
    return browser.client.generic(
        method, f"/api/v1/{path}", "{}", content_type="application/json", headers=headers
    )


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize("path", [*FOR_USERS, *FOR_ADMINS])
def test_without_a_session_everything_else_is_closed(browser, path, method):
    response = request(browser, method, path)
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
@pytest.mark.parametrize("path", [*PUBLIC, *FOR_USERS, *FOR_ADMINS][1:])
def test_changes_need_a_csrf_token(browser, path):
    key = random_base64(32)
    create_user("admin@example.com", is_admin=True, auth_key=key)
    for logged_in in (False, True):
        if logged_in:
            assert browser.login("admin@example.com", key).status_code == 204
        for method in ("POST", "PUT", "PATCH", "DELETE"):
            response = request(browser, method, path, csrf=False)
            assert (response.status_code, response.json()) == (403, {"code": "csrf_failed"})


def test_everyone_sees_only_their_own_data():
    people = {}
    for email in ("ahmet@example.com", "mehmet@example.com"):
        key = random_base64(32)
        user = create_user(email, auth_key=key)
        browser = Browser()
        browser.login(email, key)
        people[email] = user, browser.get("account/").json(), browser.get("vaults/").json()

    for email, (user, account, vaults) in people.items():
        assert (account["email"], account["kdf_salt"]) == (email, user.kdf_salt)
        master = user.vault.keys.get(kind="master")
        assert vaults == [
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
        assert user.vault.keys.get(kind="recovery").wrapped_key not in json.dumps(vaults)
