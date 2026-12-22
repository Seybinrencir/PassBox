import json
import re
import time
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

import pytest
from django.contrib.sessions.models import Session
from django.core.cache import cache
from django.utils import timezone

from apps.accounts.models import User
from apps.accounts.views import DEFAULT_KDF_PARAMS
from apps.security.hashers import LoginKeyHasher

from .conftest import Browser, create_user, random_base64

pytestmark = pytest.mark.django_db
EMAIL = "ayse@example.com"
KEY, WRONG_KEY = random_base64(32), random_base64(32)


@pytest.fixture
def user() -> User:
    return create_user(EMAIL, auth_key=KEY)


def answer(response) -> tuple:
    return response.status_code, response.text, sorted(response.headers.items())


# Session


@pytest.mark.usefixtures("user")
def test_a_login_without_a_csrf_token_is_refused(browser):
    body = {"email": EMAIL, "auth_key": KEY}
    response = browser.client.post("/api/v1/auth/login/", body, content_type="application/json")
    assert (response.status_code, response.json()) == (403, {"code": "csrf_failed"})
    assert browser.get("account/").status_code == 401


@pytest.mark.usefixtures("user")
def test_a_login_from_another_site_is_refused(browser):
    browser.get("auth/csrf/")
    response = browser.client.post(
        "/api/v1/auth/login/",
        {"email": EMAIL, "auth_key": KEY},
        content_type="application/json",
        headers={
            "X-CSRFToken": browser.client.cookies["csrftoken"].value,
            "Origin": "https://evil.test",
        },
    )
    assert (response.status_code, response.json()) == (403, {"code": "csrf_failed"})


@pytest.mark.usefixtures("user")
def test_the_token_in_the_answer_works_only_with_its_own_cookie(browser):
    def login(token: str):
        body = {"email": EMAIL, "auth_key": KEY}
        headers = {"X-CSRFToken": token}
        return browser.client.post("/api/v1/auth/login/", body, "application/json", headers=headers)

    someone_else = Browser("198.51.100.4").get("auth/csrf/").json()["token"]
    token = browser.get("auth/csrf/").json()["token"]
    assert login(someone_else).status_code == 403
    assert login(token).status_code == 204


def test_login_opens_a_session_for_seven_days(browser, user):
    response = browser.login(" AYSE@example.com ", KEY)
    assert (response.status_code, response.content) == (204, b"")
    cookie = response.cookies["sessionid"]
    assert (cookie["httponly"], cookie["path"]) == (True, "/")
    assert cookie["max-age"] == timedelta(days=7).total_seconds()
    remaining = Session.objects.get().expire_date - timezone.now()
    assert timedelta(days=6, hours=23) < remaining <= timedelta(days=7)

    account = browser.get("account/")
    assert account.json() == {
        "email": EMAIL,
        "is_admin": False,
        "two_factor": None,
        "two_factor_required": False,
        "kdf_salt": user.kdf_salt,
        "kdf_params": user.kdf_params,
    }


@pytest.mark.usefixtures("user")
def test_an_expired_session_is_refused(browser):
    browser.login(EMAIL, KEY)
    Session.objects.update(expire_date=timezone.now())
    response = browser.get("account/")
    assert (response.status_code, response.json()) == (401, {"code": "not_authenticated"})


@pytest.mark.usefixtures("user")
def test_login_does_not_continue_the_session_of_someone_else(browser):
    """Otherwise an attacker could plant their own session in a browser and share it later."""
    attackers_key = random_base64(32)
    create_user("attacker@example.com", auth_key=attackers_key)
    browser.login("attacker@example.com", attackers_key)
    planted = {name: browser.client.cookies[name].value for name in ("sessionid", "csrftoken")}

    browser.login(EMAIL, KEY)
    assert browser.get("account/").json()["email"] == EMAIL
    for name, value in planted.items():
        assert browser.client.cookies[name].value != value
    assert not Session.objects.filter(session_key=planted["sessionid"]).exists()


@pytest.mark.usefixtures("user")
def test_logout_ends_the_session_on_the_server(browser):
    browser.login(EMAIL, KEY)
    stolen = browser.client.cookies["sessionid"].value
    assert browser.post("auth/logout/").status_code == 204
    assert not Session.objects.exists()
    browser.client.cookies["sessionid"] = stolen
    assert browser.get("account/").status_code == 401


def test_disabling_an_account_ends_its_session(browser, user):
    browser.login(EMAIL, KEY)
    User.objects.filter(pk=user.pk).update(is_active=False)
    assert browser.get("account/").status_code == 401


# Nothing reveals whether an address is registered


def test_a_wrong_key_an_unknown_address_and_a_disabled_account_look_the_same(user):
    wrong = answer(Browser().login(EMAIL, WRONG_KEY))
    unknown = answer(Browser().login("nobody@example.com", WRONG_KEY))
    User.objects.filter(pk=user.pk).update(is_active=False)
    disabled = answer(Browser().login(EMAIL, KEY))
    assert wrong == unknown == disabled
    assert wrong[:2] == (400, '{"code":"invalid_credentials"}')


