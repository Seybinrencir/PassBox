"""Writes the security history and tells the user about the events that need their attention."""

from django.conf import settings
from django.db import transaction
from django.http import HttpRequest

from apps.security.devices import client_of, describe

from .models import AuditLog
from .tasks import send_security_email

Event = AuditLog.Event

# A stranger who did one of these may have taken over the account, so its owner has to know.
NOTIFIED = {
    Event.NEW_DEVICE,
    Event.PASSWORD_CHANGED,
    Event.RECOVERED,
    Event.TWO_FACTOR_DISABLED,
    Event.TWO_FACTOR_RESET,
}
# What an admin does to an account, and what the history of its user calls it.
RECEIVED = {
    Event.USER_DISABLED: Event.ACCOUNT_DISABLED,
    Event.USER_ENABLED: Event.ACCOUNT_ENABLED,
    Event.USER_ADMIN_GRANTED: Event.ADMIN_GRANTED,
    Event.USER_ADMIN_REVOKED: Event.ADMIN_REVOKED,
    Event.USER_TWO_FACTOR_RESET: Event.TWO_FACTOR_RESET,
}


def record(request: HttpRequest | None, user, event: Event, *, target_id=None) -> AuditLog:
    """Without a request, the entry does not say where the event came from."""
    client = client_of(request) if request else {}
    entry = AuditLog.objects.create(user=user, event=event, target_id=target_id, **client)
    if event in NOTIFIED and settings.EMAIL_HOST:
        # After the commit: the worker has to find the event, and a change that was rolled back
        # must not be reported.
        transaction.on_commit(lambda: send_security_email.delay(str(entry.id)))
    return entry


def record_admin_action(request: HttpRequest, event: Event, user) -> None:
    """Writes what an admin did to an account into both histories. The user does not learn the
    address and the browser of the admin."""
    record(request, request.user, event, target_id=user.pk)
    if event in RECEIVED and user != request.user:
        record(None, user, RECEIVED[event])


def is_new_device(user, request: HttpRequest) -> bool:
    """True if no event of the user came from the same browser and operating system.

    Versions are ignored, otherwise every browser update would count as a new device.
    Registration writes the first event, so the browser that created the account is known.
    """
    device = describe(client_of(request)["user_agent"])
    # What an admin did to the account came from no device of the user.
    own = AuditLog.objects.filter(user=user).exclude(event__in=RECEIVED.values())
    seen = own.values_list("user_agent", flat=True).distinct()
    return all(describe(user_agent) != device for user_agent in seen)
