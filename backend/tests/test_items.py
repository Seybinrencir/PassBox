"""The encrypted items of a vault. Who may reach them is in test_isolation.py."""

import json
import threading
import uuid

import pytest
from django.db import connection

from apps.accounts.models import User
from apps.vault.models import VaultItem
from apps.vault.views import PAGE_SIZE

from .conftest import Browser, create_user, item_data, random_base64

pytestmark = pytest.mark.django_db
EMAIL = "ayse@example.com"
KEY = random_base64(32)
FIELDS = ("id", "version", "revision", "nonce", "ciphertext")


@pytest.fixture
def user() -> User:
    return create_user(EMAIL, auth_key=KEY)


@pytest.fixture
def owner(user) -> Browser:
    browser = Browser()
    assert browser.login(EMAIL, KEY).status_code == 204
    return browser


def items(user: User, item_id=None) -> str:
    return f"vaults/{user.vault.id}/items/" + (f"{item_id}/" if item_id else "")


def stored(user: User) -> list[dict]:
    return [
        {**item, "id": str(item["id"])} for item in user.vault.items.order_by("id").values(*FIELDS)
    ]


def add_items(user: User, count: int) -> None:
    VaultItem.objects.bulk_create(VaultItem(vault=user.vault, **item_data()) for _ in range(count))


def ciphertext(blocks: int, extra: int = 0) -> str:
    return random_base64(16 + blocks * 256 + extra)


# The form of an item


@pytest.mark.parametrize(
    "changes",
    [
        {"id": str(uuid.uuid4()).upper()},
        {"id": uuid.uuid4().hex},
        {"id": f"{{{uuid.uuid4()}}}"},
        {"id": "1"},
        {"id": None},
        {"version": 0},
        {"version": 2},
        {"revision": 0},
        {"revision": 2},
        {"nonce": random_base64(11)},
        {"nonce": random_base64(13)},
        {"nonce": random_base64(12) + "\n"},
        {"ciphertext": random_base64(16)},
        {"ciphertext": ciphertext(0, extra=255)},
        {"ciphertext": ciphertext(1, extra=1)},
        {"ciphertext": ciphertext(1, extra=-1)},
        {"ciphertext": ciphertext(257)},
        {"ciphertext": ciphertext(1).rstrip("=") + "A"},
        {"ciphertext": " " + ciphertext(1)},
        {"ciphertext": "şifre"},
    ],
    ids=lambda changes: json.dumps(changes)[:50],
)
def test_refuses_an_item_that_breaks_the_format(owner, user, changes):
    response = owner.post(items(user), item_data(**changes))
    assert (response.status_code, response.json()) == (
        400,
        {"code": "invalid", "fields": [*changes]},
    )
    assert not VaultItem.objects.exists()


@pytest.mark.parametrize("field", FIELDS)
def test_refuses_an_item_without_a_field(owner, user, field):
    data = item_data()
    del data[field]
    response = owner.post(items(user), data)
    assert (response.status_code, response.json()) == (400, {"code": "invalid", "fields": [field]})


@pytest.mark.parametrize("blocks", [1, 2, 256])
def test_accepts_every_size_up_to_64_kb(owner, user, blocks):
    data = item_data(ciphertext=ciphertext(blocks))
    assert owner.post(items(user), data).status_code == 201
    assert stored(user) == [data]


# Adding and listing


def test_adds_an_item_and_lists_it(owner, user):
    data = item_data()
    response = owner.post(items(user), data)
    assert (response.status_code, response.content) == (201, b"")
    assert owner.get(items(user)).json() == {"items": [data], "next": None}


def test_an_empty_vault_has_an_empty_list(owner, user):
    assert owner.get(items(user)).json() == {"items": [], "next": None}


def test_the_list_comes_in_pages(owner, user):
    add_items(user, 2 * PAGE_SIZE + 1)
    pages, after = [], ""
    while True:
        page = owner.get(items(user) + after).json()
        pages.append(page["items"])
        if not page["next"]:
            break
        after = f"?after={page['next']}"
    assert [len(page) for page in pages] == [PAGE_SIZE, PAGE_SIZE, 1]
    assert [item for page in pages for item in page] == stored(user)


@pytest.mark.parametrize("after", ["1", str(uuid.uuid4()).upper()])
def test_a_page_must_start_after_an_id(owner, user, after):
    response = owner.get(items(user) + f"?after={after}")
    assert (response.status_code, response.json()) == (
        400,
        {"code": "invalid", "fields": ["after"]},
    )


