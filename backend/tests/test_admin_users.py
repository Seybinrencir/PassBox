"""What an admin sees of the users, and what the admin can do to their accounts."""

import threading
import uuid
from datetime import timedelta

import pytest
from django.contrib.sessions.models import Session
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.accounts.models import Invite, User
from apps.audit.models import AuditLog
from apps.instance import users
from apps.security.models import BackupCode, RecoveryKit, TotpDevice, UserSession
from apps.security.totp import new_backup_codes
from apps.vault.models import Vault, VaultItem, VaultKey

from .conftest import (
    FIREFOX,
    Browser,
    create_user,
    item_data,
    random_base64,
    totp_code,
    turn_on_two_factor,
)

pytestmark = pytest.mark.django_db
ADMIN = "admin@example.com"
EMAIL = "ayse@example.com"
KEY = random_base64(32)


@pytest.fixture
def admin() -> User:
    return create_user(ADMIN, is_admin=True, auth_key=KEY)


@pytest.fixture
def user() -> User:
    return create_user(EMAIL, auth_key=KEY)


@pytest.fixture
def panel(admin) -> Browser:
    """The browser of the admin."""
    browser = Browser("198.51.100.20")
    assert browser.login(ADMIN, KEY).status_code == 204
    return browser


def path_of(user: User, rest: str = "") -> str:
    return f"admin/users/{user.pk}/{rest}"


def change(browser: Browser, user: User, **changes) -> tuple[int, dict]:
    response = browser.send("PATCH", path_of(user), changes)
    return response.status_code, response.json()


def events(user: User) -> list[str]:
    history = AuditLog.objects.filter(user=user).order_by("created_at")
    return list(history.values_list("event", flat=True))


# The list


def test_the_list_shows_what_the_admin_needs_and_nothing_else(panel, admin, user):
    VaultItem.objects.bulk_create(VaultItem(vault=user.vault, **item_data()) for _ in range(3))
    turn_on_two_factor(user)
    # A setup that was not finished does not count.
    TotpDevice.objects.create(user=admin, secret_encrypted=b"")
    Browser().login(EMAIL, KEY)
    answer = panel.get("admin/users/").json()
    assert answer["next"] is None
    shown = {row["email"]: row for row in answer["users"]}
    assert shown.keys() == {ADMIN, EMAIL}
    assert shown[EMAIL] == {
        "id": str(user.pk),
        "email": EMAIL,
        "is_admin": False,
        "is_active": True,
        "two_factor": True,
        "items": 3,
        "created_at": shown[EMAIL]["created_at"],
        # The right login key alone is not a login: the server waits for the 2FA code.
        "last_login_at": None,
    }
    assert (shown[ADMIN]["is_admin"], shown[ADMIN]["two_factor"]) == (True, False)
    assert (shown[ADMIN]["items"], shown[ADMIN]["last_login_at"] is None) == (0, False)


def test_the_list_comes_in_pages(panel, monkeypatch):
    monkeypatch.setattr(users, "PAGE_SIZE", 3)
    for number in range(6):
        create_user(f"user{number}@example.com")
    seen, sizes, after = [], [], ""
    while True:
        page = panel.get(f"admin/users/{after}").json()
        seen += [row["id"] for row in page["users"]]
        sizes.append(len(page["users"]))
        if page["next"] is None:
            break
        after = f"?after={page['next']}"
    assert sizes == [3, 3, 1]
    assert seen == [str(pk) for pk in User.objects.order_by("id").values_list("id", flat=True)]


def test_the_list_takes_the_same_queries_for_any_number_of_users(panel):
    def queries() -> int:
        with CaptureQueriesContext(connection) as captured:
            assert panel.get("admin/users/").status_code == 200
        return len(captured)

    before = queries()
    for number in range(4):
        create_user(f"user{number}@example.com")
    assert queries() == before


def test_an_unknown_account_is_not_found(panel):
    for method in ("PATCH", "DELETE"):
        response = panel.send(method, f"admin/users/{uuid.uuid4()}/", {"is_active": False})
        assert (response.status_code, response.json()) == (404, {"code": "not_found"})
    assert panel.send("DELETE", f"admin/users/{uuid.uuid4()}/2fa/").status_code == 404


# Disabling


