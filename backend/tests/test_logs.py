import logging
from unittest.mock import patch

import pytest

from apps.accounts.models import Invite
from apps.vault.models import VaultKey

from .conftest import Browser, account_data, random_base64, token_of


@pytest.mark.django_db
@pytest.mark.usefixtures("with_email")
def test_no_secret_gets_into_the_logs(browser, caplog, mailoutbox):
    caplog.set_level(logging.DEBUG)
    # Queries are logged only in development. Here they would hide a real leak.
    logging.getLogger("django.db.backends").setLevel(logging.INFO)
    _invite, link = Invite.issue("ayse@example.com")
    request = {"invite": token_of(link), **account_data()}
    wrong_key = random_base64(32)

    browser.post("auth/register/", request | {"auth_key": "broken " + wrong_key})
    verification = browser.post("auth/register/", request).json()
    [mail] = mailoutbox
    code = mail.body.split("\n\n")[1].replace(" ", "")
    browser.post("auth/verify-email/", {**verification, "code": "12344321"})

    # An unexpected error is logged with its traceback.
    crashing = Browser()
    crashing.client.raise_request_exception = False
    verify = {**verification, "code": code}
    with patch.object(VaultKey.objects, "bulk_create", side_effect=RuntimeError("broken")):
        assert crashing.post("auth/verify-email/", verify).status_code == 500
    assert browser.post("auth/verify-email/", verify).status_code == 204

    for _attempt in range(6):
        browser.login("ayse@example.com", wrong_key)
    assert Browser("203.0.113.8").login("ayse@example.com", request["auth_key"]).status_code == 204

    assert "RuntimeError: broken" in caplog.text
    assert "AXES: Locking out" in caplog.text
    secrets = [
        *(request["auth_key"], request["recovery_auth_key"], request["invite"], wrong_key),
        *(code, "12344321"),
        *(key["wrapped_key"] for key in request["vault_keys"]),
    ]
    for secret in secrets:
        assert secret not in caplog.text
