from datetime import timedelta

from django.conf import settings
from django.db import models
from django.utils import timezone


class InstanceSettings(models.Model):
    """What the admins have chosen for this installation. Without the row, the defaults apply."""

    class RegistrationMode(models.TextChoices):
        INVITE = "invite"
        PUBLIC = "public"
        CLOSED = "closed"

    id = models.PositiveSmallIntegerField(primary_key=True, default=1, editable=False)
    registration_mode = models.CharField(
        max_length=10, choices=RegistrationMode, default=RegistrationMode.INVITE
    )
    require_2fa = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=models.Q(id=1), name="instance_settings_single_row"),
        ]

    def __str__(self) -> str:
        return "Settings of this installation"

    @classmethod
    def current(cls) -> InstanceSettings:
        return cls.objects.first() or cls()

    @property
    def effective_registration_mode(self) -> str:
        """Public registration needs the code that is sent to the address, and the email settings
        can be removed from the server after an admin has chosen it."""
        if self.registration_mode == self.RegistrationMode.PUBLIC and not settings.EMAIL_HOST:
            return self.RegistrationMode.INVITE
        return self.registration_mode


class BackupRun(models.Model):
    """An attempt to back up the database. The panel tells from these how the last one went."""

    KEPT_FOR = timedelta(days=180)

    class Status(models.TextChoices):
        RUNNING = "running"
        SUCCEEDED = "succeeded"
        FAILED = "failed"

    class Storage(models.TextChoices):
        B2 = "b2", "Backblaze B2"
        R2 = "r2", "Cloudflare R2"

    class Problem(models.TextChoices):
        """The scripts show these sentences. The interface has its own for every code."""

        PUBLIC_KEY = "public_key", "BACKUP_PUBLIC_KEY in .env is not a public key of age."
        DISK_FULL = "disk_full", "The disk of this server is too full."
        DUMP_FAILED = "dump_failed", "The database could not be saved."
        INTERRUPTED = "interrupted", "PassBox was stopped before the backup was complete."
        STORAGE_SETTINGS = "storage_settings", "The settings of the storage are wrong."
        STORAGE_UNREACHABLE = "storage_unreachable", "The storage does not answer."
        STORAGE_REFUSED = "storage_refused", "The storage refuses the key."
        STORAGE_BUCKET = "storage_bucket", "The storage does not know the bucket."
        STORAGE_FAILED = "storage_failed", "The storage did not take the backup."

    started_at = models.DateTimeField(default=timezone.now)
    finished_at = models.DateTimeField(null=True, blank=True)
    status = models.CharField(max_length=10, choices=Status, default=Status.RUNNING)
    # The file on the server, as soon as it is complete. A failed run can have one too, if only the
    # copy did not work.
    name = models.CharField(max_length=255, blank=True)
    size_bytes = models.BigIntegerField(null=True, blank=True)
    copied_to = models.CharField(max_length=2, choices=Storage, blank=True)
    # One of Problem. As `choices`, every new wording of a sentence would need a migration.
    problem = models.CharField(max_length=20, blank=True)
    # What the program or the storage said.
    detail = models.CharField(max_length=500, blank=True)

    def __str__(self) -> str:
        return f"{self.status} backup of {self.started_at}"
