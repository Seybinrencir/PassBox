from dataclasses import dataclass

from celery import shared_task
from django.conf import settings
from django.core.mail import send_mail

from apps.security.devices import describe

from .models import AuditLog

Event = AuditLog.Event


@dataclass(frozen=True)
class Notice:
    subject: str
    what: tuple[str, str]
    advice: tuple[str, str]
    # The page that helps, after the address of PassBox.
    path: str = ""


NOTICES = {
    Event.NEW_DEVICE: Notice(
        "New login to PassBox / PassBox'a yeni giriş",
        (
            "Your PassBox account was logged in from a device that it has not used before.",
            "PassBox hesabına daha önce kullanmadığı bir cihazdan giriş yapıldı.",
        ),
        (
            "If it was not you, change your Master Password at once and close your other "
            "sessions on the Security page:",
            "Sen değilsen ana parolanı hemen değiştir ve Güvenlik sayfasında diğer "
            "oturumlarını kapat:",
        ),
        "/security",
    ),
    Event.PASSWORD_CHANGED: Notice(
        "Your PassBox password was changed / PassBox parolan değiştirildi",
        (
            "The Master Password of your PassBox account was changed.",
            "PassBox hesabının ana parolası değiştirildi.",
        ),
        (
            "If it was not you, recover your account with your Recovery Key:",
            "Sen değilsen hesabını Kurtarma Anahtarınla kurtar:",
        ),
        "/recover",
    ),
    Event.RECOVERED: Notice(
        "Your PassBox account was recovered / PassBox hesabın kurtarıldı",
        (
            "Your PassBox account was recovered with its Recovery Key. It has a new Master "
            "Password and a new Recovery Key.",
            "PassBox hesabın Kurtarma Anahtarıyla kurtarıldı. Artık yeni bir ana parolası ve "
            "yeni bir Kurtarma Anahtarı var.",
        ),
        (
            "If it was not you, someone has your Recovery Key. Tell your admin at once.",
            "Sen değilsen Kurtarma Anahtarın başkasının elinde. Hemen yöneticine haber ver.",
        ),
    ),
    Event.TWO_FACTOR_DISABLED: Notice(
        "Two-step verification turned off / İki adımlı doğrulama kapatıldı",
        (
            "Two-step verification was turned off for your PassBox account.",
            "PassBox hesabında iki adımlı doğrulama kapatıldı.",
        ),
        (
            "If it was not you, someone knows your Master Password. Change it and turn "
            "two-step verification on again:",
            "Sen değilsen ana parolanı bilen biri var. Parolanı değiştir ve iki adımlı "
            "doğrulamayı yeniden aç:",
        ),
        "/security",
    ),
    Event.TWO_FACTOR_RESET: Notice(
        "Two-step verification was reset / İki adımlı doğrulama sıfırlandı",
        (
            "An admin has turned off two-step verification for your PassBox account. Until you set "
            "it up again, your Master Password alone opens it.",
            "Bir yönetici PassBox hesabında iki adımlı doğrulamayı kapattı. Yeniden kurana kadar "
            "hesabın yalnız ana parolanla açılıyor.",
        ),
        (
            "If you did not ask for this, talk to your admin. Set two-step verification up again:",
            "Bunu sen istemediysen yöneticinle konuş. İki adımlı doğrulamayı yeniden kur:",
        ),
        "/security",
    ),
}


@shared_task(autoretry_for=(OSError,), retry_backoff=10, max_retries=5)
def send_security_email(event_id: str) -> None:
    """Tells the user about an event of their security history. The event holds no secret.

    SMTP errors are OSErrors and are tried again.
    """
    entry = AuditLog.objects.select_related("user").filter(pk=event_id).first()
    if entry is None or entry.event not in NOTICES:
        return
    notice = NOTICES[entry.event]
    when = entry.created_at.strftime("%Y-%m-%d %H:%M UTC")
    english, turkish = f"When: {when}", f"Ne zaman: {when}"
    # What an admin did to the account came from no device of the user.
    if entry.event != Event.TWO_FACTOR_RESET:
        device = ", ".join(name or "?" for name in describe(entry.user_agent).values())
        address = entry.ip or "?"
        english += f"\nDevice: {device}\nAddress: {address}"
        turkish += f"\nCihaz: {device}\nAdres: {address}"
    link = f"{settings.PASSBOX_URL}{notice.path}" if notice.path else settings.PASSBOX_URL
    english = f"{notice.what[0]}\n\n{english}\n\n{notice.advice[0]}\n\n{link}"
    turkish = f"{notice.what[1]}\n\n{turkish}\n\n{notice.advice[1]}\n\n{link}"
    send_mail(
        subject=notice.subject,
        message=f"{english}\n\n---\n\n{turkish}",
        from_email=None,
        recipient_list=[entry.user.email],
    )
