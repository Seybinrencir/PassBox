from celery.exceptions import TimeoutError as ResultTimeoutError
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.core.validators import validate_email

from apps.instance.tasks import send_test_email


class Command(BaseCommand):
    help = "Sends a test email through the worker to try out the email settings."

    def add_arguments(self, parser) -> None:
        parser.add_argument("recipient", help="The address that the email goes to")

    def handle(self, *_args, recipient: str, **_options) -> None:
        try:
            validate_email(recipient)
        except ValidationError:
            raise CommandError(f"Not a valid email address: {recipient}") from None
        result = send_test_email.delay(recipient)
        try:
            result.get(timeout=45)
        except ResultTimeoutError:
            raise CommandError(
                "worker did not answer in 45 seconds. Its log: docker compose logs worker"
            ) from None
        except Exception as error:
            # The type and the text of the SMTP error are enough to find the wrong setting.
            raise CommandError(f"Could not be sent: {type(error).__name__}: {error}") from None
        self.stdout.write(f"Sent: {recipient}")
