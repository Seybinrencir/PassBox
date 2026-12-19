from celery import shared_task
from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.core.mail import send_mail


@shared_task
def heartbeat() -> None:
    """Beat'in healthcheck'i, bu görevin kuyruğa düzenli yazılmasını izler (config/celery.py)."""


@shared_task(ignore_result=False)
def send_test_email(recipient: str) -> None:
    if not settings.EMAIL_HOST:
        raise ImproperlyConfigured("EMAIL_HOST boş. E-posta ayarlarını .env dosyasına yaz.")
    send_mail(
        subject="PassBox test e-postası",
        message=(
            "PassBox bu sunucudan e-posta yollayabiliyor.\n\n"
            "PassBox can send email from this server."
        ),
        from_email=None,
        recipient_list=[recipient],
    )
