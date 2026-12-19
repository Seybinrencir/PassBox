import time

import pytest
from django.core.cache import cache
from django.core.management import CommandError, call_command

from apps.instance.tasks import HEARTBEAT_KEY, heartbeat


@pytest.mark.parametrize(
    ("language", "subject"), [("tr", "PassBox test e-postası"), ("en", "PassBox test email")]
)
def test_command_sends_email_in_server_language(settings, mailoutbox, language, subject):
    settings.LANGUAGE_CODE = language

    call_command("send_test_email", "admin@example.com")

    assert [(mail.to, mail.subject) for mail in mailoutbox] == [(["admin@example.com"], subject)]


def test_command_rejects_invalid_address(mailoutbox):
    with pytest.raises(CommandError):
        call_command("send_test_email", "adres-degil")

    assert mailoutbox == []


def test_heartbeat_records_the_time():
    cache.delete(HEARTBEAT_KEY)

    heartbeat()

    assert abs(cache.get(HEARTBEAT_KEY) - time.time()) < 5
