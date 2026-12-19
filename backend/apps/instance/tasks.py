import time

from celery import shared_task
from django.conf import settings
from django.core.cache import cache
from django.core.mail import send_mail

HEARTBEAT_KEY = "worker:last_seen"

TEST_EMAIL = {
    "tr": (
        "PassBox test e-postası",
        "Bu mesajı okuyorsan PassBox sunucun e-posta yollayabiliyor.\n",
    ),
    "en": (
        "PassBox test email",
        "If you can read this, your PassBox server is able to send email.\n",
    ),
}


@shared_task
def heartbeat() -> None:
    """Beat'ten worker'a uzanan yolun çalıştığını gösterir."""
    cache.set(HEARTBEAT_KEY, int(time.time()), timeout=None)


# smtplib hataları da OSError'dan türer.
@shared_task(autoretry_for=(OSError,), retry_backoff=5, max_retries=3)
def send_test_email(recipient: str) -> None:
    subject, body = TEST_EMAIL.get(settings.LANGUAGE_CODE, TEST_EMAIL["en"])
    send_mail(subject, body, None, [recipient])
