import uuid
from datetime import timedelta

import pytest
from django.core import mail
from django.utils import timezone

from apps.accounts.models import Invite
from apps.audit.models import AuditLog
from apps.audit.views import PAGE_SIZE
from apps.instance.tasks import cleanup

from .conftest import FIREFOX, Browser, account_data, create_user, random_base64, token_of

pytestmark = pytest.mark.django_db
EMAIL = "ayse@example.com"
KEY = random_base64(32)
NEWER_FIREFOX = FIREFOX.replace("150.0", "151.0")
FIREFOX_ON_LINUX = FIREFOX.replace("Windows NT 10.0; Win64; x64", "X11; Linux x86_64")
SAFARI = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/605.1.15 (KHTML, like Gecko) "
    "Version/26.2 Safari/605.1.15"
)


def events(email: str = EMAIL) -> list[str]:
    history = AuditLog.objects.filter(user__email=email).order_by("created_at")
    return list(history.values_list("event", flat=True))


def register(browser: Browser) -> None:
    """With email, the account is created by the request with the code, from the same browser."""
    _invite, link = Invite.issue(EMAIL)
    request = {"invite": token_of(link), **account_data(auth_key=KEY)}
    response = browser.post("auth/register/", request)
    if response.status_code == 202:
        [sent] = mail.outbox
        code = sent.body.split("\n\n")[1].replace(" ", "")
        verification = {**response.json(), "code": code}
        assert browser.post("auth/verify-email/", verification).status_code == 204
        mail.outbox.clear()
    else:
        assert response.status_code == 201


def test_the_browser_that_registered_is_not_a_new_device():
    register(Browser())
    for user_agent in (FIREFOX, NEWER_FIREFOX, FIREFOX_ON_LINUX, SAFARI, FIREFOX_ON_LINUX):
        assert Browser("198.51.100.4", user_agent).login(EMAIL, KEY).status_code == 204
    assert events() == ["registered", "login", "login", "new_device", "new_device", "login"]


def test_without_a_history_every_device_is_new():
    """Accounts from before the history, or that were not used for 180 days."""
    create_user(EMAIL, auth_key=KEY)
    Browser().login(EMAIL, KEY)
    assert events() == ["new_device"]


def test_an_event_keeps_the_address_and_the_browser_but_no_content():
    register(Browser("203.0.113.9", SAFARI))
    entry = AuditLog.objects.get()
    assert (entry.ip, entry.user_agent, entry.target_id) == ("203.0.113.9", SAFARI, None)
    assert {field.name for field in AuditLog._meta.fields} == {
        "id",
        "user",
        "event",
        "target_id",
        "ip",
        "user_agent",
        "created_at",
    }


def test_the_history_comes_in_pages():
    user = create_user(EMAIL, auth_key=KEY)
    browser = Browser()
    browser.login(EMAIL, KEY)
    start = timezone.now() - timedelta(days=1)
    AuditLog.objects.bulk_create(
        AuditLog(user=user, event="login", created_at=start + timedelta(seconds=second))
        for second in range(PAGE_SIZE + 5)
    )
    # The same moment, so that only the ID decides the order.
    AuditLog.objects.bulk_create(
        AuditLog(user=user, event="login", created_at=start) for _ in range(3)
    )
    seen, after = [], ""
    while True:
        page = browser.get(f"account/audit/{after}").json()
        seen += page["events"]
        if page["next"] is None:
            break
        after = f"?before={page['next']}"
    assert len(seen) == AuditLog.objects.count() == PAGE_SIZE + 9
    assert len({event["id"] for event in seen}) == len(seen)
    times = [event["created_at"] for event in seen]
    assert times == sorted(times, reverse=True)
    assert seen[0]["event"] == "new_device"
    assert set(seen[0]) == {"id", "event", "target", "created_at", "ip", "browser", "os"}
    assert (seen[0]["browser"], seen[0]["os"]) == ("Firefox", "Windows")


def test_a_page_cannot_start_at_someone_elses_event():
    create_user(EMAIL, auth_key=KEY)
    other_key = random_base64(32)
    create_user("mehmet@example.com", auth_key=other_key)
    Browser().login("mehmet@example.com", other_key)
    browser = Browser()
    browser.login(EMAIL, KEY)
    for event_id in (AuditLog.objects.get(user__email="mehmet@example.com").id, uuid.uuid4()):
        response = browser.get(f"account/audit/?before={event_id}")
        assert (response.status_code, response.json()) == (404, {"code": "not_found"})


def test_events_older_than_180_days_are_deleted():
    user = create_user(EMAIL)
    now = timezone.now()
    for days in (181, 179):
        AuditLog.objects.create(user=user, event="login", created_at=now - timedelta(days=days))
    cleanup()
    assert AuditLog.objects.get().created_at == now - timedelta(days=179)


@pytest.mark.usefixtures("with_email")
def test_a_new_device_is_told_by_email(mailoutbox, settings, django_capture_on_commit_callbacks):
    register(Browser())
    with django_capture_on_commit_callbacks(execute=True):
        Browser("203.0.113.9", FIREFOX).login(EMAIL, KEY)
    assert mailoutbox == []
    with django_capture_on_commit_callbacks(execute=True):
        Browser("198.51.100.4", SAFARI).login(EMAIL, KEY)
    [mail] = mailoutbox
    assert mail.to == [EMAIL]
    assert "new login" in mail.subject.lower()
    assert "Device: Safari, Windows" in mail.body
    assert "Address: 198.51.100.4" in mail.body
    assert f"{settings.PASSBOX_URL}/security" in mail.body


def test_without_email_nothing_is_sent(mailoutbox, django_capture_on_commit_callbacks):
    register(Browser())
    with django_capture_on_commit_callbacks(execute=True):
        Browser("198.51.100.4", SAFARI).login(EMAIL, KEY)
    assert events()[-1] == "new_device"
    assert mailoutbox == []
