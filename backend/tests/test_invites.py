import re
import threading
from datetime import timedelta
from unittest.mock import patch

import pytest
from django.core.management import CommandError, call_command
from django.db import connection, transaction
from django.utils import timezone

from apps.accounts.models import Invite, PendingRegistration, User
from apps.accounts.registration import create_account, hash_keys
from apps.accounts.tasks import send_invite_email
from apps.audit.models import AuditLog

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
    token = Invite.issue("ayse@example.com").token
    response = browser.post("auth/invite/", {"invite": token})
    assert (response.status_code, response.json()) == (200, {"email": "ayse@example.com"})


@pytest.mark.parametrize("path", ["auth/invite/", "auth/register/"])
@pytest.mark.parametrize("state", ["unknown", "used", "expired", "replaced"])
def test_a_closed_invite_does_not_work(browser, path, state):
    invite = Invite.issue("ayse@example.com")
    token = invite.token
    if state == "unknown":
        token = "0" * 32
    elif state == "used":
        Invite.objects.filter(pk=invite.pk).update(used_at=timezone.now())
    elif state == "expired":
        Invite.objects.filter(pk=invite.pk).update(expires_at=timezone.now())
    else:
        Invite.issue("Ayse@example.com")
    response = browser.post(path, {"invite": token, **account_data()})
    assert (response.status_code, response.json()) == (400, {"code": "invite_invalid"})
    assert not User.objects.exists()


# What an admin does with them


@pytest.fixture
def admin() -> User:
    return create_user("admin@example.com", is_admin=True, auth_key=KEY)


@pytest.fixture
def panel(admin) -> Browser:
    """The browser of the admin."""
    browser = Browser("198.51.100.20")
    assert browser.login(admin.email, KEY).status_code == 204
    return browser


def path_of(invite: Invite) -> str:
    return f"admin/invites/{invite.public_id}/"


def events(user: User) -> list[str]:
    return list(
        AuditLog.objects.filter(user=user).order_by("created_at").values_list("event", flat=True)
    )


def test_an_admin_invites_someone(panel, admin, settings):
    settings.PASSBOX_URL = "https://203.0.113.10:8443"
    response = panel.post("admin/invites/", {"email": "Ayse@Example.com", "is_admin": True})
    assert response.status_code == 201
    body = response.json()
    invite = Invite.objects.open().get()
    assert (invite.created_by, invite.is_admin) == (admin, False)
    link = body.pop("link")
    assert link == f"https://203.0.113.10:8443/register#{invite.token}"
    assert body == {
        "id": str(invite.public_id),
        "email": "ayse@example.com",
        "is_admin": False,
        "expires_at": body["expires_at"],
        "emailed": False,
    }
    assert events(admin) == ["new_device", "invite_created"]

    guest = Browser()
    registration = {"invite": token_of(link), **account_data()}
    assert guest.post("auth/register/", registration).status_code == 201
    assert not User.objects.get(email="ayse@example.com").is_staff


def test_an_admin_cannot_invite_a_registered_address(panel, admin):
    create_user("ayse@example.com")
    response = panel.post("admin/invites/", {"email": "AYSE@example.com"})
    assert (response.status_code, response.json()) == (400, {"code": "already_registered"})
    assert not Invite.objects.open().exists()
    assert events(admin) == ["new_device"]


def test_the_list_has_only_the_open_invites_and_no_links(panel):
    used, expired, first, second = (Invite.issue(f"{number}@example.com") for number in range(4))
    now = timezone.now()
    Invite.objects.filter(pk=used.pk).update(used_at=now)
    Invite.objects.filter(pk=expired.pk).update(expires_at=now)
    from_the_command = Invite.issue("second-admin@example.com", is_admin=True)
    response = panel.get("admin/invites/")
    assert response.status_code == 200
    # The newest first.
    assert [(invite["id"], invite["email"], invite["is_admin"]) for invite in response.json()] == [
        (str(from_the_command.public_id), "second-admin@example.com", True),
        (str(second.public_id), "3@example.com", False),
        (str(first.public_id), "2@example.com", False),
    ]
    for invite in (from_the_command, second, first):
        assert invite.token not in response.text


