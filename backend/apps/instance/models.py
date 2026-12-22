from django.conf import settings
from django.db import models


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
