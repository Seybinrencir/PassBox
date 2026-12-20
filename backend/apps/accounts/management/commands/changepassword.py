from django.contrib.auth.management.commands import changepassword
from django.core.management.base import CommandError


class Command(changepassword.Command):
    help = "Disabled in PassBox, the Master Password can be changed only in the app."

    def handle(self, *_args, **_options) -> None:
        raise CommandError(
            "Disabled: the server does not know the Master Password, and the vault cannot be "
            "opened with a password set here."
        )
