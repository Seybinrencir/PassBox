import hashlib
import uuid

from django.conf import settings
from django.contrib.sessions.models import Session
from django.db import models
from django.utils import timezone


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


class UserSession(models.Model):
    """A login on the user's list of sessions. It goes away together with its Django session."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    session = models.OneToOneField(Session, on_delete=models.CASCADE, related_name="+")
    user_agent = models.CharField(max_length=512, blank=True)
    ip = models.GenericIPAddressField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    last_seen_at = models.DateTimeField(default=timezone.now)

    def __str__(self) -> str:
        return f"Session {self.id} of {self.user_id}"
