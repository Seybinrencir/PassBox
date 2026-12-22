"""What an admin sees of the server, and the test of its email settings."""

import socket
import socketserver
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta
from unittest.mock import patch

import pytest
from celery.exceptions import TimeoutError as ResultTimeoutError
from django.utils import timezone
from redis.exceptions import ConnectionError as RedisConnectionError

from apps.instance.models import BackupRun

from .conftest import Browser, create_user, random_base64
from .test_backups import name as backup_name

pytestmark = pytest.mark.django_db
EMAIL = "admin@example.com"
KEY = random_base64(32)
PING = "celery.app.control.Control.ping"


@pytest.fixture
def panel() -> Browser:
    """The browser of an admin."""
    create_user(EMAIL, is_admin=True, auth_key=KEY)
    browser = Browser()
    assert browser.login(EMAIL, KEY).status_code == 204
    return browser


@pytest.fixture
def with_worker(settings) -> None:
    """As in an installation. Development runs the tasks inside the request."""
    settings.CELERY_TASK_ALWAYS_EAGER = False


def test_everything_works(panel):
    response = panel.get("admin/health/")
    assert response.status_code == 200
    status = response.json()
    disk = status.pop("disk")
    assert status == {
        "services": {"database": True, "redis": True, "worker": True},
        "email": False,
        "backup": {"set_up": False, "last": None, "late": False, "problem": None},
    }
    assert 0 < disk["free"] <= disk["total"]


def test_shows_how_the_last_backup_went(panel, settings):
    settings.BACKUP_PUBLIC_KEY = "age1public"
    made = timezone.now().replace(microsecond=0) - timedelta(hours=47)
    BackupRun.objects.create(
        started_at=made, status="succeeded", name=backup_name(made), size_bytes=4096, copied_to="r2"
    )
    # The one that is running now does not say anything yet.
    BackupRun.objects.create()
    last = {"made_at": iso(made), "size": 4096, "copied_to": "r2"}
    fine = {"set_up": True, "last": last, "late": False, "problem": None}
    assert backup(panel) == fine

    failed = made + timedelta(days=1)
    BackupRun.objects.create(
        started_at=failed, status="failed", problem="storage_refused", detail="AccessDenied"
    )
    problem = {"code": "storage_refused", "detail": "AccessDenied", "at": iso(failed)}
    assert backup(panel) == {**fine, "problem": problem}

    BackupRun.objects.create(status="succeeded", name=backup_name(made), size_bytes=5)
    assert backup(panel) == {**fine, "last": {**last, "size": 5, "copied_to": None}}


def test_says_that_the_last_backup_is_old(panel):
    made = timezone.now() - timedelta(hours=49)
    BackupRun.objects.create(status="succeeded", name=backup_name(made), size_bytes=4096)
    assert backup(panel)["late"] is True


def iso(time: datetime) -> str:
    return time.isoformat().replace("+00:00", "Z")


def backup(panel: Browser) -> dict:
    return panel.get("admin/health/").json()["backup"]


@pytest.mark.parametrize(
    ("answers", "running"), [([{"celery@1": {"ok": "pong"}}], True), ([], False)]
)
@pytest.mark.usefixtures("with_worker")
def test_shows_whether_worker_answers(panel, answers, running):
    with patch(PING, return_value=answers):
        services = panel.get("admin/health/").json()["services"]
    assert services == {"database": True, "redis": True, "worker": running}


@pytest.mark.usefixtures("with_worker")
def test_without_redis_the_page_still_answers(panel):
    refused = RedisConnectionError("redis:6379")
    with patch("apps.instance.status.cache.get", side_effect=refused), patch(PING) as ping:
        services = panel.get("admin/health/").json()["services"]
    assert services == {"database": True, "redis": False, "worker": False}
    # It would wait for Redis much longer than an admin does.
    ping.assert_not_called()


def send(browser: Browser, body: dict | None = None) -> tuple[int, dict | None]:
    response = browser.post("admin/test-email/", body or {})
    return response.status_code, response.json() if response.content else None


@pytest.mark.usefixtures("with_email")
def test_the_test_email_goes_only_to_the_admin(panel, mailoutbox):
    assert send(panel, {"recipient": "mehmet@example.com", "email": "mehmet@example.com"})[0] == 204
    [mail] = mailoutbox
    assert mail.to == [EMAIL]


def test_says_that_email_is_not_set_up(panel, mailoutbox):
    assert send(panel) == (409, {"code": "email_not_set_up"})
    assert mailoutbox == []