def test_a_disabled_account_is_closed_at_once_and_keeps_its_data(panel, user):
    secret = turn_on_two_factor(user)
    device, waiting = Browser(), Browser()
    device.login(EMAIL, KEY)
    assert device.post("auth/2fa/", {"code": totp_code(secret)}).status_code == 204
    # Another browser is between the login key and the 2FA code.
    assert waiting.login(EMAIL, KEY).json() == {"two_factor": True}
    item = VaultItem.objects.create(vault=user.vault, **item_data())

    status, shown = change(panel, user, is_active=False)
    assert (status, shown["is_active"]) == (200, False)
    assert device.get("vaults/").status_code == 401
    late = waiting.post("auth/2fa/", {"code": totp_code(secret, 1)})
    assert late.json() == {"code": "two_factor_expired"}
    # The same answer as for a wrong password.
    refused = Browser().login(EMAIL, KEY)
    assert (refused.status_code, refused.json()) == (400, {"code": "invalid_credentials"})

    assert change(panel, user, is_active=True)[0] == 200
    # A session from before does not come back.
    assert device.get("vaults/").status_code == 401
    device.login(EMAIL, KEY)
    assert device.post("auth/2fa/", {"code": totp_code(secret, 1)}).status_code == 204
    items = device.get(f"vaults/{user.vault.id}/items/").json()["items"]
    assert [row["ciphertext"] for row in items] == [item.ciphertext]


def test_a_disabled_account_cannot_be_recovered(panel, user):
    recovery_key = random_base64(32)
    other = create_user("mehmet@example.com", recovery_auth_key=recovery_key)
    change(panel, other, is_active=False)
    response = Browser().post(
        "auth/recovery/verify/", {"email": other.email, "recovery_auth_key": recovery_key}
    )
    assert (response.status_code, response.json()) == (400, {"code": "invalid_credentials"})


# Admin rights


def test_admin_rights_work_at_once_and_end_at_once(panel, user):
    theirs = Browser()
    theirs.login(EMAIL, KEY)
    assert theirs.get("admin/users/").status_code == 403

    status, shown = change(panel, user, is_admin=True)
    assert (status, shown["is_admin"]) == (200, True)
    assert theirs.get("admin/users/").status_code == 200
    assert theirs.get("account/").json()["is_admin"] is True

    assert change(panel, user, is_admin=False)[0] == 200
    assert theirs.get("admin/users/").status_code == 403
    # The session itself goes on.
    assert theirs.get("vaults/").status_code == 200


def test_nothing_else_can_be_changed(panel, user):
    before = User.objects.values().get(pk=user.pk)
    panel.send(
        "PATCH",
        path_of(user),
        {"email": "other@example.com", "password": "x", "kdf_salt": "x", "is_staff": True},
    )
    assert User.objects.values().get(pk=user.pk) == before
    response = panel.send("PATCH", path_of(user), {"is_admin": "perhaps"})
    assert (response.status_code, response.json()["fields"]) == (400, ["is_admin"])


# The last admin


@pytest.mark.parametrize("changes", [{"is_admin": False}, {"is_active": False}])
def test_the_last_admin_cannot_lose_the_panel(panel, admin, user, changes):
    # Neither a user nor a disabled admin could take over.
    create_user("former@example.com", is_admin=True)
    User.objects.filter(email="former@example.com").update(is_active=False)

    assert change(panel, admin, **changes) == (409, {"code": "last_admin"})
    response = panel.send("DELETE", path_of(admin))
    assert (response.status_code, response.json()) == (409, {"code": "last_admin"})
    admin.refresh_from_db()
    assert (admin.is_staff, admin.is_active) == (True, True)
    assert events(admin) == ["new_device"]

    # With a second admin, the same request works.
    assert change(panel, user, is_admin=True)[0] == 200
    assert change(panel, admin, **changes)[0] == 200
    # That one is the last one now.
    second = Browser()
    second.login(EMAIL, KEY)
    assert change(second, user, **changes) == (409, {"code": "last_admin"})


