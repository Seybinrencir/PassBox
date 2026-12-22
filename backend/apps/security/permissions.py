from rest_framework.permissions import BasePermission, IsAdminUser
from rest_framework.request import Request

from apps.instance.models import InstanceSettings

from .totp import confirmed_device


class HasMandatoryTwoFactor(BasePermission):
    """While 2FA is mandatory, the session of a user without it gets only what the setup needs.

    It is part of the default permissions. The endpoints of the setup ask for the session alone.
    """

    code = "two_factor_required"

    def has_permission(self, request: Request, _view) -> bool:
        if not InstanceSettings.current().require_2fa:
            return True
        return confirmed_device(request.user) is not None


ADMIN = (IsAdminUser, HasMandatoryTwoFactor)
