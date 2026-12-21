from celery import shared_task
from django.conf import settings
from django.contrib.sessions.backends.db import SessionStore
from django.core.exceptions import ImproperlyConfigured
from django.core.mail import send_mail
from django.utils import timezone

from apps.accounts.models import EmailCode, PendingRegistration
from apps.audit.models import AuditLog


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


@shared_task(ignore_result=False)
def send_test_email(recipient: str) -> None:
    if not settings.EMAIL_HOST:
        raise ImproperlyConfigured(
            "EMAIL_HOST is empty. Write the email settings to the .env file."
        )
    send_mail(
        subject="PassBox test email",
        message=(
            "PassBox can send email from this server.\n\n"
            "PassBox bu sunucudan e-posta yollayabiliyor."
        ),
        from_email=None,
        recipient_list=[recipient],
    )