def test_an_admin_can_delete_their_own_account_if_another_one_is_left(panel, admin, user):
    assert change(panel, user, is_admin=True)[0] == 200
    assert panel.send("DELETE", path_of(admin)).status_code == 204
    assert panel.get("account/").status_code == 401
    assert list(User.objects.values_list("email", flat=True)) == [EMAIL]


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("method", ["PATCH", "DELETE"])
def test_two_admins_cannot_remove_each_other_at_the_same_time(method):
    people = [create_user(f"admin{n}@example.com", is_admin=True, auth_key=KEY) for n in range(2)]
    browsers = [Browser(), Browser()]
    for person, browser in zip(people, browsers, strict=True):
        assert browser.login(person.email, KEY).status_code == 204
    barrier = threading.Barrier(2)
    answers = []

    def remove(browser: Browser, other: User) -> None:
        barrier.wait()
        try:
            response = browser.send(method, path_of(other), {"is_admin": False})
            answers.append(response.status_code)
        finally:
            connection.close()

    threads = [
        threading.Thread(target=remove, args=arguments)
        for arguments in zip(browsers, reversed(people), strict=True)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    # The slower one is refused, or is no longer an admin when their request arrives.
    assert sorted(answers)[0] in {200, 204}
    assert sorted(answers)[1] in {401, 403, 409}
    assert User.objects.filter(is_staff=True, is_active=True).count() == 1


# Deleting


def test_a_deleted_account_leaves_nothing_behind(panel, admin, user):
    device = Browser()
    device.login(EMAIL, KEY)
    turn_on_two_factor(user)
    new_backup_codes(user)
    VaultItem.objects.bulk_create(VaultItem(vault=user.vault, **item_data()) for _ in range(3))
    kept = VaultItem.objects.create(vault=admin.vault, **item_data())

    response = panel.send("DELETE", path_of(user))
    assert (response.status_code, response.content) == (204, b"")
    assert device.get("account/").status_code == 401
    assert Browser().login(EMAIL, KEY).json() == {"code": "invalid_credentials"}
    # Only the admin's own rows are left in every table that belongs to a user.
    for model in (RecoveryKit, UserSession, AuditLog):
        assert set(model.objects.values_list("user", flat=True)) == {admin.pk}, model
    assert not TotpDevice.objects.exists()
    assert not BackupCode.objects.exists()
    assert Vault.objects.get() == admin.vault
    assert set(VaultKey.objects.values_list("vault", flat=True)) == {admin.vault.pk}
    assert VaultItem.objects.get().ciphertext == kept.ciphertext
    assert Session.objects.count() == 1

    # The address is free again.
    assert panel.post("admin/invites/", {"email": EMAIL}).status_code == 201


def test_deleting_a_full_vault_does_not_load_its_items(panel, user):
    VaultItem.objects.bulk_create(VaultItem(vault=user.vault, **item_data()) for _ in range(3))
    with CaptureQueriesContext(connection) as queries:
        assert panel.send("DELETE", path_of(user)).status_code == 204
    # 5,000 items of 64 KB would not fit into the memory of a small server.
    assert not [query["sql"] for query in queries if "ciphertext" in query["sql"]]


def test_invites_of_a_deleted_admin_go_on(panel, user):
    second = create_user("second@example.com", is_admin=True)
    invite, _link = Invite.issue("mehmet@example.com", created_by=second)
    assert panel.send("DELETE", path_of(second)).status_code == 204
    invite.refresh_from_db()
    assert invite.created_by is None


# Resetting 2FA


def test_after_a_reset_the_password_is_enough_again(panel, user):
    turn_on_two_factor(user)
    new_backup_codes(user)
    waiting = Browser()
    assert waiting.login(EMAIL, KEY).json() == {"two_factor": True}

    assert panel.send("DELETE", path_of(user, "2fa/")).status_code == 204
    assert not TotpDevice.objects.exists()
    assert not BackupCode.objects.exists()
    # Whoever was asked for a code starts over, now without one.
    late = waiting.post("auth/2fa/", {"code": "000000"})
    assert late.json() == {"code": "two_factor_expired"}
    assert waiting.login(EMAIL, KEY).status_code == 204
    assert waiting.get("vaults/").status_code == 200


def test_admins_cannot_reset_their_own_two_factor(admin):
    """Turning it off needs the Master Password, and an open session does not have it."""
    secret = turn_on_two_factor(admin)
    browser = Browser()
    browser.login(ADMIN, KEY)
    assert browser.post("auth/2fa/", {"code": totp_code(secret)}).status_code == 204
    response = browser.send("DELETE", path_of(admin, "2fa/"))
    assert (response.status_code, response.json()) == (409, {"code": "own_account"})
    assert TotpDevice.objects.filter(user=admin).exists()


def test_a_reset_of_nothing_is_not_an_event(panel, admin, user):
    assert panel.send("DELETE", path_of(user, "2fa/")).status_code == 204
    assert events(user) == []
    assert events(admin) == ["new_device"]


# The security history


def test_both_histories_show_what_the_admin_did(panel, admin, user):
    turn_on_two_factor(user)
    # Repeating a change is not a change.
    for _ in range(2):
        change(panel, user, is_admin=True)
    change(panel, user, is_admin=False)
    change(panel, user, is_active=False)
    change(panel, user, is_active=True)
    panel.send("DELETE", path_of(user, "2fa/"))
    assert events(user) == [
        "admin_granted",
        "admin_revoked",
        "account_disabled",
        "account_enabled",
        "two_factor_reset",
    ]
    done = panel.get("account/audit/").json()["events"]
    assert [(row["event"], row["target"]) for row in reversed(done)] == [
        ("new_device", None),
        ("user_admin_granted", EMAIL),
        ("user_admin_revoked", EMAIL),
        ("user_disabled", EMAIL),
        ("user_enabled", EMAIL),
        ("user_two_factor_reset", EMAIL),
    ]
    assert {row["ip"] for row in done} == {"198.51.100.20"}

    # The user does not learn from where and with which browser the admin works.
    theirs = AuditLog.objects.filter(user=user)
    assert set(theirs.values_list("ip", "user_agent", "target_id")) == {(None, "", None)}

    panel.send("DELETE", path_of(user))
    latest = panel.get("account/audit/").json()["events"][0]
    # The address of a deleted account is not kept.
    assert (latest["event"], latest["target"]) == ("user_deleted", None)


def test_only_an_admin_sees_whose_account_it_was(panel, admin, user):
    change(panel, user, is_admin=True)
    second = Browser()
    second.login(EMAIL, KEY)
    assert change(second, admin, is_admin=False)[0] == 200
    addresses = {row["target"] for row in panel.get("account/audit/").json()["events"]}
    assert addresses == {None}


def test_an_admin_who_acts_on_themselves_gets_one_event(panel, admin, user):
    change(panel, user, is_admin=True)
    change(panel, admin, is_admin=False)
    assert events(admin) == ["new_device", "user_admin_granted", "user_admin_revoked"]


def test_what_an_admin_did_does_not_make_a_device_known(panel, user):
    """Its entry has no browser. A login without a User-Agent must not look like the same one."""
    AuditLog.objects.create(user=user, event="registered", user_agent=FIREFOX)
    change(panel, user, is_admin=True)
    Browser(user_agent="").login(EMAIL, KEY)
    assert events(user) == ["registered", "admin_granted", "new_device"]


@pytest.mark.usefixtures("with_email")
def test_only_a_reset_is_told_by_email(
    panel, user, settings, mailoutbox, django_capture_on_commit_callbacks
):
    turn_on_two_factor(user)
    with django_capture_on_commit_callbacks(execute=True):
        change(panel, user, is_active=False)
        change(panel, user, is_active=True)
        change(panel, user, is_admin=True)
    assert mailoutbox == []
    with django_capture_on_commit_callbacks(execute=True):
        panel.send("DELETE", path_of(user, "2fa/"))
    [mail] = mailoutbox
    assert mail.to == [EMAIL]
    assert "admin" in mail.body
    assert "yönetici" in mail.body
    assert f"{settings.PASSBOX_URL}/security" in mail.body
    # Neither the address nor the browser of the admin, and no empty lines for them.
    for text in ("198.51.100.20", "Firefox", "Device:", "Address:", "Cihaz:", "Adres:", "?"):
        assert text not in mail.body


def test_the_time_of_the_last_login_is_shown(panel, user):
    Browser().login(EMAIL, KEY)
    [shown] = [row for row in panel.get("admin/users/").json()["users"] if row["email"] == EMAIL]
    user.refresh_from_db()
    assert timezone.now() - user.last_login < timedelta(minutes=1)
    assert shown["last_login_at"] == user.last_login.isoformat().replace("+00:00", "Z")
