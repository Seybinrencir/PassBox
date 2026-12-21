"""Writes the security history and tells the user about the events that need their attention."""

from django.conf import settings
from django.db import transaction
from django.http import HttpRequest

from apps.security.devices import client_of, describe

from .models import AuditLog
from .tasks import send_security_email

Event = AuditLog.Event

# A stranger who did one of these may have taken over the account, so its owner has to know.
NOTIFIED = {Event.NEW_DEVICE, Event.PASSWORD_CHANGED, Event.RECOVERED, Event.TWO_FACTOR_DISABLED}


def record(request: HttpRequest, user, event: Event, *, target_id=None) -> AuditLog:
    entry = AuditLog.objects.create(
        user=user, event=event, target_id=target_id, **client_of(request)
    )
    if event in NOTIFIED and settings.EMAIL_HOST:
        # After the commit: the worker has to find the event, and a change that was rolled back
        # must not be reported.
        transaction.on_commit(lambda: send_security_email.delay(str(entry.id)))
    return entry


def is_new_device(user, request: HttpRequest) -> bool:
    """True if no event of the user came from the same browser and operating system.

    Versions are ignored, otherwise every browser update would count as a new device.
    Registration writes the first event, so the browser that created the account is known.
    """
    device = describe(client_of(request)["user_agent"])
    seen = AuditLog.objects.filter(user=user).values_list("user_agent", flat=True).distinct()
    return all(describe(user_agent) != device for user_agent in seen)