@pytest.mark.usefixtures("with_email", "with_worker")
def test_says_that_worker_does_not_run(panel):
    with patch(PING, return_value=[]), patch("celery.app.task.Task.apply_async") as queue:
        assert send(panel) == (409, {"code": "worker_unavailable"})
    # Otherwise the email would come as a surprise once worker runs again.
    queue.assert_not_called()


@pytest.mark.usefixtures("with_email", "with_worker")
def test_a_busy_worker_does_not_send_it_later(panel):
    pong = [{"celery@1": {"ok": "pong"}}]
    with patch(PING, return_value=pong), patch("celery.app.task.Task.apply_async") as queue:
        queue.return_value.get.side_effect = ResultTimeoutError()
        assert send(panel) == (409, {"code": "worker_unavailable"})
    waited = queue.return_value.get.call_args.kwargs["timeout"]
    assert queue.call_args.kwargs["expires"] == waited


class MailServer(socketserver.StreamRequestHandler):
    """Takes every command, except those that `answers` has another answer for."""

    answers: dict[str, str]

    def handle(self) -> None:
        self.say(self.answers.get("connect", "220 mail.example.com"))
        for line in self.rfile:
            command = line[:4].decode("ascii", "replace").upper()
            self.say(self.answers.get(command, "250 mail.example.com"))
            if command == "QUIT":
                return

    def say(self, answer: str) -> None:
        self.wfile.write(answer.encode() + b"\r\n")


class Listener(socketserver.ThreadingTCPServer):
    # The end of the test does not wait for a connection that Django has left open.
    daemon_threads = True


@contextmanager
def mail_server(answers: dict[str, str]) -> Iterator[int]:
    """Runs until the end of the block, and gives its port."""
    handler = type("Handler", (MailServer,), {"answers": answers})
    with Listener(("127.0.0.1", 0), handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            yield server.server_address[1]
        finally:
            server.shutdown()


@pytest.mark.parametrize(
    ("answers", "changes", "code", "detail"),
    [
        (
            {"EHLO": "250-mail\r\n250 AUTH PLAIN", "AUTH": "535 5.7.8 Wrong password"},
            {"EMAIL_HOST_USER": "passbox"},
            "email_login_refused",
            "5.7.8 Wrong password",
        ),
        ({"MAIL": "530 5.7.0 Log in first"}, {}, "email_login_refused", "5.7.0 Log in first"),
        # Encryption that the mail server does not have, on either way.
        ({}, {"EMAIL_USE_TLS": True}, "email_security", "STARTTLS"),
        ({}, {"EMAIL_USE_SSL": True}, "email_security", "SSL"),
        # Many mail servers offer the login only over an encrypted connection.
        ({}, {"EMAIL_HOST_USER": "passbox"}, "email_security", "AUTH"),
        ({"MAIL": "550 5.7.1 Not your address"}, {}, "email_refused", "5.7.1 Not your address"),
        ({"RCPT": "550 5.1.1 Unknown"}, {}, "email_refused", "5.1.1 Unknown"),
        ({}, {"DEFAULT_FROM_EMAIL": "PassBox, a@example.com"}, "email_refused", "ValueError"),
        ({"connect": "421 Too many connections"}, {}, "email_refused", "Too many connections"),
    ],
)
def test_explains_what_the_mail_server_did_not_like(
    panel, settings, answers, changes, code, detail
):
    with mail_server(answers) as port:
        use_mail_server(settings, port, **changes)
        status, answer = send(panel)
    assert (status, answer["code"]) == (409, code), answer
    assert detail in answer["detail"]


def test_explains_that_the_mail_server_cannot_be_reached(panel, settings):
    with socket.socket() as taken:
        # Nothing listens on this port, and nothing else can take it meanwhile.
        taken.bind(("127.0.0.1", 0))
        use_mail_server(settings, taken.getsockname()[1])
        status, answer = send(panel)
    assert (status, answer["code"]) == (409, "email_unreachable")
    assert "ConnectionRefusedError" in answer["detail"]


def use_mail_server(settings, port: int, **changes) -> None:
    settings.EMAIL_BACKEND = "django.core.mail.backends.smtp.EmailBackend"
    settings.EMAIL_HOST = "127.0.0.1"
    settings.EMAIL_PORT = port
    settings.EMAIL_HOST_PASSWORD = "secret of the mail server"
    for name, value in changes.items():
        setattr(settings, name, value)
