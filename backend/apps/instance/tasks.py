import logging
import smtplib
import ssl

from celery import shared_task
from django.conf import settings
from django.contrib.sessions.backends.db import SessionStore
from django.core.mail import get_connection, send_mail
from django.utils import timezone

from apps.accounts.models import EmailCode, PendingRegistration, User
from apps.audit.models import AuditLog

from .backups import is_due, make_backup, start_of_day
from .models import BackupRun

logger = logging.getLogger(__name__)


@shared_task
def heartbeat() -> None:
    """Beat's health check watches that this task is queued regularly (config/celery.py)."""


@shared_task
def cleanup() -> None:
    """Expired records are already refused; this only keeps them from piling up."""
    now = timezone.now()
    # Their rows on the session list go together with them.
    SessionStore.clear_expired()
    PendingRegistration.objects.filter(expires_at__lte=now).delete()
    EmailCode.objects.filter(expires_at__lte=now).delete()
    AuditLog.objects.filter(created_at__lte=now - AuditLog.KEPT_FOR).delete()
    BackupRun.objects.filter(started_at__lte=now - BackupRun.KEPT_FOR).delete()


# Hours, because a large backup can take long to reach the storage.
@shared_task(time_limit=6 * 60 * 60)
def daily_backup() -> None:
    """Beat asks every hour. A server that was off, or a storage that did not answer, catches up."""
    now = timezone.now()
    # Without an account there is nothing to lose. An empty installation can be one that waits for
    # a restore, and its backup would only be in the way of the real ones.
    if settings.BACKUP_PUBLIC_KEY and User.objects.exists() and is_due(now):
        make_backup(since=start_of_day(now))


def email_problem(error: Exception) -> str:
    """Which settings are probably wrong. The interface has a text for each of these codes."""
    match error:
        # The mail server wants a login, or another one.
        case smtplib.SMTPResponseException(smtp_code=530 | 534 | 535 | 538):
            return "email_login_refused"
        # Also a login that the mail server offers only over an encrypted connection.
        case ssl.SSLError() | smtplib.SMTPNotSupportedError():
            return "email_security"
        case smtplib.SMTPException() if not isinstance(error, smtplib.SMTPServerDisconnected):
            return "email_refused"
        case OSError():
            return "email_unreachable"
    # Django itself refuses a sender that cannot be an address.
    return "email_refused"


@shared_task(ignore_result=False)
def send_test_email(recipient: str) -> dict | None:
    """Returns None if the mail server took the email. Otherwise a code and what happened."""
    if not settings.EMAIL_HOST:
        return {
            "code": "email_not_set_up",
            "detail": "EMAIL_HOST is empty. Write the email settings to the .env file.",
        }
    try:
        send_mail(
            subject="PassBox test email",
            message=(
                "PassBox can send email from this server.\n\n"
                "PassBox bu sunucudan e-posta yollayabiliyor."
            ),
            from_email=None,
            recipient_list=[recipient],
            # Someone is waiting for the answer.
            connection=get_connection(timeout=8),
        )
    # Any other one, too: this task is there to find out what goes wrong.
    except Exception as error:
        logger.warning("The test email could not be sent.", exc_info=True)
        detail = f"{type(error).__name__}: {error}"
        return {"code": email_problem(error), "detail": detail[:500]}
    return None