def test_a_cancelled_invite_does_not_work(panel, admin):
    invite, other = Invite.issue("ayse@example.com"), Invite.issue("mehmet@example.com")
    assert panel.send("DELETE", path_of(invite)).status_code == 204
    assert list(Invite.objects.open()) == [other]
    guest = Browser()
    for path in ("auth/invite/", "auth/register/"):
        response = guest.post(path, {"invite": invite.token, **account_data()})
        assert (response.status_code, response.json()) == (400, {"code": "invite_invalid"})
    assert panel.send("DELETE", path_of(invite)).status_code == 404
    assert events(admin) == ["new_device", "invite_cancelled"]


@pytest.mark.parametrize("change", [{"used_at": timezone.now()}, {"expires_at": timezone.now()}])
def test_only_an_open_invite_can_be_cancelled(panel, admin, change):
    invite = Invite.issue("ayse@example.com")
    Invite.objects.filter(pk=invite.pk).update(**change)
    response = panel.send("DELETE", path_of(invite))
    assert (response.status_code, response.json()) == (404, {"code": "not_found"})
    assert Invite.objects.filter(pk=invite.pk).exists()
    assert events(admin) == ["new_device"]


@pytest.mark.django_db(transaction=True)
def test_an_invite_that_is_being_used_is_not_cancelled(panel, admin):
    """The registration has the invite, but has not been committed when the admin cancels it."""
    invite = Invite.issue("ayse@example.com")
    registered, commit = threading.Event(), threading.Event()

    def register() -> None:
        try:
            with transaction.atomic():
                create_account(invite, hash_keys(account_data()))
                registered.set()
                # The request of the admin arrives now, and has to wait for the end of this.
                commit.wait(1)
        finally:
            connection.close()

    guest = threading.Thread(target=register)
    guest.start()
    assert registered.wait(20)
    response = panel.send("DELETE", path_of(invite))
    guest.join()
    assert response.status_code == 404
    assert User.objects.filter(email="ayse@example.com").exists()
    assert Invite.objects.get(pk=invite.pk).used_at is not None
    assert events(admin) == ["new_device"]


# With email


@pytest.mark.usefixtures("with_email")
class TestWithEmail:
    def test_the_link_is_also_sent_to_the_address(self, panel, mailoutbox):
        response = panel.post("admin/invites/", {"email": "ayse@example.com"})
        body = response.json()
        assert (response.status_code, body["emailed"]) == (201, True)
        [mail] = mailoutbox
        assert mail.to == ["ayse@example.com"]
        # Once in each language, and on a line of its own.
        assert mail.body.count(f"\n\n{body['link']}\n\n") == 2
        # Whoever finds out the address of the admin knows whom to attack.
        assert "admin@example.com" not in mail.body

    def test_the_task_gets_only_the_id(self, panel):
        """Neither the address nor the token ends up in Redis."""
        with patch("apps.instance.invites.send_invite_email.delay") as delay:
            body = panel.post("admin/invites/", {"email": "ayse@example.com"}).json()
        delay.assert_called_once_with(body["id"])

    def test_a_cancelled_invite_is_not_sent(self, panel, mailoutbox):
        invite = Invite.issue("ayse@example.com")
        assert panel.send("DELETE", path_of(invite)).status_code == 204
        # The worker gets to it only now.
        send_invite_email(str(invite.public_id))
        assert mailoutbox == []

    def test_the_command_does_not_send_email(self, capsys, mailoutbox):
        """It prints the link for the person who runs the server, also before email works."""
        printed_link(capsys, "admin@example.com")
        assert mailoutbox == []

    def test_cancelling_ends_the_registrations_that_wait_for_their_code(self, panel, mailoutbox):
        invite = Invite.issue("ayse@example.com")
        guest = Browser()
        answer = guest.post("auth/register/", {"invite": invite.token, **account_data()})
        code = re.search(r"^\d{4} \d{4}$", mailoutbox[-1].body, re.MULTILINE)[0]
        assert panel.send("DELETE", path_of(invite)).status_code == 204
        assert not PendingRegistration.objects.exists()
        late = guest.post("auth/verify-email/", {**answer.json(), "code": code})
        assert (late.status_code, late.json()) == (400, {"code": "code_expired"})
        assert not User.objects.filter(email="ayse@example.com").exists()
