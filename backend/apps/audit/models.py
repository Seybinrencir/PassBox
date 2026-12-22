import uuid
from datetime import timedelta

from django.conf import settings
from django.db import models
from django.utils import timezone


class AuditLog(models.Model):
    """An event in the security history of a user. It never holds content: no item, key or code."""

    KEPT_FOR = timedelta(days=180)

    class Event(models.TextChoices):
        REGISTERED = "registered"
        LOGIN = "login"
        NEW_DEVICE = "new_device"
        BACKUP_CODE_USED = "backup_code_used"
        PASSWORD_CHANGED = "password_changed"  # noqa: S105, the name of an event
        RECOVERY_KEY_RENEWED = "recovery_key_renewed"
        RECOVERED = "recovered"
        TWO_FACTOR_ENABLED = "two_factor_enabled"
        TWO_FACTOR_DISABLED = "two_factor_disabled"
        SESSION_CLOSED = "session_closed"
        OTHER_SESSIONS_CLOSED = "other_sessions_closed"
        # What an admin did to the account of this user.
        ACCOUNT_DISABLED = "account_disabled"
        ACCOUNT_ENABLED = "account_enabled"
        ADMIN_GRANTED = "admin_granted"
        ADMIN_REVOKED = "admin_revoked"
        TWO_FACTOR_RESET = "two_factor_reset"
        # What this user did as an admin.
        USER_DISABLED = "user_disabled"
        USER_ENABLED = "user_enabled"
        USER_ADMIN_GRANTED = "user_admin_granted"
        USER_ADMIN_REVOKED = "user_admin_revoked"
        USER_TWO_FACTOR_RESET = "user_two_factor_reset"
        USER_DELETED = "user_deleted"
        INVITE_CREATED = "invite_created"
        INVITE_CANCELLED = "invite_cancelled"
        SETTINGS_CHANGED = "settings_changed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    # The index below starts with the user, a second one would only cost writes.
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+", db_index=False
    )
    event = models.CharField(max_length=32, choices=Event)
    # The session that the event opened or closed, or the account that the admin changed.
    target_id = models.UUIDField(null=True, blank=True)
    ip = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=512, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        indexes = [models.Index(fields=["user", "-created_at", "-id"], name="audit_history")]

    def __str__(self) -> str:
        return f"{self.event} of {self.user_id}"
