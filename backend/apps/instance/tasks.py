from celery import shared_task
from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.core.mail import send_mail


@shared_task
def heartbeat() -> None:
    """Beat's health check watches that this task is queued regularly (config/celery.py)."""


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
