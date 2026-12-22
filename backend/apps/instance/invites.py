"""The invites that an admin creates, sees and cancels."""

import uuid

from django.conf import settings
from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework.permissions import IsAdminUser
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import Invite, User
from apps.accounts.serializers import EmailSerializer
from apps.accounts.tasks import send_invite_email
from apps.audit.history import Event, record
from config.api import ApiError, validated

from .models import InstanceSettings

Mode = InstanceSettings.RegistrationMode


def invite_data(invite: Invite) -> dict:
    return {
        "id": invite.public_id,
        "email": invite.email,
        "is_admin": invite.is_admin,
        "expires_at": invite.expires_at,
    }


class InvitesView(APIView):
    permission_classes = (IsAdminUser,)

    def get(self, request: Request) -> Response:
        """The open ones, the newest first. A link is shown only when its invite is created."""
        invites = Invite.objects.open().order_by("-expires_at", "-pk")
        return Response([invite_data(invite) for invite in invites])

    def post(self, request: Request) -> Response:
        email = validated(EmailSerializer, request)["email"]
        if InstanceSettings.current().registration_mode == Mode.CLOSED:
            raise ApiError("registration_closed", 409)
        if User.objects.filter(email=email).exists():
            raise ApiError("already_registered")
        with transaction.atomic():
            invite = Invite.issue(email, created_by=request.user)
            record(request, request.user, Event.INVITE_CREATED)
        emailed = bool(settings.EMAIL_HOST)
        if emailed:
            send_invite_email.delay(str(invite.public_id))
        return Response(
            {**invite_data(invite), "link": invite.link, "emailed": emailed}, status=201
        )


class InviteView(APIView):
    permission_classes = (IsAdminUser,)

    def initial(self, request: Request, *args, **kwargs) -> None:
        super().initial(request, *args, **kwargs)
        # Before the method is looked at, so that an unknown ID gives 404 for every method.
        get_object_or_404(Invite.objects.open(), public_id=kwargs["invite_id"])

    def delete(self, request: Request, invite_id: uuid.UUID) -> Response:
        """The registrations that wait for their code end together with the invite."""
        with transaction.atomic():
            # Locked, so that an invite that is being used at this moment is not cancelled as well.
            open_invites = Invite.objects.open().select_for_update()
            get_object_or_404(open_invites, public_id=invite_id).delete()
            record(request, request.user, Event.INVITE_CANCELLED)
        return Response(status=204)
