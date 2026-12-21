"""Opens and closes sessions, and keeps the user's list of them in step."""

from django.contrib import auth
from django.contrib.sessions.models import Session
from django.http import HttpRequest

from apps.audit.history import Event, is_new_device, record

from .devices import client_of
from .login import PENDING
from .models import UserSession
from .recovery import RECOVERY


def open_session(request: HttpRequest, user, *, event: Event | None = None) -> UserSession:
    """Logs the user in and puts the session on their list. `event` replaces the login event."""
    if event is None:
        # Before the login is written, which would make every device a known one.
        event = Event.NEW_DEVICE if is_new_device(user, request) else Event.LOGIN
    # Named, because after the 2FA step or a recovery the user does not come from authenticate().
    auth.login(request, user, backend="django.contrib.auth.backends.ModelBackend")
    # A session that is logged in waits for nothing.
    for waiting in (PENDING, RECOVERY):
        request.session.pop(waiting, None)
    # login() keeps the key if this user was logged in already, and drops it without a new one if
    # someone else was. Either way the session gets a new key, which is saved at once.
    request.session.cycle_key()
    listed = UserSession.objects.create(
        user=user, session_id=request.session.session_key, **client_of(request)
    )
    record(request, user, event, target_id=listed.id)
    return listed


def close_sessions(user, *, keep: str | None = None) -> int:
    """Ends the sessions of the user on the server, all but `keep`. Returns how many there were."""
    listed = UserSession.objects.filter(user=user)
    if keep is not None:
        listed = listed.exclude(session_id=keep)
    # Their rows on the list go together with them.
    _total, deleted = Session.objects.filter(pk__in=listed.values("session_id")).delete()
    return deleted.get(Session._meta.label, 0)


def keep_session(request: HttpRequest, user) -> None:
    """Keeps this session open after the password of the user has changed.

    Django ends every session that knew the old password. This one gets a new key, so that a
    stolen copy of the old key ends together with the others.
    """
    listed = UserSession.objects.get(session_id=request.session.session_key)
    auth.update_session_auth_hash(request, user)
    # The old row went away together with the old key.
    listed.session_id = request.session.session_key
    listed.save(force_insert=True)
