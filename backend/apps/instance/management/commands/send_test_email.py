from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.core.validators import validate_email

from apps.instance.tasks import send_test_email


class Command(BaseCommand):
    help = "Worker üzerinden bir test e-postası yollar."

    def add_arguments(self, parser) -> None:
        parser.add_argument("email")

    def handle(self, *_args, email: str, **_options) -> None:
        # Django'nun hazır sendtestemail komutu e-postayı bu süreçten yollar. web container'ı
        # internete çıkamadığı için o yol çalışmaz ve asıl yolu da sınamaz.
        try:
            validate_email(email)
        except ValidationError as error:
            raise CommandError("Geçerli bir e-posta adresi yaz.") from error
        send_test_email.delay(email)
        self.stdout.write("Kuyruğa alındı. Sonucu görmek için: docker compose logs worker")
