import sys

from django.core.management.base import BaseCommand, CommandError

from apps.instance.backups import BackupError
from apps.instance.restore import RestoreError, fetch, restore


class Command(BaseCommand):
    help = (
        "Replaces the whole database with a backup. It reads the private key from the standard "
        "input. scripts/restore.sh runs it while PassBox is stopped."
    )
    requires_system_checks = ()

    def add_arguments(self, parser) -> None:
        parser.add_argument("name", help="The name of the backup, as list_backups shows it")

    def handle(self, *_args, name: str, **_options) -> None:
        private_key = sys.stdin.readline().strip()
        try:
            restore(fetch(name), private_key)
        except (BackupError, RestoreError) as error:
            raise CommandError(f"Nothing was changed. {error}") from None
        self.stdout.write(f"Restored: {name}")
