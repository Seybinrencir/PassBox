import base64
import re

from django.conf import settings
from django.contrib import auth
from django.db import transaction
from django.db.models import F
from django.middleware.csrf import get_token
from django.utils import timezone
from django.utils.crypto import constant_time_compare, salted_hmac
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response

from apps.instance.models import InstanceSettings
from apps.security.login import start_pending_login
from apps.security.sessions import open_session
from apps.security.totp import backup_codes_left, confirmed_device
from config.api import ApiError, validated

from .models import Invite, PendingRegistration, User
from .registration import check_mode, create_account, hash_keys, limit_public_registrations
from .serializers import (
    EmailSerializer,
    InviteTokenSerializer,
    KdfSettingsSerializer,
    LoginSerializer,
    RegistrationSerializer,
    VerificationSerializer,
)
from .tasks import send_registration_email

# What the interface uses for a new Master Password (docs/crypto.md).
DEFAULT_KDF_PARAMS = {
    "algorithm": "argon2id",
    "memory_kib": 64 * 1024,
    "iterations": 3,
    "parallelism": 4,
}


@api_view(["GET"])
@permission_classes([AllowAny])
def csrf(request: Request) -> Response:
    """Asking for the token makes the middleware set the cookie. The token is in the answer as well,
    because WebKit can take a moment to show the page a cookie that an answer has just set."""
    return Response({"token": get_token(request._request)})


@api_view(["GET"])
@permission_classes([AllowAny])
def registration(_request: Request) -> Response:
    """The login page says how to get an account."""
    return Response({"mode": InstanceSettings.current().effective_registration_mode})


@api_view(["POST"])
@permission_classes([AllowAny])
def prelogin(request: Request) -> Response:
    """An address that is not registered always gets the same made-up salt."""
    email = validated(EmailSerializer, request)["email"]
    digest = salted_hmac("passbox.made-up-salt", email, algorithm="sha256").digest()
    made_up = {
        "kdf_salt": base64.b64encode(digest[:16]).decode(),
        "kdf_params": DEFAULT_KDF_PARAMS,
    }
    real = User.objects.filter(email=email).values("kdf_salt", "kdf_params").first()
    return Response(KdfSettingsSerializer(real or made_up).data)


@api_view(["POST"])
@permission_classes([AllowAny])
def invite(request: Request) -> Response:
    token = validated(InviteTokenSerializer, request)["invite"]
    found = Invite.objects.for_token(token).first()
    if found is None:
        raise ApiError("invite_invalid")
    check_mode(found)
    return Response({"email": found.email})


@api_view(["POST"])
@permission_classes([AllowAny])
def register(request: Request) -> Response:
    data = validated(RegistrationSerializer, request)
    email = data.get("email", "")
    found = None
    if not email:
        found = Invite.objects.for_token(data["invite"]).first()
        if found is None:
            raise ApiError("invite_invalid")
    check_mode(found)
    if not settings.EMAIL_HOST:
        create_account(found, hash_keys(data), request=request)
        return Response({"verification": None}, status=201)

    # From here on nothing may depend on whether the address is registered, not even the time it
    # takes. That is why only the worker looks it up.
    now = timezone.now()
    if found is None:
        limit_public_registrations(request, email)
    elif (
        found.registrations.filter(expires_at__gt=now).count() >= PendingRegistration.MAX_PER_INVITE
    ):
        raise ApiError("too_many_requests", 429)
    pending = PendingRegistration.objects.create(
        invite=found,
        email=email,
        data=hash_keys(data),
        expires_at=now + PendingRegistration.LIFETIME,
    )
    send_registration_email.delay(str(pending.id))
    return Response({"verification": pending.id}, status=202)


@api_view(["POST"])
@permission_classes([AllowAny])
def verify_email(request: Request) -> Response:
    data = validated(VerificationSerializer, request)
    now = timezone.now()
    # Counted in the database before the comparison, so that requests sent at the same time do not
    # get extra attempts.
    counted = PendingRegistration.objects.filter(
        pk=data["verification"],
        expires_at__gt=now,
        attempts__lt=PendingRegistration.MAX_ATTEMPTS,
    ).update(attempts=F("attempts") + 1)
    waiting = PendingRegistration.objects.select_related("invite").filter(pk=data["verification"])
    pending = waiting.first() if counted else None
    if pending is None:
        raise ApiError("code_expired")
    if not constant_time_compare(re.sub(r"[\s-]", "", data["code"]), pending.code):
        raise ApiError("code_invalid")
    with transaction.atomic():
        create_account(
            pending.invite,
            pending.data,
            email=pending.email,
            email_verified_at=now,
            request=request,
        )
        # Used up, but it goes on counting for its address. If it disappeared, a place that becomes
        # free too early would tell a stranger that the address has just got an account.
        waiting.update(attempts=PendingRegistration.MAX_ATTEMPTS, data={})
    return Response(status=204)


@api_view(["POST"])
@permission_classes([AllowAny])
def login(request: Request) -> Response:
    """django-axes turns the answer into a lockout after too many failures."""
    data = validated(LoginSerializer, request)
    # The original request, because django-axes and the middleware do not see DRF's wrapper.
    user = auth.authenticate(request._request, email=data["email"], password=data["auth_key"])
    if user is None:
        raise ApiError("invalid_credentials")
    if confirmed_device(user):
        # Only a right login key gets here, so this answer says nothing about unknown addresses.
        start_pending_login(request._request, user)
        return Response({"two_factor": True})
    open_session(request._request, user)
    return Response(status=204)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def logout(request: Request) -> Response:
    auth.logout(request._request)
    return Response(status=204)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def account(request: Request) -> Response:
    """Open to users who still miss a mandatory 2FA: here the interface sees that they do."""
    user = request.user
    two_factor = None
    if confirmed_device(user):
        two_factor = {"backup_codes_left": backup_codes_left(user)}
    return Response(
        {
            "email": user.email,
            "is_admin": user.is_staff,
            "two_factor": two_factor,
            "two_factor_required": InstanceSettings.current().require_2fa,
            **KdfSettingsSerializer(user).data,
        }
    )
