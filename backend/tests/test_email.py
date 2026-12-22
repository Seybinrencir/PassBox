from unittest.mock import patch

import pytest
from celery.exceptions import TimeoutError as ResultTimeoutError
from django.core.management import CommandError, call_command

from apps.instance.tasks import send_test_email

DELAY = "apps.instance.management.commands.send_test_email.send_test_email.delay"


@pytest.mark.usefixtures("with_email")
def test_task_sends_the_email(mailoutbox, settings):
    settings.DEFAULT_FROM_EMAIL = "PassBox <passbox@example.com>"
    assert send_test_email("admin@example.com") is None
    [mail] = mailoutbox
    assert mail.to == ["admin@example.com"]
    assert mail.from_email == "PassBox <passbox@example.com>"


def test_task_explains_a_missing_server(mailoutbox, settings):
    settings.EMAIL_HOST = ""
    problem = send_test_email("admin@example.com")
    assert problem["code"] == "email_not_set_up"
    assert "EMAIL_HOST" in problem["detail"]
    assert mailoutbox == []


def test_command_rejects_an_invalid_address():
    with patch(DELAY) as delay, pytest.raises(CommandError, match="not-an-address"):
        call_command("send_test_email", "not-an-address")
    delay.assert_not_called()


@pytest.mark.parametrize(
    ("answer", "message"),
    [
        (
            [{"code": "email_unreachable", "detail": "OSError: connection refused"}],
            "Could not be sent: OSError: connection refused",
        ),
        (ResultTimeoutError(), "docker compose logs worker"),
    ],
    ids=["smtp", "worker"],
)
def test_command_reports_why_it_failed(answer, message):
    with patch(DELAY) as delay:
        delay.return_value.get.side_effect = answer
        with pytest.raises(CommandError, match=message):
            call_command("send_test_email", "admin@example.com")
