from celery import shared_task
from django.conf import settings
from django.core.mail import send_mail
from django.utils import timezone

from .models import EmailCode, Invite, PendingRegistration, User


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
            f"{settings.PASSBOX_URL}\n\n"
            "If it was not you, you do not have to do anything.\n\n"
            "---\n\n"
            "Biri bu adresle PassBox'a kaydolmayı denedi, ama adresin zaten bir hesabı var. Bunu "
            "sen yaptıysan mevcut ana parolanla giriş yap:\n\n"
            f"{settings.PASSBOX_URL}\n\n"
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


@shared_task(autoretry_for=(OSError,), retry_backoff=10, max_retries=5)
def send_invite_email(invite_id: str) -> None:
    """Sends the link of an invite that is still open. It is derived from the ID, so the task does
    not get the token."""
    invite = Invite.objects.open().filter(public_id=invite_id).first()
    if invite is None:
        return
    send_mail(
        subject="Your invitation to PassBox / PassBox davetin",
        message=(
            f"You are invited to the password manager at {settings.PASSBOX_URL}. This link creates "
            f"your account:\n\n{invite.link}\n\n"
            "It works once, within 72 hours, and only for this email address. If you did not "
            "expect it, ignore this email.\n\n"
            "---\n\n"
            f"{settings.PASSBOX_URL} adresindeki parola yöneticisine davet edildin. Hesabını bu "
            f"linkle açarsın:\n\n{invite.link}\n\n"
            "Link bir kez, 72 saat içinde ve yalnız bu e-posta adresi için çalışır. Böyle bir "
            "davet beklemiyorsan bu e-postayı dikkate alma."
        ),
        from_email=None,
        recipient_list=[invite.email],
    )


@shared_task(autoretry_for=(OSError,), retry_backoff=10, max_retries=5)
def send_recovery_code(code_id: str) -> None:
    """Sends the code only to an address that has an account. An address without one gets
    nothing, which only its owner can see."""
    found = EmailCode.objects.filter(pk=code_id, expires_at__gt=timezone.now()).first()
    if found is None or not User.objects.filter(email=found.email, is_active=True).exists():
        return
    code = f"{found.code[:4]} {found.code[4:]}"
    send_mail(
        subject="PassBox recovery code / PassBox kurtarma kodu",
        message=(
            "Someone asked to recover the PassBox account of this address with its Recovery Key. "
            f"If it was you, this is your code:\n\n{code}\n\n"
            "It is valid for 15 minutes. If it was not you, you do not have to do anything: "
            "without this code, the Recovery Key does not open your account.\n\n"
            "---\n\n"
            "Biri bu adresin PassBox hesabını Kurtarma Anahtarıyla kurtarmak istedi. Bunu sen "
            f"istediysen kodun bu:\n\n{code}\n\n"
            "Kod 15 dakika geçerli. Sen istemediysen bir şey yapman gerekmiyor: bu kod olmadan "
            "Kurtarma Anahtarı hesabını açmaz."
        ),
        from_email=None,
        recipient_list=[found.email],
    )
