from celery.exceptions import TimeoutError as ResultTimeoutError
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.core.validators import validate_email

from apps.instance.tasks import send_test_email


class Command(BaseCommand):
    help = "E-posta ayarlarını denemek için worker üzerinden bir test e-postası yollar."

    def add_arguments(self, parser) -> None:
        parser.add_argument("recipient", help="E-postanın gideceği adres")

    def handle(self, *_args, recipient: str, **_options) -> None:
        try:
            validate_email(recipient)
        except ValidationError:
            raise CommandError(f"Geçerli bir e-posta adresi değil: {recipient}") from None
        result = send_test_email.delay(recipient)
        try:
            result.get(timeout=45)
        except ResultTimeoutError:
            raise CommandError(
                "worker 45 saniyede yanıt vermedi. Günlüğü: docker compose logs worker"
            ) from None
        except Exception as error:
            # SMTP hatasının türü ve metni, yanlış ayarı bulmak için yeterlidir.
            raise CommandError(f"Yollanamadı: {type(error).__name__}: {error}") from None
        self.stdout.write(f"Yollandı: {recipient}")
