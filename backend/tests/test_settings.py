"""What an admin chooses for the whole installation."""

import pytest
from django.db import IntegrityError, transaction

from apps.accounts.models import Invite, User
from apps.audit.models import AuditLog
from apps.instance.models import InstanceSettings

from .conftest import Browser, choose, create_user, random_base64, totp_code, turn_on_two_factor

pytestmark = pytest.mark.django_db
KEY = random_base64(32)
DEFAULTS = {"registration_mode": "invite", "require_2fa": False, "email": False}


@pytest.fixture
def admin() -> User:
    return create_user("admin@example.com", is_admin=True, auth_key=KEY)


@pytest.fixture
def panel(admin) -> Browser:
    """The browser of the admin."""
    browser = Browser()
    assert browser.login(admin.email, KEY).status_code == 204
    return browser


def change(browser: Browser, **changes) -> tuple[int, dict]:
    response = browser.send("PATCH", "admin/settings/", changes)
    return response.status_code, response.json()


def changes_in_history(user: User) -> int:
    return AuditLog.objects.filter(user=user, event="settings_changed").count()


def test_without_a_choice_only_invited_people_can_register(panel):
    response = panel.get("admin/settings/")
    assert (response.status_code, response.json()) == (200, DEFAULTS)
    # Reading them does not write anything.
    assert not InstanceSettings.objects.exists()


def test_a_change_leaves_the_other_settings_as_they_were(panel, admin):
    choose(require_2fa=True)
    turn_on_two_factor(admin)
    expected = {"registration_mode": "closed", "require_2fa": True, "email": False}
    assert change(panel, registration_mode="closed") == (200, expected)
    assert panel.get("admin/settings/").json() == expected
    assert changes_in_history(admin) == 1


def test_a_choice_that_changes_nothing_is_not_an_event(panel, admin):
    assert change(panel, registration_mode="invite", require_2fa=False) == (200, DEFAULTS)
    assert change(panel) == (200, DEFAULTS)
    assert changes_in_history(admin) == 0


@pytest.mark.parametrize(
    "changes", [{"registration_mode": "everyone"}, {"registration_mode": None}, {"require_2fa": 7}]
)
def test_refuses_what_it_does_not_know(panel, changes):
    assert change(panel, **changes) == (400, {"code": "invalid", "fields": list(changes)})
    assert not InstanceSettings.objects.exists()


def test_public_registration_needs_email(panel, admin, settings):
    assert change(panel, registration_mode="public") == (409, {"code": "email_not_set_up"})
    assert changes_in_history(admin) == 0
    settings.EMAIL_HOST = "mail.example.com"
    expected = {"registration_mode": "public", "require_2fa": False, "email": True}
    assert change(panel, registration_mode="public") == (200, expected)
    # The panel shows what was chosen, also after the email settings were removed.
    settings.EMAIL_HOST = ""
    assert panel.get("admin/settings/").json() == {**expected, "email": False}


def test_admins_turn_on_their_own_two_factor_first(panel, admin):
    assert change(panel, require_2fa=True) == (409, {"code": "two_factor_off"})
    assert not InstanceSettings.current().require_2fa
    secret = turn_on_two_factor(admin)
    browser = Browser()
    browser.login(admin.email, KEY)
    assert browser.post("auth/2fa/", {"code": totp_code(secret)}).status_code == 204
    assert change(browser, require_2fa=True) == (200, {**DEFAULTS, "require_2fa": True})


def test_no_invites_are_created_while_registration_is_closed(panel):
    choose(registration_mode="closed")
    response = panel.post("admin/invites/", {"email": "ayse@example.com"})
    assert (response.status_code, response.json()) == (409, {"code": "registration_closed"})
    assert not Invite.objects.open().exists()


def test_the_database_keeps_a_single_row():
    choose(registration_mode="closed")
    with pytest.raises(IntegrityError), transaction.atomic():
        InstanceSettings.objects.create(id=2)
