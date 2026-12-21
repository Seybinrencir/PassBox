import base64
import re

from django.conf import settings
from django.contrib import auth
from django.db.models import F
from django.middleware.csrf import get_token
from django.utils import timezone
from django.utils.crypto import constant_time_compare, salted_hmac
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAdminUser
from rest_framework.request import Request
from rest_framework.response import Response

from apps.security.login import start_pending_login
from apps.security.sessions import open_session
from apps.security.totp import backup_codes_left, confirmed_device
from config.api import ApiError, validated

from .models import Invite, PendingRegistration, User
from .registration import create_account, hash_keys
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
    return Response({"email": found.email})


@api_view(["POST"])
@permission_classes([AllowAny])
def register(request: Request) -> Response:
    data = validated(RegistrationSerializer, request)
    found = Invite.objects.for_token(data["invite"]).first()
    if found is None:
        raise ApiError("invite_invalid")
    if not settings.EMAIL_HOST:
        create_account(found, hash_keys(data), request=request)
        return Response({"verification": None}, status=201)

    # From here on nothing may depend on whether the address is registered, not even the time it
    # takes. That is why only the worker looks it up.
    now = timezone.now()
    open_registrations = found.registrations.filter(expires_at__gt=now).count()
    if open_registrations >= PendingRegistration.MAX_PER_INVITE:
        raise ApiError("too_many_requests", 429)
    pending = found.registrations.create(
        data=hash_keys(data), expires_at=now + PendingRegistration.LIFETIME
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
    pending = PendingRegistration.objects.select_related("invite").filter(pk=data["verification"])
    registration = pending.first() if counted else None
    if registration is None:
        raise ApiError("code_expired")
    if not constant_time_compare(re.sub(r"[\s-]", "", data["code"]), registration.code):
        raise ApiError("code_invalid")
    create_account(registration.invite, registration.data, email_verified_at=now, request=request)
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
def logout(request: Request) -> Response:
    auth.logout(request._request)
    return Response(status=204)


@api_view(["GET"])
def account(request: Request) -> Response:
    user = request.user
    two_factor = None
    if confirmed_device(user):
        two_factor = {"backup_codes_left": backup_codes_left(user)}
    return Response(
        {
            "email": user.email,
            "is_admin": user.is_staff,
            "two_factor": two_factor,
            **KdfSettingsSerializer(user).data,
        }
    )


@api_view(["POST"])
@permission_classes([IsAdminUser])
def admin_invites(request: Request) -> Response:
    email = validated(EmailSerializer, request)["email"]
    if User.objects.filter(email=email).exists():
        raise ApiError("already_registered")
    created, link = Invite.issue(email, created_by=request.user)
    return Response(
        {"email": created.email, "link": link, "expires_at": created.expires_at}, status=201
    )
