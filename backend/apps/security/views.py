from django.contrib import auth
from django.contrib.auth.hashers import make_password
from django.contrib.sessions.models import Session
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.audit.history import Event, record
from apps.vault.models import VaultKey
from config.api import validated

from .confirm import confirm_password
from .devices import describe
from .models import UserSession
from .serializers import PasswordChangeSerializer
from .sessions import close_sessions, keep_session


def replace_vault_key(user: User, copy: dict) -> None:
    """Writes the new copy of the VEK in place of the one of the same kind."""
    changed = VaultKey.objects.filter(vault__owner=user, kind=copy["kind"]).update(
        version=copy["version"], nonce=copy["nonce"], wrapped_key=copy["wrapped_key"]
    )
    if changed != 1:
        raise RuntimeError(f"The {copy['kind']} copy of the vault key is missing.")


@api_view(["POST"])
def change_password(request: Request) -> Response:
    """All or nothing: if anything fails, the old password keeps working."""
    data = validated(PasswordChangeSerializer, request)
    user = request.user
    with transaction.atomic():
        # Locked, so that two changes at the same time cannot both start from the old password.
        User.objects.select_for_update().filter(pk=user.pk).first()
        confirm_password(request, data["auth_key"])
        user.password = make_password(data["new_auth_key"])
        user.kdf_salt = data["kdf_salt"]
        user.kdf_params = data["kdf_params"]
        user.save(update_fields=["password", "kdf_salt", "kdf_params"])
        replace_vault_key(user, data["vault_key"])
        close_sessions(user, keep=request.session.session_key)
        record(request, user, Event.PASSWORD_CHANGED)
    keep_session(request._request, user)
    return Response(status=204)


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
