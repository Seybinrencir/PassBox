from django.contrib import auth
from django.contrib.sessions.models import Session
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.audit.history import Event, record

from .devices import describe
from .models import UserSession
from .sessions import close_sessions


def session_data(listed: UserSession, current: str) -> dict:
    return {
        "id": listed.id,
        "current": listed.session_id == current,
        "created_at": listed.created_at,
        "last_seen_at": listed.last_seen_at,
        "ip": listed.ip,
        **describe(listed.user_agent),
    }


@api_view(["GET", "DELETE"])
def sessions(request: Request) -> Response:
    """The open sessions of the user, the most recently used first. DELETE closes all the others."""
    current = request.session.session_key
    if request.method == "DELETE":
        if close_sessions(request.user, keep=current):
            record(request, request.user, Event.OTHER_SESSIONS_CLOSED)
        return Response(status=204)
    listed = UserSession.objects.filter(
        user=request.user, session__expire_date__gt=timezone.now()
    ).order_by("-last_seen_at", "-created_at")
    return Response([session_data(row, current) for row in listed])


class SessionView(APIView):
    listed: UserSession

    def initial(self, request: Request, *args, **kwargs) -> None:
        super().initial(request, *args, **kwargs)
        # Before the method is looked at, so that someone else's session gives 404 for every
        # method, exactly like a session that does not exist.
        self.listed = get_object_or_404(UserSession, id=kwargs["session_id"], user=request.user)

    def delete(self, request: Request, session_id) -> Response:
        """Closing the session of this browser is logging out, which is not part of the history."""
        if self.listed.session_id == request.session.session_key:
            auth.logout(request._request)
        else:
            Session.objects.filter(pk=self.listed.session_id).delete()
            record(request, request.user, Event.SESSION_CLOSED, target_id=self.listed.id)
        return Response(status=204)
