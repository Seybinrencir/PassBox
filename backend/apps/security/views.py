from axes.handlers.proxy import AxesProxyHandler
from django.contrib import auth
from django.contrib.auth.hashers import make_password
from django.contrib.auth.signals import user_login_failed
from django.contrib.sessions.models import Session
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.audit.history import Event, record
from config.api import ApiError, validated

from .confirm import confirm_password
from .devices import describe
from .keys import replace_recovery_key, replace_vault_key
from .lockout import lockout_response
from .login import MAX_FAILURES, end_pending_login, pending_login
from .models import BackupCode, TotpDevice, UserSession
from .serializers import (
    CodeSerializer,
    ConfirmationSerializer,
    PasswordChangeSerializer,
    RecoveryKeySerializer,
)
from .sessions import close_sessions, keep_session, open_session
from .totp import (
    confirmed_device,
    new_backup_codes,
    start_setup,
    use_backup_code,
    use_totp_code,
)


@api_view(["POST"])
@permission_classes([AllowAny])
def two_factor_login(request: Request) -> Response:
    """The code after the login key: one of the app or a backup code. Wrong codes count toward
    the lockout of the login, and after five of them the login starts over."""
    code = validated(CodeSerializer, request)["code"]
    # The original request, because django-axes and the middleware do not see DRF's wrapper.
    original = request._request
    found = pending_login(original)
    if found is None:
        raise ApiError("two_factor_expired")
    user, pending = found
    credentials = {"email": user.email}
    if AxesProxyHandler.is_locked(original, credentials):
        return lockout_response(original, None, credentials)
    device = confirmed_device(user)
    if device is None:
        # Turned off meanwhile, for example by the admin: the next login needs no code.
        end_pending_login(original)
        raise ApiError("two_factor_expired")

    backup = False
    accepted = use_totp_code(device, code)
    if not accepted:
        accepted = backup = use_backup_code(user, code)
    if not accepted:
        user_login_failed.send(__name__, credentials=credentials, request=original)
        pending["failures"] += 1
        if pending["failures"] >= MAX_FAILURES:
            end_pending_login(original)
            raise ApiError("two_factor_expired")
        original.session.modified = True
        raise ApiError("code_invalid")

    end_pending_login(original)
    open_session(original, user)
    if backup:
        record(request, user, Event.BACKUP_CODE_USED)
    return Response(status=204)


def lock_and_confirm(request: Request, auth_key: str) -> None:
    """Inside a transaction: two changes at the same time cannot both use the old password."""
    User.objects.select_for_update().filter(pk=request.user.pk).first()
    confirm_password(request, auth_key)


@api_view(["POST"])
def change_password(request: Request) -> Response:
    """All or nothing: if anything fails, the old password keeps working."""
    data = validated(PasswordChangeSerializer, request)
    user = request.user
    with transaction.atomic():
        lock_and_confirm(request, data["auth_key"])
        user.password = make_password(data["new_auth_key"])
        user.kdf_salt = data["kdf_salt"]
        user.kdf_params = data["kdf_params"]
        user.save(update_fields=["password", "kdf_salt", "kdf_params"])
        replace_vault_key(user, data["vault_key"])
        close_sessions(user, keep=request.session.session_key)
        record(request, user, Event.PASSWORD_CHANGED)
    keep_session(request._request, user)
    return Response(status=204)


@api_view(["POST"])
def start_two_factor(request: Request) -> Response:
    """Needs the Master Password: an open session alone must not be enough to tie the account to
    someone else's authenticator app."""
    data = validated(ConfirmationSerializer, request)
    with transaction.atomic():
        lock_and_confirm(request, data["auth_key"])
        if confirmed_device(request.user):
            raise ApiError("two_factor_on", 409)
        setup = start_setup(request.user)
    return Response(setup)


@api_view(["POST"])
def confirm_two_factor(request: Request) -> Response:
    """2FA is on once a code of the app is right, so a mistyped secret cannot lock the user out."""
    code = validated(CodeSerializer, request)["code"]
    user = request.user
    with transaction.atomic():
        device = TotpDevice.objects.select_for_update().filter(user=user).first()
        if device is None:
            raise ApiError("two_factor_not_started", 409)
        if device.confirmed_at:
            raise ApiError("two_factor_on", 409)
        if not use_totp_code(device, code):
            raise ApiError("code_invalid")
        device.confirmed_at = timezone.now()
        device.save(update_fields=["confirmed_at"])
        codes = new_backup_codes(user)
        record(request, user, Event.TWO_FACTOR_ENABLED)
    return Response({"backup_codes": codes})


@api_view(["POST"])
def disable_two_factor(request: Request) -> Response:
    """A POST and not a DELETE, because the login key goes in the body."""
    data = validated(ConfirmationSerializer, request)
    user = request.user
    with transaction.atomic():
        lock_and_confirm(request, data["auth_key"])
        was_on = confirmed_device(user) is not None
        TotpDevice.objects.filter(user=user).delete()
        BackupCode.objects.filter(user=user).delete()
        if was_on:
            record(request, user, Event.TWO_FACTOR_DISABLED)
    return Response(status=204)


@api_view(["POST"])
def renew_recovery_key(request: Request) -> Response:
    """The old Recovery Key stops working in the same transaction that stores the new one."""
    data = validated(RecoveryKeySerializer, request)
    user = request.user
    with transaction.atomic():
        lock_and_confirm(request, data["auth_key"])
        replace_recovery_key(user, data["recovery_auth_key"])
        replace_vault_key(user, data["vault_key"])
        record(request, user, Event.RECOVERY_KEY_RENEWED)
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
