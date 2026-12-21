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


class VaultItem(models.Model):
    """An encrypted item, as defined in docs/crypto.md. Bytes are base64.

    The server cannot read anything in it, not even its type or its name.
    """

    MAX_PER_VAULT = 5000

    # The browser creates the ID, because the encrypted content is bound to it. It is unique only
    # within the vault, so an ID that another vault uses is neither refused nor revealed.
    pk = models.CompositePrimaryKey("vault", "id")
    # The index of the primary key starts with the vault, a second one would only cost writes.
    vault = models.ForeignKey(Vault, on_delete=models.CASCADE, related_name="items", db_index=False)
    id = models.UUIDField()
    version = models.PositiveSmallIntegerField()
    # One more with every change. A change is written only over the revision that it started from,
    # so two devices cannot overwrite each other's changes.
    revision = models.PositiveIntegerField()
    nonce = models.CharField(max_length=16)
    ciphertext = models.TextField()
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return f"Item {self.id} of {self.vault_id}"
