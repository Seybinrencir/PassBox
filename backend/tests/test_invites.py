import re
from datetime import timedelta

import pytest
from django.core.management import CommandError, call_command
from django.utils import timezone

from apps.accounts.models import Invite, User

from .conftest import Browser, account_data, create_user, random_base64, token_of

pytestmark = pytest.mark.django_db
KEY = random_base64(32)


def printed_link(capsys, email: str) -> str:
    call_command("create_admin_invite", email)
    [link] = re.findall(r"https?://\S+", capsys.readouterr().out)
    return link


@pytest.mark.parametrize(
    "url", ["https://203.0.113.10:8443", "https://203.0.113.10", "https://passbox.example.com"]
)
def test_command_prints_a_link_with_the_full_address(capsys, settings, url):
    settings.PASSBOX_URL = url
    link = printed_link(capsys, " Admin@Example.com ")
    # Everything after # stays in the browser, so the token does not reach the server logs.
    assert re.fullmatch(rf"{re.escape(url)}/register#[0-9a-f]{{32}}", link)
    invite = Invite.objects.get()
    assert (invite.email, invite.is_admin, invite.created_by) == ("admin@example.com", True, None)
    assert timedelta(hours=71) < invite.expires_at - timezone.now() <= timedelta(hours=72)


def test_the_token_is_not_stored(capsys):
    token = token_of(printed_link(capsys, "admin@example.com"))
    assert token not in str(Invite.objects.values().get())


@pytest.mark.parametrize("email", ["not-an-address", "ayse@example.com", "AYSE@example.com"])
def test_command_refuses_an_invalid_or_registered_address(email):
    create_user("ayse@example.com")
    with pytest.raises(CommandError, match=r"already has an account|Not a valid email"):
        call_command("create_admin_invite", email)
    assert not Invite.objects.open().exists()


@pytest.mark.parametrize("command", ["createsuperuser", "changepassword"])
def test_commands_that_take_a_password_are_disabled(command):
    user = create_user("ayse@example.com")
    with pytest.raises(CommandError, match="Disabled"):
        call_command(command)
    assert list(User.objects.values_list("password", flat=True)) == [user.password]


def test_an_open_invite_gives_its_address(browser):
    _invite, link = Invite.issue("ayse@example.com")
    response = browser.post("auth/invite/", {"invite": token_of(link)})
    assert (response.status_code, response.json()) == (200, {"email": "ayse@example.com"})


@pytest.mark.parametrize("path", ["auth/invite/", "auth/register/"])
@pytest.mark.parametrize("state", ["unknown", "used", "expired", "replaced"])
def test_a_closed_invite_does_not_work(browser, path, state):
    invite, link = Invite.issue("ayse@example.com")
    if state == "unknown":
        link = "#" + "0" * 32
    elif state == "used":
        Invite.objects.filter(pk=invite.pk).update(used_at=timezone.now())
    elif state == "expired":
        Invite.objects.filter(pk=invite.pk).update(expires_at=timezone.now())
    else:
        Invite.issue("Ayse@example.com")
    response = browser.post(path, {"invite": token_of(link), **account_data()})
    assert (response.status_code, response.json()) == (400, {"code": "invite_invalid"})
    assert not User.objects.exists()


def test_an_admin_invites_someone(browser, settings):
    settings.PASSBOX_URL = "https://203.0.113.10:8443"
    admin = create_user("admin@example.com", is_admin=True, auth_key=KEY)
    browser.login("admin@example.com", KEY)
    response = browser.post("admin/invites/", {"email": "Ayse@Example.com", "is_admin": True})
    assert response.status_code == 201
    body = response.json()
    assert body["email"] == "ayse@example.com"
    assert body["link"].startswith("https://203.0.113.10:8443/register#")
    invite = Invite.objects.open().get()
    assert (invite.created_by, invite.is_admin) == (admin, False)

    guest = Browser()
    registration = {"invite": token_of(body["link"]), **account_data()}
    assert guest.post("auth/register/", registration).status_code == 201
    assert not User.objects.get(email="ayse@example.com").is_staff


def test_an_admin_cannot_invite_a_registered_address(browser):
    create_user("admin@example.com", is_admin=True, auth_key=KEY)
    create_user("ayse@example.com")
    browser.login("admin@example.com", KEY)
    response = browser.post("admin/invites/", {"email": "AYSE@example.com"})
    assert (response.status_code, response.json()) == (400, {"code": "already_registered"})
    assert not Invite.objects.open().exists()


def test_a_user_who_is_not_an_admin_cannot_invite(browser):
    create_user("ayse@example.com", auth_key=KEY)
    browser.login("ayse@example.com", KEY)
    response = browser.post("admin/invites/", {"email": "mehmet@example.com"})
    assert (response.status_code, response.json()) == (403, {"code": "permission_denied"})
    assert not Invite.objects.open().exists()