def test_the_same_item_cannot_be_added_twice(owner, user):
    """The answer carries the item, in case the answer to the first request was lost."""
    first = item_data()
    owner.post(items(user), first)
    response = owner.post(items(user), item_data(id=first["id"]))
    assert (response.status_code, response.json()) == (409, {"code": "conflict", "item": first})
    assert stored(user) == [first]


def test_a_vault_holds_at_most_5000_items(owner, user):
    add_items(user, VaultItem.MAX_PER_VAULT - 1)
    assert owner.post(items(user), item_data()).status_code == 201
    response = owner.post(items(user), item_data())
    assert (response.status_code, response.json()) == (400, {"code": "vault_full"})
    assert user.vault.items.count() == VaultItem.MAX_PER_VAULT

    user.vault.items.first().delete()
    assert owner.post(items(user), item_data()).status_code == 201


@pytest.mark.django_db(transaction=True)
def test_requests_at_the_same_time_do_not_pass_the_limit_together(owner, user):
    add_items(user, VaultItem.MAX_PER_VAULT - 1)
    barrier = threading.Barrier(6)
    answers = []

    def add() -> None:
        browser = Browser()
        browser.client.cookies = owner.client.cookies
        browser.get("auth/csrf/")
        barrier.wait()
        try:
            answers.append(browser.post(items(user), item_data()).status_code)
        finally:
            connection.close()

    threads = [threading.Thread(target=add) for _ in range(6)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(answers) == [201] + [400] * 5
    assert user.vault.items.count() == VaultItem.MAX_PER_VAULT


# Changing and deleting


def test_a_change_is_written_only_over_the_revision_it_started_from(owner, user):
    first = item_data()
    owner.post(items(user), first)
    path = items(user, first["id"])

    skipped = item_data(revision=3)
    del skipped["id"]
    response = owner.send("PUT", path, skipped)
    assert (response.status_code, response.json()) == (409, {"code": "conflict", "item": first})

    second = item_data(revision=2)
    del second["id"]
    assert owner.send("PUT", path, second).status_code == 204
    assert stored(user) == [{**second, "id": first["id"]}]

    # Another tab still has the first revision and changes it too.
    late = item_data(revision=2)
    del late["id"]
    response = owner.send("PUT", path, late)
    assert response.status_code == 409
    assert response.json()["item"] == {**second, "id": first["id"]}
    assert stored(user) == [{**second, "id": first["id"]}]


def test_a_change_cannot_start_a_new_item(owner, user):
    first = item_data()
    owner.post(items(user), first)
    response = owner.send("PUT", items(user, first["id"]), item_data(revision=1))
    assert (response.status_code, response.json()) == (
        400,
        {"code": "invalid", "fields": ["revision"]},
    )


def test_a_change_keeps_the_id_of_the_address(owner, user):
    first = item_data()
    owner.post(items(user), first)
    other_id = str(uuid.uuid4())
    assert (
        owner.send("PUT", items(user, first["id"]), item_data(id=other_id, revision=2)).status_code
        == 204
    )
    assert [item["id"] for item in stored(user)] == [first["id"]]


def test_a_change_moves_the_time_of_the_last_change(owner, user):
    first = item_data()
    owner.post(items(user), first)
    created = VaultItem.objects.get().updated_at
    owner.send("PUT", items(user, first["id"]), item_data(revision=2))
    assert VaultItem.objects.get().updated_at > created


def test_deletes_only_the_revision_that_was_seen(owner, user):
    first = item_data()
    owner.post(items(user), first)
    second = item_data(revision=2)
    owner.send("PUT", items(user, first["id"]), second)
    current = {**second, "id": first["id"]}

    response = owner.send("DELETE", items(user, first["id"]) + "?revision=1")
    assert (response.status_code, response.json()) == (409, {"code": "conflict", "item": current})
    assert stored(user) == [current]

    response = owner.send("DELETE", items(user, first["id"]) + "?revision=2")
    assert (response.status_code, response.content) == (204, b"")
    assert stored(user) == []
    response = owner.send("DELETE", items(user, first["id"]) + "?revision=2")
    assert (response.status_code, response.json()) == (404, {"code": "not_found"})


@pytest.mark.parametrize("query", ["", "?revision=", "?revision=0", "?revision=x"])
def test_deleting_needs_the_revision(owner, user, query):
    first = item_data()
    owner.post(items(user), first)
    response = owner.send("DELETE", items(user, first["id"]) + query)
    assert (response.status_code, response.json()) == (
        400,
        {"code": "invalid", "fields": ["revision"]},
    )
    assert stored(user) == [first]


def test_deleting_the_account_deletes_its_items(user):
    add_items(user, 3)
    user.delete()
    assert not VaultItem.objects.exists()
