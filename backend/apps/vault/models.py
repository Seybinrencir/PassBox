from django.conf import settings
from django.db import models


class Vault(models.Model):
    # Created by the browser, because the copies of the vault key are bound to it.
    id = models.UUIDField(primary_key=True)
    owner = models.OneToOneField(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="vault"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self) -> str:
        return str(self.id)


class VaultKey(models.Model):
    """An encrypted copy of the vault key (VEK), as defined in docs/crypto.md. Bytes are base64."""

    class Kind(models.TextChoices):
        MASTER = "master"
        RECOVERY = "recovery"

    vault = models.ForeignKey(Vault, on_delete=models.CASCADE, related_name="keys")
    kind = models.CharField(max_length=8, choices=Kind)
    version = models.PositiveSmallIntegerField()
    nonce = models.CharField(max_length=16)
    wrapped_key = models.CharField(max_length=64)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["vault", "kind"], name="one_vault_key_per_kind"),
        ]

    def __str__(self) -> str:
        return f"{self.kind} key of {self.vault_id}"