@pytest.mark.usefixtures("user")
@pytest.mark.parametrize("email", [EMAIL, "nobody@example.com"])
def test_every_failed_login_computes_one_hash(email):
    """Argon2id is the slowest step by far, so leaving it out would show in the response time."""
    with (
        patch.object(
            LoginKeyHasher, "encode", autospec=True, side_effect=LoginKeyHasher.encode
        ) as encode,
        patch.object(
            LoginKeyHasher, "verify", autospec=True, side_effect=LoginKeyHasher.verify
        ) as verify,
    ):
        Browser().login(email, WRONG_KEY)
    assert encode.call_count + verify.call_count == 1


def test_prelogin_answers_the_same_for_every_address(user):
    def ask(email: str) -> tuple:
        status, body, headers = answer(Browser().post("auth/prelogin/", {"email": email}))
        salt = json.loads(body)["kdf_salt"]
        return salt, (status, body.replace(salt, "*"), headers)

    salt, registered = ask(EMAIL)
    made_up, unknown = ask("nobody@example.com")
    assert salt == user.kdf_salt
    # The whole text is compared: PostgreSQL would return the KDF settings in another order.
    assert registered == unknown
    assert len(made_up) == len(salt)
    # A salt that changes, or that is the same for everyone, would give the made-up one away.
    assert ask(" Nobody@example.com")[0] == made_up
    assert ask("somebody@example.com")[0] != made_up


def test_the_made_up_settings_are_the_default_of_the_interface():
    document = (Path(__file__).parents[2] / "docs" / "crypto.md").read_text(encoding="utf-8")
    [vectors] = re.findall(r"```json\n(.*?)\n```", document, re.DOTALL)
    assert json.loads(vectors)["master_password"]["kdf_params"] == DEFAULT_KDF_PARAMS


@pytest.mark.parametrize("path", ["auth/prelogin/", "auth/login/"])
@pytest.mark.parametrize("email", ["", "ayse", "a" * 250 + "@example.com", None, ["a@example.com"]])
def test_an_address_that_is_not_one_is_refused(browser, path, email):
    response = browser.post(path, {"email": email, "auth_key": KEY})
    assert (response.status_code, response.json()) == (
        400,
        {"code": "invalid", "fields": ["email"]},
    )


def test_the_server_hash_uses_19_mib(user):
    assert user.password.startswith("argon2$argon2id$v=19$m=19456,t=2,p=1$")


# Lockout

LOCKED = (429, {"code": "locked_out"})


def fail(browser: Browser, times: int, email: str = EMAIL) -> list[int]:
    return [browser.login(email, WRONG_KEY).status_code for _ in range(times)]


@pytest.mark.usefixtures("user")
def test_five_failures_lock_the_right_key_out_for_15_minutes(browser):
    assert fail(browser, 5) == [400] * 4 + [429]
    response = browser.login(EMAIL, KEY)
    assert (response.status_code, response.json()) == LOCKED
    assert response.headers["Retry-After"] == "900"
    assert browser.get("account/").status_code == 401

    redis = cache._cache.get_client()
    [counter] = redis.keys("*axes-*")
    assert 890 < redis.ttl(counter) <= 900


@pytest.mark.usefixtures("user")
def test_the_lockout_ends_by_itself_and_attempts_do_not_extend_it(browser, settings):
    settings.AXES_COOLOFF_TIME = timedelta(seconds=2)
    assert fail(browser, 5)[-1] == 429
    started = time.monotonic()
    while browser.login(EMAIL, KEY).status_code == 429:
        assert time.monotonic() - started < 4, "the attempts extend the lockout"
        time.sleep(0.1)
    assert time.monotonic() - started > 1
    assert browser.get("account/").status_code == 200


@pytest.mark.usefixtures("user")
def test_an_unknown_address_is_locked_out_too(browser):
    known = [answer(browser.login(EMAIL, WRONG_KEY)) for _ in range(6)]
    unknown = [answer(browser.login("nobody@example.com", WRONG_KEY)) for _ in range(6)]
    assert known == unknown


def test_the_lockout_counts_the_email_and_the_address_together(browser, user):
    other_key = random_base64(32)
    create_user("mehmet@example.com", auth_key=other_key)
    # Writing the email differently does not give more attempts.
    for spelling in (EMAIL, "AYSE@example.com", " ayse@example.com", EMAIL, EMAIL):
        fail(browser, 1, spelling)
    assert browser.login(EMAIL, KEY).status_code == 429
    # Others are not affected: neither another user here nor the same user somewhere else.
    assert Browser().login("mehmet@example.com", other_key).status_code == 204
    assert Browser("203.0.113.8").login(EMAIL, KEY).status_code == 204


@pytest.mark.usefixtures("user")
def test_a_successful_login_resets_the_counter(browser):
    fail(browser, 4)
    assert browser.login(EMAIL, KEY).status_code == 204
    assert fail(browser, 4) == [400] * 4
