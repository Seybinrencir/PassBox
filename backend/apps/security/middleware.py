from datetime import timedelta

from django.contrib import auth
from django.http import HttpRequest
from django.utils import timezone

from .devices import client_of
from .models import UserSession


class SessionListMiddleware:
    """Accepts a session only while it is on the user's list, and notes when it was last used.

    A closed session is no longer on the list. Neither is a session that was opened before the list
    existed: it is logged out at its next request.
    """

    # The list shows the time of the last use; a write on every request would only cost time.
    REFRESH = timedelta(minutes=5)

    def __init__(self, get_response) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest):
        if request.user.is_authenticated:
            self.check(request)
        return self.get_response(request)

    def check(self, request: HttpRequest) -> None:
        listed = (
            UserSession.objects.filter(session_id=request.session.session_key, user=request.user)
            .values_list("pk", "last_seen_at")
            .first()
        )
        now = timezone.now()
        if listed is None:
            auth.logout(request)
        elif now - listed[1] >= self.REFRESH:
            UserSession.objects.filter(pk=listed[0]).update(last_seen_at=now, **client_of(request))
