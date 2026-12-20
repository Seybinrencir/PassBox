from celery import shared_task
from django.conf import settings
from django.core.mail import send_mail
from django.utils import timezone

from .models import PendingRegistration, User


@shared_task(autoretry_for=(OSError,), retry_backoff=10, max_retries=5)
def send_registration_email(registration_id: str) -> None:
    """Sends the code, or tells the owner of a registered address that they have an account.

    SMTP errors are OSErrors and are tried again. The code is derived from the ID, so a second
    email carries the same one.
    """
    registration = (
        PendingRegistration.objects.select_related("invite")
        .filter(pk=registration_id, expires_at__gt=timezone.now())
        .first()
    )
    if registration is None:
        return
    email = registration.invite.email
    if User.objects.filter(email=email).exists():
        subject = "PassBox registration / PassBox kaydı"
        message = (
            "Someone tried to register on PassBox with this address, but it already has an "
            "account. If it was you, log in with your existing Master Password:\n\n"
            f"{settings.PASSBOX_URL}/login\n\n"
            "If it was not you, you do not have to do anything.\n\n"
            "---\n\n"
            "Biri bu adresle PassBox'a kaydolmayı denedi, ama adresin zaten bir hesabı var. Bunu "
            "sen yaptıysan mevcut ana parolanla giriş yap:\n\n"
            f"{settings.PASSBOX_URL}/login\n\n"
            "Sen yapmadıysan bir şey yapman gerekmiyor."
        )
    else:
        code = f"{registration.code[:4]} {registration.code[4:]}"
        subject = "PassBox verification code / PassBox doğrulama kodu"
        message = (
            f"Your PassBox verification code:\n\n{code}\n\n"
            "It is valid for one hour. If you did not try to register, ignore this email.\n\n"
            "---\n\n"
            f"PassBox doğrulama kodun:\n\n{code}\n\n"
            "Kod bir saat geçerli. Kaydolmayı sen denemediysen bu e-postayı dikkate alma."
        )
    send_mail(subject=subject, message=message, from_email=None, recipient_list=[email])
