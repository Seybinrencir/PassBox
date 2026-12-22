from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.core.validators import validate_email

from apps.accounts.models import Invite, User, normalize_email


class Command(BaseCommand):
    help = "Creates a registration link for an admin. This is how the first account is made."

    def add_arguments(self, parser) -> None:
        parser.add_argument("email", help="The address that the admin will log in with")

    def handle(self, *_args, email: str, **_options) -> None:
        email = normalize_email(email)
        try:
            validate_email(email)
        except ValidationError:
            raise CommandError(f"Not a valid email address: {email}") from None
        if User.objects.filter(email=email).exists():
            raise CommandError(f"{email} already has an account.")
        invite = Invite.issue(email, is_admin=True)
        self.stdout.write(
            f"Registration link for {email} (admin). It works once, within 72 hours:\n\n"
            f"{invite.link}\n"
        )
