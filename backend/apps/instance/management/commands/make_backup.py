from django.core.management.base import BaseCommand, CommandError

from apps.instance.backups import make_backup, readable
from apps.instance.models import BackupRun


class Command(BaseCommand):
    help = "Makes a backup now, and says what goes wrong. scripts/backup.sh runs it in worker."
    # One of the checks wants the key of the 2FA secrets, which only web has.
    requires_system_checks = ()

    def handle(self, *_args, **_options) -> None:
        run = make_backup()
        if not run:
            raise CommandError("Another backup is being made right now.")
        if run.name:
            self.stdout.write(f"Backup made: {run.name} ({readable(run.size_bytes)})")
        if run.problem:
            problem = BackupRun.Problem(run.problem).label
            raise CommandError(f"{problem} {run.detail}".strip())
        if run.copied_to:
            self.stdout.write(f"It is on this server and at {run.get_copied_to_display()}.")
        else:
            self.stdout.write("It is only on this server, and would be lost together with it.")
