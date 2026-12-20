from django.contrib.auth.management.commands import createsuperuser
from django.core.management.base import CommandError


class Command(createsuperuser.Command):
    help = "Disabled in PassBox, use create_admin_invite."

    def handle(self, *_args, **_options) -> None:
        raise CommandError(
            "Disabled: a password typed here would reach the server. Create a registration link "
            "instead: python manage.py create_admin_invite you@example.com"
        )
