from datetime import timedelta

import pytest
from django.contrib.sessions.models import Session
from django.utils import timezone

from apps.audit.models import AuditLog
from apps.instance.tasks import cleanup
from apps.security.devices import describe
from apps.security.middleware import SessionListMiddleware
from apps.security.models import UserSession

from .conftest import FIREFOX, Browser, create_user, random_base64

pytestmark = pytest.mark.django_db
EMAIL = "ayse@example.com"
KEY = random_base64(32)
CHROME_ON_ANDROID = (
    "Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/160.0.0.0 Mobile Safari/537.36"
)


@pytest.fixture
def user():
    return create_user(EMAIL, auth_key=KEY)


def logged_in(address: str = "203.0.113.7", user_agent: str = FIREFOX) -> Browser:
    browser = Browser(address, user_agent)
    assert browser.login(EMAIL, KEY).status_code == 204
    return browser


def events() -> list[str]:
    return list(AuditLog.objects.order_by("created_at").values_list("event", flat=True))


@pytest.mark.usefixtures("user")
def test_every_login_is_on_the_list():
    laptop = logged_in()
    phone = logged_in("203.0.113.8", CHROME_ON_ANDROID)
    listed = laptop.get("account/sessions/").json()
    # The most recently used first.
    assert [(item["browser"], item["os"], item["ip"]) for item in listed] == [
        ("Chrome", "Android", "203.0.113.8"),
        ("Firefox", "Windows", "203.0.113.7"),
    ]
    assert [item["current"] for item in listed] == [False, True]
    assert [item["current"] for item in phone.get("account/sessions/").json()] == [True, False]
    assert set(listed[0]) == {"id", "current", "created_at", "last_seen_at", "ip", "browser", "os"}


@pytest.mark.usefixtures("user")
def test_closing_a_session_ends_it_on_the_server():
    laptop, phone = logged_in(), logged_in("203.0.113.8", CHROME_ON_ANDROID)
    phones = [item["id"] for item in laptop.get("account/sessions/").json() if not item["current"]]
    assert laptop.send("DELETE", f"account/sessions/{phones[0]}/").status_code == 204
    response = phone.get("account/")
    assert (response.status_code, response.json()) == (401, {"code": "not_authenticated"})
    assert laptop.get("account/").status_code == 200
    assert UserSession.objects.count() == Session.objects.count() == 1
    assert events()[-1] == "session_closed"
    assert str(AuditLog.objects.get(event="session_closed").target_id) == phones[0]


@pytest.mark.usefixtures("user")
def test_closing_this_session_logs_out():
    laptop = logged_in()
    [mine] = laptop.get("account/sessions/").json()
    assert laptop.send("DELETE", f"account/sessions/{mine['id']}/").status_code == 204
    assert laptop.get("account/").status_code == 401
    assert not Session.objects.exists()
    # Logging out is not part of the history.
    assert "session_closed" not in events()


def test_closing_the_others_keeps_this_one(user):
    laptop = logged_in()
    others = [logged_in("203.0.113.8", CHROME_ON_ANDROID), logged_in("203.0.113.9")]
    strangers_key = random_base64(32)
    create_user("mehmet@example.com", auth_key=strangers_key)
    stranger = Browser()
    stranger.login("mehmet@example.com", strangers_key)

    assert laptop.send("DELETE", "account/sessions/").status_code == 204
    assert [browser.get("account/").status_code for browser in others] == [401, 401]
    assert laptop.get("account/").status_code == 200
    assert stranger.get("account/").status_code == 200
    assert list(UserSession.objects.filter(user=user).values_list("session_id", flat=True)) == [
        laptop.client.cookies["sessionid"].value
    ]
    assert events().count("other_sessions_closed") == 1
    # Nothing was closed, so nothing is written.
    assert laptop.send("DELETE", "account/sessions/").status_code == 204
    assert events().count("other_sessions_closed") == 1


@pytest.mark.usefixtures("user")
def test_a_session_that_is_not_on_the_list_is_refused():
    """Such as one that was opened before the list existed."""
    laptop = logged_in()
    UserSession.objects.all().delete()
    assert laptop.get("account/").status_code == 401
    assert not Session.objects.exists()


@pytest.mark.usefixtures("user")
def test_a_new_login_in_the_same_browser_gets_a_new_key():
    laptop = logged_in()
    first = laptop.client.cookies["sessionid"].value
    assert laptop.login(EMAIL, KEY).status_code == 204
    assert laptop.client.cookies["sessionid"].value != first
    assert list(UserSession.objects.values_list("session_id", flat=True)) == [
        laptop.client.cookies["sessionid"].value
    ]


@pytest.mark.usefixtures("user")
def test_the_last_use_is_noted_every_few_minutes():
    laptop = logged_in()
    long_ago = timezone.now() - SessionListMiddleware.REFRESH
    recently = long_ago + timedelta(seconds=10)

    UserSession.objects.update(last_seen_at=recently, ip="203.0.113.1")
    laptop.get("account/")
    assert UserSession.objects.get().last_seen_at == recently

    UserSession.objects.update(last_seen_at=long_ago)
    laptop.get("account/")
    listed = UserSession.objects.get()
    assert listed.last_seen_at > recently
    assert listed.ip == "203.0.113.7"


@pytest.mark.usefixtures("user")
def test_expired_sessions_leave_the_list():
    laptop, phone = logged_in(), logged_in("203.0.113.8", CHROME_ON_ANDROID)
    Session.objects.filter(pk=phone.client.cookies["sessionid"].value).update(
        expire_date=timezone.now()
    )
    assert len(laptop.get("account/sessions/").json()) == 1
    cleanup()
    assert UserSession.objects.count() == Session.objects.count() == 1


@pytest.mark.parametrize(
    ("user_agent", "browser", "system"),
    [
        (FIREFOX, "Firefox", "Windows"),
        (CHROME_ON_ANDROID, "Chrome", "Android"),
        (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/160.0.0.0 Safari/537.36 Edg/160.0.0.0",
            "Edge",
            "Windows",
        ),
        (
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/160.0.0.0 Safari/537.36 OPR/125.0.0.0",
            "Opera",
            "Linux",
        ),
        (
            "Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 "
            "(KHTML, like Gecko) Version/26.2 Mobile/15E148 Safari/604.1",
            "Safari",
            "iOS",
        ),
        (
            "Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 "
            "(KHTML, like Gecko) CriOS/160.0.0.0 Mobile/15E148 Safari/604.1",
            "Chrome",
            "iOS",
        ),
        (
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 "
            "(KHTML, like Gecko) Version/26.2 Safari/605.1.15",
            "Safari",
            "macOS",
        ),
        (
            "Mozilla/5.0 (Linux; Android 16; SM-S938B) AppleWebKit/537.36 (KHTML, like Gecko) "
            "SamsungBrowser/29.0 Chrome/150.0.0.0 Mobile Safari/537.36",
            "Samsung Internet",
            "Android",
        ),
        (
            "Mozilla/5.0 (X11; CrOS x86_64 16503.0.0) AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/160.0.0.0 Safari/537.36",
            "Chrome",
            "ChromeOS",
        ),
        ("curl/8.15.0", None, None),
        ("", None, None),
    ],
)
def test_the_device_is_named_without_versions(user_agent, browser, system):
    assert describe(user_agent) == {"browser": browser, "os": system}
