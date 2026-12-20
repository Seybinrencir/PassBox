import hashlib

from django.conf import settings
from django.db import models


def hash_recovery_key(auth_key: str) -> str:
    """A fast hash is enough: the key is derived from 32 random bytes, so it cannot be guessed."""
    return hashlib.sha256(auth_key.encode()).hexdigest()


class RecoveryKit(models.Model):
    """Verifies the Recovery Key of a user. The Recovery Key itself never reaches the server."""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="recovery_kit"
    )
    auth_key_hash = models.CharField(max_length=64)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self) -> str:
        return f"Recovery kit of {self.user_id}"
