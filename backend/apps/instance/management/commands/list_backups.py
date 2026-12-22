from django.core.management.base import BaseCommand, CommandError

from apps.instance.backups import BackupError, readable
from apps.instance.restore import available


class Command(BaseCommand):
    help = "Lists the backups on this server and in the storage. scripts/restore.sh runs it."
    requires_system_checks = ()

    def handle(self, *_args, **_options) -> None:
        try:
            backups = available()
        except BackupError as error:
            raise CommandError(str(error)) from None
        for name, sizes in backups.items():
            size = readable(next(iter(sizes.values())))
            self.stdout.write(f"{name}  {size}  {', '.join(sizes)}")
