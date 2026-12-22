"""What an admin changes in the app. The settings of the server itself stay in .env."""

from django.conf import settings
from django.db import transaction
from rest_framework import serializers
from rest_framework.permissions import IsAdminUser
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.audit.history import Event, record
from apps.security.totp import confirmed_device
from config.api import ApiError, validated

from .models import InstanceSettings

Mode = InstanceSettings.RegistrationMode


class SettingsSerializer(serializers.Serializer):
    registration_mode = serializers.ChoiceField(Mode.choices, required=False)
    require_2fa = serializers.BooleanField(required=False)


def settings_data(current: InstanceSettings) -> dict:
    return {
        "registration_mode": current.registration_mode,
        "require_2fa": current.require_2fa,
        # Public registration needs it.
        "email": bool(settings.EMAIL_HOST),
    }


class SettingsView(APIView):
    permission_classes = (IsAdminUser,)

    def get(self, request: Request) -> Response:
        return Response(settings_data(InstanceSettings.current()))

    def patch(self, request: Request) -> Response:
        changes = validated(SettingsSerializer, request)
        if changes.get("registration_mode") == Mode.PUBLIC and not settings.EMAIL_HOST:
            raise ApiError("email_not_set_up", 409)
        if changes.get("require_2fa") and confirmed_device(request.user) is None:
            # The admin would be the first one to be locked out of their vault.
            raise ApiError("two_factor_off", 409)
        with transaction.atomic():
            current, _created = InstanceSettings.objects.select_for_update().get_or_create()
            before = settings_data(current)
            for name, value in changes.items():
                setattr(current, name, value)
            if settings_data(current) != before:
                current.save()
                record(request, request.user, Event.SETTINGS_CHANGED)
        return Response(settings_data(current))
